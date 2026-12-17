// Badge "Powered by Netlify": l'app gli lascia spazio in basso senza toccarlo.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { findNetlifyBadge, badgeOffset, watchNetlifyBadge, clipPathBoxes, BADGE_MARGIN } from '@/lib/netlifyBadge'

const VIEWPORT = 800
const offsetVar = () => document.documentElement.style.getPropertyValue('--badge-offset')
const nextFrame = () => new Promise((r) => setTimeout(r, 40))

/** Un badge come lo aggiunge Netlify: fisso in basso a destra, fuori dall'app. */
function addBadge({ height = 40, bottom = 16, attrs = { id: 'netlify-badge' }, text = 'Powered by Netlify' } = {}) {
  const el = document.createElement('div')
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.style.position = 'fixed'
  el.style.right = '16px'
  el.style.bottom = `${bottom}px`
  el.textContent = text
  // happy-dom non calcola il layout: si simula la misura reale
  el.getBoundingClientRect = () => ({
    top: VIEWPORT - bottom - height,
    bottom: VIEWPORT - bottom,
    left: 200,
    right: 360,
    width: 160,
    height,
  })
  document.body.appendChild(el)
  return el
}

let stop
beforeEach(() => {
  document.body.innerHTML = '<div id="app"><nav class="tabbar">Lista</nav></div>'
  document.documentElement.style.removeProperty('--badge-offset')
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: VIEWPORT })
})
afterEach(() => stop?.())

describe('badgeOffset', () => {
  it('spazio = dal bordo alto del badge al fondo della finestra + margine', () => {
    expect(badgeOffset({ top: 744, bottom: 784, width: 160, height: 40 }, VIEWPORT)).toBe(56 + BADGE_MARGIN)
  })

  it('0 se il badge è nascosto, fuori schermo o in alto', () => {
    expect(badgeOffset({ top: 0, bottom: 0, width: 0, height: 0 }, VIEWPORT)).toBe(0)
    expect(badgeOffset({ top: 900, bottom: 940, width: 160, height: 40 }, VIEWPORT)).toBe(0)
    expect(badgeOffset({ top: 10, bottom: 50, width: 160, height: 40 }, VIEWPORT)).toBe(0)
    expect(badgeOffset(null, VIEWPORT)).toBe(0)
  })
})

describe('findNetlifyBadge', () => {
  it('trova il contenitore fisso del badge, anche se il riferimento a Netlify è all’interno', () => {
    const wrapper = addBadge({ attrs: {}, text: '' })
    const link = document.createElement('a')
    link.href = 'https://www.netlify.com'
    link.textContent = 'Powered by Netlify'
    wrapper.appendChild(link)
    expect(findNetlifyBadge(document, window)).toBe(wrapper)
  })

  it('ignora gli elementi dell’app e quelli non fissi', () => {
    document.getElementById('app').insertAdjacentHTML('beforeend', '<a href="https://www.netlify.com" style="position:fixed">x</a>')
    document.body.insertAdjacentHTML('beforeend', '<p class="netlify-note">non fisso</p>')
    expect(findNetlifyBadge(document, window)).toBeNull()
  })
})

describe('watchNetlifyBadge', () => {
  it('0 senza badge; quando Netlify lo aggiunge dopo il caricamento, misura e imposta lo spazio', async () => {
    const seen = []
    stop = watchNetlifyBadge({ onChange: (px) => seen.push(px) })
    await nextFrame()
    expect(offsetVar()).toBe('0px')

    const badge = addBadge({ height: 40, bottom: 16 })
    await nextFrame()
    expect(offsetVar()).toBe(`${40 + 16 + BADGE_MARGIN}px`)
    expect(seen).toEqual([0, 64])
    // il badge non viene toccato
    expect(badge.getAttribute('style')).toBe('position: fixed; right: 16px; bottom: 16px;')
    expect(badge.hidden).toBe(false)
  })

  it('se il badge sparisce l’app torna normale', async () => {
    const badge = addBadge()
    stop = watchNetlifyBadge()
    await nextFrame()
    expect(offsetVar()).not.toBe('0px')
    badge.remove()
    await nextFrame()
    expect(offsetVar()).toBe('0px')
  })

  it('le modifiche dentro l’app non fanno ricalcolare nulla', async () => {
    let checks = 0
    const original = document.querySelectorAll.bind(document)
    document.querySelectorAll = (...args) => (checks++, original(...args))
    stop = watchNetlifyBadge()
    await nextFrame()
    const before = checks
    document.querySelector('.tabbar').className = 'tabbar active'
    document.getElementById('app').appendChild(document.createElement('div'))
    await nextFrame()
    expect(checks).toBe(before)
    document.querySelectorAll = original
  })
})

/* ---------- Il badge vero (script /.netlify/scripts/hud) ---------- */

// Copia della logica dello script di Netlify: iframe trasparente e clip-path a rettangoli
const HUD_BASE =
  'position:fixed;bottom:0;right:0;border:0;margin:0;padding:0;background:transparent;color-scheme:dark;z-index:2147483645;'
const CLOSED = 'path("M0 0Z")'
const BLEED = 5
const PAD = { t: 8, b: 18, l: 8 }

function clipFor(boxes, w, h) {
  return (
    'path("' +
    boxes
      .map((o) => {
        const l = Math.max(0, o.x - BLEED)
        const r = Math.min(w, o.x + o.w + BLEED)
        const t = Math.max(0, o.y - BLEED)
        const b = Math.min(h, o.y + o.h + BLEED)
        return `M${l} ${t}H${r}V${b}H${l}Z`
      })
      .join('') +
    '")'
  )
}

/** Inserisce l'iframe come fa lo script: invisibile finché non è pronto. */
function mountHud(id = 'nl-badge-frame') {
  const frame = document.createElement('iframe')
  frame.id = id
  frame.setAttribute('title', id === 'nl-badge-frame' ? 'Powered by Netlify' : 'Netlify')
  frame.style.cssText = HUD_BASE + 'width:216px;height:92px;clip-path:' + CLOSED
  frame.srcdoc = '<html><body>…</body></html>'
  // layout simulato dallo stile: ancorato in basso a destra
  frame.getBoundingClientRect = () => {
    const w = parseFloat(frame.style.width)
    const h = parseFloat(frame.style.height)
    return { top: VIEWPORT - h, bottom: VIEWPORT, left: 400 - w, right: 400, width: w, height: h }
  }
  document.body.appendChild(frame)
  return frame
}

/** Il messaggio "resize" dal badge: elementi impilati, la barra in fondo. */
function resizeHud(frame, items) {
  let y = PAD.t
  const boxes = items.map(({ w, h }) => {
    const box = { x: PAD.l, y, w, h }
    y += h + 10
    return box
  })
  const width = Math.max(...items.map((i) => i.w)) + PAD.l + 18
  const height = y - 10 + PAD.b
  frame.style.width = width + 'px'
  frame.style.height = height + 'px'
  frame.style.clipPath = clipFor(boxes, width, height)
  frame.dataset.nlReady = '1'
}

const BAR = { w: 190, h: 52 } // barra "Powered by Netlify"
// la barra visibile parte da BLEED px sopra il suo bordo e finisce PAD.b px sopra il fondo
const BAR_OFFSET = BAR.h + PAD.b + BLEED + BADGE_MARGIN

describe('il badge reale di Netlify', () => {
  it('viene riconosciuto: iframe #nl-badge-frame (e #nl-hud-frame per il proprietario)', () => {
    const frame = mountHud()
    expect(findNetlifyBadge(document, window)).toBe(frame)
    frame.remove()
    const owner = mountHud('nl-hud-frame')
    expect(findNetlifyBadge(document, window)).toBe(owner)
  })

  it('finché il clip-path è chiuso è invisibile: nessuno spazio', async () => {
    mountHud()
    stop = watchNetlifyBadge()
    await nextFrame()
    expect(offsetVar()).toBe('0px')
  })

  it('quando appare, lo spazio è quello della barra visibile, non dell’intero iframe', async () => {
    const frame = mountHud()
    stop = watchNetlifyBadge()
    await nextFrame()
    resizeHud(frame, [BAR])
    await nextFrame()
    expect(offsetVar()).toBe(`${BAR_OFFSET}px`) // 83px
    // il badge non viene toccato
    expect(frame.style.clipPath).toMatch(/^path\("M3 3H/)
    expect(frame.style.display).toBe('')
    expect(frame.style.visibility).toBe('')
  })

  it('il fumetto che si apre sopra il badge non sposta l’app', async () => {
    const frame = mountHud()
    stop = watchNetlifyBadge()
    resizeHud(frame, [BAR])
    await nextFrame()
    resizeHud(frame, [{ w: 300, h: 180 }, BAR]) // fumetto + barra
    await nextFrame()
    expect(offsetVar()).toBe(`${BAR_OFFSET}px`)
  })

  it('versione ridotta: lo spazio si adatta; chiuso (iframe rimosso): torna 0', async () => {
    const frame = mountHud()
    stop = watchNetlifyBadge()
    resizeHud(frame, [BAR])
    await nextFrame()
    resizeHud(frame, [{ w: 90, h: 40 }])
    await nextFrame()
    expect(offsetVar()).toBe(`${40 + PAD.b + BLEED + BADGE_MARGIN}px`)
    frame.remove()
    await nextFrame()
    expect(offsetVar()).toBe('0px')
  })
})

describe('clipPathBoxes', () => {
  it('legge i rettangoli del percorso', () => {
    expect(clipPathBoxes('path("M3 3H203V65H3Z")')).toEqual([{ left: 3, top: 3, right: 203, bottom: 65 }])
    expect(clipPathBoxes('path("M0 0Z")')).toEqual([])
    expect(clipPathBoxes('none')).toBeUndefined()
    expect(clipPathBoxes('')).toBeUndefined()
  })
})
