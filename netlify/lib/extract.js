// Dati di un prodotto da una pagina HTML, in ordine di affidabilità:
//   1. JSON-LD schema.org Product (name, image, offers.price, offers.priceCurrency)
//   2. meta Open Graph / Twitter (og:title, og:image, product:price:amount, og:price:amount)
//   3. microdata (itemprop="price"…) e altri meta; <title> come ultima risorsa
// Niente parser DOM: espressioni regolari tolleranti, sufficienti per <head>,
// <meta> e <script type="application/ld+json">.
// Per Amazon c'è in più un estrattore specifico (amazon.js), usato solo per i
// campi che le fonti generiche non hanno trovato.
import { isAmazonHost, extractAmazon } from './amazon.js'

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', pound: '£', dollar: '$',
  ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»',
  middot: '·', bull: '•', times: '×', reg: '®', trade: '™', copy: '©', deg: '°',
  agrave: 'à', aacute: 'á', egrave: 'è', eacute: 'é', igrave: 'ì', iacute: 'í', ograve: 'ò', oacute: 'ó',
  ugrave: 'ù', uacute: 'ú', Agrave: 'À', Egrave: 'È', Eacute: 'É', Igrave: 'Ì', Ograve: 'Ò', Ugrave: 'Ù',
  ccedil: 'ç', ntilde: 'ñ', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß',
}

export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m
  })
}

const clean = (s) => decodeEntities(s).replace(/\s+/g, ' ').trim()

/** Attributi di un tag: { nome: valore } (nomi in minuscolo, valori decodificati). */
export function parseAttrs(tag) {
  const attrs = {}
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  const inner = tag.replace(/^<\s*[a-z0-9:-]+/i, '').replace(/\/?>$/, '')
  for (let m = re.exec(inner); m; m = re.exec(inner)) {
    const name = m[1].toLowerCase()
    if (!(name in attrs)) attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '')
  }
  return attrs
}

/** Tutti i tag di un tipo (es. "meta"), con attributi e posizione. */
function tags(html, name, mustContain = '') {
  const re = new RegExp(`<${name}\\b${mustContain ? `[^>]*\\b${mustContain}\\b` : ''}[^>]*>`, 'gi')
  return [...html.matchAll(re)].map((m) => ({ attrs: parseAttrs(m[0]), index: m.index, end: m.index + m[0].length }))
}

/* ---------- Prezzi ---------- */

const SYMBOLS = { '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY', CHF: 'CHF' }

/** Valuta da un testo ("29,90 €", "EUR 12") oppure null. */
export function currencyFromText(s) {
  const t = String(s ?? '')
  const code = t.match(/\b(EUR|USD|GBP|CHF|JPY)\b/i)?.[1]
  if (code) return code.toUpperCase()
  for (const [sym, cur] of Object.entries(SYMBOLS)) if (t.includes(sym)) return cur
  return null
}

/**
 * Prezzo da un testo o da un numero, anche nel formato italiano (1.234,56).
 * machine: valore "da macchina" (JSON-LD, content=""), dove un solo punto è il separatore decimale.
 */
export function parsePriceText(value, { machine = false } = {}) {
  if (value == null) return null
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? round(value) : null
  let s = String(value).replace(/[\s\u00a0\u202f']/g, '')
  const m = s.match(/\d[\d.,]*/)
  if (!m) return null
  s = m[0].replace(/[.,]+$/, '')
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    // entrambi: l'ultimo separatore è quello dei decimali
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma >= 0) {
    const parts = s.split(',')
    // "1,234" o "1,234,567": migliaia all'inglese; altrimenti virgola decimale
    s = parts.length > 2 || parts[1].length === 3 ? parts.join('') : `${parts[0]}.${parts[1]}`
  } else if (lastDot >= 0) {
    const parts = s.split('.')
    if (parts.length > 2) s = parts.join('') // 1.234.567
    else if (!machine && parts[1].length === 3) s = parts.join('') // "1.234" scritto all'italiana
  }
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? round(n) : null
}

const round = (n) => Math.round(n * 100) / 100

/* ---------- JSON-LD ---------- */

const isType = (node, type) => {
  const t = node?.['@type']
  return Array.isArray(t) ? t.some((x) => String(x).endsWith(type)) : String(t ?? '').endsWith(type)
}

function jsonLdBlocks(html) {
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi
  const out = []
  for (const m of html.matchAll(re)) {
    const text = m[1].trim().replace(/^<!\[CDATA\[|\]\]>$/g, '').replace(/^<!--|-->$/g, '')
    try {
      out.push(JSON.parse(text))
    } catch {
      // a volte ci sono a-capo nelle stringhe: secondo tentativo
      try {
        out.push(JSON.parse(text.replace(/[\r\n\t]+/g, ' ')))
      } catch {
        /* blocco non valido: si ignora */
      }
    }
  }
  return out
}

/** Primo nodo di tipo Product (cerca anche in @graph, array e oggetti annidati). */
function findProduct(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 8) return null
  if (Array.isArray(value)) {
    for (const v of value) {
      const p = findProduct(v, depth + 1)
      if (p) return p
    }
    return null
  }
  if (isType(value, 'Product')) return value
  if (isType(value, 'ProductGroup')) {
    const variant = Array.isArray(value.hasVariant) ? value.hasVariant[0] : value.hasVariant
    return { ...variant, ...value, offers: value.offers ?? variant?.offers }
  }
  for (const key of ['@graph', 'mainEntity', 'itemListElement', 'item']) {
    const p = findProduct(value[key], depth + 1)
    if (p) return p
  }
  return null
}

function firstImage(img) {
  if (!img) return null
  if (typeof img === 'string') return img
  if (Array.isArray(img)) return firstImage(img[0])
  return img.url ?? img.contentUrl ?? img['@id'] ?? null
}

function offerPrice(offers) {
  const list = Array.isArray(offers) ? offers : offers ? [offers] : []
  for (const o of list) {
    const spec = Array.isArray(o.priceSpecification) ? o.priceSpecification[0] : o.priceSpecification
    const raw = o.price ?? o.lowPrice ?? spec?.price ?? o.highPrice
    const price = parsePriceText(raw, { machine: true })
    if (price != null) {
      return { price, currency: (o.priceCurrency ?? spec?.priceCurrency ?? currencyFromText(raw) ?? null)?.toUpperCase?.() ?? null }
    }
    if (o.offers) {
      const inner = offerPrice(o.offers)
      if (inner) return inner
    }
  }
  return null
}

/* ---------- Titolo ---------- */

const normalize = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '')

/** Toglie il nome del negozio dal titolo ("Cuffie X | Negozio", "Amazon.it: Cuffie X : Elettronica"). */
export function cleanTitle(title, { siteName = '', host = '' } = {}) {
  let t = clean(title)
  if (!t) return ''
  const labels = host.replace(/^www\./, '').split('.')
  let brandLabel = labels.length >= 2 ? labels[labels.length - 2] : labels[0]
  if (['co', 'com', 'org', 'net'].includes(brandLabel) && labels.length >= 3) brandLabel = labels[labels.length - 3]
  const brand = normalize(brandLabel ?? '')
  const site = normalize(siteName)
  const isDomain = (part) => /^[\w-]+(\.[a-z]{2,})+$/i.test(part.trim()) // es. "negozio.it"
  // proprio il nome del sito (per il titolo intero e la prima parte)
  const isSite = (part) => {
    const p = normalize(part)
    return !p || (site && p === site) || (brand && p === brand) || isDomain(part)
  }
  // in coda può essere anche "Zalando Italia", "Shop online IKEA"…
  const looksLikeSite = (part) => {
    const p = normalize(part)
    if (isSite(part)) return true
    if (site && site.length >= 3 && p.includes(site)) return true
    return brand.length >= 3 && p.includes(brand)
  }

  // Amazon: "Amazon.it: Prodotto : Categoria"
  const amazon = t.match(/^amazon\.[a-z.]+\s*:\s*(.+)$/i)
  if (amazon) t = amazon[1].replace(/\s+:\s+[^:]{1,40}$/, '').trim()
  // Amazon: "Prodotto - Nero : Amazon.it: Elettronica"
  t = t.replace(/\s+:\s+amazon\.[a-z.]+(?:\s*:.*)?$/i, '').trim()

  // [parte, separatore, parte, …]: i separatori originali restano
  let parts = t.split(/(\s+(?:[|–—·•»]|-{1,2}|::)\s+)/)
  while (parts.length > 1 && looksLikeSite(parts.at(-1))) parts = parts.slice(0, -2)
  while (parts.length > 1 && isSite(parts[0])) parts = parts.slice(2)
  t = parts.join('')
  // "Prodotto - Amazon.it" con trattino senza spazi intorno al nome del sito
  t = t.replace(/\s*[|–—-]\s*amazon\.[a-z.]+$/i, '')
  return isSite(t) ? '' : t.trim()
}

/* ---------- Estrazione ---------- */

function absolute(href, base) {
  if (!href) return null
  try {
    const u = new URL(href.trim(), base)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

/** Estrae { title, image, price, currency, siteName } da una pagina. */
export function extractPreview(html, pageUrl) {
  const page = String(html ?? '')
  let base = pageUrl
  const baseHref = tags(page, 'base').find((t) => t.attrs.href)?.attrs.href
  if (baseHref) base = absolute(baseHref, pageUrl) ?? pageUrl
  const host = (() => {
    try {
      return new URL(pageUrl).hostname.replace(/^www\./, '')
    } catch {
      return ''
    }
  })()

  // meta: property / name / itemprop → content (il primo vince)
  const meta = {}
  for (const { attrs } of tags(page, 'meta')) {
    const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? '').toLowerCase()
    const value = attrs.content
    if (key && value != null && value.trim() && !(key in meta)) meta[key] = value.trim()
  }

  // 1. JSON-LD
  let product = null
  for (const block of jsonLdBlocks(page)) {
    product = findProduct(block)
    if (product) break
  }
  const ld = product
    ? {
        title: typeof product.name === 'string' ? product.name : null,
        image: firstImage(product.image),
        ...(offerPrice(product.offers) ?? {}),
      }
    : {}

  // 3. microdata: itemprop="price" / "priceCurrency" / "image" fuori dai <meta>
  const micro = {}
  for (const { attrs, end } of tags(page, '[a-z0-9]+', 'itemprop')) {
    const prop = attrs.itemprop?.toLowerCase()
    if (!prop || prop in micro) continue
    if (prop === 'price') {
      const text = attrs.content ?? page.slice(end, end + 200).split('<')[0]
      const price = parsePriceText(text, { machine: attrs.content != null })
      if (price != null) {
        micro.price = price
        micro.priceText = text
      }
    } else if (prop === 'pricecurrency') {
      micro.pricecurrency = attrs.content ?? page.slice(end, end + 20).split('<')[0].trim()
    } else if (prop === 'image') {
      micro.image = attrs.content ?? attrs.src ?? attrs.href
    } else if (prop === 'name') {
      const text = attrs.content ?? page.slice(end, end + 400).split('<')[0]
      if (clean(text)) micro.name = text
    }
  }

  const siteName = clean(meta['og:site_name'] ?? meta['application-name'] ?? '') || host

  // Titolo
  const titleTag = page.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  // Amazon: solo per ciò che le fonti generiche non danno; una pagina di verifica non si legge
  const amazon = isAmazonHost(host) ? extractAmazon(page) : null
  if (amazon?.captcha) return { title: null, image: null, price: null, currency: null, siteName }

  // #productTitle di Amazon è più preciso di <title>, che è solo l'ultima risorsa
  const structuredTitle = ld.title ?? meta['og:title'] ?? meta['twitter:title'] ?? micro.name
  const rawTitle = structuredTitle ?? amazon?.title ?? meta.title ?? titleTag ?? ''
  const title = cleanTitle(rawTitle, { siteName, host }) || null
  // Amazon senza titolo del prodotto (es. pagina d'errore "Amazon.it"): non leggibile
  if (amazon && !title) return { title: null, image: null, price: null, currency: null, siteName }

  // Immagine
  const linkImage = tags(page, 'link').find((t) => /(^|\s)image_src(\s|$)/i.test(t.attrs.rel ?? ''))?.attrs.href
  let image =
    [ld.image, meta['og:image:secure_url'], meta['og:image'], meta['og:image:url'], meta['twitter:image'], meta['twitter:image:src'], micro.image, linkImage]
      .map((src) => absolute(src, base))
      .find(Boolean) ?? null

  // Prezzo
  let price = ld.price ?? null
  let currency = ld.currency ?? null
  if (price == null) {
    for (const [p, c] of [
      ['product:price:amount', 'product:price:currency'],
      ['og:price:amount', 'og:price:currency'],
      ['product:sale_price:amount', 'product:sale_price:currency'],
    ]) {
      const value = parsePriceText(meta[p], { machine: true })
      if (value != null) {
        price = value
        currency = meta[c]?.toUpperCase() ?? currencyFromText(meta[p])
        break
      }
    }
  }
  if (price == null && micro.price != null) {
    price = micro.price
    currency = micro.pricecurrency?.toUpperCase() || currencyFromText(micro.priceText)
  }
  if (price == null && meta.price) {
    price = parsePriceText(meta.price, { machine: true })
    currency = currencyFromText(meta.price)
  }
  if (price != null && !currency) currency = meta['product:price:currency']?.toUpperCase() ?? null

  if (amazon) {
    if (!image) image = absolute(amazon.image, base)
    if (price == null && amazon.price != null) {
      price = amazon.price
      currency = amazon.currency
    }
  }

  return { title, image, price, currency: currency || null, siteName }
}

/** Testo della pagina con la codifica giusta (header, poi <meta charset>, poi UTF-8). */
export function decodeHtml(buffer, headerCharset) {
  const head = buffer.subarray(0, 4096).toString('latin1')
  const metaCharset =
    head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] ??
    head.match(/<meta[^>]+content\s*=\s*["'][^"']*charset=([\w-]+)/i)?.[1]
  for (const label of [headerCharset, metaCharset, 'utf-8']) {
    if (!label) continue
    try {
      return new TextDecoder(label.toLowerCase()).decode(buffer)
    } catch {
      /* codifica sconosciuta: si prova la prossima */
    }
  }
  return buffer.toString('utf8')
}
