import { readJpegInfo, needsManualOrientation, swapsSides, orientationTransform, fitWithin } from './crop'

/**
 * Ridimensiona un'immagine (lato lungo max `maxSize` px) e la ricomprime in JPEG.
 * Safari applica già l'orientamento EXIF quando disegna l'immagine.
 */
export async function resizeImage(file, { maxSize = 1024, quality = 0.8 } = {}) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()

    const scale = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight))
    const width = Math.round(img.naturalWidth * scale)
    const height = Math.round(img.naturalHeight * scale)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff' // le zone trasparenti (PNG) diventerebbero nere in JPEG
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, width, height)

    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Compressione non riuscita'))),
        'image/jpeg',
        quality,
      ),
    )
    // Libera subito la memoria del canvas (iOS ha limiti stretti)
    canvas.width = canvas.height = 0
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function dataURLToBlob(dataUrl) {
  const res = await fetch(dataUrl)
  return res.blob()
}

/**
 * Quadrato centrato più grande che sta nell'immagine (per gli avatar).
 * Restituisce { sx, sy, side }: la zona da ritagliare.
 */
export function centerSquare(width, height) {
  const side = Math.min(width, height)
  return { sx: Math.round((width - side) / 2), sy: Math.round((height - side) / 2), side }
}

const canvasToBlob = (canvas, quality) =>
  new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Compressione non riuscita'))),
      'image/jpeg',
      quality,
    ),
  )

/* ---------- Immagine del profilo ---------- */

/** Lato lungo massimo della foto aperta nell'editor (una 12 MP dell'iPhone diventa ~2048×1536). */
export const EDITOR_MAX_SIDE = 2048

async function decodeImage(blob) {
  const url = URL.createObjectURL(blob)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
  } finally {
    // l'immagine decodificata resta utilizzabile anche dopo
    URL.revokeObjectURL(url)
  }
  return img
}

/** Il browser applica da solo l'orientamento EXIF alle immagini? (Safari da iOS 13.4) */
const browserAppliesOrientation = () =>
  typeof CSS !== 'undefined' && CSS.supports?.('image-orientation', 'from-image') === true

/**
 * Prepara la foto scelta per l'editor di ritaglio: verso giusto (EXIF) e lato lungo
 * al massimo EDITOR_MAX_SIDE px, così anche le foto da 12 MP restano leggere.
 * Restituisce { blob (JPEG), width, height }.
 */
export async function prepareAvatarSource(file, { maxSide = EDITOR_MAX_SIDE } = {}) {
  const info = readJpegInfo(await file.arrayBuffer())
  const img = await decodeImage(file)
  const decodedW = img.naturalWidth
  const decodedH = img.naturalHeight
  const manual = needsManualOrientation({
    orientation: info.orientation,
    rawW: info.width,
    rawH: info.height,
    decodedW,
    decodedH,
    browserApplies: browserAppliesOrientation(),
  })
  const swap = manual && swapsSides(info.orientation)
  const orientedW = swap ? decodedH : decodedW
  const orientedH = swap ? decodedW : decodedH
  const { width, height } = fitWithin(orientedW, orientedH, maxSide)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff' // le zone trasparenti (PNG) diventerebbero nere in JPEG
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  if (manual) {
    const k = width / orientedW
    const w = decodedW * k
    const h = decodedH * k
    ctx.setTransform(...orientationTransform(info.orientation, w, h))
    ctx.drawImage(img, 0, 0, w, h)
  } else {
    ctx.drawImage(img, 0, 0, width, height)
  }
  const blob = await canvasToBlob(canvas, 0.9)
  canvas.width = canvas.height = 0 // libera subito la memoria (iOS ha limiti stretti)
  return { blob, width, height }
}

/**
 * Esporta l'avatar: l'area { sx, sy, side } di `source` (immagine già decodificata)
 * in un quadrato `size`×`size` JPEG, più la miniatura (data URL) per l'anteprima dell'invito.
 */
export async function renderAvatar(source, { sx, sy, side }, { size = 512, quality = 0.85, thumbSize = 96 } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, size, size)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size)
  const blob = await canvasToBlob(canvas, quality)

  const small = document.createElement('canvas')
  small.width = small.height = thumbSize
  const sctx = small.getContext('2d')
  sctx.imageSmoothingQuality = 'high'
  sctx.drawImage(canvas, 0, 0, thumbSize, thumbSize)
  const thumb = small.toDataURL('image/jpeg', 0.7)

  canvas.width = canvas.height = small.width = small.height = 0
  return { blob, thumb }
}

/** Decodifica un Blob in un'immagine pronta da disegnare (per l'editor e l'esportazione). */
export const loadImage = decodeImage

/**
 * Avatar senza editor: ritaglio quadrato centrato, 512×512 JPEG, più la miniatura.
 * Restituisce { blob, thumb }.
 */
export async function makeAvatar(file, options) {
  const { blob, width, height } = await prepareAvatarSource(file)
  const img = await decodeImage(blob)
  const { sx, sy, side } = centerSquare(width, height)
  return renderAvatar(img, { sx, sy, side }, options)
}
