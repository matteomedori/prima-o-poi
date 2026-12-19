// Secret Santa nell'app: gruppi, inviti, estrazione, il mio abbinamento,
// rivelazione solo la prima volta, cache offline e pulizia all'uscita.
// Il "server" qui è un modello semplice: le regole vere sono verificate dai test SQL.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { nextTick } from 'vue'
import { server } from './helpers/supabaseMock.js'
import { network } from './setup.js'

vi.mock('@/lib/supabase', () => import('./helpers/supabaseMock.js'))

const A = '11111111-1111-4111-8111-111111111111' // io (matteo)
const F = '22222222-2222-4222-8222-222222222222' // giulia, amica
const G = '33333333-3333-4333-8333-333333333333' // luca, amico
const N = '44444444-4444-4444-8444-444444444444' // nina, entra con il link
const NAMES = { [A]: 'matteo', [F]: 'giulia', [G]: 'luca', [N]: 'nina' }
const CODE = 'c'.repeat(32)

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

const text = async (blob) => new TextDecoder().decode(await blob.arrayBuffer())
const waitFor = async (cond, ms = 2000) => {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}
const storedKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))

/* ---------- Modello del server (in piccolo) ---------- */

const db = { groups: new Map(), members: [], exclusions: new Map(), seq: 0, clock: Date.parse('2026-12-01T10:00:00Z') }
const fail = (message, code = 'P0001') => ({ data: null, error: { code, message }, status: 400 })
const memberOf = (gid, uid) => db.members.find((m) => m.group_id === gid && m.user_id === uid)
const joinedIn = (gid) => db.members.filter((m) => m.group_id === gid && m.status === 'joined')
const RECEIVER_WISHES = {
  [F]: [
    { id: 'w-f1', nome: 'Sciarpa', link: 'https://negozio.example/sciarpa', prezzo: '25.00', foto_path: `${F}/w-f1.jpg`, foto_updated_at: '2026-11-01T00:00:00Z', categoria: 'Vestiti', priorita: 'alta', note: 'Blu', data_aggiunta: '2026-11-01T00:00:00Z' },
    { id: 'w-f2', nome: 'Libro', link: '', prezzo: null, foto_path: null, foto_updated_at: null, categoria: 'Libri', priorita: 'media', note: '', data_aggiunta: '2026-10-01T00:00:00Z' },
  ],
}
// L'estrazione del modello: io faccio il regalo a giulia, gli altri girano
let drawOrder = [A, F, G, N]

function groupRow(g, uid) {
  const me = memberOf(g.id, uid)
  return {
    ...g,
    organizer_name: NAMES[g.organizer_id],
    is_organizer: g.organizer_id === uid,
    my_status: me.status,
    my_wishlist_filter: me.wishlist_filter,
    joined_count: joinedIn(g.id).length,
    invited_count: db.members.filter((m) => m.group_id === g.id && m.status === 'invited').length,
  }
}

function installServer() {
  server.rpc.list_friendships = () => ({
    data: [F, G].map((id) => ({ id: `f-${id}`, status: 'accepted', direction: 'friend', friend_id: id, username: NAMES[id], display_name: NAMES[id], wish_count: 0 })),
  })
  server.rpc.list_friend_avatars = () => ({ data: [] })

  server.rpc.list_santa_groups = () => ({
    data: [...db.groups.values()]
      .filter((g) => ['invited', 'joined'].includes(memberOf(g.id, server.uid)?.status))
      .map((g) => groupRow(g, server.uid)),
  })
  server.rpc.get_santa_group = ({ p_group_id }) => {
    const g = db.groups.get(p_group_id)
    const me = g && memberOf(g.id, server.uid)
    if (!me || me.status === 'declined') return { data: null }
    const mine = server.santaAssignments.find((a) => a.group_id === g.id && a.giver_id === server.uid)
    return {
      data: {
        group: { ...g, is_organizer: g.organizer_id === server.uid, my_status: me.status, my_wishlist_filter: me.wishlist_filter },
        members: db.members
          .filter((m) => m.group_id === g.id && (m.status !== 'declined' || g.organizer_id === server.uid))
          .map((m) => ({
            user_id: m.user_id, username: NAMES[m.user_id], display_name: NAMES[m.user_id], status: m.status,
            is_organizer: m.user_id === g.organizer_id, joined_at: null,
            avatar_path: m.user_id === F ? `${F}/avatar.jpg` : null, avatar_updated_at: m.user_id === F ? '2026-11-01T00:00:00Z' : null,
          })),
        exclusions: db.exclusions.get(g.id) ?? [],
        // solo il MIO abbinamento, come la funzione SQL
        assignment: mine && g.status !== 'open'
          ? {
              receiver_id: mine.receiver_id, username: NAMES[mine.receiver_id], display_name: NAMES[mine.receiver_id],
              avatar_path: mine.receiver_id === F ? `${F}/avatar.jpg` : null,
              avatar_updated_at: mine.receiver_id === F ? '2026-11-01T00:00:00Z' : null,
              wishlist_filter: memberOf(g.id, mine.receiver_id)?.wishlist_filter ?? null,
              gift_status: mine.gift_status, gift_note: mine.gift_note,
            }
          : null,
      },
    }
  }
  server.rpc.list_santa_wishes = ({ p_group_id }) => {
    const g = db.groups.get(p_group_id)
    const mine = server.santaAssignments.find((a) => a.group_id === p_group_id && a.giver_id === server.uid)
    if (!g || g.status !== 'drawn' || !mine) return { data: [] }
    const filter = memberOf(p_group_id, mine.receiver_id)?.wishlist_filter
    return { data: (RECEIVER_WISHES[mine.receiver_id] ?? []).filter((w) => !filter || w.categoria === filter) }
  }
  server.rpc.create_santa_group = (p) => {
    const id = `00000000-0000-4000-8000-${String(++db.seq).padStart(12, '0')}`
    db.groups.set(id, {
      id, name: p.p_name, emoji: p.p_emoji, budget: p.p_budget == null ? null : String(p.p_budget),
      exchange_date: p.p_exchange_date, location: p.p_location, notes: p.p_notes,
      status: 'open', drawn_at: null, created_at: '2026-12-01T00:00:00Z', organizer_id: server.uid,
    })
    db.members.push({ group_id: id, user_id: server.uid, status: 'joined', wishlist_filter: null })
    return { data: id }
  }
  server.rpc.update_santa_group = (p) => {
    Object.assign(db.groups.get(p.p_group_id), { name: p.p_name, emoji: p.p_emoji, budget: p.p_budget, exchange_date: p.p_exchange_date, location: p.p_location, notes: p.p_notes })
    return { data: null }
  }
  server.rpc.invite_santa_members = ({ p_group_id, p_user_ids }) => {
    const g = db.groups.get(p_group_id)
    if (g.organizer_id !== server.uid) return fail('santa_not_organizer')
    if (g.status === 'drawn') return fail('santa_already_drawn')
    for (const id of p_user_ids) if (!memberOf(p_group_id, id)) db.members.push({ group_id: p_group_id, user_id: id, status: 'invited', wishlist_filter: null })
    return { data: p_user_ids.length }
  }
  server.rpc.respond_santa_invite = ({ p_group_id, p_accept }) => {
    memberOf(p_group_id, server.uid).status = p_accept ? 'joined' : 'declined'
    return { data: null }
  }
  server.rpc.draw_santa = ({ p_group_id }) => {
    const g = db.groups.get(p_group_id)
    if (g.organizer_id !== server.uid) return fail('santa_not_organizer')
    const people = joinedIn(p_group_id).map((m) => m.user_id)
    if (people.length < 3) return fail('santa_not_enough_members')
    const order = drawOrder.filter((u) => people.includes(u))
    server.santaAssignments = server.santaAssignments.filter((a) => a.group_id !== p_group_id)
    order.forEach((giver, i) => server.santaAssignments.push({ group_id: p_group_id, giver_id: giver, receiver_id: order[(i + 1) % order.length], gift_status: 'todo', gift_note: null }))
    g.status = 'drawn'
    g.drawn_at = new Date((db.clock += 60_000)).toISOString()
    return { data: true } // mai gli abbinamenti
  }
  server.rpc.reset_santa_draw = ({ p_group_id }) => {
    server.santaAssignments = server.santaAssignments.filter((a) => a.group_id !== p_group_id)
    Object.assign(db.groups.get(p_group_id), { status: 'open', drawn_at: null })
    return { data: null }
  }
  server.rpc.set_santa_wishlist_filter = ({ p_group_id, p_filter }) => {
    memberOf(p_group_id, server.uid).wishlist_filter = p_filter
    return { data: null }
  }
  server.rpc.set_santa_exclusions = ({ p_group_id, p_pairs }) => {
    if (db.groups.get(p_group_id).status === 'drawn') return fail('santa_already_drawn')
    db.exclusions.set(p_group_id, p_pairs)
    return { data: p_pairs.length }
  }
  server.rpc.create_santa_invite = () => ({ data: [{ code: CODE, expires_at: '2026-12-15T00:00:00Z' }] })
  server.rpc.get_santa_invite_preview = ({ p_code }) => {
    const g = [...db.groups.values()][0]
    if (p_code !== CODE || !g) return { data: [{ status: 'not_found' }] }
    return {
      data: [{
        group_name: g.name, emoji: g.emoji, organizer_name: NAMES[g.organizer_id], organizer_avatar: 'https://evil.example/x.jpg',
        exchange_date: g.exchange_date, budget: g.budget, member_count: joinedIn(g.id).length,
        status: g.status === 'drawn' ? 'drawn' : 'valid',
      }],
    }
  }
  server.rpc.join_santa_invite = ({ p_code }) => {
    const g = [...db.groups.values()][0]
    if (p_code !== CODE) return fail('santa_invite_not_found')
    if (g.status === 'drawn') return fail('santa_already_drawn')
    const m = memberOf(g.id, server.uid)
    if (m) m.status = 'joined'
    else db.members.push({ group_id: g.id, user_id: server.uid, status: 'joined', wishlist_filter: null })
    return { data: g.id }
  }
  server.rpc.leave_santa_group = ({ p_group_id }) => {
    db.members = db.members.filter((m) => !(m.group_id === p_group_id && m.user_id === server.uid))
    server.santaAssignments = server.santaAssignments.filter((a) => a.group_id !== p_group_id)
    Object.assign(db.groups.get(p_group_id), { status: 'open', drawn_at: null })
    return { data: null }
  }
}

/** Le chiamate fatte "come" un altro utente (es. giulia accetta l'invito). */
async function asUser(uid, fn) {
  const before = server.uid
  server.uid = uid
  try {
    return await fn()
  } finally {
    server.uid = before
  }
}

let S, Fr, auth, GID

beforeAll(async () => {
  server.uid = A
  localStorage.setItem('pop:auth-user', JSON.stringify({ id: A, email: 'a@x.it' }))
  installServer()
  server.files.set(`${F}/w-f1.jpg`, new Blob(['foto-sciarpa'], { type: 'image/jpeg' }))
  server.files.set(`${F}/avatar.jpg`, new Blob(['avatar-giulia'], { type: 'image/jpeg' }))

  auth = (await import('@/composables/useAuth')).useAuth()
  Fr = (await import('@/composables/useFriends')).useFriends()
  S = (await import('@/composables/useSanta')).useSanta()
  Fr.start()
  S.start()
  await Fr.refresh()
  await S.loadGroups()
})

describe('gruppi', () => {
  it('all’inizio nessun gruppo, nessun badge', () => {
    expect(S.supported.value).toBe(true)
    expect(S.groupsLoaded.value).toBe(true)
    expect(S.groups.value).toEqual([])
    expect(S.badgeCount.value).toBe(0)
  })

  it('creo un gruppo: sono organizzatore e partecipo', async () => {
    GID = await S.createGroup({ name: '  Natale amici ', emoji: '🎄', budget: 30, exchangeDate: '2026-12-24', location: 'Da Giulia', notes: '' })
    const call = server.calls.findLast((c) => c.rpc === 'create_santa_group')
    expect(call.params).toEqual({ p_name: 'Natale amici', p_emoji: '🎄', p_budget: 30, p_exchange_date: '2026-12-24', p_location: 'Da Giulia', p_notes: '' })
    expect(S.activeGroups.value).toHaveLength(1)
    expect(S.groupById(GID)).toMatchObject({ name: 'Natale amici', isOrganizer: true, myStatus: 'joined', budget: 30, exchangeDate: '2026-12-24', joinedCount: 1 })
  })

  it('invito amici; con meno di 3 partecipanti l’estrazione dà un errore in italiano', async () => {
    expect(await S.inviteFriends(GID, [F, G])).toBe(2)
    await S.loadGroup(GID)
    const s = S.groupState(GID)
    expect(s.data.members.map((m) => [m.displayName, m.status])).toEqual([
      ['matteo', 'joined'], ['giulia', 'invited'], ['luca', 'invited'],
    ])
    await expect(S.draw(GID)).rejects.toThrow('Servono almeno 3 partecipanti per fare l’estrazione.')
  })

  it('inviti in arrivo: compaiono nel badge e si accettano', async () => {
    await asUser(F, async () => {
      await S.loadGroups()
      expect(S.invites.value.map((g) => g.id)).toEqual([GID])
      expect(S.badgeCount.value).toBe(1)
      await S.respond(GID, true)
      expect(S.invites.value).toEqual([])
      expect(S.activeGroups.value.map((g) => g.id)).toEqual([GID])
    })
    await asUser(G, () => server.rpc.respond_santa_invite({ p_group_id: GID, p_accept: true }))
    await S.loadGroups()
  })

  it('link d’invito: anteprima senza dati estranei, poi si entra', async () => {
    const link = await S.getInviteLink(GID)
    expect(link.url).toBe(`${location.origin}/santa/invito/${CODE}`)
    const preview = await S.getInvitePreview(CODE.toUpperCase())
    expect(preview).toMatchObject({ status: 'valid', groupName: 'Natale amici', organizerName: 'matteo', budget: 30, memberCount: 3 })
    expect(preview.organizerAvatar).toBeNull() // mai un indirizzo esterno
    expect((await S.getInvitePreview('x')).status).toBe('not_found')
    await asUser(N, async () => expect(await S.joinInvite(CODE)).toBe(GID))
  })
})

describe('estrazione e abbinamento', () => {
  it('l’estrazione restituisce solo ok; ricevo SOLO il mio abbinamento', async () => {
    await S.draw(GID)
    const s = S.groupState(GID)
    expect(s.data.group.status).toBe('drawn')
    expect(s.data.assignment).toMatchObject({ userId: F, displayName: 'giulia', giftStatus: 'todo' })
    // nella memoria e nella cache non c'è niente sugli abbinamenti degli altri
    const cached = localStorage.getItem(`pop:santa-group:${A}:${GID}`)
    expect(cached).toContain(F)
    expect(cached).not.toMatch(/giver/)
    expect(JSON.stringify(s.data.members)).not.toMatch(/receiver|giver|assign/)
  })

  it('la lista di chi devo fare il regalo, con foto e avatar', async () => {
    const s = S.groupState(GID)
    expect(s.wishesLoaded).toBe(true)
    expect(s.wishes.map((w) => [w.nome, w.prezzo, w.link])).toEqual([
      ['Sciarpa', 25, 'https://negozio.example/sciarpa'],
      ['Libro', null, ''],
    ])
    await waitFor(() => !!s.wishes[0].foto)
    expect(await text(s.wishes[0].foto)).toBe('foto-sciarpa')
    await waitFor(() => !!S.avatarOf(F))
    expect(await text(S.avatarOf(F))).toBe('avatar-giulia')
  })

  it('rivelazione solo la prima volta; il badge segnala l’estrazione finché non la vedo', async () => {
    await S.loadGroups()
    expect(S.isRevealed(GID)).toBe(false)
    expect(S.badgeCount.value).toBe(1)
    S.markRevealed(GID)
    expect(S.isRevealed(GID)).toBe(true)
    expect(S.badgeCount.value).toBe(0)
    expect(JSON.parse(localStorage.getItem(`pop:santa-revealed:${A}`))[GID]).toBe(S.groupById(GID).drawnAt)
  })

  it('stato del regalo e nota privata: solo sulla mia riga', async () => {
    await S.setGift(GID, { giftStatus: 'bought' })
    await S.setGift(GID, { giftNote: '  Sciarpa blu, 25 €  ' })
    expect(server.santaAssignments.find((a) => a.giver_id === A)).toMatchObject({ gift_status: 'bought', gift_note: 'Sciarpa blu, 25 €' })
    expect(server.santaAssignments.filter((a) => a.giver_id !== A).every((a) => a.gift_status === 'todo')).toBe(true)
    expect(S.groupState(GID).data.assignment).toMatchObject({ giftStatus: 'bought', giftNote: 'Sciarpa blu, 25 €' })
    await expect(S.setGift(GID, { giftStatus: 'perso' })).rejects.toThrow('Stato non valido.')
  })

  it('il destinatario sceglie una categoria: vedo solo quella', async () => {
    await asUser(F, () => S.setWishlistFilter(GID, 'Libri'))
    await S.loadGroup(GID)
    const s = S.groupState(GID)
    expect(s.data.assignment.wishlistFilter).toBe('Libri')
    expect(s.wishes.map((w) => w.nome)).toEqual(['Libro'])
    await asUser(F, () => S.setWishlistFilter(GID, null))
    await S.loadGroup(GID)
  })

  it('dopo l’estrazione non si cambiano le esclusioni: messaggio chiaro', async () => {
    await expect(S.setExclusions(GID, [[F, G]])).rejects.toThrow(/L’estrazione è già stata fatta/)
  })
})

describe('offline', () => {
  it('riaprendo l’app senza rete: gruppo, destinatario, lista e foto dalla cache', async () => {
    network.online = false
    server.offline = true
    vi.resetModules()
    const fresh = (await import('@/composables/useSanta')).useSanta()
    fresh.start()
    expect(fresh.groups.value.map((g) => g.name)).toEqual(['Natale amici'])
    expect(fresh.groupsStale.value).toBe(true)
    const s = fresh.groupState(GID)
    expect(s.loaded).toBe(true)
    expect(s.data.assignment.displayName).toBe('giulia')
    expect(s.wishes.map((w) => w.nome)).toEqual(['Sciarpa', 'Libro'])
    await waitFor(() => !!s.wishes[0]?.foto)
    expect(await text(s.wishes[0].foto)).toBe('foto-sciarpa')
    await waitFor(() => !!fresh.avatarOf(F))
    expect(fresh.isRevealed(GID)).toBe(true) // la rivelazione non si ripete
    // senza rete niente modifiche, con un messaggio comprensibile
    await expect(fresh.draw(GID)).rejects.toThrow(/offline|connessione/i)
    await expect(fresh.setGift(GID, { giftStatus: 'given' })).rejects.toThrow(/offline|connessione/i)
    network.online = true
    server.offline = false
  })
})

describe('nuova estrazione e uscite', () => {
  it('rifatta l’estrazione: nuovo abbinamento e di nuovo da rivelare', async () => {
    drawOrder = [A, G, F, N] // ora faccio il regalo a luca
    await S.draw(GID)
    await S.loadGroups()
    expect(S.groupState(GID).data.assignment.displayName).toBe('luca')
    expect(S.isRevealed(GID)).toBe(false)
    expect(S.badgeCount.value).toBe(1)
  })

  it('chi esce: il gruppo sparisce, con i suoi dati salvati', async () => {
    await asUser(N, async () => {
      await S.leave(GID)
      expect(S.groups.value.some((g) => g.id === GID)).toBe(false)
    })
    expect(db.groups.get(GID).status).toBe('open') // l'organizzatore deve rifare l'estrazione
  })

  it('senza la migrazione 006 la tab si nasconde senza errori', async () => {
    vi.resetModules()
    const saved = server.rpc.list_santa_groups
    server.rpc.list_santa_groups = () => fail('Could not find the function', 'PGRST202')
    const fresh = (await import('@/composables/useSanta')).useSanta()
    await fresh.loadGroups()
    expect(fresh.supported.value).toBe(false)
    expect(fresh.groupsError.value).toBe('')
    server.rpc.list_santa_groups = saved
  })

  it('uscendo dall’account non restano dati del Secret Santa sul telefono', async () => {
    await S.loadGroup(GID)
    expect(storedKeys().some((k) => k.startsWith('pop:santa'))).toBe(true)
    await auth.signOut()
    await nextTick()
    expect(storedKeys().filter((k) => k.startsWith('pop:santa'))).toEqual([])
    expect(S.groups.value).toEqual([])
    expect(S.badgeCount.value).toBe(0)
  })
})
