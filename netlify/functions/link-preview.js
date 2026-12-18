// Netlify Function: anteprima di un link (nome, foto, prezzo) per il form dei desideri.
//
// POST /api/link-preview   (vedi netlify.toml)
//   Authorization: Bearer <token di accesso di Supabase>
//   { "url": "https://…" }    → { title, image, price, currency, siteName, finalUrl }
//   { "image": "https://…" }  → i byte dell'immagine (proxy: niente problemi di CORS)
//
// Solo utenti collegati (token verificato da Supabase), limite di richieste per
// utente, protezioni SSRF in netlify/lib/safeFetch.js.
import { safeFetch, FetchError } from '../lib/safeFetch.js'
import { extractPreview, decodeHtml } from '../lib/extract.js'
import { cleanUrl } from '../lib/cleanUrl.js'
import { isAmazonHost } from '../lib/amazon.js'

const PAGE_MAX_BYTES = 1_500_000
const IMAGE_MAX_BYTES = 8 * 1024 * 1024
const TIMEOUT_MS = 8000
const IMAGE_TYPES = new Set(['image/jpeg', 'image/pjpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'it-IT,it;q=0.9,en;q=0.7',
  'Accept-Encoding': 'gzip, deflate, br',
}

// Amazon a un iPhone manda una pagina ridotta, senza nome né foto del prodotto:
// per i suoi domini (anche dopo il redirect di amzn.eu / amzn.to) si usa Safari desktop.
const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'

/** Header per ogni passaggio di redirect: cambia solo lo User-Agent, le protezioni restano le stesse. */
export function pageHeadersFor(url) {
  const host = url instanceof URL ? url.hostname : (() => { try { return new URL(url).hostname } catch { return '' } })()
  return isAmazonHost(host) ? { ...BROWSER_HEADERS, 'User-Agent': DESKTOP_USER_AGENT } : BROWSER_HEADERS
}

/* ---------- Risposte ---------- */

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  })

const fail = (status, error) => json({ error }, status)

/* ---------- Limite di richieste (per istanza della funzione) ---------- */

export function createRateLimiter({ limit, windowMs, now = () => Date.now() }) {
  const hits = new Map()
  return (key) => {
    const t = now()
    const list = (hits.get(key) ?? []).filter((at) => t - at < windowMs)
    if (list.length >= limit) {
      hits.set(key, list)
      return false
    }
    list.push(t)
    hits.set(key, list)
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((at) => t - at < windowMs)) hits.delete(k)
    return true
  }
}

/* ---------- Utente: token di Supabase ---------- */

const env = (name) => process.env[name] ?? process.env[`VITE_${name}`]
const tokenCache = new Map() // token -> { id, until }

/** Chiede a Supabase chi è l'utente del token. Restituisce l'id, oppure null se il token non vale. */
export async function verifySupabaseUser(token) {
  const cached = tokenCache.get(token)
  if (cached && cached.until > Date.now()) return cached.id
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_PUBLISHABLE_KEY')
  if (!url || !key) throw new Error('Supabase non configurato nella funzione')
  const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) return null
  const user = await res.json().catch(() => null)
  if (!user?.id) return null
  if (tokenCache.size > 1000) tokenCache.clear()
  tokenCache.set(token, { id: user.id, until: Date.now() + 5 * 60_000 })
  return user.id
}

/* ---------- Pagina e immagine ---------- */

export async function getPreview(url, fetchOptions = {}) {
  const page = await safeFetch(url, {
    accept: (type) => type === 'text/html' || type === 'application/xhtml+xml',
    maxBytes: PAGE_MAX_BYTES,
    truncate: true, // le informazioni utili stanno all'inizio
    timeoutMs: TIMEOUT_MS,
    headers: pageHeadersFor,
    ...fetchOptions,
  })
  const html = decodeHtml(page.body, page.charset)
  const data = extractPreview(html, page.url)
  if (!data.title && !data.image && data.price == null) {
    throw new FetchError('nothing_found', 'Nessun dettaglio trovato', {
      hosts: [safeHost(page.url)],
      status: page.status,
      contentType: page.contentType,
      bytes: page.body.length,
    })
  }
  return { ...data, finalUrl: cleanUrl(page.url) }
}

export async function getImage(url, fetchOptions = {}) {
  const img = await safeFetch(url, {
    accept: (type) => IMAGE_TYPES.has(type),
    maxBytes: IMAGE_MAX_BYTES,
    truncate: false,
    timeoutMs: TIMEOUT_MS,
    headers: { ...BROWSER_HEADERS, Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
    ...fetchOptions,
  })
  return { contentType: img.contentType, body: img.body }
}

/* ---------- Handler ---------- */

const safeHost = (raw) => {
  try {
    return new URL(raw).hostname
  } catch {
    return null
  }
}

/**
 * Una riga di log per ogni anteprima non riuscita, leggibile nei log di Netlify.
 * Solo il dominio (niente percorso né query, che possono contenere dati personali),
 * mai il token né l'utente.
 */
export function logFailure(kind, target, e) {
  const entry = {
    kind,
    host: safeHost(target),
    code: e instanceof FetchError ? e.code : 'exception',
    message: e?.message ?? String(e),
    ...(e instanceof FetchError ? e.details : {}),
  }
  console.log('link-preview: non riuscito', JSON.stringify(entry))
  return entry
}

const USER_ERRORS = {
  invalid_url: 422,
  bad_scheme: 422,
  bad_port: 422,
  credentials: 422,
  blocked_address: 422,
}

export function createHandler({
  verifyUser = verifySupabaseUser,
  preview = getPreview,
  image = getImage,
  pageLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 60_000 }),
  imageLimiter = createRateLimiter({ limit: 60, windowMs: 60 * 60_000 }),
} = {}) {
  return async function handler(req) {
    if (req.method !== 'POST') return fail(405, 'method_not_allowed')

    const token = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(\S+)$/i)?.[1]
    if (!token) return fail(401, 'unauthorized')
    let userId
    try {
      userId = await verifyUser(token)
    } catch (e) {
      console.error('link-preview: verifica utente non riuscita', e?.message)
      return fail(503, 'auth_unavailable')
    }
    if (!userId) return fail(401, 'unauthorized')

    let body
    try {
      body = await req.json()
    } catch {
      return fail(400, 'bad_request')
    }
    const target = typeof body?.image === 'string' ? body.image : typeof body?.url === 'string' ? body.url : null
    if (!target || target.length > 2048) return fail(400, 'bad_request')
    const isImage = typeof body.image === 'string'

    if (!(isImage ? imageLimiter : pageLimiter)(userId)) return fail(429, 'rate_limited')

    try {
      if (isImage) {
        const img = await image(target)
        return new Response(img.body, {
          status: 200,
          headers: {
            'Content-Type': img.contentType,
            'Cache-Control': 'private, max-age=3600',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      }
      return json(await preview(target))
    } catch (e) {
      const code = e instanceof FetchError ? e.code : 'unreadable'
      logFailure(isImage ? 'image' : 'page', target, e)
      if (!(e instanceof FetchError)) console.error('link-preview:', e)
      return fail(USER_ERRORS[code] ?? 502, code)
    }
  }
}

export default createHandler()
