// Calcoli dell'editor di ritaglio dell'avatar (senza DOM: testabili in Node).
//
// Modello: un cerchio di diametro `circle` (px sullo schermo) al centro dell'area di
// lavoro. L'immagine (`imgW`×`imgH` px reali) è disegnata con il suo centro spostato di
// (x, y) px rispetto al centro del cerchio e ingrandita di `scale` (px schermo per px
// immagine). Il quadrato che contiene il cerchio è l'area esportata.

export const MAX_ZOOM = 5 // rispetto allo zoom minimo (foto che copre appena il cerchio)

/** Zoom minimo: l'immagine copre tutto il cerchio (lato corto = diametro). */
export function minScale(imgW, imgH, circle) {
  return Math.max(circle / imgW, circle / imgH)
}

export const maxScale = (imgW, imgH, circle) => minScale(imgW, imgH, circle) * MAX_ZOOM

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/**
 * Riporta lo stato entro i limiti: zoom tra minimo e massimo, spostamento tale che
 * l'immagine copra sempre tutto il quadrato del cerchio (nessuno spazio vuoto).
 */
export function clampState({ scale, x, y }, imgW, imgH, circle) {
  const s = clamp(scale, minScale(imgW, imgH, circle), maxScale(imgW, imgH, circle))
  const maxX = Math.max(0, (imgW * s - circle) / 2)
  const maxY = Math.max(0, (imgH * s - circle) / 2)
  return { scale: s, x: clamp(x, -maxX, maxX) + 0, y: clamp(y, -maxY, maxY) + 0 }
}

/**
 * Zoom mantenendo fermo il punto (fx, fy) (relativo al centro del cerchio):
 * sotto le dita o il puntatore resta la stessa parte della foto.
 */
export function zoomAt(state, newScale, fx, fy, imgW, imgH, circle) {
  const target = clamp(newScale, minScale(imgW, imgH, circle), maxScale(imgW, imgH, circle))
  const k = target / state.scale
  return clampState({ scale: target, x: fx - (fx - state.x) * k, y: fy - (fy - state.y) * k }, imgW, imgH, circle)
}

/** Sposta di (dx, dy) px schermo, entro i limiti. */
export const panBy = (state, dx, dy, imgW, imgH, circle) =>
  clampState({ scale: state.scale, x: state.x + dx, y: state.y + dy }, imgW, imgH, circle)

/** Stato iniziale: zoom minimo, centrato. */
export const initialState = (imgW, imgH, circle) => ({ scale: minScale(imgW, imgH, circle), x: 0, y: 0 })

/**
 * Area dell'immagine (px reali) da esportare: il quadrato che contiene il cerchio.
 * { sx, sy, side }, sempre dentro l'immagine.
 */
export function cropRect({ scale, x, y }, imgW, imgH, circle) {
  const side = Math.min(circle / scale, imgW, imgH)
  const cx = imgW / 2 - x / scale
  const cy = imgH / 2 - y / scale
  return {
    sx: clamp(cx - side / 2, 0, imgW - side),
    sy: clamp(cy - side / 2, 0, imgH - side),
    side,
  }
}

/* ---------- Ritaglio salvato (indipendente dalle dimensioni dello schermo) ---------- */

/**
 * Converte lo stato in un ritaglio "normalizzato", da salvare e riaprire su schermi diversi:
 * zoom rispetto al minimo e centro dell'area in frazioni dell'immagine.
 */
export function toSavedCrop(state, imgW, imgH, circle) {
  const { sx, sy, side } = cropRect(state, imgW, imgH, circle)
  return {
    zoom: state.scale / minScale(imgW, imgH, circle),
    cx: (sx + side / 2) / imgW,
    cy: (sy + side / 2) / imgH,
  }
}

/** Il contrario di toSavedCrop, per un cerchio di diametro `circle`. */
export function fromSavedCrop(saved, imgW, imgH, circle) {
  if (!saved || !(saved.zoom > 0)) return initialState(imgW, imgH, circle)
  const scale = minScale(imgW, imgH, circle) * saved.zoom
  return clampState(
    { scale, x: (imgW / 2 - saved.cx * imgW) * scale, y: (imgH / 2 - saved.cy * imgH) * scale },
    imgW,
    imgH,
    circle,
  )
}

/* ---------- Ridimensionamento prima dell'editor ---------- */

/** Dimensioni con il lato lungo al massimo `max` px (mai ingrandite). */
export function fitWithin(w, h, max) {
  const k = Math.min(1, max / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }
}

/* ---------- Orientamento EXIF ---------- */

/**
 * Legge da un JPEG l'orientamento EXIF (1-8, 1 = normale) e le dimensioni "grezze"
 * (come sono salvati i pixel, prima di ruotarli). Valori mancanti: orientation 1, size null.
 */
export function readJpegInfo(buffer) {
  const view = new DataView(buffer)
  const info = { orientation: 1, width: null, height: null }
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return info // non è un JPEG
  let offset = 2
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break
    const marker = view.getUint8(offset + 1)
    if (marker === 0xd9 || marker === 0xda) break // fine immagine / inizio dati
    const length = view.getUint16(offset + 2)
    if (length < 2) break
    if (marker === 0xe1 && info.orientation === 1) {
      info.orientation = exifOrientation(view, offset + 4, length - 2)
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (offset + 9 <= view.byteLength) {
        info.height = view.getUint16(offset + 5)
        info.width = view.getUint16(offset + 7)
      }
    }
    offset += 2 + length
  }
  return info
}

function exifOrientation(view, start, length) {
  const end = Math.min(view.byteLength, start + length)
  if (start + 14 > end || view.getUint32(start) !== 0x45786966) return 1 // "Exif"
  const tiff = start + 6
  const little = view.getUint16(tiff) === 0x4949 // "II"
  const u16 = (o) => view.getUint16(o, little)
  const u32 = (o) => view.getUint32(o, little)
  const ifd = tiff + u32(tiff + 4)
  if (ifd + 2 > end) return 1
  const entries = u16(ifd)
  for (let i = 0; i < entries; i++) {
    const entry = ifd + 2 + i * 12
    if (entry + 12 > end) break
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8)
      return value >= 1 && value <= 8 ? value : 1
    }
  }
  return 1
}

/** Gli orientamenti 5-8 scambiano larghezza e altezza. */
export const swapsSides = (orientation) => orientation >= 5 && orientation <= 8

/**
 * Bisogna ruotare a mano? I browser recenti (Safari da iOS 13.4) applicano già l'EXIF
 * quando decodificano l'immagine: ruotarla di nuovo la storcerebbe.
 * - orientamenti 5-8: lo si capisce dalle dimensioni decodificate (scambiate o no);
 * - 2-4: non cambiano le dimensioni, si usa il supporto di "image-orientation".
 */
export function needsManualOrientation({ orientation, rawW, rawH, decodedW, decodedH, browserApplies }) {
  if (!orientation || orientation === 1) return false
  if (swapsSides(orientation) && rawW && rawH && rawW !== rawH) {
    return decodedW === rawW && decodedH === rawH // non scambiate: il browser non l'ha applicato
  }
  return !browserApplies
}

/**
 * Trasformazione (per ctx.setTransform(a, b, c, d, e, f)) che disegna i pixel grezzi
 * `w`×`h` nel verso giusto. Per 5-8 il canvas di destinazione è `h`×`w`.
 */
export function orientationTransform(orientation, w, h) {
  switch (orientation) {
    case 2: return [-1, 0, 0, 1, w, 0] // specchiata in orizzontale
    case 3: return [-1, 0, 0, -1, w, h] // ruotata di 180°
    case 4: return [1, 0, 0, -1, 0, h] // specchiata in verticale
    case 5: return [0, 1, 1, 0, 0, 0] // trasposta
    case 6: return [0, 1, -1, 0, h, 0] // ruotata di 90° (iPhone in verticale)
    case 7: return [0, -1, -1, 0, h, w] // trasversa
    case 8: return [0, -1, 1, 0, 0, w] // ruotata di 270°
    default: return [1, 0, 0, 1, 0, 0]
  }
}

/** Dove finisce il punto (px, py) dell'immagine grezza con la trasformazione [a..f]. */
export const applyTransform = ([a, b, c, d, e, f], px, py) => [a * px + c * py + e, b * px + d * py + f]
