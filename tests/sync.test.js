// Migrazione dei desideri creati prima degli account (foto nei formati vecchi),
// sincronizzazione e visualizzazione delle foto scaricate da Storage.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { openDB } from 'idb'
import { server, serverUpsert } from './helpers/supabaseMock.js'
import { network } from './setup.js'

vi.mock('@/lib/supabase', () => import('./helpers/supabaseMock.js'))

const A = '11111111-1111-4111-8111-111111111111'
const ID = {
  blob: 'aaaaaaaa-0000-4000-8000-000000000001',
  dataUrl: 'aaaaaaaa-0000-4000-8000-000000000002',
  buffer: 'aaaaaaaa-0000-4000-8000-000000000003',
  noPhoto: 'aaaaaaaa-0000-4000-8000-000000000004',
}
const text = async (blob) => new TextDecoder().decode(await blob.arrayBuffer())
const legacy = (id, nome, foto) => ({
  id, nome, foto, link: '', prezzo: 10, categoria: 'Casa', priorita: 'media', note: '',
  stato: 'desiderato', dataAggiunta: '2026-01-01T00:00:00.000Z', dataAcquisto: null,
})
const rawDb = () => openDB('lista-desideri', 1)
const rawRecord = async (id) => (await rawDb()).get('wishes', id)
const waitFor = async (cond, ms = 2000) => {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}

let W, sync, store

beforeAll(async () => {
  server.uid = A
  localStorage.setItem('pop:auth-user', JSON.stringify({ id: A, email: 'a@x.it' }))

  // Database come lo lasciava la versione senza account, con le foto in tre formati
  const db = await openDB('lista-desideri', 1, {
    upgrade(d) {
      d.createObjectStore('wishes', { keyPath: 'id' }).createIndex('stato', 'stato')
    },
  })
  await db.put('wishes', legacy(ID.blob, 'Lampada', new Blob(['foto-blob'], { type: 'image/jpeg' })))
  await db.put('wishes', legacy(ID.dataUrl, 'Libro', `data:image/jpeg;base64,${Buffer.from('foto-dataurl').toString('base64')}`))
  await db.put('wishes', legacy(ID.buffer, 'Tazza', new TextEncoder().encode('foto-buffer').buffer))
  await db.put('wishes', legacy(ID.noPhoto, 'Senza foto', null))
  db.close()

  store = await import('@/lib/wishStore')
  W = (await import('@/composables/useWishes')).useWishes()
  sync = (await import('@/composables/useSync')).useSync()
  await W.load()
})

describe('migrazione con foto nel formato vecchio', () => {
  it('mostra i desideri e le foto prima della migrazione', async () => {
    expect(W.wishes.value).toHaveLength(4)
    expect(await text(W.getWish(ID.blob).foto)).toBe('foto-blob')
    expect(await text(W.getWish(ID.dataUrl).foto)).toBe('foto-dataurl')
    expect(await text(W.getWish(ID.buffer).foto)).toBe('foto-buffer')
  })

  it('riscrive le foto in IndexedDB come byte, non più come Blob', async () => {
    await waitFor(async () => (await rawRecord(ID.blob))?.fotoData instanceof ArrayBuffer)
    for (const id of [ID.blob, ID.dataUrl, ID.buffer]) {
      const raw = await rawRecord(id)
      expect(raw.fotoData).toBeInstanceOf(ArrayBuffer)
      expect(raw.foto).toBeUndefined()
    }
  })

  it('carica desideri e foto nell’account', async () => {
    const result = await sync.migrateLocal()
    expect(result).toMatchObject({ ok: true, count: 4 })
    for (const [id, content] of [[ID.blob, 'foto-blob'], [ID.dataUrl, 'foto-dataurl'], [ID.buffer, 'foto-buffer']]) {
      expect(server.rows.get(id).user_id).toBe(A)
      expect(server.rows.get(id).foto_path).toBe(`${A}/${id}.jpg`)
      expect(await text(server.files.get(`${A}/${id}.jpg`))).toBe(content)
    }
    expect(server.rows.get(ID.noPhoto).foto_path).toBeNull()
  })

  it('dopo la migrazione e altre sincronizzazioni le foto locali restano leggibili', async () => {
    await sync.syncNow()
    await sync.syncNow()
    await W.updateWish(ID.blob, { nome: 'Lampada da tavolo' }) // riscrive il record con la stessa foto
    await sync.syncNow()
    expect(sync.statusLabel.value).toBe('Sincronizzato')
    expect(sync.lastErrorDetail.value).toBeNull()
    for (const [id, content] of [[ID.blob, 'foto-blob'], [ID.dataUrl, 'foto-dataurl'], [ID.buffer, 'foto-buffer']]) {
      const wish = W.getWish(id)
      expect(wish.userId).toBe(A)
      expect(await text(wish.foto)).toBe(content)
      expect(new TextDecoder().decode((await rawRecord(id)).fotoData)).toBe(content)
    }
    expect(sync.localOnlyCount.value).toBe(0)
  })
})

describe('foto scaricate da Storage', () => {
  const remoteId = 'bbbbbbbb-0000-4000-8000-000000000001'

  it('scarica, salva come byte e mostra la foto di un desiderio creato altrove', async () => {
    server.files.set(`${A}/${remoteId}.jpg`, new Blob(['foto-dal-mac'], { type: 'image/jpeg' }))
    const t = new Date().toISOString()
    serverUpsert([{
      id: remoteId, user_id: A, nome: 'Dal Mac', link: '', prezzo: null,
      foto_path: `${A}/${remoteId}.jpg`, foto_updated_at: t, categoria: '', priorita: 'alta',
      note: '', stato: 'desiderato', data_aggiunta: t, data_acquisto: null, updated_at: t, deleted_at: null,
    }])
    await sync.syncNow()
    const wish = W.getWish(remoteId)
    expect(await text(wish.foto)).toBe('foto-dal-mac')
    expect(wish.fotoVersion).toBe(wish.fotoRemoteVersion)
    expect(URL.createObjectURL(wish.foto)).toMatch(/^blob:/) // come fa WishPhoto
    expect((await rawRecord(remoteId)).fotoData).toBeInstanceOf(ArrayBuffer)
  })

  it('se la copia locale è illeggibile, riscarica quella online', async () => {
    // Record salvato con una foto non decodificabile (come un Blob rotto di Safari)
    const raw = await rawRecord(ID.dataUrl)
    const db = await rawDb()
    await db.put('wishes', { ...raw, fotoData: undefined, fotoType: undefined, foto: 'illeggibile' })
    const { foto, broken } = await store.decodeStoredPhoto(await rawRecord(ID.dataUrl))
    expect(broken).toBe(true)
    expect(foto).toBeNull()
    // Al riavvio dell'app la foto mancante viene riscaricata da Storage
    vi.resetModules()
    store = await import('@/lib/wishStore')
    W = (await import('@/composables/useWishes')).useWishes()
    sync = (await import('@/composables/useSync')).useSync()
    await W.load()
    expect(W.getWish(ID.dataUrl).foto).toBeNull()
    await sync.syncNow()
    expect(await text(W.getWish(ID.dataUrl).foto)).toBe('foto-dataurl')
  })

  it('se la foto online non è valida, tiene quella locale', async () => {
    server.files.set(`${A}/${remoteId}.jpg`, new Blob(['NOTIMG'], { type: 'image/jpeg' }))
    const row = server.rows.get(remoteId)
    const t = new Date(Date.now() + 1000).toISOString()
    serverUpsert([{ ...row, foto_updated_at: t, updated_at: t }])
    await sync.syncNow()
    expect(await text(W.getWish(remoteId).foto)).toBe('foto-dal-mac')
    expect(sync.lastErrorDetail.value).toMatchObject({ operation: 'Download foto', wishId: remoteId })
  })
})

describe('errori isolati e dettagli', () => {
  it('un errore su una foto non blocca gli altri desideri', async () => {
    const ok = await W.addWish({ nome: 'Va bene', foto: new Blob(['ok'], { type: 'image/jpeg' }) })
    const bad = await W.addWish({ nome: 'Foto troppo grande', foto: new Blob(['ko'], { type: 'image/jpeg' }) })
    server.failUpload.set(`${A}/${bad.id}.jpg`, { message: 'The object exceeded the maximum allowed size', statusCode: '413', status: 413, error: 'Payload too large' })
    await sync.syncNow()
    expect(server.rows.get(ok.id)?.nome).toBe('Va bene')
    expect(server.rows.has(bad.id)).toBe(false)
    expect(W.getWish(bad.id).dirty).toBe(true) // resta da sincronizzare
    expect(await text(W.getWish(bad.id).foto)).toBe('ko') // e la foto locale resta
    expect(sync.statusLabel.value).toBe('Sincronizzazione non riuscita')
    expect(sync.lastErrorDetail.value).toMatchObject({ operation: 'Caricamento foto', wishId: bad.id, status: 413 })
    expect(sync.errorReport.value).toContain('HTTP: 413')
    expect(sync.errorReport.value).toContain('Operazione: Caricamento foto')
  })

  it('“Riprova” completa la sincronizzazione quando il problema è risolto', async () => {
    server.failUpload.clear()
    await sync.syncNow()
    expect(sync.statusLabel.value).toBe('Sincronizzato')
    expect(sync.lastErrorDetail.value).toBeNull()
  })

  it('offline: nessun errore bloccante, stato "Offline"', async () => {
    network.online = false
    server.offline = true
    await W.addWish({ nome: 'Offline' })
    await sync.syncNow()
    expect(sync.statusLabel.value).toBe('Offline, sincronizzerò dopo')
    network.online = true
    server.offline = false
    await sync.syncNow()
    expect(sync.statusLabel.value).toBe('Sincronizzato')
  })
})
