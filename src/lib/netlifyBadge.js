// Badge "Powered by Netlify" (piano gratuito): Netlify lo aggiunge alla pagina dopo
// il caricamento, fisso in basso a destra. NON va nascosto né modificato: qui lo si
// osserva soltanto, se ne misura l'ingombro reale e si imposta la variabile CSS
// --badge-offset (0px quando non c'è). main.css la usa in --safe-bottom, così tab bar,
// pulsante +, fogli in basso e fondo delle pagine restano interamente sopra il badge.
//
// Com'è fatto il badge vero (script /.netlify/scripts/hud, dicembre 2026):
// - un <iframe id="nl-badge-frame" title="Powered by Netlify" srcdoc="…"> aggiunto a
//   <body> (id "nl-hud-frame" nella versione che vede il proprietario del sito),
//   con position:fixed; bottom:0; right:0;
// - l'iframe è un riquadro trasparente più grande del badge: la parte visibile la
//   decide il suo clip-path, path("M l t H r V b H l Z …"), un rettangolo per ogni
//   elemento (in fondo la barra del badge; sopra, solo se aperto, il fumetto);
// - finché non è pronto il clip-path è path("M0 0Z"): invisibile;
// - Netlify lo ridimensiona cambiando lo stile; se lo si chiude, l'iframe viene rimosso.

export const BADGE_MARGIN = 8 // spazio tra il badge e ciò che sta sopra
const MAX_OFFSET = 160 // oltre è sicuramente una misura sbagliata

// Elementi riconoscibili del badge: prima quelli del badge attuale, poi altri
// indizi generici (id, classi, link o immagini di Netlify) per versioni future
const SELECTOR = [
  '#nl-badge-frame',
  '#nl-hud-frame',
  'iframe[title*="netlify" i]',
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
 * Rettangoli visibili di un clip-path "path(...)" fatto di rettangoli (come quello del
 * badge): [{ left, top, right, bottom }] nelle coordinate dell'elemento.
 * undefined se non c'è clip-path (è visibile tutto l'elemento);
 * [] se il percorso non contiene rettangoli (es. path("M0 0Z"): niente di visibile).
 */
export function clipPathBoxes(clipPath) {
  if (!clipPath || clipPath === 'none' || !/path\(/i.test(clipPath)) return undefined
  const num = '(-?\\d+(?:\\.\\d+)?)'
  const re = new RegExp(`M\\s*${num}[\\s,]+${num}\\s*H\\s*${num}\\s*V\\s*${num}`, 'gi')
  return [...clipPath.matchAll(re)].map(([, l, t, r, b]) => ({
    left: Number(l),
    top: Number(t),
    right: Number(r),
    bottom: Number(b),
  }))
}

/**
 * La parte del badge che conta: il rettangolo visibile più in basso (la barra).
 * Il fumetto che si apre sopra quando lo si tocca è temporaneo e non sposta l'app.
 * null se non si vede niente.
 */
export function visibleBadgeRect(el, win = window) {
  const rect = el.getBoundingClientRect()
  const clip = el.style?.clipPath || el.style?.getPropertyValue?.('clip-path') || win.getComputedStyle(el).clipPath
  const boxes = clipPathBoxes(clip)
  if (boxes === undefined) return rect
  const visible = boxes.filter((b) => b.right > b.left && b.bottom > b.top)
  if (!visible.length) return null
  const low = visible.reduce((a, b) => (b.bottom > a.bottom ? b : a))
  return {
    top: rect.top + low.top,
    bottom: rect.top + low.bottom,
    left: rect.left + low.left,
    right: rect.left + low.right,
    width: low.right - low.left,
    height: low.bottom - low.top,
  }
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
    const px = badge?.isConnected ? badgeOffset(visibleBadgeRect(badge, win), win.innerHeight) : 0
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
