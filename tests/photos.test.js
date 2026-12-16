// Formati delle foto salvate in IndexedDB e lettura delle foto "rotte".
import { describe, it, expect } from 'vitest'
import { decodeStoredPhoto, photoFromBytes } from '@/lib/wishStore'

const bytes = (text) => new TextEncoder().encode(text).buffer
const read = async (blob) => new TextDecoder().decode(await blob.arrayBuffer())

// Come un Blob di IndexedDB su Safari dopo che il file interno è stato invalidato
class BrokenBlob extends Blob {
  arrayBuffer() {
    return Promise.reject(new Error('The operation couldn’t be completed. (WebKitBlobResource error 1.)'))
  }
}

describe('decodeStoredPhoto', () => {
  it('legge il formato nuovo (byte + tipo)', async () => {
    const r = await decodeStoredPhoto({ id: '1', fotoData: bytes('jpeg-nuovo'), fotoType: 'image/jpeg' })
    expect(r.broken).toBe(false)
    expect(r.legacy).toBe(false)
    expect(await read(r.foto)).toBe('jpeg-nuovo')
    expect(r.foto.type).toBe('image/jpeg')
  })

  it('converte il formato vecchio: Blob', async () => {
    const r = await decodeStoredPhoto({ id: '2', foto: new Blob(['jpeg-blob'], { type: 'image/jpeg' }) })
    expect(r).toMatchObject({ broken: false, legacy: true })
    expect(await read(r.foto)).toBe('jpeg-blob')
  })

  it('converte il formato vecchio: data URL base64', async () => {
    const dataUrl = `data:image/jpeg;base64,${Buffer.from('jpeg-base64').toString('base64')}`
    const r = await decodeStoredPhoto({ id: '3', foto: dataUrl })
    expect(r).toMatchObject({ broken: false, legacy: true })
    expect(await read(r.foto)).toBe('jpeg-base64')
  })

  it('converte il formato vecchio: ArrayBuffer e Uint8Array', async () => {
    const a = await decodeStoredPhoto({ id: '4', foto: bytes('jpeg-buffer') })
    const b = await decodeStoredPhoto({ id: '5', foto: new TextEncoder().encode('jpeg-view') })
    expect(await read(a.foto)).toBe('jpeg-buffer')
    expect(await read(b.foto)).toBe('jpeg-view')
  })

  it('segnala come "rotta" una foto illeggibile (bug dei Blob di Safari) senza lanciare errori', async () => {
    const r = await decodeStoredPhoto({ id: '6', foto: new BrokenBlob(['x']) })
    expect(r).toEqual({ foto: null, broken: true, legacy: true })
  })

  it('nessuna foto', async () => {
    expect(await decodeStoredPhoto({ id: '7', foto: null })).toEqual({ foto: null, broken: false, legacy: false })
  })
})

describe('photoFromBytes', () => {
  it('crea un Blob in memoria mostrabile (object URL)', async () => {
    const blob = photoFromBytes(bytes('immagine'), 'image/jpeg')
    expect(await read(blob)).toBe('immagine')
    const url = URL.createObjectURL(blob)
    expect(url).toMatch(/^blob:/)
    URL.revokeObjectURL(url)
  })
})
