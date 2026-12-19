export const PRIORITY_LABELS = { bassa: 'Bassa', media: 'Media', alta: 'Alta' }

const priceFormatter = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' })

export function formatPrice(value) {
  return value == null ? '' : priceFormatter.format(value)
}

export function formatDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('it-IT', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

export function formatBytes(bytes) {
  if (bytes == null) return '–'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1).replace('.', ',')} MB`
}

/**
 * Converte "1.234,50", "12,9", "€ 30" o un numero in un numero >= 0.
 * Restituisce null se il valore è vuoto o non valido.
 */
export function parsePrice(value) {
  if (value == null || value === '') return null
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  let s = String(value).replace(/[€\s]/g, '')
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

/** Estrae il primo URL da un testo (es. testo condiviso da un'app). */
export function extractUrl(text) {
  const t = (text ?? '').trim()
  const m = t.match(/https?:\/\/[^\s<>"]+/i)
  return m ? m[0] : t
}

/** Restituisce un href http(s) sicuro, oppure null se il testo non è un link. */
export function toHref(link) {
  if (!link) return null
  if (/^https?:\/\//i.test(link)) return link
  if (/^[^\s/]+\.[^\s]+$/.test(link)) return `https://${link}`
  return null
}

export function hostname(href) {
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/* ---------- Giorni (date senza ora, es. la data dello scambio "2026-12-24") ---------- */

/** "2026-12-24" → Date a mezzanotte ora locale (non UTC), oppure null. */
export function parseDay(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '')
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

/** "2026-12-24" → "giovedì 24 dicembre 2026" (o senza giorno della settimana). */
export function formatDay(value, { weekday = false } = {}) {
  const d = parseDay(value)
  if (!d) return ''
  return d.toLocaleDateString('it-IT', {
    ...(weekday ? { weekday: 'long' } : {}),
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

/** Giorni da oggi alla data (0 = oggi, negativo = passata), oppure null. */
export function daysUntil(value, now = new Date()) {
  const d = parseDay(value)
  if (!d) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((d - today) / 86_400_000) // round: i giorni con il cambio dell'ora durano 23 o 25 ore
}

/** "Mancano 5 giorni", "Manca 1 giorno", "È oggi!", "Era 3 giorni fa" (vuoto senza data). */
export function countdownLabel(value, now = new Date()) {
  const n = daysUntil(value, now)
  if (n == null) return ''
  if (n > 1) return `Mancano ${n} giorni`
  if (n === 1) return 'Manca 1 giorno'
  if (n === 0) return 'È oggi!'
  return n === -1 ? 'Era ieri' : `Era ${-n} giorni fa`
}
