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

/**
 * Immagine del profilo: ritaglio quadrato centrato, ridimensionato a `size`×`size`
 * e compresso in JPEG. Restituisce anche una miniatura (data URL JPEG, pochi KB)
 * usata nell'anteprima del link d'invito.
 */
export async function makeAvatar(file, { size = 512, quality = 0.85, thumbSize = 96 } = {}) {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const { sx, sy, side } = centerSquare(img.naturalWidth, img.naturalHeight)

    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff' // le zone trasparenti (PNG) diventerebbero nere in JPEG
    ctx.fillRect(0, 0, size, size)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size)
    const blob = await canvasToBlob(canvas, quality)

    const small = document.createElement('canvas')
    small.width = small.height = thumbSize
    const sctx = small.getContext('2d')
    sctx.imageSmoothingQuality = 'high'
    sctx.drawImage(canvas, 0, 0, thumbSize, thumbSize)
    const thumb = small.toDataURL('image/jpeg', 0.7)

    // Libera subito la memoria dei canvas (iOS ha limiti stretti)
    canvas.width = canvas.height = small.width = small.height = 0
    return { blob, thumb }
  } finally {
    URL.revokeObjectURL(url)
  }
}
