// Genera le icone di "Prima o poi": clessidra bianca stilizzata su sfondo corallo.
// Uso: npm run icons
//
// La clessidra è descritta una sola volta (coordinate da 0 a 1) e viene
// rasterizzata in PNG con antialiasing (supersampling) e scritta anche in SVG.
// I PNG sono RGB senza canale alfa: iOS mette lo sfondo nero alle icone trasparenti.
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const CORAL = [0xff, 0x6b, 0x5b]
const WHITE = [0xff, 0xff, 0xff]

/* ---------- Disegno (unità 0..1, centro in 0.5) ---------- */
// Forme dipinte in ordine, l'ultima vince (come in un SVG).
const SHAPES = [
  // tappi superiore e inferiore
  { type: 'rect', x: 0.27, y: 0.215, w: 0.46, h: 0.07, r: 0.03, color: 'white' },
  { type: 'rect', x: 0.27, y: 0.715, w: 0.46, h: 0.07, r: 0.03, color: 'white' },
  // vetro: profilo esterno a "papillon" pieno...
  {
    type: 'poly',
    color: 'white',
    points: [[0.31, 0.27], [0.69, 0.27], [0.54, 0.5], [0.69, 0.73], [0.31, 0.73], [0.46, 0.5]],
  },
  // ...svuotato dall'interno (due camere separate: il collo resta pieno)
  { type: 'poly', color: 'coral', points: [[0.375, 0.31], [0.625, 0.31], [0.5, 0.468]] },
  { type: 'poly', color: 'coral', points: [[0.5, 0.532], [0.625, 0.69], [0.375, 0.69]] },
  // sabbia rimasta in alto
  { type: 'poly', color: 'white', points: [[0.44, 0.43], [0.56, 0.43], [0.5, 0.5]] },
  // filo di sabbia che scende
  { type: 'rect', x: 0.491, y: 0.52, w: 0.018, h: 0.09, r: 0.009, color: 'white' },
  // mucchietto di sabbia in basso
  { type: 'poly', color: 'white', points: [[0.375, 0.695], [0.625, 0.695], [0.5, 0.595]] },
]

/* ---------- Geometria ---------- */

function inPoly(x, y, pts) {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function inRoundRect(x, y, { x: rx, y: ry, w, h, r }) {
  if (x < rx || x > rx + w || y < ry || y > ry + h) return false
  const cx = Math.min(Math.max(x, rx + r), rx + w - r)
  const cy = Math.min(Math.max(y, ry + r), ry + h - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

// Colore (true = bianco) di un punto dell'icona, con zoom attorno al centro
function isWhite(u, v, scale) {
  const x = 0.5 + (u - 0.5) / scale
  const y = 0.5 + (v - 0.5) / scale
  let white = false
  for (const s of SHAPES) {
    const hit = s.type === 'rect' ? inRoundRect(x, y, s) : inPoly(x, y, s.points)
    if (hit) white = s.color === 'white'
  }
  return white
}

/* ---------- PNG ---------- */

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, scale) {
  const SS = 4 // 4x4 campioni per pixel = bordi morbidi
  const raw = Buffer.alloc(size * (size * 3 + 1))
  for (let py = 0; py < size; py++) {
    const row = py * (size * 3 + 1)
    raw[row] = 0
    for (let px = 0; px < size; px++) {
      let hits = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          if (isWhite((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size, scale)) hits++
        }
      }
      const t = hits / (SS * SS)
      for (let c = 0; c < 3; c++) {
        raw[row + 1 + px * 3 + c] = Math.round(CORAL[c] + (WHITE[c] - CORAL[c]) * t)
      }
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // 8 bit
  ihdr[9] = 2 // RGB, niente trasparenza
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* ---------- SVG (favicon) ---------- */

function svg(scale) {
  const f = (n) => +(n * 100).toFixed(2)
  const t = (n) => f(0.5 + (n - 0.5) * scale)
  const body = SHAPES.map((s) => {
    const fill = s.color === 'white' ? '#fff' : '#ff6b5b'
    if (s.type === 'rect') {
      return `<rect x="${t(s.x)}" y="${t(s.y)}" width="${f(s.w * scale)}" height="${f(s.h * scale)}" rx="${f(s.r * scale)}" fill="${fill}"/>`
    }
    return `<path d="M${s.points.map(([x, y]) => `${t(x)} ${t(y)}`).join('L')}Z" fill="${fill}"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#ff6b5b"/>${body}</svg>\n`
}

/* ---------- Output ---------- */

// "any" e Apple: clessidra un po' più grande. Maskable: scala 1, tutto il disegno
// resta nel cerchio sicuro (raggio 40%) che Android può ritagliare.
const outputs = [
  ['pwa-192x192.png', 192, 1.12],
  ['pwa-512x512.png', 512, 1.12],
  ['pwa-maskable-512x512.png', 512, 1],
  ['apple-touch-icon.png', 180, 1.12],
  ['favicon-32x32.png', 32, 1.3],
]

for (const [name, size, scale] of outputs) {
  writeFileSync(new URL(`../public/${name}`, import.meta.url), png(size, scale))
  console.log(`public/${name} (${size}x${size})`)
}
writeFileSync(new URL('../public/favicon.svg', import.meta.url), svg(1.3))
console.log('public/favicon.svg')
