// Badge "Powered by Netlify" (piano gratuito): Netlify lo aggiunge alla pagina dopo
// il caricamento, fisso in basso a destra. NON va nascosto né modificato: qui lo si
// osserva soltanto, se ne misura l'ingombro reale e si imposta la variabile CSS
// --badge-offset (0px quando non c'è). main.css la somma a --safe-bottom, così tab bar,
// pulsante +, fogli in basso e fondo delle pagine restano interamente sopra il badge.

export const BADGE_MARGIN = 8 // spazio tra il badge e ciò che sta sopra
const MAX_OFFSET = 160 // oltre è sicuramente una misura sbagliata

// Elementi riconoscibili del badge (id, classi, link o immagini di Netlify)
const SELECTOR = [
  '[id*="netlify" i]',
  '[class*="netlify" i]',
  '[data-netlify-badge]',
  'a[href*="netlify.com"]',
  'iframe[src*="netlify"]',
  'img[alt*="netlify" i]',
  'img[src*="netlify"]',
].join(',')

/** Il contenitore fisso del badge, se è nella pagina; altrimenti null. */
export function findNetlifyBadge(doc = document, win = window) {
  const body = doc.body
  if (!body) return null
  const app = doc.getElementById('app')
  const outsideApp = (el) => !app || !app.contains(el)

  const candidates = [...doc.querySelectorAll(SELECTOR)].filter(outsideApp)
  // Badge senza attributi riconoscibili (es. dentro uno shadow DOM): figli diretti
  // di body, fuori dall'app, che parlano di Netlify
  for (const el of body.children) {
    if (el === app || candidates.includes(el)) continue
    const text = el.textContent || el.shadowRoot?.textContent || ''
    if (/netlify/i.test(text)) candidates.push(el)
  }

  for (const el of candidates) {
    const fixed = fixedContainer(el, doc, win)
    if (fixed) return fixed
  }
  return null
}

/** L'elemento stesso o il primo antenato con position: fixed (o sticky). */
function fixedContainer(el, doc, win) {
  for (let node = el; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
    const position = win.getComputedStyle(node).position
    if (position === 'fixed' || position === 'sticky') return node
  }
  return null
}

/**
 * Spazio da lasciare in fondo: dal bordo superiore del badge al fondo della finestra,
 * più un margine. 0 se il badge non è visibile o non sta nella metà bassa.
 */
export function badgeOffset(rect, viewportHeight, margin = BADGE_MARGIN) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0) || !(viewportHeight > 0)) return 0
  if (rect.top >= viewportHeight || rect.bottom <= 0) return 0 // fuori dallo schermo
  if (rect.top < viewportHeight / 2) return 0 // in alto: non copre la tab bar
  return Math.min(MAX_OFFSET, Math.ceil(viewportHeight - rect.top + margin))
}

/**
 * Osserva la pagina (MutationObserver: il badge arriva dopo il caricamento) e il badge
 * stesso (ResizeObserver), e tiene aggiornata --badge-offset su <html>.
 * Restituisce una funzione per smettere di osservare.
 */
export function watchNetlifyBadge({ doc = globalThis.document, win = globalThis.window, onChange } = {}) {
  if (!doc?.body || !win?.MutationObserver) return () => {}
  const root = doc.documentElement
  const raf = win.requestAnimationFrame?.bind(win) ?? ((fn) => setTimeout(fn, 16))
  let badge = null
  let resizeObserver = null
  let frame = 0
  let current = null

  const apply = () => {
    frame = 0
    const px = badge?.isConnected ? badgeOffset(badge.getBoundingClientRect(), win.innerHeight) : 0
    if (px === current) return
    current = px
    root.style.setProperty('--badge-offset', `${px}px`)
    onChange?.(px)
  }
  const schedule = () => {
    if (!frame) frame = raf(apply) || 1
  }

  const check = () => {
    const found = findNetlifyBadge(doc, win)
    if (found !== badge) {
      resizeObserver?.disconnect()
      resizeObserver = null
      badge = found
      if (badge && win.ResizeObserver) {
        resizeObserver = new win.ResizeObserver(schedule)
        resizeObserver.observe(badge)
      }
    }
    schedule()
  }

  // Le modifiche dentro l'app (continue, con Vue) non interessano: si guardano solo quelle fuori
  const app = doc.getElementById('app')
  const mutationObserver = new win.MutationObserver((records) => {
    if (records.some((r) => !app || !app.contains(r.target))) check()
  })
  mutationObserver.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'hidden'],
  })
  win.addEventListener('resize', schedule)
  win.addEventListener('orientationchange', schedule)
  win.addEventListener('load', check)
  check()

  return () => {
    mutationObserver.disconnect()
    resizeObserver?.disconnect()
    win.removeEventListener('resize', schedule)
    win.removeEventListener('orientationchange', schedule)
    win.removeEventListener('load', check)
  }
}
