// Amici: richieste, liste degli amici (online + cache offline), inviti,
// visibilità dei miei desideri e pulizia all'uscita.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { openDB } from 'idb'
import { nextTick } from 'vue'
import { server, serverUpsert } from './helpers/supabaseMock.js'
import { network } from './setup.js'

vi.mock('@/lib/supabase', () => import('./helpers/supabaseMock.js'))

const A = '11111111-1111-4111-8111-111111111111' // io
const F = '22222222-2222-4222-8222-222222222222' // giulia, amica
const P = '33333333-3333-4333-8333-333333333333' // luca, mi ha chiesto l'amicizia
const X = '44444444-4444-4444-8444-444444444444' // xenia, a cui la chiedo io
const N = '55555555-5555-4555-8555-555555555555' // nina, arriva con un invito
const NAMES = { [A]: 'matteo', [F]: 'giulia', [P]: 'luca', [X]: 'xenia', [N]: 'nina' }

const FW = {
  visible: 'ffffffff-0000-4000-8000-000000000001',
  private: 'ffffffff-0000-4000-8000-000000000002',
  deleted: 'ffffffff-0000-4000-8000-000000000003',
  bought: 'ffffffff-0000-4000-8000-000000000004',
}
const friendPhoto = `${F}/${FW.visible}.jpg`

const text = async (blob) => new TextDecoder().decode(await blob.arrayBuffer())
const waitFor = async (cond, ms = 2000) => {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}
const friendRow = (id, extra = {}) => ({
  id, user_id: F, nome: `Desiderio ${id.slice(-1)}`, link: '', prezzo: 20, foto_path: null,
  foto_updated_at: null, categoria: '', priorita: 'media', note: '', stato: 'desiderato',
  data_aggiunta: '2026-02-01T00:00:00.000Z', data_acquisto: null, updated_at: '2026-02-01T00:00:00.000Z',
  deleted_at: null, visible_to_friends: true, ...extra,
})

// Cache del browser finta (Cache API), condivisa tra "riavvii"
const cacheStore = new Map()
globalThis.caches = {
  async open() {
    return {
      match: async (key) => (cacheStore.has(key) ? new Response(cacheStore.get(key)) : undefined),
      put: async (key, res) => void cacheStore.set(key, await res.arrayBuffer()),
      keys: async () => [...cacheStore.keys()].map((url) => ({ url })),
      delete: async (req) => cacheStore.delete(typeof req === 'string' ? req : req.url),
    }
  },
  delete: async () => (cacheStore.clear(), true),
}

let Fr, W, sync, auth

beforeAll(async () => {
  server.uid = A
  localStorage.setItem('pop:auth-user', JSON.stringify({ id: A, email: 'a@x.it' }))

  // Amicizie sul server: A–F accettata, P→A in attesa
  server.friendships.set('f-af', { id: 'f-af', requester_id: A, addressee_id: F, status: 'accepted' })
  server.friendships.set('f-pa', { id: 'f-pa', requester_id: P, addressee_id: A, status: 'pending' })
  server.rpc.list_friendships = () => ({
    data: [...server.friendships.values()]
      .filter((f) => [f.requester_id, f.addressee_id].includes(server.uid))
      .map((f) => {
        const other = f.requester_id === server.uid ? f.addressee_id : f.requester_id
        return {
          id: f.id,
          status: f.status,
          direction: f.status === 'accepted' ? 'friend' : f.requester_id === server.uid ? 'outgoing' : 'incoming',
          friend_id: other,
          username: NAMES[other],
          display_name: NAMES[other],
          wish_count: f.status === 'accepted' ? 1 : null,
        }
      }),
  })

  // Desideri di giulia: solo il primo deve arrivare (gli altri sono esclusi dalla query)
  serverUpsert([
    friendRow(FW.visible, { foto_path: friendPhoto, foto_updated_at: '2026-02-01T00:00:00.000Z' }),
    friendRow(FW.private, { visible_to_friends: false }),
    friendRow(FW.deleted, { deleted_at: '2026-02-02T00:00:00.000Z' }),
    friendRow(FW.bought, { stato: 'comprato' }),
  ])
  server.files.set(friendPhoto, new Blob(['foto-amico'], { type: 'image/jpeg' }))

  W = (await import('@/composables/useWishes')).useWishes()
  sync = (await import('@/composables/useSync')).useSync()
  auth = (await import('@/composables/useAuth')).useAuth()
  Fr = (await import('@/composables/useFriends')).useFriends()
  await W.load()
  Fr.start()
  await Fr.refresh()
})

afterAll(() => {
  network.online = true
  server.offline = false
})

describe('amici e richieste', () => {
  it('carica amici e richieste, con il numero di richieste in arrivo per il badge', () => {
    expect(Fr.friends.value.map((f) => f.username)).toEqual(['giulia'])
    expect(Fr.incoming.value.map((f) => f.username)).toEqual(['luca'])
    expect(Fr.incomingCount.value).toBe(1)
    expect(JSON.parse(localStorage.getItem(`pop:friends:${A}`)).list).toHaveLength(2)
  })

  it('la ricerca parte da 2 caratteri e non chiede altro che il nome utente', async () => {
    server.rpc.search_profiles = ({ p_query }) => ({
      data: [{ id: X, username: 'xenia', display_name: 'Xenia', relation: 'none', friendship_id: null }].filter((p) =>
        p.username.startsWith(p_query),
      ),
    })
    server.calls.length = 0
    expect(await Fr.search('x')).toEqual([])
    expect(server.calls).toEqual([])
    const res = await Fr.search(' @XE ')
    expect(server.calls).toEqual([{ rpc: 'search_profiles', params: { p_query: 'xe' } }])
    expect(res).toEqual([{ id: X, username: 'xenia', displayName: 'Xenia', relation: 'none', friendshipId: null }])
    expect(Object.keys(res[0])).not.toContain('email')
  })

  it('invia una richiesta, che compare tra quelle in attesa', async () => {
    await Fr.sendRequest(X)
    expect(Fr.outgoing.value.map((f) => f.username)).toEqual(['xenia'])
  })

  it('una richiesta doppia dà un errore comprensibile', async () => {
    await expect(Fr.sendRequest(X)).rejects.toThrow('Tra voi c’è già una richiesta di amicizia.')
  })

  it('accetta una richiesta in arrivo', async () => {
    await Fr.accept('f-pa')
    expect(Fr.incomingCount.value).toBe(0)
    expect(Fr.friends.value.map((f) => f.username)).toEqual(['giulia', 'luca'])
  })

  it('annulla una richiesta inviata', async () => {
    const out = Fr.outgoing.value[0]
    await Fr.removeFriendship(out.id)
    expect(Fr.outgoing.value).toEqual([])
  })
})

describe('lista di un amico', () => {
  it('mostra solo i desideri visibili, non eliminati e da comprare, con le foto', async () => {
    await Fr.loadFriendWishes(F)
    const list = Fr.friendList(F)
    expect(list.wishes.map((w) => w.id)).toEqual([FW.visible])
    expect(list.loaded).toBe(true)
    expect(list.stale).toBe(false)
    expect(await text(list.wishes[0].foto)).toBe('foto-amico')
    expect(Fr.getFriendWish(F, FW.visible).nome).toBe('Desiderio 1')
    // cache: dati senza foto in localStorage, foto nella Cache del browser
    const cached = JSON.parse(localStorage.getItem(`pop:friend-wishes:${A}:${F}`))
    expect(cached.wishes).toHaveLength(1)
    expect(cached.wishes[0].foto).toBeUndefined()
    expect([...cacheStore.keys()].some((k) => k.includes(friendPhoto))).toBe(true)
  })

  it('non entra nei miei desideri né nella sincronizzazione offline', async () => {
    await sync.syncNow()
    expect(W.wishes.value.some((w) => Object.values(FW).includes(w.id))).toBe(false)
    const db = await openDB('lista-desideri', 1)
    expect(await db.get('wishes', FW.visible)).toBeUndefined()
    db.close()
  })

  it('offline mostra i dati salvati, segnalandoli come non aggiornati', async () => {
    network.online = false
    server.offline = true
    await Fr.loadFriendWishes(F)
    await Fr.refresh()
    const list = Fr.friendList(F)
    expect(list.stale).toBe(true)
    expect(list.wishes).toHaveLength(1)
    expect(Fr.listStale.value).toBe(true)
    expect(Fr.online.value).toBe(false)
    expect(Fr.friends.value.map((f) => f.username)).toEqual(['giulia', 'luca'])
  })

  it('riaprendo l’app offline, lista e foto arrivano dalla cache', async () => {
    vi.resetModules()
    const fresh = (await import('@/composables/useFriends')).useFriends()
    fresh.start()
    expect(fresh.friends.value.map((f) => f.username)).toEqual(['giulia', 'luca'])
    const list = fresh.friendList(F)
    expect(list.loaded).toBe(true)
    expect(list.stale).toBe(true)
    await waitFor(() => !!list.wishes[0]?.foto)
    expect(await text(list.wishes[0].foto)).toBe('foto-amico')
    network.online = true
    server.offline = false
  })

  it('tornati online, l’aggiornamento toglie l’avviso', async () => {
    await Fr.refresh()
    await Fr.loadFriendWishes(F)
    expect(Fr.listStale.value).toBe(false)
    expect(Fr.friendList(F).stale).toBe(false)
  })
})

describe('visibilità dei miei desideri', () => {
  let secret, open

  it('un desiderio privato arriva al server con visible_to_friends = false', async () => {
    secret = await W.addWish({ nome: 'Regalo segreto', visibleToFriends: false })
    open = await W.addWish({ nome: 'Libro' })
    await sync.syncNow()
    expect(server.rows.get(secret.id).visible_to_friends).toBe(false)
    expect(server.rows.get(open.id).visible_to_friends).toBe(true)
  })

  it('la modifica mantiene la visibilità e il backup la conserva', async () => {
    await W.updateWish(secret.id, { nome: 'Regalo segreto 2' })
    expect(W.getWish(secret.id).visibleToFriends).toBe(false)
    const file = await W.exportBackup()
    const json = JSON.parse(await file.text())
    expect(json.desideri.find((d) => d.id === secret.id).visibileAgliAmici).toBe(false)
    const parsed = await W.parseBackup(file)
    expect(parsed.find((d) => d.id === secret.id).visibleToFriends).toBe(false)
    expect(parsed.find((d) => d.id === open.id).visibleToFriends).toBe(true)
  })

  it('reso privato su un altro dispositivo, arriva come privato', async () => {
    await sync.syncNow()
    const row = server.rows.get(open.id)
    serverUpsert([{ ...row, visible_to_friends: false, updated_at: new Date(Date.now() + 1000).toISOString() }])
    await sync.syncNow()
    expect(W.getWish(open.id).visibleToFriends).toBe(false)
  })
})

describe('inviti', () => {
  it('crea un link /invito/CODICE e lo riusa finché non viene condiviso', async () => {
    let n = 0
    server.rpc.create_invite = () => ({
      data: [{ code: String(++n).padStart(32, 'a'), expires_at: new Date(Date.now() + 7 * 86400e3).toISOString() }],
    })
    const first = await Fr.getInviteLink()
    expect(first.url).toBe(`https://prima-o-poi.test/invito/${'a'.repeat(31)}1`)
    expect((await Fr.getInviteLink()).code).toBe(first.code)
    Fr.markInviteShared()
    expect((await Fr.getInviteLink()).code).not.toBe(first.code)
  })

  it('accetta un invito e restituisce il nuovo amico', async () => {
    server.rpc.accept_invite = ({ p_code }) => {
      if (p_code !== 'b'.repeat(32)) return { data: null, error: { code: 'P0001', message: 'invite_not_found' } }
      server.friendships.set('f-an', { id: 'f-an', requester_id: N, addressee_id: A, status: 'accepted' })
      return { data: [{ friend_id: N, username: 'nina', display_name: 'Nina' }] }
    }
    const friend = await Fr.acceptInvite('B'.repeat(32))
    expect(friend).toEqual({ friendId: N, username: 'nina', displayName: 'Nina' })
    expect(Fr.friendById(N)).toBeTruthy()
  })

  it('un invito scaduto, usato o inesistente dà un messaggio in italiano', async () => {
    for (const [code, re] of [['invite_expired', /scaduto/], ['invite_used', /già stato usato/], ['invite_not_found', /non esiste/]]) {
      server.rpc.accept_invite = () => ({ data: null, error: { code: 'P0001', message: code } })
      await expect(Fr.acceptInvite('c'.repeat(32))).rejects.toThrow(re)
    }
  })

  it('anteprima dell’invito: chi invita e stato, con il codice ripulito', async () => {
    const previews = {
      ['d'.repeat(32)]: { username: 'matteo', display_name: 'Matteo', status: 'valid', avatar_url: 'data:image/jpeg;base64,AAAA' },
      ['e'.repeat(32)]: { username: 'matteo', display_name: null, status: 'used', avatar_url: 'https://altro.sito/x.jpg' },
    }
    server.rpc.get_invite_preview = ({ p_code }) => ({
      data: [previews[p_code] ?? { username: null, display_name: null, status: 'not_found' }],
    })
    expect(await Fr.getInvitePreview(` ${'D'.repeat(32)} `)).toEqual({
      status: 'valid',
      username: 'matteo',
      displayName: 'Matteo',
      avatarUrl: 'data:image/jpeg;base64,AAAA',
    })
    // un indirizzo esterno non viene mai usato come immagine
    expect(await Fr.getInvitePreview('e'.repeat(32))).toMatchObject({ status: 'used', displayName: 'matteo', avatarUrl: null })
    expect(await Fr.getInvitePreview('zzz')).toEqual({ status: 'not_found', username: null, displayName: null, avatarUrl: null })
    // risposta inattesa: trattata come invito inesistente
    server.rpc.get_invite_preview = () => ({ data: [] })
    expect((await Fr.getInvitePreview('d'.repeat(32))).status).toBe('not_found')
  })

  it('anteprima offline: messaggio comprensibile', async () => {
    network.online = false
    await expect(Fr.getInvitePreview('d'.repeat(32))).rejects.toThrow(/connessione|offline/i)
    network.online = true
  })

  it('primo accesso nell’app installata: dice quanti amici ci sono, una volta sola', async () => {
    const n = Fr.friends.value.length
    expect(n).toBeGreaterThan(0)
    expect(await Fr.friendsOnFirstAppLogin()).toBe(n)
    expect(await Fr.friendsOnFirstAppLogin()).toBe(0)
  })
})

describe('avatar di amici e richieste', () => {
  const avatarKeys = () => [...cacheStore.keys()].filter((k) => k.includes('/__friend-avatar/'))
  let version = '2026-03-01T00:00:00.000Z'

  it('si scaricano, vanno in cache e si aggiornano quando cambia la versione', async () => {
    server.files.set(`${F}/avatar.jpg`, new Blob(['avatar-v1'], { type: 'image/jpeg' }))
    server.rpc.list_friend_avatars = () => ({
      data: [
        { friend_id: F, avatar_path: `${F}/avatar.jpg`, avatar_updated_at: version },
        { friend_id: N, avatar_path: null, avatar_updated_at: null },
      ],
    })
    await Fr.refresh()
    await waitFor(() => Fr.avatarOf(F))
    expect(await text(Fr.avatarOf(F))).toBe('avatar-v1')
    expect(Fr.avatarOf(N)).toBeNull() // senza foto: l'iniziale
    expect(avatarKeys()).toHaveLength(1)
    expect(server.calls.some((c) => c.rpc === 'list_friend_avatars')).toBe(true)

    // Foto cambiata dall'amico: nuova versione riscaricata, la vecchia tolta dalla cache
    server.files.set(`${F}/avatar.jpg`, new Blob(['avatar-v2'], { type: 'image/jpeg' }))
    version = '2026-03-02T00:00:00.000Z'
    await Fr.refresh()
    await waitFor(async () => (await text(Fr.avatarOf(F))) === 'avatar-v2')
    await waitFor(() => avatarKeys().length === 1 && avatarKeys()[0].includes(encodeURIComponent(version)))
  })

  it('se la nuova versione non si scarica, resta quella di prima', async () => {
    server.files.delete(`${F}/avatar.jpg`)
    version = '2026-03-03T00:00:00.000Z'
    await Fr.refresh()
    await Fr.loadFriendAvatars()
    expect(await text(Fr.avatarOf(F))).toBe('avatar-v2')
    expect(avatarKeys()).toHaveLength(1) // la copia salvata non viene cancellata
  })

  it('senza la migrazione 004 la lista funziona e restano gli avatar già noti', async () => {
    server.rpc.list_friend_avatars = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
    await Fr.refresh()
    expect(Fr.listError.value).toBe('')
    expect(Fr.friends.value.length).toBeGreaterThan(0)
    expect(Fr.avatarOf(F)).toBeTruthy()
    delete server.rpc.list_friend_avatars
  })
})

describe('rimozione e uscita', () => {
  it('rimuovere un amico cancella la sua lista salvata e le sue foto', async () => {
    expect(localStorage.getItem(`pop:friend-wishes:${A}:${F}`)).toBeTruthy()
    await Fr.removeFriendship('f-af')
    expect(Fr.friendById(F)).toBeNull()
    expect(localStorage.getItem(`pop:friend-wishes:${A}:${F}`)).toBeNull()
    await waitFor(() => ![...cacheStore.keys()].some((k) => k.includes(friendPhoto)))
  })

  it('uscendo dall’account non restano dati degli amici sul telefono', async () => {
    expect(localStorage.getItem(`pop:friends:${A}`)).toBeTruthy()
    await auth.signOut()
    await nextTick()
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
    expect(keys.filter((k) => k.startsWith('pop:friend') || k.startsWith('pop:invite'))).toEqual([])
    expect(Fr.friendships.value).toEqual([])
  })
})
