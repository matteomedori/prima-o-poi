// URL finale "pulito": senza parametri di tracciamento (utm_*, ref, fbclid…).
// Per Amazon si tiene solo /dp/CODICE, che identifica il prodotto.

const TRACKING = [
  /^utm_/i,
  /^ref$/i,
  /^ref_$/i,
  /^ref_src$/i,
  /^referrer$/i,
  /^fbclid$/i,
  /^gclid$/i,
  /^gclsrc$/i,
  /^dclid$/i,
  /^gbraid$/i,
  /^wbraid$/i,
  /^msclkid$/i,
  /^yclid$/i,
  /^igshid$/i,
  /^mc_cid$/i,
  /^mc_eid$/i,
  /^_hsenc$/i,
  /^_hsmi$/i,
  /^_ga$/i,
  /^_gl$/i,
  /^spm$/i,
  /^scm$/i,
  /^si$/i,
  /^tag$/i,
  /^linkcode$/i,
  /^linkid$/i,
  /^ascsubtag$/i,
  /^pd_rd_/i,
  /^pf_rd_/i,
  /^content-id$/i,
  /^smid$/i,
  /^psc$/i,
  /^th$/i,
  /^aff(iliate)?_?id$/i,
  /^campaign(id)?$/i,
  /^srsltid$/i,
]

const isAmazon = (host) => /(^|\.)amazon\.[a-z.]+$/i.test(host)

export function cleanUrl(href) {
  let url
  try {
    url = new URL(href)
  } catch {
    return href
  }
  url.hash = ''
  if (isAmazon(url.hostname)) {
    const asin = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/([A-Z0-9]{10})(?:[/?]|$)/i)?.[1]
    if (asin) return `${url.origin}/dp/${asin.toUpperCase()}`
  }
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.some((re) => re.test(key))) url.searchParams.delete(key)
  }
  // "?" rimasto vuoto
  return url.search === '?' ? url.href.replace('?', '') : url.href
}
