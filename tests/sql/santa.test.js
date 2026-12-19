// Migrazione 006: Secret Santa.
// La regola principale: nessuno, nemmeno l'organizzatore, vede gli abbinamenti degli altri.
import { describe, it, expect, beforeAll } from 'vitest'
import { createDb, migrate, as, asAdmin } from './supabaseSim.js'

const O = '11111111-1111-4111-8111-111111111111' // matteo: organizzatore
const A = '22222222-2222-4222-8222-222222222222' // giulia: amica di O
const B = '33333333-3333-4333-8333-333333333333' // luca: amico di O
const C = '44444444-4444-4444-8444-444444444444' // dario: amico di O, rifiuta l'invito
const E = '55555555-5555-4555-8555-555555555555' // elena: non è amica di nessuno, entra con il link
const S = '66666666-6666-4666-8666-666666666666' // sara: estranea, fuori dal gruppo
const MEMBERS = [O, A, B, E]
const NAMES = { [O]: 'matteo', [A]: 'giulia', [B]: 'luca', [C]: 'dario', [E]: 'elena', [S]: 'sara' }

const W = {
  eLibro: 'eeeeeeee-0000-4000-8000-000000000001',
  eLampada: 'eeeeeeee-0000-4000-8000-000000000002',
  ePrivato: 'eeeeeeee-0000-4000-8000-000000000003',
  eEliminato: 'eeeeeeee-0000-4000-8000-000000000004',
  eComprato: 'eeeeeeee-0000-4000-8000-000000000005',
}

let db
let G // gruppo principale
let inviteCode

const rows = async (q, params) => (await db.query(q, params)).rows
const one = async (q, params) => (await rows(q, params))[0]
const errorOf = async (q, params) => {
  try {
    await db.query(q, params)
  } catch (e) {
    return e
  }
  return null
}
const fails = async (q, re, params) => {
  const err = await errorOf(q, params)
  expect(err, `doveva fallire: ${q}`).toBeTruthy()
  if (re) expect(err.message).toMatch(re)
  return err
}

const asUser = (uid) => as(db, 'authenticated', uid)
const draw = (group = G) => db.query(`select public.draw_santa($1) as ok`, [group])
const allAssignments = async (group = G) => {
  await asAdmin(db)
  return rows(`select giver_id, receiver_id from public.santa_assignments where group_id = $1 order by giver_id`, [group])
}
const groupStatus = async (group = G) => {
  await asAdmin(db)
  return (await one(`select status, drawn_at from public.santa_groups where id = $1`, [group])).status
}

/** Crea un gruppo con O organizzatore e i membri dati già dentro (solo per i test). */
async function groupWith(members, name = 'Prova') {
  await asUser(O)
  const { id } = await one(`select public.create_santa_group($1) as id`, [name])
  await asAdmin(db)
  for (const m of members.filter((u) => u !== O)) {
    await db.query(`insert into public.santa_members (group_id, user_id, status, joined_at) values ($1, $2, 'joined', now())`, [id, m])
  }
  return id
}

/** Verifica che gli abbinamenti siano una permutazione valida senza esclusi. */
function checkValid(assignments, members, exclusions = []) {
  expect(assignments).toHaveLength(members.length)
  expect(new Set(assignments.map((a) => a.giver_id))).toEqual(new Set(members))
  expect(new Set(assignments.map((a) => a.receiver_id))).toEqual(new Set(members))
  const banned = new Set(exclusions.flatMap(([x, y]) => [`${x}>${y}`, `${y}>${x}`]))
  for (const a of assignments) {
    expect(a.giver_id).not.toBe(a.receiver_id)
    expect(banned.has(`${a.giver_id}>${a.receiver_id}`), `esclusione violata ${a.giver_id}→${a.receiver_id}`).toBe(false)
  }
}

beforeAll(async () => {
  db = await createDb()
  await migrate(db)
  await asAdmin(db)
  const users = Object.entries(NAMES).map(([id, name]) => `('${id}', '${name}@example.com', '{"username":"${name}"}')`)
  await db.exec(`
    insert into auth.users values ${users.join(', ')};
    insert into public.friendships (requester_id, addressee_id, status) values
      ('${O}', '${A}', 'accepted'),
      ('${O}', '${B}', 'accepted'),
      ('${C}', '${O}', 'accepted');
    update public.profiles set avatar_path = id::text || '/avatar.jpg', avatar_updated_at = now();
    insert into public.wishes (id, user_id, nome, categoria, foto_path, visible_to_friends, deleted_at, stato) values
      ('${W.eLibro}',     '${E}', 'Libro',     'Libri', '${E}/${W.eLibro}.jpg', true,  null,  'desiderato'),
      ('${W.eLampada}',   '${E}', 'Lampada',   'Casa',  '${E}/${W.eLampada}.jpg', true, null, 'desiderato'),
      ('${W.ePrivato}',   '${E}', 'Segreto',   'Libri', '${E}/${W.ePrivato}.jpg', false, null, 'desiderato'),
      ('${W.eEliminato}', '${E}', 'Vecchio',   'Libri', null, true,  now(), 'desiderato'),
      ('${W.eComprato}',  '${E}', 'Comprato',  'Libri', null, true,  null,  'comprato');
    insert into storage.objects (bucket_id, name) values
      ('wish-photos', '${E}/${W.eLibro}.jpg'),
      ('wish-photos', '${E}/${W.eLampada}.jpg'),
      ('wish-photos', '${E}/${W.ePrivato}.jpg'),
      ('avatars', '${E}/avatar.jpg'),
      ('avatars', '${A}/avatar.jpg'),
      ('avatars', '${S}/avatar.jpg');
  `)
})

describe('migrazione', () => {
  it('RLS attiva e nessun accesso diretto per chi non è collegato', async () => {
    await asAdmin(db)
    const list = await rows(`
      select relname, relrowsecurity from pg_class
      where relnamespace = 'public'::regnamespace and relname like 'santa_%' and relkind = 'r'`)
    expect(list).toHaveLength(5)
    expect(list.every((r) => r.relrowsecurity)).toBe(true)

    await as(db, 'anon')
    for (const t of ['santa_groups', 'santa_members', 'santa_invites', 'santa_exclusions', 'santa_assignments']) {
      await fails(`select * from public.${t}`, /permission denied/)
    }
    for (const fn of [
      `public.draw_santa('${O}')`,
      `public.create_santa_group('x')`,
      `public.join_santa_invite('${'a'.repeat(32)}')`,
      `public.list_santa_groups()`,
      `public.get_santa_group('${O}')`,
    ]) {
      await fails(`select ${fn}`, /permission denied/)
    }
  })

  it('gli utenti non possono scrivere direttamente nelle tabelle (solo stato e nota del proprio regalo)', async () => {
    await asUser(O)
    await fails(`insert into public.santa_groups (name, organizer_id) values ('x', '${O}')`, /permission denied/)
    await fails(`insert into public.santa_members (group_id, user_id) values ('${O}', '${O}')`, /permission denied/)
    await fails(`insert into public.santa_assignments (group_id, giver_id, receiver_id) values ('${O}', '${O}', '${A}')`, /permission denied/)
    await fails(`update public.santa_groups set status = 'drawn'`, /permission denied/)
    await fails(`delete from public.santa_assignments`, /permission denied/)
  })
})

describe('gruppo, inviti e partecipanti', () => {
  it('chi crea il gruppo è l’organizzatore e partecipa', async () => {
    await asUser(O)
    G = (await one(`select public.create_santa_group('Natale amici', '🎄', 30, '2026-12-24', 'Da Giulia', 'Niente calzini') as id`)).id
    const [g] = await rows(`select * from public.list_santa_groups()`)
    expect(g).toMatchObject({ id: G, name: 'Natale amici', emoji: '🎄', is_organizer: true, my_status: 'joined', joined_count: 1, status: 'open' })
    expect(Number(g.budget)).toBe(30)
  })

  it('l’organizzatore invita solo i propri amici', async () => {
    await asUser(O)
    expect((await one(`select public.invite_santa_members($1, $2) as n`, [G, [A, B, C]])).n).toBe(3)
    await fails(`select public.invite_santa_members($1, $2)`, /santa_not_friend/, [G, [S]])
    // un altro membro non può invitare
    await asUser(A)
    await fails(`select public.invite_santa_members($1, $2)`, /santa_not_organizer/, [G, [B]])
  })

  it('gli invitati rispondono: partecipa o rifiuta', async () => {
    await asUser(A)
    expect((await rows(`select my_status from public.list_santa_groups()`))[0].my_status).toBe('invited')
    await db.query(`select public.respond_santa_invite($1, true)`, [G])
    await asUser(C)
    await db.query(`select public.respond_santa_invite($1, false)`, [G])
    expect(await rows(`select * from public.list_santa_groups()`)).toEqual([]) // chi rifiuta non vede più il gruppo
    expect(await rows(`select * from public.santa_groups`)).toEqual([])
  })

  it('meno di 3 partecipanti: l’estrazione non parte', async () => {
    await asUser(O)
    await fails(`select public.draw_santa('${G}')`, /santa_not_enough_members/) // O e A
  })

  it('link d’invito: anteprima senza accesso, poi si entra anche senza essere amici', async () => {
    await asUser(O)
    inviteCode = (await one(`select * from public.create_santa_invite($1)`, [G])).code
    expect(inviteCode).toMatch(/^[0-9a-f]{32}$/)
    // stesso link se lo si chiede di nuovo
    expect((await one(`select * from public.create_santa_invite($1)`, [G])).code).toBe(inviteCode)

    await as(db, 'anon')
    const preview = await one(`select * from public.get_santa_invite_preview($1)`, [inviteCode])
    expect(preview).toMatchObject({ group_name: 'Natale amici', emoji: '🎄', organizer_name: 'matteo', status: 'valid', member_count: 2 })
    expect(Object.keys(preview).sort()).toEqual(
      ['budget', 'emoji', 'exchange_date', 'group_name', 'member_count', 'organizer_avatar', 'organizer_name', 'status'],
    )
    expect((await one(`select status from public.get_santa_invite_preview('nonesiste')`)).status).toBe('not_found')

    await asUser(E)
    expect((await one(`select public.join_santa_invite($1) as id`, [inviteCode])).id).toBe(G)
    expect((await one(`select public.join_santa_invite($1) as id`, [inviteCode])).id).toBe(G) // di nuovo: nessun errore
    await asUser(B)
    await db.query(`select public.respond_santa_invite($1, true)`, [G])
    await asAdmin(db)
    const members = await rows(`select user_id, status from public.santa_members where group_id = $1 order by user_id`, [G])
    expect(members.filter((m) => m.status === 'joined').map((m) => m.user_id).sort()).toEqual([...MEMBERS].sort())
  })

  it('i membri vedono gruppo, partecipanti ed esclusioni; un estraneo niente', async () => {
    await asUser(E)
    const detail = (await one(`select public.get_santa_group($1) as g`, [G])).g
    expect(detail.group).toMatchObject({ name: 'Natale amici', is_organizer: false, my_status: 'joined' })
    expect(detail.members.map((m) => m.display_name)).toEqual(['matteo', 'elena', 'giulia', 'luca']) // organizzatore primo
    expect(detail.members.some((m) => m.status === 'declined')).toBe(false) // chi ha rifiutato: solo l'organizzatore
    expect(detail.assignment).toBeNull()

    await asUser(O)
    const forOrganizer = (await one(`select public.get_santa_group($1) as g`, [G])).g
    expect(forOrganizer.members.find((m) => m.user_id === C).status).toBe('declined')

    await asUser(S)
    expect((await one(`select public.get_santa_group($1) as g`, [G])).g).toBeNull()
    expect(await rows(`select * from public.list_santa_groups()`)).toEqual([])
    for (const t of ['santa_groups', 'santa_members', 'santa_exclusions']) {
      expect(await rows(`select * from public.${t}`), t).toEqual([])
    }
    await fails(`select public.set_santa_exclusions($1, $2)`, /santa_not_organizer/, [G, '[]'])
  })
})

describe('estrazione', () => {
  it('solo l’organizzatore estrae; restituisce solo true, mai gli abbinamenti', async () => {
    await asUser(A)
    await fails(`select public.draw_santa('${G}')`, /santa_not_organizer/)
    await asUser(S)
    await fails(`select public.draw_santa('${G}')`, /santa_not_organizer/)

    await asUser(O)
    const res = await draw()
    expect(res.rows).toEqual([{ ok: true }])
    expect(res.fields.map((f) => f.name)).toEqual(['ok'])
    expect(await groupStatus()).toBe('drawn')
    checkValid(await allAssignments(), MEMBERS)
  })

  it('NESSUNO vede gli abbinamenti altrui, organizzatore compreso (nemmeno con count o join)', async () => {
    const truth = await allAssignments()
    for (const uid of MEMBERS) {
      await asUser(uid)
      const mine = await rows(`select * from public.santa_assignments`)
      expect(mine).toHaveLength(1)
      expect(mine[0].giver_id).toBe(uid)
      expect(mine[0].receiver_id).toBe(truth.find((a) => a.giver_id === uid).receiver_id)
      expect((await one(`select count(*)::int as n from public.santa_assignments`)).n).toBe(1)
      expect((await one(`select count(*)::int as n from public.santa_assignments where giver_id <> $1`, [uid])).n).toBe(0)
      // chi mi fa il regalo? nessuna riga con me come destinatario
      expect((await one(`select count(*)::int as n from public.santa_assignments where receiver_id = $1`, [uid])).n).toBe(0)
      expect(
        (await one(`
          select count(*)::int as n from public.santa_members m
          join public.santa_assignments a on a.group_id = m.group_id and a.giver_id = m.user_id
          where m.group_id = $1`, [G])).n,
      ).toBe(1)
      // il dettaglio del gruppo mostra solo il mio
      const detail = (await one(`select public.get_santa_group($1) as g`, [G])).g
      expect(detail.assignment.receiver_id).toBe(mine[0].receiver_id)
      expect(JSON.stringify(detail)).not.toMatch(/giver/)
    }
    await asUser(S)
    expect(await rows(`select * from public.santa_assignments`)).toEqual([])
  })

  it('il giver aggiorna stato e nota del suo regalo; non quelli degli altri, né il destinatario', async () => {
    await asUser(A)
    const upd = await rows(`update public.santa_assignments set gift_status = 'bought', gift_note = 'Preso il libro' returning gift_status`)
    expect(upd).toEqual([{ gift_status: 'bought' }])
    await fails(`update public.santa_assignments set receiver_id = '${A}'`, /permission denied/)
    await fails(`update public.santa_assignments set gift_status = 'perso'`, /santa_assignments_gift_status_values/)

    await asUser(O)
    const touched = await rows(`update public.santa_assignments set gift_note = 'curiosare' where giver_id = $1 returning giver_id`, [A])
    expect(touched).toEqual([])
    await asAdmin(db)
    expect((await one(`select gift_note from public.santa_assignments where giver_id = $1`, [A])).gift_note).toBe('Preso il libro')
  })

  it('dopo l’estrazione non si aggiungono membri né si cambiano le esclusioni', async () => {
    await asUser(O)
    await fails(`select public.invite_santa_members($1, $2)`, /santa_already_drawn/, [G, [C]])
    await fails(`select public.set_santa_exclusions($1, $2)`, /santa_already_drawn/, [G, JSON.stringify([[A, B]])])
    await fails(`select * from public.create_santa_invite($1)`, /santa_already_drawn/, [G])
    await asUser(S)
    await fails(`select public.join_santa_invite($1)`, /santa_already_drawn/, [inviteCode])
    await as(db, 'anon')
    expect((await one(`select status from public.get_santa_invite_preview($1)`, [inviteCode])).status).toBe('drawn')
  })
})

describe('lista del destinatario', () => {
  let giverOfE, otherMember

  beforeAll(async () => {
    const truth = await allAssignments()
    giverOfE = truth.find((a) => a.receiver_id === E).giver_id
    otherMember = MEMBERS.find((u) => u !== E && u !== giverOfE && u !== O) ?? MEMBERS.find((u) => u !== E && u !== giverOfE)
  })

  it('il giver vede i desideri del destinatario (visibili, non eliminati, non comprati), foto e avatar', async () => {
    await asUser(giverOfE)
    const wishes = await rows(`select nome from public.list_santa_wishes($1)`, [G])
    expect(wishes.map((w) => w.nome).sort()).toEqual(['Lampada', 'Libro'])
    expect((await rows(`select nome from public.wishes where user_id = $1 order by nome`, [E])).map((w) => w.nome)).toEqual(['Lampada', 'Libro'])
    const photos = await rows(`select name from storage.objects where bucket_id = 'wish-photos' and name like $1 order by name`, [`${E}/%`])
    expect(photos.map((p) => p.name)).toEqual([`${E}/${W.eLibro}.jpg`, `${E}/${W.eLampada}.jpg`].sort())
    expect(await rows(`select name from storage.objects where bucket_id = 'avatars' and name = $1`, [`${E}/avatar.jpg`])).toHaveLength(1)
  })

  it('un altro membro non vede i desideri né le foto (gli avatar dei compagni di gruppo sì)', async () => {
    await asUser(otherMember)
    expect(await rows(`select nome from public.list_santa_wishes($1)`, [G])).not.toContainEqual({ nome: 'Lampada' })
    expect(await rows(`select nome from public.wishes where user_id = $1`, [E])).toEqual([])
    expect(await rows(`select name from storage.objects where bucket_id = 'wish-photos' and name like $1`, [`${E}/%`])).toEqual([])
    expect(await rows(`select name from storage.objects where bucket_id = 'avatars' and name = $1`, [`${E}/avatar.jpg`])).toHaveLength(1)
  })

  it('un estraneo non vede nulla, nemmeno gli avatar', async () => {
    await asUser(S)
    expect(await rows(`select nome from public.wishes where user_id = $1`, [E])).toEqual([])
    expect(await rows(`select name from storage.objects where bucket_id = 'avatars' and name = $1`, [`${E}/avatar.jpg`])).toEqual([])
    expect(await rows(`select * from public.list_santa_wishes($1)`, [G])).toEqual([])
  })

  it('con una categoria scelta, il giver vede solo quella', async () => {
    await asUser(E)
    await db.query(`select public.set_santa_wishlist_filter($1, 'Libri')`, [G])
    await asUser(giverOfE)
    expect((await rows(`select nome from public.list_santa_wishes($1)`, [G])).map((w) => w.nome)).toEqual(['Libro'])
    expect((await rows(`select nome from public.wishes where user_id = $1`, [E])).map((w) => w.nome)).toEqual(['Libro'])
    expect((await rows(`select name from storage.objects where bucket_id = 'wish-photos' and name like $1`, [`${E}/%`])).map((p) => p.name)).toEqual([`${E}/${W.eLibro}.jpg`])
    await asUser(E)
    await db.query(`select public.set_santa_wishlist_filter($1, '')`, [G]) // di nuovo tutti
    await asUser(giverOfE)
    expect(await rows(`select nome from public.list_santa_wishes($1)`, [G])).toHaveLength(2)
  })
})

describe('esclusioni ed estrazioni ripetute', () => {
  it('su molte estrazioni casuali: mai sé stessi, mai le coppie escluse, risultati diversi', async () => {
    const people = [O, A, B, E, C, S]
    const group = await groupWith(people, 'Parenti')
    const exclusions = [[A, B], [O, E], [C, S]]
    await asUser(O)
    expect((await one(`select public.set_santa_exclusions($1, $2) as n`, [group, JSON.stringify(exclusions)])).n).toBe(3)
    const seen = new Set()
    for (let i = 0; i < 60; i++) {
      await asUser(O)
      await draw(group)
      const result = await allAssignments(group)
      checkValid(result, people, exclusions)
      seen.add(result.map((a) => `${a.giver_id}>${a.receiver_id}`).join())
    }
    expect(seen.size).toBeGreaterThan(5) // casuale, non sempre lo stesso abbinamento
  })

  it('esclusioni impossibili: errore chiaro e gli abbinamenti precedenti restano', async () => {
    const group = await groupWith([O, A, B], 'Tre')
    await asUser(O)
    await draw(group)
    const before = await allAssignments(group)
    await asUser(O)
    await db.query(`select public.reset_santa_draw($1)`, [group])
    expect(await allAssignments(group)).toEqual([])
    expect(await groupStatus(group)).toBe('open')
    // O e A non si possono pescare: A e O dovrebbero entrambi fare il regalo a B
    await asUser(O)
    await db.query(`select public.set_santa_exclusions($1, $2)`, [group, JSON.stringify([[O, A]])])
    await fails(`select public.draw_santa('${group}')`, /santa_draw_impossible/)
    expect(await groupStatus(group)).toBe('open')
    expect(before).toHaveLength(3)
  })

  it('un’estrazione rifatta che non riesce non cancella quella valida', async () => {
    const group = await groupWith([O, A, B, E], 'Quattro')
    await asUser(O)
    await draw(group)
    const before = await allAssignments(group)
    // E escluso con tutti: nessuno può fargli il regalo (bisogna prima annullare per cambiarle)
    await asAdmin(db)
    for (const u of [O, A, B]) {
      await db.query(`insert into public.santa_exclusions values ($1, least($2::uuid, $3::uuid), greatest($2::uuid, $3::uuid))`, [group, u, E])
    }
    await asUser(O)
    await fails(`select public.draw_santa('${group}')`, /santa_draw_impossible/)
    expect(await allAssignments(group)).toEqual(before)
    expect(await groupStatus(group)).toBe('drawn')
  })

  it('esclusioni non valide: membri estranei o coppie malformate', async () => {
    const group = await groupWith([O, A, B], 'Valide')
    await asUser(O)
    await fails(`select public.set_santa_exclusions($1, $2)`, /santa_bad_exclusions/, [group, JSON.stringify([[A, S]])])
    await fails(`select public.set_santa_exclusions($1, $2)`, /santa_bad_exclusions/, [group, JSON.stringify([[A, A]])])
    await fails(`select public.set_santa_exclusions($1, $2)`, /santa_bad_exclusions/, [group, JSON.stringify([['x', 'y']])])
    await fails(`select public.set_santa_exclusions($1, $2)`, /santa_bad_exclusions/, [group, JSON.stringify({ a: 1 })])
  })

  it('un gruppo grande con molte esclusioni si estrae in fretta', async () => {
    await asAdmin(db)
    const many = Array.from({ length: 40 }, (_, i) => `77777777-0000-4000-8000-${String(i).padStart(12, '0')}`)
    for (const id of many) await db.query(`insert into auth.users values ($1, $2, $3)`, [id, `${id}@x.it`, { username: `u${id.slice(-6)}` }])
    const group = await groupWith([O, ...many], 'Grande')
    const people = [O, ...many]
    // ognuno escluso con i due vicini (es. coppie in casa)
    const exclusions = people.map((u, i) => [u, people[(i + 1) % people.length]])
    await asUser(O)
    await db.query(`select public.set_santa_exclusions($1, $2)`, [group, JSON.stringify(exclusions)])
    const t = Date.now()
    await draw(group)
    expect(Date.now() - t).toBeLessThan(5000)
    checkValid(await allAssignments(group), people, exclusions)
  })
})

describe('uscite', () => {
  it('chi esce dopo l’estrazione: abbinamenti azzerati e gruppo di nuovo aperto', async () => {
    expect(await groupStatus()).toBe('drawn')
    await asUser(B)
    await db.query(`select public.leave_santa_group($1)`, [G])
    expect(await allAssignments()).toEqual([])
    expect(await groupStatus()).toBe('open')
    await asUser(B)
    expect((await rows(`select id from public.list_santa_groups()`)).map((g) => g.id)).not.toContain(G)
    // il giver di prima non vede più la lista
    await asUser(A)
    expect(await rows(`select * from public.santa_assignments where group_id = $1`, [G])).toEqual([])
  })

  it('l’organizzatore non può uscire (può archiviare o eliminare)', async () => {
    await asUser(O)
    await fails(`select public.leave_santa_group($1)`, /santa_organizer_cannot_leave/, [G])
  })

  it('account eliminato dopo l’estrazione: stessa cosa', async () => {
    const group = await groupWith([O, A, B, S], 'Con Sara')
    await asUser(O)
    await draw(group)
    await asAdmin(db)
    await db.query(`delete from auth.users where id = $1`, [S])
    expect(await allAssignments(group)).toEqual([])
    expect(await groupStatus(group)).toBe('open')
  })

  it('archiviato: sola lettura, il link non vale più, la lista del destinatario non si vede più', async () => {
    await asAdmin(db)
    await db.query(`insert into public.santa_members (group_id, user_id, status, joined_at) values ($1, $2, 'joined', now())`, [G, B])
    await asUser(O)
    await draw()
    await db.query(`select public.archive_santa_group($1)`, [G])
    await fails(`select public.draw_santa('${G}')`, /santa_group_archived/)
    await fails(`select public.update_santa_group($1, 'Nuovo nome')`, /santa_group_archived/, [G])
    await as(db, 'anon')
    expect((await one(`select status from public.get_santa_invite_preview($1)`, [inviteCode])).status).toBe('archived')
    const giverOfE = (await allAssignments()).find((a) => a.receiver_id === E).giver_id
    await asUser(giverOfE)
    expect(await rows(`select * from public.list_santa_wishes($1)`, [G])).toEqual([])
    expect((await one(`select public.get_santa_group($1) as g`, [G])).g.assignment.receiver_id).toBe(E)
  })

  it('eliminare il gruppo cancella tutto; solo l’organizzatore può farlo', async () => {
    await asUser(A)
    await fails(`select public.delete_santa_group($1)`, /santa_not_organizer/, [G])
    await asUser(O)
    await db.query(`select public.delete_santa_group($1)`, [G])
    await asAdmin(db)
    for (const t of ['santa_members', 'santa_invites', 'santa_exclusions', 'santa_assignments']) {
      expect((await one(`select count(*)::int as n from public.${t} where group_id = $1`, [G])).n, t).toBe(0)
    }
  })
})
