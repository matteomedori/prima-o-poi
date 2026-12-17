// Immagine del profilo: salvata come ArrayBuffer, visibile subito anche offline,
// caricata alla sincronizzazione, mai persa se il caricamento fallisce.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { openDB } from 'idb'
import { server } from './helpers/supabaseMock.js'
import { network } from './setup.js'

vi.mock('@/lib/supabase', () => import('./helpers/supabaseMock.js'))
// In Node non c'è il canvas: il ritaglio restituisce byte riconoscibili
let nextPhoto = 'foto-1'
vi.mock('@/utils/image', async (importOriginal) => ({
  ...(await importOriginal()),
  makeAvatar: async () => ({
    blob: new Blob([nextPhoto], { type: 'image/jpeg' }),
    thumb: 'data:image/jpeg;base64,AAAA',
  }),
}))

const A = '11111111-1111-4111-8111-111111111111'
const PATH = `${A}/avatar.jpg`
const text = async (blob) => new TextDecoder().decode(await blob.arrayBuffer())
const toString = (v) => Object.prototype.toString.call(v)

/** Il record come è davvero in IndexedDB */
async function rawRecord() {
  const db = await openDB('prima-o-poi-avatar', 1)
  const rec = await db.get('avatars', A)
  db.close()
  return rec
}

let Av, sync, store

beforeAll(async () => {
  server.uid = A
  localStorage.setItem('pop:auth-user', JSON.stringify({ id: A, email: 'a@x.it' }))
  Av = (await import('@/composables/useAvatar')).useAvatar()
  sync = (await import('@/composables/useSync')).useSync()
  store = await import('@/lib/avatarStore')
  const { useWishes } = await import('@/composables/useWishes')
  await useWishes().load()
  Av.start()
})

afterAll(() => {
  network.online = true
  server.offline = false
})

describe('salvataggio sul telefono', () => {
  it('offline: la foto nuova si vede subito ed è salvata come ArrayBuffer, non come Blob', async () => {
    network.online = false
    server.offline = true
    nextPhoto = 'foto-1'
    await Av.setMyAvatar(new Blob(['originale']))
    expect(await text(Av.myAvatar.value)).toBe('foto-1')

    const rec = await rawRecord()
    expect(toString(rec.bytes)).toBe('[object ArrayBuffer]')
    expect(rec.bytes instanceof Blob).toBe(false)
    expect(new TextDecoder().decode(rec.bytes)).toBe('foto-1')
    expect(rec.dirty).toBe(true)
    expect(rec.thumb).toMatch(/^data:image\/jpeg;base64,/)
    expect(server.files.has(PATH)).toBe(false) // niente rete: non ancora caricata
  })

  it('l’archivio rifiuta un Blob al posto dei byte', async () => {
    await expect(store.writeAvatarRecord({ userId: A, bytes: new Blob(['x']) })).rejects.toThrow(/ArrayBuffer/)
  })

  it('riaprendo l’app la foto c’è ancora', async () => {
    Av.myAvatar.value = null
    await Av.loadMyAvatar(A)
    expect(await text(Av.myAvatar.value)).toBe('foto-1')
  })
})

describe('editor di ritaglio', () => {
  const crop = { zoom: 2.5, cx: 0.4, cy: 0.55 }

  it('salva ritaglio, avatar e foto di partenza, tutti come ArrayBuffer', async () => {
    await Av.saveCroppedAvatar({
      blob: new Blob(['foto-1'], { type: 'image/jpeg' }),
      thumb: 'data:image/jpeg;base64,AAAA',
      source: new Blob(['originale-ridotta'], { type: 'image/jpeg' }),
      crop,
    })
    expect(await text(Av.myAvatar.value)).toBe('foto-1')
    expect(Av.hasAvatarSource.value).toBe(true)
    const rec = await rawRecord()
    expect(toString(rec.bytes)).toBe('[object ArrayBuffer]')
    expect(toString(rec.source)).toBe('[object ArrayBuffer]')
    expect(new TextDecoder().decode(rec.source)).toBe('originale-ridotta')
    expect(rec.crop).toEqual(crop)
    expect(rec.dirty).toBe(true)
  })

  it('"Modifica ritaglio" riapre la foto di partenza con il ritaglio usato', async () => {
    const saved = await Av.getAvatarSource()
    expect(await text(saved.blob)).toBe('originale-ridotta')
    expect(saved.crop).toEqual(crop)
  })

  it('l’archivio rifiuta una foto di partenza in formato Blob', async () => {
    await expect(
      store.writeAvatarRecord({ userId: A, bytes: new ArrayBuffer(1), source: new Blob(['x']) }),
    ).rejects.toThrow(/ArrayBuffer/)
  })
})

describe('sincronizzazione', () => {
  it('tornati online viene caricata nel bucket avatars e il profilo viene aggiornato', async () => {
    network.online = true
    server.offline = false
    server.calls.length = 0
    await sync.syncNow()
    expect(sync.statusKey.value).toBe('synced')
    expect(await text(server.files.get(PATH))).toBe('foto-1')
    expect(server.calls).toContainEqual({ bucket: 'avatars', op: 'upload', path: PATH })
    const profile = server.profiles.get(A)
    expect(profile.avatar_path).toBe(PATH)
    expect(profile.avatar_thumb).toBe('data:image/jpeg;base64,AAAA')
    expect(profile.avatar_updated_at).toBeTruthy()
    const rec = await rawRecord()
    expect(rec.dirty).toBe(false)
    expect(rec.version).toBe(profile.avatar_updated_at)
    // la foto di partenza resta solo sul telefono, per "Modifica ritaglio"
    expect(toString(rec.source)).toBe('[object ArrayBuffer]')
    expect(server.calls.filter((c) => c.op === 'upload')).toEqual([{ bucket: 'avatars', op: 'upload', path: PATH }])
  })

  it('se il caricamento fallisce la foto locale resta e si riprova dopo', async () => {
    nextPhoto = 'foto-2'
    await Av.setMyAvatar(new Blob(['altra']))
    server.failUpload.set(PATH, { message: 'Bucket not found', statusCode: '404' })
    await sync.syncNow()
    expect(sync.statusKey.value).toBe('error')
    expect(sync.lastErrorDetail.value.operation).toBe('Immagine del profilo')
    expect(await text(Av.myAvatar.value)).toBe('foto-2')
    expect((await rawRecord()).dirty).toBe(true)
    expect(await text(server.files.get(PATH))).toBe('foto-1')

    server.failUpload.delete(PATH)
    await sync.syncNow()
    expect(sync.statusKey.value).toBe('synced')
    expect(await text(server.files.get(PATH))).toBe('foto-2')
  })

  it('una foto cambiata da un altro dispositivo viene scaricata', async () => {
    await Av.saveCroppedAvatar({
      blob: new Blob(['foto-3'], { type: 'image/jpeg' }),
      thumb: 'data:image/jpeg;base64,AAAA',
      source: new Blob(['orig-3'], { type: 'image/jpeg' }),
      crop: { zoom: 1, cx: 0.5, cy: 0.5 },
    })
    await sync.syncNow()
    expect(Av.hasAvatarSource.value).toBe(true)
    server.files.set(PATH, new Blob(['foto-da-ipad'], { type: 'image/jpeg' }))
    server.profiles.set(A, { ...server.profiles.get(A), avatar_updated_at: '2030-01-01T00:00:00.000Z' })
    await sync.syncNow()
    expect(await text(Av.myAvatar.value)).toBe('foto-da-ipad')
    const rec = await rawRecord()
    expect(toString(rec.bytes)).toBe('[object ArrayBuffer]')
    expect(rec.version).toBe('2030-01-01T00:00:00.000Z')
    // la foto di partenza non corrisponde più: "Modifica ritaglio" non c'è
    expect(rec.source).toBeNull()
    expect(Av.hasAvatarSource.value).toBe(false)
    expect(await Av.getAvatarSource()).toBeNull()
  })

  it('“Rimuovi foto”: sparisce subito, poi dal server', async () => {
    await Av.removeMyAvatar()
    expect(Av.myAvatar.value).toBeNull()
    await sync.syncNow()
    expect(server.profiles.get(A).avatar_path).toBeNull()
    expect(server.profiles.get(A).avatar_thumb).toBeNull()
    expect(server.files.has(PATH)).toBe(false)
    expect((await rawRecord()).dirty).toBe(false)
  })

  it('finché la migrazione 004 non è eseguita, la sincronizzazione del resto non dà errori', async () => {
    server.noAvatarColumns = true
    await sync.syncNow()
    expect(sync.statusKey.value).toBe('synced')
    server.noAvatarColumns = false
  })
})
