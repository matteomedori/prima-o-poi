// Regali ("Lo prendo io"): prenotare, segnare come comprato, nota privata,
// annullare, "I miei regali", offline, e nessuna traccia nei miei desideri.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { openDB } from 'idb'
import { nextTick } from 'vue'
import { server, serverUpsert } from './helpers/supabaseMock.js'
import { network } from './setup.js'
import { NETWORK_MESSAGE } from '@/lib/errors'

vi.mock('@/lib/supabase', () => import('./helpers/supabaseMock.js'))

const A = '11111111-1111-4111-8111-111111111111' // io
const F = '22222222-2222-4222-8222-222222222222' // giulia, amica
const G = '33333333-3333-4333-8333-333333333333' // luca, amico mio e di giulia
const H = '44444444-4444-4444-8444-444444444444' // amico di giulia, non mio
const NAMES = { [F]: 'giulia', [G]: 'luca' }

const W = {
  lamp: 'ffffffff-0000-4000-8000-000000000001',
  book: 'ffffffff-0000-4000-8000-000000000002',
  mug: 'ffffffff-0000-4000-8000-000000000003',
  scarf: 'ffffffff-0000-4000-8000-000000000004',
  ofG: 'ffffffff-0000-4000-8000-000000000005',
}
// Desideri degli amici sul server: proprietario, nome, prezzo, stato
const WISHES = {
  [W.lamp]: { owner: F, nome: 'Lampada', prezzo: 40, stato: 'desiderato', deleted: false },
  [W.book]: { owner: F, nome: 'Libro', prezzo: 18, stato: 'desiderato', deleted: false },
  [W.mug]: { owner: F, nome: 'Tazza', prezzo: 9, stato: 'desiderato', deleted: false },
  [W.scarf]: { owner: F, nome: 'Sciarpa', prezzo: 25, stato: 'desiderato', deleted: false },
  [W.ofG]: { owner: G, nome: 'Cuffie', prezzo: 80, stato: 'desiderato', deleted: false },
}
const MY_WISH = 'eeeeeeee-0000-4000-8000-000000000001'

const myFriends = new Set([F, G])
const isAvailable = (w) => !w.deleted && w.stato === 'desiderato'

let R, Fr, W_, sync, auth

beforeAll(async () => {
  server.uid = A
  localStorage.setItem('pop:auth-user', JSON.stringify({ id: A, email: 'a@x.it' }))

  server.friendships.set('f-af', { id: 'f-af', requester_id: A, addressee_id: F, status: 'accepted' })
  server.friendships.set('f-ag', { id: 'f-ag', requester_id: A, addressee_id: G, status: 'accepted' })
  server.rpc.list_friendships = () => ({
    data: [...server.friendships.values()]
      .filter((f) => [f.requester_id, f.addressee_id].includes(server.uid))
      .map((f) => {
        const other = f.requester_id === server.uid ? f.addressee_id : f.requester_id
        return { id: f.id, status: f.status, direction: 'friend', friend_id: other, username: NAMES[other], display_name: NAMES[other], wish_count: 1 }
      }),
  })
  server.rpc.list_friend_avatars = () => ({ data: [] })

  // Le funzioni SQL di 005, in piccolo (le regole vere sono nei test SQL)
  server.rpc.list_my_reservations = () => ({
    data: [...server.reservations.values()]
      .filter((r) => r.reserved_by === server.uid)
      .map((r) => {
        const w = WISHES[r.wish_id]
        const available = isAvailable(w)
        return {
          id: `res-${r.wish_id}`, wish_id: r.wish_id, owner_id: w.owner, owner_username: NAMES[w.owner],
          owner_display_name: NAMES[w.owner], status: r.status, note: r.note, created_at: '2026-03-01T00:00:00Z',
          updated_at: '2026-03-01T00:00:00Z', available, nome: w.nome, prezzo: w.prezzo, categoria: '',
          link: available ? 'https://example.com' : null, foto_path: null, foto_updated_at: null,
        }
      }),
  })
  server.rpc.list_friend_reservations = ({ p_friend_id }) => ({
    data: [...server.reservations.values()]
      .filter((r) => WISHES[r.wish_id].owner === p_friend_id && !WISHES[r.wish_id].deleted)
      .map((r) => ({
        wish_id: r.wish_id,
        status: r.status,
        mine: r.reserved_by === server.uid,
        reserved_by: r.reserved_by === server.uid || myFriends.has(r.reserved_by) ? r.reserved_by : null,
      })),
  })
  server.canReserve = (wishId) => {
    const w = WISHES[wishId]
    return !!w && isAvailable(w) && w.owner !== server.uid
  }

  // Un mio desiderio, per verificare che resti senza tracce di prenotazioni
  serverUpsert([{
    id: MY_WISH, user_id: A, nome: 'Bici', link: '', prezzo: 300, foto_path: null, foto_updated_at: null,
    categoria: '', priorita: 'media', note: '', stato: 'desiderato', data_aggiunta: '2026-02-01T00:00:00.000Z',
    data_acquisto: null, updated_at: '2026-02-01T00:00:00.000Z', deleted_at: null, visible_to_friends: true,
  }])

  W_ = (await import('@/composables/useWishes')).useWishes()
  sync = (await import('@/composables/useSync')).useSync()
  auth = (await import('@/composables/useAuth')).useAuth()
  Fr = (await import('@/composables/useFriends')).useFriends()
  R = (await import('@/composables/useReservations')).useReservations()
  await W_.load()
  Fr.start()
  R.start()
  await Fr.refresh()
  await R.loadMine()
})

describe('prenotare un desiderio di un amico', () => {
  it('all’inizio è libero', async () => {
    await R.loadForFriend(F)
    expect(R.reservationState(F, W.lamp)).toEqual({ kind: 'free' })
    expect(R.supported.value).toBe(true)
  })

  it('"Lo prendo io": manda solo l’id del desiderio e diventa "Lo prendi tu"', async () => {
    server.calls.length = 0
    await R.reserve(F, W.lamp)
    const insert = server.calls.find((c) => c.table === 'reservations' && c.op === 'insert')
    expect(insert).toBeTruthy()
    expect(server.reservations.get(W.lamp)).toMatchObject({ wish_id: W.lamp, reserved_by: A, status: 'reserved' })
    const state = R.reservationState(F, W.lamp)
    expect(state.kind).toBe('mine')
    expect(state.reservation).toMatchObject({ wishId: W.lamp, ownerId: F, ownerName: 'giulia', nome: 'Lampada', available: true })
    expect(R.friendReservations(F)[W.lamp]).toEqual({ status: 'reserved', mine: true, reservedBy: A })
  })

  it('prenotato da un altro amico: si vede chi è, se è anche mio amico', async () => {
    server.reservations.set(W.book, { wish_id: W.book, reserved_by: G, status: 'reserved', note: null })
    server.reservations.set(W.mug, { wish_id: W.mug, reserved_by: H, status: 'purchased', note: 'segreta' })
    await R.loadForFriend(F)
    expect(R.reservationState(F, W.book)).toEqual({ kind: 'other', status: 'reserved', reservedBy: G })
    expect(R.reservationState(F, W.mug)).toEqual({ kind: 'other', status: 'purchased', reservedBy: null })
    // mai la nota di un altro
    expect(JSON.stringify(R.friendReservations(F))).not.toContain('segreta')
  })

  it('se qualcuno l’ha appena prenotato: errore chiaro e lo stato si aggiorna', async () => {
    server.reservations.set(W.scarf, { wish_id: W.scarf, reserved_by: G, status: 'reserved', note: null })
    expect(R.reservationState(F, W.scarf)).toEqual({ kind: 'free' }) // l'app non lo sa ancora
    await expect(R.reserve(F, W.scarf)).rejects.toThrow('Qualcun altro l’ha appena prenotato.')
    expect(R.reservationState(F, W.scarf).kind).toBe('other')
    server.reservations.delete(W.scarf)
    await R.loadForFriend(F)
  })

  it('se non si può più prenotare (comprato, eliminato, privato): errore comprensibile', async () => {
    WISHES[W.scarf].stato = 'comprato'
    await expect(R.reserve(F, W.scarf)).rejects.toThrow(/Non si può più prenotare/)
    WISHES[W.scarf].stato = 'desiderato'
  })
})

describe('il mio regalo', () => {
  it('segna come comprato e torna da comprare', async () => {
    await R.setPurchased(W.lamp, true)
    expect(server.reservations.get(W.lamp).status).toBe('purchased')
    expect(R.reservationState(F, W.lamp).status).toBe('purchased')
    await R.setPurchased(W.lamp, false)
    expect(server.reservations.get(W.lamp).status).toBe('reserved')
  })

  it('nota privata: si salva senza spazi in più, vuota diventa null', async () => {
    expect(await R.saveNote(W.lamp, '  colore blu  ')).toBe('colore blu')
    expect(server.reservations.get(W.lamp).note).toBe('colore blu')
    expect(R.reservationState(F, W.lamp).reservation.note).toBe('colore blu')
    await R.saveNote(W.lamp, '   ')
    expect(server.reservations.get(W.lamp).note).toBeNull()
  })

  it('non posso modificare la prenotazione di un altro', async () => {
    await expect(R.setPurchased(W.book, true)).rejects.toThrow('Questa prenotazione non esiste più.')
    expect(server.reservations.get(W.book).status).toBe('reserved')
  })

  it('annullare la prenotazione la rende di nuovo libera', async () => {
    await R.reserve(F, W.scarf)
    await R.cancel(W.scarf)
    expect(server.reservations.has(W.scarf)).toBe(false)
    expect(R.reservationState(F, W.scarf)).toEqual({ kind: 'free' })
    expect(R.mine.value.map((r) => r.wishId)).not.toContain(W.scarf)
  })
})

describe('I miei regali', () => {
  it('elenca i regali prenotati, con stato e totale speso', async () => {
    await R.reserve(G, W.ofG)
    await R.setPurchased(W.ofG, true)
    await R.loadMine()
    expect(R.mine.value.map((r) => [r.nome, r.ownerName, r.status]).sort()).toEqual([
      ['Cuffie', 'luca', 'purchased'],
      ['Lampada', 'giulia', 'reserved'],
    ])
    expect(R.totals.value).toEqual({ count: 2, reserved: 1, purchased: 1, spent: 80, toBuy: 40 })
    // salvati per l'uso offline
    expect(JSON.parse(localStorage.getItem(`pop:reservations:${A}`)).list).toHaveLength(2)
  })

  it('se il proprietario lo compra o lo elimina, è "non più disponibile" e si può rimuovere', async () => {
    WISHES[W.lamp].stato = 'comprato'
    WISHES[W.ofG].deleted = true
    await R.loadMine()
    const lamp = R.mine.value.find((r) => r.wishId === W.lamp)
    expect(lamp).toMatchObject({ available: false, nome: 'Lampada', link: '', fotoPath: null })
    // il regalo che avevo già comprato resta nel totale speso
    expect(R.totals.value).toMatchObject({ reserved: 0, purchased: 1, spent: 80, toBuy: 0 })

    await R.cancel(W.lamp)
    expect(R.mine.value.map((r) => r.wishId)).toEqual([W.ofG])
    expect(server.reservations.has(W.lamp)).toBe(false)
    WISHES[W.lamp].stato = 'desiderato'
    WISHES[W.ofG].deleted = false
  })

  it('offline: si vedono quelli salvati, ma non si può prenotare', async () => {
    network.online = false
    server.offline = true
    await R.loadMine()
    expect(R.mine.value).toHaveLength(1)
    expect(R.mineStale.value).toBe(true)
    await expect(R.reserve(F, W.mug)).rejects.toThrow(NETWORK_MESSAGE)
    await expect(R.cancel(W.ofG)).rejects.toThrow(NETWORK_MESSAGE)
    network.online = true
    server.offline = false
    await R.loadMine()
    expect(R.mineStale.value).toBe(false)
  })
})

describe('i miei desideri restano senza prenotazioni', () => {
  it('la sincronizzazione non legge né scrive prenotazioni', async () => {
    server.calls.length = 0
    await sync.syncNow()
    expect(server.calls.some((c) => c.table === 'wishes')).toBe(true) // la sincronizzazione è avvenuta
    expect(server.calls.some((c) => c.table === 'reservations' || /reservation/.test(c.rpc ?? ''))).toBe(false)
  })

  it('nei miei desideri (in memoria e in IndexedDB) non c’è nulla sulle prenotazioni', async () => {
    const mineWish = W_.getWish(MY_WISH)
    expect(mineWish).toBeTruthy()
    expect(Object.keys(mineWish).some((k) => /reserv|prenot|regal/i.test(k))).toBe(false)
    const db = await openDB('lista-desideri', 1)
    const stored = await db.getAll('wishes')
    db.close()
    expect(JSON.stringify(stored)).not.toMatch(/reserv/i)
    expect(stored.some((w) => Object.keys(WISHES).includes(w.id))).toBe(false)
  })
})

describe('migrazione 005 non ancora eseguita', () => {
  it('le prenotazioni si nascondono senza errori', async () => {
    vi.resetModules()
    const saved = { ...server.rpc }
    server.rpc.list_my_reservations = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 })
    const fresh = (await import('@/composables/useReservations')).useReservations()
    await fresh.loadMine()
    expect(fresh.supported.value).toBe(false)
    expect(fresh.mineError.value).toBe('')
    server.calls.length = 0
    await fresh.loadForFriend(F)
    expect(server.calls).toEqual([]) // non ci riprova
    Object.assign(server.rpc, saved)
  })
})

describe('amicizia rimossa e uscita', () => {
  it('rimuovendo un amico spariscono i regali per lui e le sue prenotazioni salvate', async () => {
    await R.loadForFriend(G)
    expect(localStorage.getItem(`pop:friend-reservations:${A}:${G}`)).toBeTruthy()
    // il server cancella le prenotazioni tra i due (vedi i test SQL)
    for (const [id, r] of server.reservations) if (WISHES[id].owner === G && r.reserved_by === A) server.reservations.delete(id)
    await Fr.removeFriendship('f-ag')
    await nextTick()
    expect(R.mine.value.some((r) => r.ownerId === G)).toBe(false)
    expect(localStorage.getItem(`pop:friend-reservations:${A}:${G}`)).toBeNull()
  })

  it('uscendo dall’account non restano regali sul telefono', async () => {
    await R.loadMine()
    await R.loadForFriend(F)
    await auth.signOut()
    await nextTick()
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
    expect(keys.filter((k) => /reservation/.test(k))).toEqual([])
    expect(R.mine.value).toEqual([])
  })
})
