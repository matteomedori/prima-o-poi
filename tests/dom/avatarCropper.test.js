// Editor di ritaglio: i gesti (trascinamento, pinch, slider, rotellina) spostano e
// ingrandiscono la foto, e "Usa foto" esporta proprio l'area dentro il cerchio.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { cropRect, minScale, MAX_ZOOM } from '@/utils/crop'

const exported = []
vi.mock('@/utils/image', () => ({
  // in happy-dom non c'è il canvas: si registra l'area che verrebbe esportata
  renderAvatar: vi.fn(async (source, rect) => {
    exported.push(rect)
    return { blob: new Blob(['avatar'], { type: 'image/jpeg' }), thumb: 'data:image/jpeg;base64,AA' }
  }),
}))

const { default: AvatarCropper } = await import('@/components/AvatarCropper.vue')

const IMG_W = 2000
const IMG_H = 1000
// area di lavoro 348×500 → cerchio di 300 px (lato corto − 48), centro in (174, 250)
const STAGE = { left: 0, top: 0, width: 348, height: 500, right: 348, bottom: 500 }
const CIRCLE = 300
const CX = 174
const CY = 250

let app, host, events

function pointer(type, id, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(e, { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', button: 0 })
  return e
}

const $ = (sel) => document.querySelector(sel)
const fire = async (el, event) => {
  el.dispatchEvent(event)
  await nextTick() // Vue aggiorna il DOM in modo asincrono
}
const stage = () => $('.stage')
const exportedRect = () => exported.at(-1)
const expectRect = (rect, state) => {
  const want = cropRect(state, IMG_W, IMG_H, CIRCLE)
  expect(rect.side).toBeCloseTo(want.side, 6)
  expect(rect.sx).toBeCloseTo(want.sx, 6)
  expect(rect.sy).toBeCloseTo(want.sy, 6)
}

async function usePhoto() {
  const btn = [...document.querySelectorAll('.crop-btn')].find((b) => b.textContent.includes('Usa foto'))
  btn.click()
  await vi.waitFor(() => expect(events.done).toHaveLength(1))
  return events.done[0]
}

async function mount(initialCrop = null) {
  events = { done: [], cancel: 0 }
  host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp(AvatarCropper, {
    source: new Blob(['foto'], { type: 'image/jpeg' }),
    initialCrop,
    onDone: (payload) => events.done.push(payload),
    onCancel: () => events.cancel++,
  })
  app.mount(host)
  await nextTick()
  stage().getBoundingClientRect = () => STAGE
  // la foto (già ridotta) si carica
  const img = $('.photo')
  Object.defineProperty(img, 'naturalWidth', { value: IMG_W })
  Object.defineProperty(img, 'naturalHeight', { value: IMG_H })
  img.dispatchEvent(new Event('load'))
  await nextTick()
}

beforeEach(() => {
  exported.length = 0
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  }
  URL.createObjectURL = () => 'blob:foto'
  URL.revokeObjectURL = () => {}
})
afterEach(() => {
  app?.unmount()
  host?.remove()
  document.body.innerHTML = ''
})

describe('editor di ritaglio', () => {
  it('si apre con la foto al minimo zoom, centrata, dentro un cerchio di guida', async () => {
    await mount()
    const mask = $('.mask')
    expect(mask.style.width).toBe(`${CIRCLE}px`)
    expect($('.photo').style.transform).toBe('translate(0px, 0px) scale(0.3)')
    expect(Number($('.zoom-slider').value)).toBe(1)
    const { crop } = await usePhoto()
    expectRect(exportedRect(), { scale: 0.3, x: 0, y: 0 }) // quadrato centrale
    expect(crop).toEqual({ zoom: 1, cx: 0.5, cy: 0.5 })
  })

  it('un dito sposta la foto, ma mai oltre il bordo', async () => {
    await mount()
    await fire(stage(), pointer('pointerdown', 1, CX, CY))
    await fire(stage(), pointer('pointermove', 1, CX + 100, CY + 80))
    expect($('.photo').style.transform).toBe('translate(100px, 0px) scale(0.3)') // in verticale non c'è margine
    await fire(stage(), pointer('pointermove', 1, CX + 900, CY))
    expect($('.photo').style.transform).toBe('translate(150px, 0px) scale(0.3)') // limite: (600 − 300) / 2
    await fire(stage(), pointer('pointerup', 1, CX + 900, CY))
    await usePhoto()
    expectRect(exportedRect(), { scale: 0.3, x: 150, y: 0 })
    expect(exportedRect().sx).toBe(0) // bordo sinistro della foto
  })

  it('due dita zoomano attorno al punto tra le dita e spostano insieme', async () => {
    await mount()
    await fire(stage(), pointer('pointerdown', 1, CX - 50, CY))
    await fire(stage(), pointer('pointerdown', 2, CX + 50, CY))
    // le dita si allontanano (distanza ×2) e il punto medio va 50 px a destra
    await fire(stage(), pointer('pointermove', 2, CX + 150, CY))
    // zoom ×2 al centro (x resta 0), poi +50 di spostamento
    expect($('.photo').style.transform).toBe('translate(50px, 0px) scale(0.6)')
    expect(Number($('.zoom-slider').value)).toBeCloseTo(2)
    await fire(stage(), pointer('pointerup', 2, CX + 150, CY))
    // il dito rimasto continua a spostare da dove si trova
    await fire(stage(), pointer('pointermove', 1, CX - 50, CY - 40))
    expect($('.photo').style.transform).toBe('translate(50px, -40px) scale(0.6)')
    await fire(stage(), pointer('pointerup', 1, CX - 50, CY - 40))
    await usePhoto()
    expectRect(exportedRect(), { scale: 0.6, x: 50, y: -40 })
  })

  it('le dita che si avvicinano non riducono la foto sotto il cerchio', async () => {
    await mount()
    await fire(stage(), pointer('pointerdown', 1, CX - 100, CY))
    await fire(stage(), pointer('pointerdown', 2, CX + 100, CY))
    await fire(stage(), pointer('pointermove', 2, CX - 90, CY))
    expect($('.photo').style.transform).toContain('scale(0.3)')
  })

  it('slider e pulsanti + e −: zoom dal minimo al massimo', async () => {
    await mount()
    const slider = $('.zoom-slider')
    expect(Number(slider.max)).toBe(MAX_ZOOM)
    slider.value = '3'
    await fire(slider, new Event('input'))
    expect(Number(/scale\(([\d.]+)\)/.exec($('.photo').style.transform)[1])).toBeCloseTo(0.9, 9)
    slider.value = '99'
    await fire(slider, new Event('input'))
    expect($('.photo').style.transform).toContain(`scale(${minScale(IMG_W, IMG_H, CIRCLE) * MAX_ZOOM})`)
    $('[aria-label="Riduci"]').click()
    await nextTick()
    expect(Number($('.zoom-slider').value)).toBeLessThan(MAX_ZOOM)
  })

  it('rotellina del mouse: zoom attorno al puntatore', async () => {
    await mount()
    const wheel = Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), {
      deltaY: -200,
      clientX: CX + 100,
      clientY: CY,
      ctrlKey: false,
    })
    await fire(stage(), wheel)
    expect(wheel.defaultPrevented).toBe(true) // la pagina non scorre
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec($('.photo').style.transform)
    const [x, , s] = m.slice(1).map(Number)
    expect(s).toBeGreaterThan(0.3)
    // il punto sotto il puntatore resta fermo: (100 − x) / s = (100 − 0) / 0.3
    expect((100 - x) / s).toBeCloseTo(100 / 0.3, 4)
  })

  it('"Modifica ritaglio" riapre con il ritaglio salvato', async () => {
    await mount({ zoom: 2, cx: 0.3, cy: 0.6 })
    const { crop } = await usePhoto()
    const rect = exportedRect()
    expect(rect.side).toBeCloseTo(500)
    expect((rect.sx + rect.side / 2) / IMG_W).toBeCloseTo(0.3)
    expect((rect.sy + rect.side / 2) / IMG_H).toBeCloseTo(0.6)
    expect(crop.zoom).toBeCloseTo(2)
  })

  it('Annulla ed Esc chiudono senza esportare', async () => {
    await mount()
    ;[...document.querySelectorAll('.crop-btn')].find((b) => b.textContent.includes('Annulla')).click()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(events.cancel).toBe(2)
    expect(exported).toHaveLength(0)
  })
})
