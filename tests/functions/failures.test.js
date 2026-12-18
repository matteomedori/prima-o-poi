// Fallimenti dell'anteprima: motivo riconosciuto e registrato nei log (senza dati sensibili).
// Caso reale: ilcovodelnerd.com (WooCommerce dietro Cloudflare) risponde 403 alla
// funzione anche con header da browser, perché Cloudflare riconosce il client.
import { describe, it, expect, vi, afterEach } from 'vitest'
import http from 'node:http'
import { safeFetch, FetchError } from '../../netlify/lib/safeFetch.js'
import { createHandler, getPreview, logFailure } from '../../netlify/functions/link-preview.js'

let server
afterEach(() => {
  server?.close()
  server = null
  vi.restoreAllMocks()
})

const start = (handler) =>
  new Promise((resolve) => {
    server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server.address().port))
  })

const local = (port) => ({ allowedPorts: [port], checkAddress: () => true })

describe('sito protetto da Cloudflare', () => {
  it('403 con la verifica anti-bot → blocked_by_site, con status e redirect nei dettagli', async () => {
    const port = await start((req, res) => {
      if (!req.url.startsWith('/shop/prodotto/')) {
        res.writeHead(301, { Location: '/shop/prodotto/' })
        return res.end()
      }
      res.writeHead(403, { 'Content-Type': 'text/html; charset=UTF-8', Server: 'cloudflare', 'cf-mitigated': 'challenge' })
      res.end('<title>Just a moment...</title>')
    })
    const err = await getPreview(`http://127.0.0.1:${port}/shop/prodotto?token=segreto`, local(port)).catch((e) => e)
    expect(err).toBeInstanceOf(FetchError)
    expect(err.code).toBe('blocked_by_site')
    expect(err.details).toMatchObject({
      status: 403,
      contentType: 'text/html',
      redirects: 1,
      hosts: ['127.0.0.1', '127.0.0.1'],
      blockedBy: 'cloudflare (challenge)',
    })
  })

  it('un 403 qualsiasi resta http_error', async () => {
    const port = await start((req, res) => {
      res.writeHead(403, { 'Content-Type': 'text/html' })
      res.end('no')
    })
    const err = await safeFetch(`http://127.0.0.1:${port}/`, local(port)).catch((e) => e)
    expect(err.code).toBe('http_error')
    expect(err.details).toMatchObject({ status: 403, redirects: 0 })
    expect(err.details.blockedBy).toBeUndefined()
  })

  it('le protezioni restano: un redirect verso un indirizzo privato è bloccato e registrato', async () => {
    const port = await start((req, res) => {
      res.writeHead(302, { Location: 'http://10.0.0.1/' })
      res.end()
    })
    const err = await safeFetch(`http://127.0.0.1:${port}/`, {
      allowedPorts: [port, 80],
      checkAddress: (ip) => ip === '127.0.0.1',
    }).catch((e) => e)
    expect(err.code).toBe('blocked_address')
    expect(err.details).toMatchObject({ redirects: 1, hosts: ['127.0.0.1'] })
  })

  it('pagina scaricata ma senza dettagli → nothing_found con status, tipo e dimensione', async () => {
    const port = await start((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html><body>vuota</body></html>')
    })
    const err = await getPreview(`http://127.0.0.1:${port}/`, local(port)).catch((e) => e)
    expect(err.code).toBe('nothing_found')
    expect(err.details).toMatchObject({ status: 200, contentType: 'text/html', bytes: 31 })
  })
})

describe('log dei fallimenti', () => {
  it('una riga per ogni fallimento: dominio e motivo, senza percorso, query né token', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = new FetchError('blocked_by_site', 'Risposta 403', {
      hosts: ['www.ilcovodelnerd.com'],
      redirects: 0,
      status: 403,
      contentType: 'text/html',
      blockedBy: 'cloudflare',
    })
    const h = createHandler({
      verifyUser: async () => 'user-1',
      preview: async () => {
        throw error
      },
    })
    const url = 'https://www.ilcovodelnerd.com/shop/manga-comics/daredevil/?session=abc123'
    const res = await h(
      new Request('https://prima-o-poi.test/api/link-preview', {
        method: 'POST',
        headers: { Authorization: 'Bearer token-segreto', 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      }),
    )
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'blocked_by_site' })

    expect(log).toHaveBeenCalledTimes(1)
    const line = log.mock.calls[0].join(' ')
    expect(line).toContain('"code":"blocked_by_site"')
    expect(line).toContain('"status":403')
    expect(line).toContain('"host":"www.ilcovodelnerd.com"')
    expect(line).toContain('"blockedBy":"cloudflare"')
    for (const secret of ['manga-comics', 'abc123', 'token-segreto', 'user-1']) expect(line).not.toContain(secret)
  })

  it('anche le eccezioni inattese vengono registrate', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(logFailure('page', 'https://x.example/a?b=c', new TypeError('boom'))).toEqual({
      kind: 'page',
      host: 'x.example',
      code: 'exception',
      message: 'boom',
    })
  })
})
