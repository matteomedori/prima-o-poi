// Ambiente "browser" minimo per i composable dell'app, eseguiti in Node.
import 'fake-indexeddb/auto'

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
    key: (i) => [...storage.keys()][i] ?? null,
    get length() {
      return storage.size
    },
  },
})

export const network = { online: true }
Object.defineProperty(globalThis.navigator, 'onLine', {
  configurable: true,
  get: () => network.online,
})

globalThis.window = new EventTarget()
globalThis.document = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  createElement: () => ({}),
})

globalThis.FileReader = class {
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type};base64,${Buffer.from(buf).toString('base64')}`
      this.onload()
    })
  }
}

// Decodifica immagini: i byte che iniziano con "NOTIMG" non sono un'immagine valida
globalThis.createImageBitmap = async (blob) => {
  const text = await blob.text()
  if (!blob.size || text.startsWith('NOTIMG')) throw new Error('The source image could not be decoded.')
  return { close() {} }
}

globalThis.location = { origin: 'https://prima-o-poi.test' }
