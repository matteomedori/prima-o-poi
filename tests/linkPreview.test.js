// Anteprima dal link nel form: compila solo i campi vuoti, "Annulla" ripristina,
// gli errori non bloccano, offline non chiama nulla, aggiornamento esplicito con conferma.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { reactive } from 'vue'

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 'tok-123' } } })) } },
}))

const { useLinkPreview, previewUrl, priceForInput, FAIL_MESSAGE } = await import('@/composables/useLinkPreview')
const { fetchLinkPreview, fetchPreviewImage, PreviewError } = await import('@/lib/linkPreview')

const PHOTO = new Blob(['jpeg-ridimensionato'], { type: 'image/jpeg' })
const DETAILS = {
  title: 'Sony WH-1000XM5',
  image: 'https://cdn.example/xm5.jpg',
  price: 329.9,
  currency: 'EUR',
  siteName: 'ElettroShop',
  finalUrl: 'https://www.elettroshop.it/p/xm5',
}

const emptyForm = () => reactive({ nome: '', link: '', prezzo: '', categoria: '', priorita: 'media', note: '', foto: null })
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

let deps, online
function setup(form = emptyForm(), extra = {}) {
  online = true
  deps = {
    fetchPreview: vi.fn(async () => ({ ...DETAILS })),
    fetchImage: vi.fn(async () => new Blob(['originale'], { type: 'image/webp' })),
    processImage: vi.fn(async () => PHOTO),
    isOnline: () => online,
    ...extra,
  }
  return { form, lp: useLinkPreview(form, deps) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('link valido', () => {
  it.each([
    ['https://amzn.eu/d/abc', 'https://amzn.eu/d/abc'],
    ['amzn.eu/d/abc', 'https://amzn.eu/d/abc'],
    ['Guarda qui https://shop.example/p/1 bello!', 'https://shop.example/p/1'],
    ['ciao', null],
    ['https://localhost/', null],
    ['', null],
  ])('%s → %s', (input, expected) => {
    expect(previewUrl(input)).toBe(expected)
  })

  it('prezzi nel formato del form', () => {
    expect(priceForInput(329.9)).toBe('329,90')
    expect(priceForInput(30)).toBe('30')
  })
})

describe('nuovo desiderio', () => {
  it('600 ms dopo aver smesso di scrivere: "Cerco i dettagli…", poi compila nome, prezzo e foto', async () => {
    let release
    const { form, lp } = setup()
    deps.fetchPreview.mockImplementationOnce(() => new Promise((r) => (release = () => r({ ...DETAILS }))))
    form.link = 'https://amzn.eu/d/ab'
    lp.onLinkInput()
    form.link = 'https://amzn.eu/d/abc'
    lp.onLinkInput()
    await vi.advanceTimersByTimeAsync(599)
    expect(deps.fetchPreview).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(lp.state.status).toBe('loading')
    release()
    await flush()
    expect(deps.fetchPreview).toHaveBeenCalledTimes(1)
    expect(deps.fetchPreview).toHaveBeenCalledWith('https://amzn.eu/d/abc')
    // la foto passa dalla stessa elaborazione delle foto normali
    expect(deps.processImage).toHaveBeenCalledWith(expect.any(Blob))
    expect(form).toMatchObject({ nome: 'Sony WH-1000XM5', prezzo: '329,90', foto: PHOTO, link: DETAILS.finalUrl })
    expect(lp.state).toMatchObject({ status: 'done', siteName: 'ElettroShop', filled: ['nome', 'prezzo', 'foto'] })
  })

  it('"Incolla link": subito, senza attendere', async () => {
    const { form, lp } = setup()
    form.link = 'https://amzn.eu/d/abc'
    await lp.runNow()
    expect(deps.fetchPreview).toHaveBeenCalledTimes(1)
    expect(lp.state.status).toBe('done')
  })

  it('compila SOLO i campi vuoti: mai sovrascrivere quello che ho scritto', async () => {
    const mine = new Blob(['la mia foto'])
    const { form, lp } = setup(Object.assign(emptyForm(), { nome: 'Le cuffie per Natale', foto: mine }))
    form.link = 'https://amzn.eu/d/abc'
    await lp.runNow()
    expect(form.nome).toBe('Le cuffie per Natale')
    expect(form.foto).toBe(mine)
    expect(form.prezzo).toBe('329,90')
    expect(deps.fetchImage).not.toHaveBeenCalled() // la foto c'è già: non si scarica nemmeno
    expect(lp.state.filled).toEqual(['prezzo'])
  })

  it('tutti i campi già compilati: nessun avviso', async () => {
    const { form, lp } = setup(Object.assign(emptyForm(), { nome: 'X', prezzo: '10', foto: new Blob(['f']) }))
    form.link = 'https://shop.example/p/1'
    deps.fetchPreview.mockResolvedValueOnce({ ...DETAILS, finalUrl: 'https://shop.example/p/1' })
    await lp.runNow()
    expect(lp.state.status).toBe('idle')
    expect(form).toMatchObject({ nome: 'X', prezzo: '10' })
  })

  it('"Annulla" ripristina i campi com’erano (anche il link)', async () => {
    const { form, lp } = setup(Object.assign(emptyForm(), { note: 'regalo' }))
    form.link = 'https://amzn.eu/d/abc'
    await lp.runNow()
    lp.undo()
    expect(form).toMatchObject({ nome: '', prezzo: '', foto: null, link: 'https://amzn.eu/d/abc', note: 'regalo' })
    expect(lp.state.status).toBe('idle')
    // il link ripristinato non viene ricercato di nuovo
    lp.onLinkInput()
    await vi.advanceTimersByTimeAsync(1000)
    expect(deps.fetchPreview).toHaveBeenCalledTimes(1)
  })

  it('"Annulla" non tocca un campo che ho cambiato dopo la compilazione', async () => {
    const { form, lp } = setup()
    form.link = 'https://amzn.eu/d/abc'
    await lp.runNow()
    form.nome = 'Cuffie (le nere)'
    lp.undo()
    expect(form.nome).toBe('Cuffie (le nere)')
    expect(form.prezzo).toBe('')
  })

  it('se fallisce o il sito blocca: messaggio gentile, campi intatti, salvataggio libero', async () => {
    const { form, lp } = setup(emptyForm(), { fetchPreview: vi.fn(async () => { throw new PreviewError('http_error', 502) }) })
    form.link = 'https://sito-che-blocca.example/p'
    form.nome = 'Scritto da me'
    await lp.runNow()
    expect(lp.state).toMatchObject({ status: 'error', message: FAIL_MESSAGE })
    expect(FAIL_MESSAGE).toBe('Non sono riuscito a leggere questa pagina, compila a mano.')
    expect(form.nome).toBe('Scritto da me')
  })

  it('sito con protezione anti-bot (es. Cloudflare): lo dice, campi intatti', async () => {
    const { form, lp } = setup(emptyForm(), { fetchPreview: vi.fn(async () => { throw new PreviewError('blocked_by_site', 502) }) })
    form.link = 'https://www.ilcovodelnerd.com/shop/manga-comics/daredevil/'
    form.nome = 'Daredevil'
    await lp.runNow()
    expect(lp.state).toMatchObject({
      status: 'error',
      message: 'Questo sito non lascia leggere le sue pagine in automatico: compila a mano.',
    })
    expect(form.nome).toBe('Daredevil')
  })

  it('la foto non si scarica: si compila il resto', async () => {
    const { form, lp } = setup(emptyForm(), { fetchImage: vi.fn(async () => { throw new PreviewError('too_large') }) })
    form.link = 'https://amzn.eu/d/abc'
    await lp.runNow()
    expect(form).toMatchObject({ nome: 'Sony WH-1000XM5', prezzo: '329,90', foto: null })
    expect(lp.state.filled).toEqual(['nome', 'prezzo'])
  })

  it('prezzo in un’altra valuta: non lo compila (sarebbe sbagliato in euro)', async () => {
    const { form, lp } = setup()
    deps.fetchPreview.mockResolvedValueOnce({ ...DETAILS, price: 399, currency: 'USD' })
    form.link = 'https://store.example/p'
    await lp.runNow()
    expect(form.prezzo).toBe('')
    expect(form.nome).toBe('Sony WH-1000XM5')
  })

  it('offline: nessuna chiamata e nessun errore', async () => {
    const { form, lp } = setup()
    online = false
    form.link = 'https://amzn.eu/d/abc'
    lp.onLinkInput()
    await vi.advanceTimersByTimeAsync(1000)
    await lp.runNow()
    expect(deps.fetchPreview).not.toHaveBeenCalled()
    expect(lp.state.status).toBe('idle')
  })

  it('testo che non è un link: nessuna chiamata', async () => {
    const { form, lp } = setup()
    form.link = 'cuffie belle'
    lp.onLinkInput()
    await vi.advanceTimersByTimeAsync(1000)
    expect(deps.fetchPreview).not.toHaveBeenCalled()
  })

  it('la risposta di un link vecchio non compila nulla', async () => {
    let resolveFirst
    const { form, lp } = setup(emptyForm(), {
      fetchPreview: vi
        .fn()
        .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
        .mockResolvedValueOnce({ ...DETAILS, title: 'Secondo', finalUrl: 'https://b.example/2' }),
    })
    form.link = 'https://a.example/1'
    const first = lp.runNow()
    form.link = 'https://b.example/2'
    await lp.runNow()
    resolveFirst({ ...DETAILS, title: 'Primo' })
    await first
    expect(form.nome).toBe('Secondo')
  })

  it('chiudendo il form, le risposte in arrivo non lo toccano', async () => {
    let resolve
    const { form, lp } = setup(emptyForm(), { fetchPreview: vi.fn(() => new Promise((r) => (resolve = r))) })
    form.link = 'https://a.example/1'
    const pending = lp.runNow()
    lp.cancel()
    resolve({ ...DETAILS })
    await pending
    expect(form.nome).toBe('')
  })
})

describe('desiderio esistente: "Aggiorna dai dettagli del link"', () => {
  const existing = () =>
    Object.assign(emptyForm(), { nome: 'Cuffie', prezzo: '300', foto: new Blob(['vecchia']), link: 'https://www.elettroshop.it/p/xm5' })

  it('chiede conferma elencando cosa cambia, poi sovrascrive', async () => {
    const { form, lp } = setup(existing())
    const confirm = vi.fn(async () => true)
    await lp.refreshFromLink(confirm)
    expect(confirm).toHaveBeenCalledWith(['nome', 'prezzo', 'foto'], 'ElettroShop')
    expect(form).toMatchObject({ nome: 'Sony WH-1000XM5', prezzo: '329,90', foto: PHOTO })
    expect(lp.state.status).toBe('done')
    lp.undo()
    expect(form).toMatchObject({ nome: 'Cuffie', prezzo: '300' })
  })

  it('senza conferma non cambia nulla', async () => {
    const before = existing()
    const { form, lp } = setup(existing())
    await lp.refreshFromLink(async () => false)
    expect(form.nome).toBe(before.nome)
    expect(form.prezzo).toBe(before.prezzo)
    expect(lp.state.status).toBe('idle')
  })

  it('in modifica non parte da solo', async () => {
    // la vista chiama onLinkInput solo per i nuovi desideri; qui si verifica che senza chiamate non succeda nulla
    const { lp } = setup(existing())
    await vi.advanceTimersByTimeAsync(2000)
    expect(deps.fetchPreview).not.toHaveBeenCalled()
    expect(lp.state.status).toBe('idle')
  })
})

describe('client della funzione', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('manda il token di Supabase e l’URL', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify(DETAILS), { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    expect(await fetchLinkPreview('https://amzn.eu/d/abc')).toEqual(DETAILS)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/link-preview')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer tok-123')
    expect(JSON.parse(init.body)).toEqual({ url: 'https://amzn.eu/d/abc' })
  })

  it('immagine dal proxy; errori con il codice della funzione', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['x'], { type: 'image/jpeg' }), { status: 200, headers: { 'Content-Type': 'image/jpeg' } })))
    expect((await fetchPreviewImage('https://cdn.example/x.jpg')).type).toBe('image/jpeg')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429 })))
    await expect(fetchLinkPreview('https://x.example')).rejects.toMatchObject({ code: 'rate_limited', status: 429 })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Load failed') }))
    await expect(fetchLinkPreview('https://x.example')).rejects.toMatchObject({ code: 'network' })
  })
})
