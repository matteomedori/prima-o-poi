// Badge "Powered by Netlify": l'app gli lascia spazio in basso senza toccarlo.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { findNetlifyBadge, badgeOffset, watchNetlifyBadge, BADGE_MARGIN } from '@/lib/netlifyBadge'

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
