// La funzione link-preview: accesso solo con un token valido, limite di
// richieste, risposte per anteprima e immagine, errori.
import { describe, it, expect, vi, afterEach } from 'vitest'
import handler, { createHandler, createRateLimiter, verifySupabaseUser } from '../../netlify/functions/link-preview.js'
import { FetchError } from '../../netlify/lib/safeFetch.js'

const request = (body, { token = 'token-valido', method = 'POST' } = {}) =>
  new Request('https://prima-o-poi.test/api/link-preview', {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  })

const PREVIEW = { title: 'Tazza', image: 'https://x.example/t.jpg', price: 9.9, currency: 'EUR', siteName: 'X', finalUrl: 'https://x.example/t' }

function make(overrides = {}) {
  const deps = {
    verifyUser: vi.fn(async (t) => (t === 'token-valido' ? 'user-1' : null)),
    preview: vi.fn(async () => PREVIEW),
    image: vi.fn(async () => ({ contentType: 'image/jpeg', body: Buffer.from('JPEG') })),
    ...overrides,
  }
  return { h: createHandler(deps), deps }
}

afterEach(() => vi.unstubAllGlobals())

describe('accesso', () => {
  it('senza token → 401 (la funzione vera, senza contattare nessuno)', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const res = await handler(request({ url: 'https://x.example' }, { token: null }))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('token non valido → 401, e la pagina non viene scaricata', async () => {
    const { h, deps } = make()
    const res = await h(request({ url: 'https://x.example' }, { token: 'falso' }))
    expect(res.status).toBe(401)
    expect(deps.preview).not.toHaveBeenCalled()
  })

  it('"Authorization" malformato → 401', async () => {
    const { h } = make()
    const res = await h(new Request('https://t/api', { method: 'POST', headers: { Authorization: 'Basic abc' }, body: '{}' }))
    expect(res.status).toBe(401)
  })

  it('verifica del token non disponibile → 503 (mai accesso libero)', async () => {
    const { h, deps } = make({ verifyUser: vi.fn(async () => { throw new Error('down') }) })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await h(request({ url: 'https://x.example' }))).status).toBe(503)
    expect(deps.preview).not.toHaveBeenCalled()
  })

  it('solo POST', async () => {
    const { h } = make()
    expect((await h(request(null, { method: 'GET' }))).status).toBe(405)
  })
})

describe('verifica del token con Supabase', () => {
  it('chiede a Supabase chi è l’utente, con la chiave pubblica', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://progetto.supabase.co')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_x')
    const fetchSpy = vi.fn(async (url, init) =>
      init.headers.Authorization === 'Bearer buono'
        ? new Response(JSON.stringify({ id: 'u-1' }), { status: 200 })
        : new Response('{}', { status: 401 }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    expect(await verifySupabaseUser('buono')).toBe('u-1')
    expect(await verifySupabaseUser('cattivo')).toBeNull()
    expect(fetchSpy.mock.calls[0][0]).toBe('https://progetto.supabase.co/auth/v1/user')
    expect(fetchSpy.mock.calls[0][1].headers.apikey).toBe('sb_publishable_x')
    // token già verificato: niente seconda chiamata
    await verifySupabaseUser('buono')
    expect(fetchSpy.mock.calls.filter(([, i]) => i.headers.Authorization === 'Bearer buono')).toHaveLength(1)
    vi.unstubAllEnvs()
  })
})

describe('anteprima e immagine', () => {
  it('anteprima: JSON con i dettagli', async () => {
    const { h, deps } = make()
    const res = await h(request({ url: 'https://amzn.eu/d/abc' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(PREVIEW)
    expect(deps.preview).toHaveBeenCalledWith('https://amzn.eu/d/abc')
  })

  it('immagine: i byte, con il tipo giusto', async () => {
    const { h } = make()
    const res = await h(request({ image: 'https://x.example/t.jpg' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('JPEG')
  })

  it('indirizzo bloccato → 422; sito che non risponde → 502', async () => {
    const blocked = make({ preview: vi.fn(async () => { throw new FetchError('blocked_address') }) })
    expect((await blocked.h(request({ url: 'http://10.0.0.1' }))).status).toBe(422)
    const down = make({ preview: vi.fn(async () => { throw new FetchError('http_error') }) })
    const res = await down.h(request({ url: 'https://x.example' }))
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'http_error' })
  })

  it('richiesta senza url o con url enorme → 400', async () => {
    const { h } = make()
    expect((await h(request({}))).status).toBe(400)
    expect((await h(request({ url: `https://x.example/${'a'.repeat(3000)}` }))).status).toBe(400)
  })
})

describe('limite di richieste', () => {
  it('30 anteprime all’ora per utente, poi 429', async () => {
    let t = 0
    const pageLimiter = createRateLimiter({ limit: 30, windowMs: 3_600_000, now: () => t })
    const { h } = make({ pageLimiter })
    for (let i = 0; i < 30; i++) expect((await h(request({ url: 'https://x.example' }))).status).toBe(200)
    const res = await h(request({ url: 'https://x.example' }))
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: 'rate_limited' })
    t += 3_600_001 // dopo un'ora si riparte
    expect((await h(request({ url: 'https://x.example' }))).status).toBe(200)
  })

  it('il limite è per utente', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 })
    expect(limiter('a')).toBe(true)
    expect(limiter('a')).toBe(false)
    expect(limiter('b')).toBe(true)
  })
})
