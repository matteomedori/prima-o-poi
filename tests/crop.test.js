// Editor di ritaglio dell'avatar: calcoli di posizione/zoom, area esportata, orientamento EXIF.
import { describe, it, expect } from 'vitest'
import {
  MAX_ZOOM,
  minScale,
  maxScale,
  clampState,
  zoomAt,
  panBy,
  initialState,
  cropRect,
  toSavedCrop,
  fromSavedCrop,
  fitWithin,
  readJpegInfo,
  needsManualOrientation,
  orientationTransform,
  applyTransform,
  swapsSides,
} from '@/utils/crop'

const W = 2000 // foto orizzontale
const H = 1000
const C = 300 // diametro del cerchio sullo schermo
const close = (a, b, digits = 6) => expect(a).toBeCloseTo(b, digits)

/** L'immagine copre tutto il quadrato del cerchio (nessuno spazio vuoto)? */
function coversCircle({ scale, x, y }, w = W, h = H, c = C) {
  const eps = 1e-9
  return (
    w * scale + eps >= c &&
    h * scale + eps >= c &&
    Math.abs(x) <= (w * scale - c) / 2 + eps &&
    Math.abs(y) <= (h * scale - c) / 2 + eps
  )
}

describe('zoom e limiti', () => {
  it('zoom minimo: il lato corto della foto è uguale al diametro del cerchio', () => {
    expect(minScale(W, H, C)).toBe(0.3) // 1000 px × 0.3 = 300
    expect(minScale(H, W, C)).toBe(0.3) // anche in verticale
    expect(minScale(500, 500, C)).toBe(0.6)
    expect(maxScale(W, H, C)).toBeCloseTo(0.3 * MAX_ZOOM)
  })

  it('lo zoom non scende sotto il minimo né sale oltre il massimo', () => {
    const s0 = initialState(W, H, C)
    expect(zoomAt(s0, 0.01, 0, 0, W, H, C).scale).toBe(minScale(W, H, C))
    expect(zoomAt(s0, 100, 0, 0, W, H, C).scale).toBeCloseTo(maxScale(W, H, C))
    expect(clampState({ scale: -5, x: 0, y: 0 }, W, H, C).scale).toBe(minScale(W, H, C))
  })

  it('la foto non lascia mai spazi vuoti nel cerchio, per qualsiasi spostamento e zoom', () => {
    let state = initialState(W, H, C)
    const moves = [
      [5000, 0], [-9000, 300], [0, -800], [120, 45], [-1, 1e6],
    ]
    for (const [i, [dx, dy]] of moves.entries()) {
      state = zoomAt(state, state.scale * (i % 2 ? 0.4 : 3), dx / 10, dy / 10, W, H, C)
      expect(coversCircle(state)).toBe(true)
      state = panBy(state, dx, dy, W, H, C)
      expect(coversCircle(state)).toBe(true)
    }
  })

  it('allo zoom minimo la foto orizzontale si sposta solo in orizzontale', () => {
    const s = panBy(initialState(W, H, C), 9999, 9999, W, H, C)
    expect(s.x).toBe((W * 0.3 - C) / 2) // 150
    expect(s.y).toBe(0)
  })

  it('lo zoom con le dita tiene fermo il punto tra le dita', () => {
    const s0 = { scale: 0.6, x: 40, y: -20 }
    const [fx, fy] = [60, 30] // punto (rispetto al centro del cerchio)
    const imagePoint = (s) => [(fx - s.x) / s.scale, (fy - s.y) / s.scale] // px della foto sotto il punto
    const s1 = zoomAt(s0, 0.9, fx, fy, W, H, C)
    const [a, b] = imagePoint(s0)
    const [c, d] = imagePoint(s1)
    close(a, c)
    close(b, d)
  })
})

describe('area esportata', () => {
  it('stato iniziale: il quadrato centrale più grande', () => {
    expect(cropRect(initialState(W, H, C), W, H, C)).toEqual({ sx: 500, sy: 0, side: 1000 })
    expect(cropRect(initialState(H, W, C), H, W, C)).toEqual({ sx: 0, sy: 500, side: 1000 })
  })

  it('zoom 2× al centro: un quadrato di metà lato, centrato', () => {
    const s = zoomAt(initialState(W, H, C), 0.6, 0, 0, W, H, C)
    expect(cropRect(s, W, H, C)).toEqual({ sx: 750, sy: 250, side: 500 })
  })

  it('foto spostata tutta a destra: si esporta il bordo sinistro', () => {
    const s = panBy(initialState(W, H, C), 1e6, 0, W, H, C)
    expect(cropRect(s, W, H, C)).toEqual({ sx: 0, sy: 0, side: 1000 })
    const t = panBy(initialState(W, H, C), -1e6, 0, W, H, C)
    expect(cropRect(t, W, H, C)).toEqual({ sx: 1000, sy: 0, side: 1000 })
  })

  it('spostamento e zoom insieme', () => {
    // zoom 2× e foto spostata di 60 px a sinistra e 30 in su sullo schermo
    const s = { scale: 0.6, x: -60, y: -30 }
    const r = cropRect(s, W, H, C)
    expect(r.side).toBe(500)
    close(r.sx, 1000 + 100 - 250) // centro: 1000 + 60/0.6
    close(r.sy, 500 + 50 - 250) // centro: 500 + 30/0.6
  })

  it('l’area esportata resta sempre dentro la foto', () => {
    for (let i = 0; i < 200; i++) {
      const raw = { scale: Math.random() * 3, x: (Math.random() - 0.5) * 4000, y: (Math.random() - 0.5) * 4000 }
      const r = cropRect(clampState(raw, W, H, C), W, H, C)
      expect(r.sx).toBeGreaterThanOrEqual(0)
      expect(r.sy).toBeGreaterThanOrEqual(0)
      expect(r.sx + r.side).toBeLessThanOrEqual(W + 1e-9)
      expect(r.sy + r.side).toBeLessThanOrEqual(H + 1e-9)
    }
  })

  it('il ritaglio salvato si riapre uguale anche con un cerchio di dimensioni diverse', () => {
    const s = clampState({ scale: 0.75, x: -120, y: 40 }, W, H, C)
    const saved = toSavedCrop(s, W, H, C)
    expect(saved.zoom).toBeCloseTo(2.5)
    const reopened = fromSavedCrop(saved, W, H, 200) // es. telefono più piccolo
    const a = cropRect(s, W, H, C)
    const b = cropRect(reopened, W, H, 200)
    close(a.sx, b.sx, 4)
    close(a.sy, b.sy, 4)
    close(a.side, b.side, 4)
    // senza ritaglio salvato: stato iniziale
    expect(fromSavedCrop(null, W, H, C)).toEqual(initialState(W, H, C))
  })
})

describe('foto grandi', () => {
  it('una 12 MP dell’iPhone viene ridotta a 2048 px sul lato lungo, le piccole restano uguali', () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 })
    expect(fitWithin(3024, 4032, 2048)).toEqual({ width: 1536, height: 2048 })
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 })
  })
})

/* ---------- Orientamento EXIF ---------- */

/** JPEG minimo: SOI, APP1 Exif con l'orientamento (facoltativo), SOF0 con le dimensioni, SOS. */
function fakeJpeg({ orientation, width = 4032, height = 3024, little = false }) {
  const bytes = [0xff, 0xd8]
  if (orientation) {
    const u16 = (v) => (little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff])
    const u32 = (v) => (little ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff])
    const tiff = [
      ...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8), // intestazione TIFF, IFD0 a 8
      ...u16(2), // 2 voci
      ...u16(0x010f), ...u16(2), ...u32(4), ...u32(0), // Make (ignorato)
      ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0, // Orientation
      ...u32(0),
    ]
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff] // "Exif\0\0"
    const len = payload.length + 2
    bytes.push(0xff, 0xe1, len >> 8, len & 0xff, ...payload)
  }
  bytes.push(0xff, 0xc0, 0, 17, 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, ...new Array(9).fill(0))
  bytes.push(0xff, 0xda, 0, 2)
  return new Uint8Array(bytes).buffer
}

describe('orientamento EXIF', () => {
  it('legge orientamento e dimensioni grezze, in entrambi gli ordini dei byte', () => {
    expect(readJpegInfo(fakeJpeg({ orientation: 6 }))).toEqual({ orientation: 6, width: 4032, height: 3024 })
    expect(readJpegInfo(fakeJpeg({ orientation: 3, little: true }))).toEqual({ orientation: 3, width: 4032, height: 3024 })
    expect(readJpegInfo(fakeJpeg({}))).toEqual({ orientation: 1, width: 4032, height: 3024 })
  })

  it('file non JPEG o rovinati: nessuna rotazione', () => {
    expect(readJpegInfo(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer).orientation).toBe(1) // PNG
    expect(readJpegInfo(new ArrayBuffer(0)).orientation).toBe(1)
    expect(readJpegInfo(fakeJpeg({ orientation: 6 }).slice(0, 30)).orientation).toBe(1) // troncato
  })

  it('foto verticale dell’iPhone (6): se il browser l’ha già girata non si gira di nuovo', () => {
    const base = { orientation: 6, rawW: 4032, rawH: 3024 }
    // Safari moderno: dimensioni decodificate già scambiate
    expect(needsManualOrientation({ ...base, decodedW: 3024, decodedH: 4032, browserApplies: true })).toBe(false)
    // browser vecchio: dimensioni grezze → va girata a mano
    expect(needsManualOrientation({ ...base, decodedW: 4032, decodedH: 3024, browserApplies: false })).toBe(true)
    // le dimensioni contano più del supporto dichiarato
    expect(needsManualOrientation({ ...base, decodedW: 4032, decodedH: 3024, browserApplies: true })).toBe(true)
  })

  it('orientamenti senza scambio dei lati (2-4): decide il supporto del browser', () => {
    const base = { orientation: 3, rawW: 4032, rawH: 3024, decodedW: 4032, decodedH: 3024 }
    expect(needsManualOrientation({ ...base, browserApplies: true })).toBe(false)
    expect(needsManualOrientation({ ...base, browserApplies: false })).toBe(true)
    expect(needsManualOrientation({ ...base, orientation: 1, browserApplies: false })).toBe(false)
  })

  it('le trasformazioni mettono la foto nel verso giusto, dentro il canvas', () => {
    const w = 400
    const h = 300
    const corners = [[0, 0], [w, 0], [0, h], [w, h]]
    for (let o = 1; o <= 8; o++) {
      const m = orientationTransform(o, w, h)
      const [cw, ch] = swapsSides(o) ? [h, w] : [w, h]
      const mapped = corners.map(([x, y]) => applyTransform(m, x, y).map((v) => v + 0))
      // gli angoli della foto finiscono esattamente sugli angoli del canvas
      expect(mapped.map(([x, y]) => `${x},${y}`).sort()).toEqual(
        [`0,0`, `${cw},0`, `0,${ch}`, `${cw},${ch}`].sort(),
      )
    }
    // iPhone in verticale (6): l'angolo in alto a sinistra dei pixel grezzi va in alto a destra
    expect(applyTransform(orientationTransform(6, w, h), 0, 0)).toEqual([h, 0])
    // il bordo superiore grezzo diventa il bordo destro
    expect(applyTransform(orientationTransform(6, w, h), w, 0)).toEqual([h, w])
    // 180°: alto a sinistra → basso a destra
    expect(applyTransform(orientationTransform(3, w, h), 0, 0)).toEqual([w, h])
    // 270° (8): alto a sinistra → basso a sinistra
    expect(applyTransform(orientationTransform(8, w, h), 0, 0)).toEqual([0, w])
  })
})
