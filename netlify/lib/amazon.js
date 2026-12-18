// Estrattore specifico per le pagine prodotto Amazon.
//
// Le pagine Amazon non hanno JSON-LD né Open Graph completi: nome, foto e
// prezzo stanno in elementi con id noti. Selettori verificati su una pagina
// reale di amazon.it (dicembre 2026, User-Agent desktop):
//   - nome: <span id="productTitle">
//   - foto: <img id="landingImage" data-old-hires="…_SL1500_.jpg" data-a-dynamic-image="{url:[w,h],…}" src="…">
//   - prezzo: dentro #corePrice_feature_div il primo .a-price con .a-offscreen ("247,46€");
//     in #corePriceDisplay_desktop_feature_div il .a-offscreen del prezzo da pagare può
//     essere VUOTO e subito dopo c'è il prezzo di listino barrato (.a-text-price):
//     i barrati si saltano e, se serve, il prezzo si ricompone da .a-price-whole/.a-price-fraction.
// Con lo User-Agent di un iPhone Amazon manda una pagina diversa, senza
// #productTitle né #landingImage: per Amazon la funzione usa un User-Agent desktop.
import { decodeEntities, parseAttrs, parsePriceText, currencyFromText } from './extract.js'

/** amazon.it, amazon.com…, e i link brevi amzn.eu, amzn.to, a.co */
export const isAmazonHost = (host) =>
  /(^|\.)(amazon\.[a-z]{2,3}(\.[a-z]{2})?|amzn\.(eu|to|com|asia)|a\.co)$/i.test(String(host ?? ''))

const text = (html) => decodeEntities(String(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

/** Pagina di verifica ("non sono un robot"): niente prodotto da leggere. */
export function isAmazonCaptcha(html) {
  return /validateCaptcha|\/errors\/validateCaptcha|captchacharacters|api-services-support@amazon/i.test(html)
}

function productTitle(html) {
  const m = html.match(/<span\b[^>]*\bid\s*=\s*["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i)
  return m ? text(m[1]) || null : null
}

/** Foto principale: data-old-hires, poi la più grande di data-a-dynamic-image, poi src. */
function productImage(html) {
  for (const id of ['landingImage', 'imgBlkFront', 'ebooksImgBlkFront', 'main-image']) {
    const tag = html.match(new RegExp(`<img\\b(?=[^>]*\\bid\\s*=\\s*["']${id}["'])[^>]*>`, 'i'))?.[0]
    if (!tag) continue
    const attrs = parseAttrs(tag)
    if (attrs['data-old-hires']?.trim()) return attrs['data-old-hires'].trim()
    try {
      const sizes = Object.entries(JSON.parse(attrs['data-a-dynamic-image'] ?? '{}'))
      const largest = sizes
        .filter(([url, dims]) => url && Array.isArray(dims))
        .sort((a, b) => b[1][0] * b[1][1] - a[1][0] * a[1][1])[0]
      if (largest) return largest[0]
    } catch {
      /* JSON non valido: si prova src */
    }
    if (attrs.src && !attrs.src.startsWith('data:')) return attrs.src
  }
  return null
}

// Contenitori del prezzo, dal più affidabile
const PRICE_BOXES = [
  'corePrice_feature_div',
  'corePriceDisplay_desktop_feature_div',
  'apex_desktop',
  'apex_offerDisplay_mobile_feature_div',
  'corePrice_desktop',
  'corePrice_mobile_feature_div',
]

/** { price, currency } del primo prezzo (non barrato) nei contenitori del prezzo. */
function productPrice(html) {
  for (const id of PRICE_BOXES) {
    const start = html.search(new RegExp(`\\bid\\s*=\\s*["']${id}["']`))
    if (start < 0) continue
    const box = html.slice(start, start + 20000)
    // solo la classe "a-price" esatta, non a-price-whole / a-price-symbol…
    const spans = [...box.matchAll(/<span\b[^>]*\bclass\s*=\s*["']((?:[^"']*\s)?a-price(?:\s[^"']*)?)["'][^>]*>/gi)]
    for (let i = 0; i < spans.length; i++) {
      const [tag, cls] = spans[i]
      // prezzo di listino barrato: non è quello da pagare
      if (/\ba-text-price\b/.test(cls) || /data-a-strike\s*=\s*["']true/i.test(tag)) continue
      const end = i + 1 < spans.length ? spans[i + 1].index : spans[i].index + 2000
      const part = box.slice(spans[i].index + tag.length, end)
      let raw = text(part.match(/class\s*=\s*["']a-offscreen["'][^>]*>([^<]*)</i)?.[1] ?? '')
      if (!raw) {
        const whole = part.match(/class\s*=\s*["']a-price-whole["'][^>]*>([\d.\s]*)/i)?.[1]?.trim()
        const fraction = part.match(/class\s*=\s*["']a-price-fraction["'][^>]*>(\d+)/i)?.[1]
        const symbol = text(part.match(/class\s*=\s*["']a-price-symbol["'][^>]*>([^<]*)</i)?.[1] ?? '')
        if (whole) raw = `${whole},${fraction ?? '00'} ${symbol}`
      }
      const price = parsePriceText(raw)
      if (price != null) return { price, currency: currencyFromText(raw) }
    }
  }
  return null
}

/**
 * Dati dalla pagina Amazon.
 * { captcha: true } se è una pagina di verifica; altrimenti { title, image, price, currency }
 * (price solo se in euro).
 */
export function extractAmazon(html) {
  const page = String(html ?? '')
  if (isAmazonCaptcha(page)) return { captcha: true, title: null, image: null, price: null, currency: null }
  const found = productPrice(page)
  const euro = found?.currency === 'EUR'
  return {
    captcha: false,
    title: productTitle(page),
    image: productImage(page),
    price: euro ? found.price : null,
    currency: euro ? 'EUR' : null,
  }
}
