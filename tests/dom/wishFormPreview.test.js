// Form del desiderio con l'anteprima dal link: i messaggi nella card del link,
// "Annulla", e un errore dell'anteprima che non blocca il salvataggio.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'

const addWish = vi.fn(async () => {})
const fetchLinkPreview = vi.fn()
const fetchPreviewImage = vi.fn(async () => new Blob(['img'], { type: 'image/jpeg' }))

vi.mock('@/composables/useWishes', () => ({
  PRIORITIES: ['bassa', 'media', 'alta'],
  useWishes: () => ({ loaded: ref(true), categories: ref([]), getWish: () => null, addWish, updateWish: vi.fn() }),
}))
vi.mock('@/composables/useGoBack', () => ({ useGoBack: () => vi.fn() }))
vi.mock('@/composables/useActionSheet', () => ({ useActionSheet: () => ({ confirm: vi.fn(async () => true) }) }))
vi.mock('@/lib/linkPreview', () => ({ fetchLinkPreview, fetchPreviewImage }))
vi.mock('@/utils/image', () => ({ resizeImage: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })) }))

const { default: WishFormView } = await import('@/views/WishFormView.vue')

let app, host
const $ = (sel) => host.querySelector(sel)
const text = () => host.textContent.replace(/\s+/g, ' ')
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const type = async (input, value) => {
  input.value = value
  input.dispatchEvent(new Event('input'))
  await nextTick()
}

beforeEach(async () => {
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  globalThis.URL.createObjectURL ??= () => 'blob:x'
  globalThis.URL.revokeObjectURL ??= () => {}
  host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp(WishFormView, {})
  app.mount(host)
  await nextTick()
})

afterEach(() => {
  app.unmount()
  host.remove()
})

const linkInput = () => $('input[aria-label="Link"]')
const nameInput = () => $('.name-input')
const priceInput = () => $('.price-input')

describe('anteprima nel form', () => {
  it('"Cerco i dettagli…", poi "Dettagli presi da …" e "Annulla" ripristina', async () => {
    let release
    fetchLinkPreview.mockImplementationOnce(
      () => new Promise((r) => (release = () => r({ title: 'Tazza Ikea', price: 4.99, currency: 'EUR', image: null, siteName: 'IKEA', finalUrl: 'https://www.ikea.com/it/p/tazza' }))),
    )
    await type(linkInput(), 'https://www.ikea.com/it/p/tazza?utm_source=x')
    await wait(650)
    expect(text()).toContain('Cerco i dettagli…')
    release()
    await wait(0)
    await nextTick()
    expect(nameInput().value).toBe('Tazza Ikea')
    expect(priceInput().value).toBe('4,99')
    expect(text()).toContain('Dettagli presi da IKEA')

    ;[...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Annulla' && b.classList.contains('undo')).click()
    await nextTick()
    expect(nameInput().value).toBe('')
    expect(priceInput().value).toBe('')
    expect(linkInput().value).toBe('https://www.ikea.com/it/p/tazza?utm_source=x')
  })

  it('se la pagina non si legge: messaggio gentile e si salva lo stesso', async () => {
    fetchLinkPreview.mockRejectedValueOnce(Object.assign(new Error('http_error'), { code: 'http_error' }))
    await type(linkInput(), 'https://sito-chiuso.example/p')
    await wait(650)
    await nextTick()
    expect(text()).toContain('Non sono riuscito a leggere questa pagina, compila a mano.')

    await type(nameInput(), 'Scritto a mano')
    $('form').dispatchEvent(new Event('submit', { cancelable: true }))
    await wait(0)
    expect(addWish).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Scritto a mano', link: 'https://sito-chiuso.example/p' }))
  })

  it('si può salvare anche mentre la ricerca è in corso', async () => {
    fetchLinkPreview.mockImplementationOnce(() => new Promise(() => {})) // non risponde mai
    await type(nameInput(), 'Subito')
    await type(linkInput(), 'https://lento.example/p')
    await wait(650)
    expect(text()).toContain('Cerco i dettagli…')
    $('form').dispatchEvent(new Event('submit', { cancelable: true }))
    await wait(0)
    expect(addWish).toHaveBeenCalledWith(expect.objectContaining({ nome: 'Subito' }))
  })

  it('il pulsante "Aggiorna dai dettagli del link" non c’è nei nuovi desideri', async () => {
    await type(linkInput(), 'https://shop.example/p')
    expect(text()).not.toContain('Aggiorna dai dettagli del link')
  })
})
