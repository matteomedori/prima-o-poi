// Download "sicuro" di pagine e immagini indicate dagli utenti (protezione SSRF).
//
// - solo http/https, porte standard, niente credenziali nell'URL
// - il DNS viene risolto da noi: se UNO qualunque degli indirizzi è privato,
//   loopback, link-local, metadati cloud (anche IPv6) la richiesta è rifiutata;
//   la connessione usa proprio l'indirizzo controllato (niente DNS rebinding)
// - i redirect si seguono a mano (massimo 5) e ogni passo è ricontrollato
// - tempo massimo complessivo, dimensione massima (anche dopo la decompressione),
//   tipo di contenuto controllato
import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import net from 'node:net'
import zlib from 'node:zlib'
import { isPublicAddress } from './ip.js'

export class FetchError extends Error {
  constructor(code, message = code, details = {}) {
    super(message)
    this.name = 'FetchError'
    this.code = code
    // per i log: solo host, status e header tecnici, mai percorsi, query o cookie
    this.details = details
  }
}

/** Il sito ha risposto con una protezione anti-bot (es. Cloudflare) invece della pagina. */
function botChallenge(res) {
  const h = res.headers
  if (h['cf-mitigated']) return 'cloudflare (' + h['cf-mitigated'] + ')'
  if ([403, 429, 503].includes(res.statusCode) && /cloudflare/i.test(h.server ?? '')) return 'cloudflare'
  if (h['x-datadome'] || /datadome/i.test(h['set-cookie']?.join(' ') ?? '')) return 'datadome'
  if (h['x-amzn-waf-action']) return 'aws-waf'
  return null
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/** Controlla un URL prima di contattarlo. Restituisce l'oggetto URL. */
export function checkUrl(raw, { allowedPorts = [80, 443], checkAddress = isPublicAddress } = {}) {
  let url
  try {
    url = new URL(String(raw ?? '').trim())
  } catch {
    throw new FetchError('invalid_url', 'URL non valido')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError('bad_scheme', 'Solo http e https')
  if (url.username || url.password) throw new FetchError('credentials', 'Credenziali nell’URL non ammesse')
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  if (!allowedPorts.includes(port)) throw new FetchError('bad_port', 'Porta non ammessa')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!host) throw new FetchError('invalid_url', 'URL senza host')
  // Un IP scritto nell'URL non passa dal DNS: va controllato qui
  if (net.isIP(host) && !checkAddress(host)) throw new FetchError('blocked_address', 'Indirizzo non ammesso')
  return url
}

/** lookup per http.request: risolve il nome e rifiuta gli indirizzi non pubblici. */
export function safeLookup(checkAddress = isPublicAddress) {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err)
      if (!addresses.length || addresses.some((a) => !checkAddress(a.address))) {
        return callback(new FetchError('blocked_address', 'Indirizzo non ammesso'))
      }
      if (options?.all) return callback(null, addresses)
      return callback(null, addresses[0].address, addresses[0].family)
    })
  }
}

function requestOnce(url, { headers, signal, lookup }) {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http
    const req = mod.request(url, { method: 'GET', headers, lookup, signal, agent: false }, resolve)
    req.on('error', reject)
    req.end()
  })
}

function decoder(encoding) {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case '':
    case 'identity':
      return null
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip()
    case 'deflate':
      return zlib.createInflate()
    case 'br':
      return zlib.createBrotliDecompress()
    default:
      throw new FetchError('bad_encoding', 'Compressione non supportata')
  }
}

/**
 * Legge il corpo fino a maxBytes (contati DOPO la decompressione).
 * truncate: oltre il limite si tiene quanto letto (pagine HTML); altrimenti errore (immagini).
 */
function readBody(res, { maxBytes, truncate }) {
  return new Promise((resolve, reject) => {
    let stream = res
    try {
      const d = decoder(res.headers['content-encoding'])
      if (d) stream = res.pipe(d)
    } catch (e) {
      res.destroy()
      return reject(e)
    }
    const chunks = []
    let size = 0
    let done = false
    const finish = (err) => {
      if (done) return
      done = true
      if (err) return reject(err)
      resolve(Buffer.concat(chunks))
    }
    stream.on('data', (chunk) => {
      if (done) return
      const room = maxBytes - size
      if (chunk.length > room) {
        if (!truncate) {
          finish(new FetchError('too_large', 'Contenuto troppo grande'))
          return res.destroy()
        }
        chunks.push(chunk.subarray(0, room))
        size = maxBytes
        finish() // prima di chiudere la connessione: quanto letto basta
        return res.destroy()
      }
      chunks.push(chunk)
      size += chunk.length
    })
    stream.on('end', () => finish())
    stream.on('error', (e) => finish(e))
    res.on('error', (e) => finish(e))
    res.on('aborted', () => finish(new FetchError('aborted', 'Connessione interrotta')))
  })
}

/**
 * Scarica un URL seguendo i redirect in modo sicuro.
 * accept(contentType) decide quali tipi di contenuto sono ammessi.
 * headers: oggetto, oppure funzione (url) => oggetto, chiamata a ogni passo (anche dopo un redirect).
 * Restituisce { url, status, contentType, charset, body: Buffer }.
 */
export async function safeFetch(
  raw,
  {
    accept = () => true,
    maxBytes = 1_500_000,
    truncate = false,
    maxRedirects = 5,
    timeoutMs = 8000,
    headers = {},
    allowedPorts,
    checkAddress = isPublicAddress,
  } = {},
) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const lookup = safeLookup(checkAddress)
  const info = { hosts: [], redirects: 0 } // percorso dei redirect, per i log
  try {
    let url = checkUrl(raw, { allowedPorts, checkAddress })
    for (let redirects = 0; ; ) {
      info.hosts.push(url.hostname)
      const hopHeaders = typeof headers === 'function' ? headers(url) : headers
      const res = await requestOnce(url, { headers: hopHeaders, signal: controller.signal, lookup })
      info.status = res.statusCode
      info.contentType = String(res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() || null
      if (REDIRECTS.has(res.statusCode)) {
        res.resume()
        const location = res.headers.location
        if (!location) throw new FetchError('bad_redirect', 'Redirect senza destinazione')
        info.redirects = ++redirects
        if (redirects > maxRedirects) throw new FetchError('too_many_redirects', 'Troppi redirect')
        let next
        try {
          next = new URL(location, url)
        } catch {
          throw new FetchError('bad_redirect', 'Redirect non valido')
        }
        url = checkUrl(next.href, { allowedPorts, checkAddress })
        continue
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume()
        const blockedBy = botChallenge(res)
        if (blockedBy) info.blockedBy = blockedBy
        throw new FetchError(blockedBy ? 'blocked_by_site' : 'http_error', `Risposta ${res.statusCode}`)
      }
      const [type, ...params] = String(res.headers['content-type'] ?? '').split(';')
      const contentType = type.trim().toLowerCase()
      if (!accept(contentType)) {
        res.destroy()
        throw new FetchError('bad_content_type', `Tipo non ammesso: ${contentType || 'sconosciuto'}`)
      }
      const declared = Number(res.headers['content-length'])
      if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
        res.destroy()
        throw new FetchError('too_large', 'Contenuto troppo grande')
      }
      const charset = params.map((p) => p.trim().match(/^charset=["']?([\w-]+)/i)?.[1]).find(Boolean) ?? null
      const body = await readBody(res, { maxBytes, truncate })
      return { url: url.href, status: res.statusCode, contentType, charset, body }
    }
  } catch (e) {
    let err
    if (controller.signal.aborted) err = new FetchError('timeout', 'Tempo scaduto')
    else if (e instanceof FetchError) err = e
    else if (e?.cause instanceof FetchError) err = e.cause
    else err = new FetchError('network', e?.message ?? 'Errore di rete', { cause: e?.code ?? e?.name ?? null })
    err.details = { ...info, ...err.details }
    throw err
  } finally {
    clearTimeout(timer)
  }
}
