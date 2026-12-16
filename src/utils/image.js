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
