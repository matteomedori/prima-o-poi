// Migrazione 005: prenotazione dei regali ("Lo prendo io").
// La regola principale: il proprietario non deve MAI sapere se un suo desiderio è prenotato.
import { describe, it, expect, beforeAll } from 'vitest'
import { createDb, migrate, as, asAdmin } from './supabaseSim.js'

const O = '11111111-1111-4111-8111-111111111111' // matteo: proprietario dei desideri
const B = '22222222-2222-4222-8222-222222222222' // giulia: amica di O e di C
const C = '33333333-3333-4333-8333-333333333333' // luca: amico di O e di B
const D = '44444444-4444-4444-8444-444444444444' // dario: amico di O, non di B
const S = '55555555-5555-4555-8555-555555555555' // sara: estranea
const P = '66666666-6666-4666-8666-666666666666' // paolo: richiesta di amicizia ad O in attesa

const W = {
  lamp: 'aaaaaaaa-0000-4000-8000-000000000001',
  book: 'aaaaaaaa-0000-4000-8000-000000000002',
  free: 'aaaaaaaa-0000-4000-8000-000000000003',
  private: 'aaaaaaaa-0000-4000-8000-000000000004',
  deleted: 'aaaaaaaa-0000-4000-8000-000000000005',
  bought: 'aaaaaaaa-0000-4000-8000-000000000006',
  toDelete: 'aaaaaaaa-0000-4000-8000-000000000007',
  renamed: 'aaaaaaaa-0000-4000-8000-000000000008',
  ofB: 'bbbbbbbb-0000-4000-8000-000000000001', // desiderio di giulia
}

let db
const rows = async (q, params) => (await db.query(q, params)).rows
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

const reserve = (wish) => db.query(`insert into public.reservations (wish_id) values ($1)`, [wish])
const allReservations = async () => {
  await asAdmin(db)
  return rows(`select wish_id, reserved_by, wish_owner_id, status, note from public.reservations order by wish_id`)
}

beforeAll(async () => {
  db = await createDb()
  await migrate(db)

  await db.exec(`
    insert into auth.users values
      ('${O}', 'matteo@example.com', '{"username":"matteo"}'),
      ('${B}', 'giulia@example.com', '{"username":"giulia"}'),
      ('${C}', 'luca@example.com',   '{"username":"luca"}'),
      ('${D}', 'dario@example.com',  '{"username":"dario"}'),
      ('${S}', 'sara@example.com',   '{"username":"sara"}'),
      ('${P}', 'paolo@example.com',  '{"username":"paolo"}');
    insert into public.friendships (requester_id, addressee_id, status) values
      ('${O}', '${B}', 'accepted'),
      ('${O}', '${C}', 'accepted'),
      ('${D}', '${O}', 'accepted'),
      ('${B}', '${C}', 'accepted'),
      ('${P}', '${O}', 'pending');
    insert into public.wishes (id, user_id, nome, prezzo, link, foto_path, visible_to_friends, deleted_at, stato) values
      ('${W.lamp}',     '${O}', 'Lampada',  40,  'https://example.com/lampada', '${O}/${W.lamp}.jpg', true, null, 'desiderato'),
      ('${W.book}',     '${O}', 'Libro',    18,  '', null, true,  null,  'desiderato'),
      ('${W.free}',     '${O}', 'Tazza',    9,   '', null, true,  null,  'desiderato'),
      ('${W.private}',  '${O}', 'Segreto',  10,  '', null, false, null,  'desiderato'),
      ('${W.deleted}',  '${O}', 'Vecchio',  10,  '', null, true,  now(), 'desiderato'),
      ('${W.bought}',   '${O}', 'Comprato', 10,  '', null, true,  null,  'comprato'),
      ('${W.toDelete}', '${O}', 'Zaino',    60,  '', null, true,  null,  'desiderato'),
      ('${W.renamed}',  '${O}', 'Cuffie',   80,  '', null, true,  null,  'desiderato'),
      ('${W.ofB}',      '${B}', 'Sciarpa',  25,  '', null, true,  null,  'desiderato');
  `)
})

describe('migrazione', () => {
  it('attiva la RLS e non dà nessun permesso agli utenti non collegati', async () => {
    await asAdmin(db)
    const [t] = await rows(`select relrowsecurity from pg_class where oid = 'public.reservations'::regclass`)
    expect(t.relrowsecurity).toBe(true)
    const [anon] = await rows(`
      select has_table_privilege('anon', 'public.reservations', 'select, insert, update, delete') as any,
             has_function_privilege('anon', 'public.list_my_reservations()', 'execute') as fn`)
    expect(anon).toEqual({ any: false, fn: false })
  })

  it('nessuno può leggere dalla tabella la nota privata o chi ha prenotato', async () => {
    await asAdmin(db)
    const [p] = await rows(`
      select has_column_privilege('authenticated', 'public.reservations', 'note', 'select') as note,
             has_column_privilege('authenticated', 'public.reservations', 'reserved_by', 'select') as by,
             has_column_privilege('authenticated', 'public.reservations', 'status', 'select') as status`)
    expect(p).toEqual({ note: false, by: false, status: true })
    await as(db, 'authenticated', B)
    await fails('select * from public.reservations', /permission denied/)
  })

  it('una sola prenotazione per desiderio (vincolo unico)', async () => {
    await asAdmin(db)
    const [c] = await rows(`
      select count(*)::int as n from pg_constraint
      where conrelid = 'public.reservations'::regclass and contype = 'u'
        and pg_get_constraintdef(oid) = 'UNIQUE (wish_id)'`)
    expect(c.n).toBe(1)
  })
})

describe('prenotare', () => {
  it('un amico prenota un desiderio libero; il proprietario lo imposta il server', async () => {
    await as(db, 'authenticated', B)
    expect((await rows(`select public.can_reserve_wish($1) as ok`, [W.lamp]))[0].ok).toBe(true)
    await reserve(W.lamp)
    expect(await allReservations()).toEqual([
      { wish_id: W.lamp, reserved_by: B, wish_owner_id: O, status: 'reserved', note: null },
    ])
  })

  it('non si può scegliere il proprietario, chi prenota o lo stato', async () => {
    await as(db, 'authenticated', B)
    await fails(`insert into public.reservations (wish_id, wish_owner_id) values ('${W.book}', '${C}')`, /permission denied/)
    await fails(`insert into public.reservations (wish_id, reserved_by) values ('${W.book}', '${C}')`, /permission denied/)
    await fails(`insert into public.reservations (wish_id, status) values ('${W.book}', 'purchased')`, /permission denied/)
  })

  it('impossibile prenotare due volte lo stesso desiderio', async () => {
    await as(db, 'authenticated', C)
    expect((await rows(`select public.can_reserve_wish($1) as ok`, [W.lamp]))[0].ok).toBe(false)
    await fails(`insert into public.reservations (wish_id) values ('${W.lamp}')`, /row-level security/)
    // anche se due amici prenotano nello stesso istante, il vincolo unico ne lascia passare uno
    await asAdmin(db)
    await fails(
      `insert into public.reservations (wish_id, reserved_by) values ('${W.lamp}', '${C}')`,
      /reservations_one_per_wish/,
    )
    expect(await allReservations()).toHaveLength(1)
  })

  it('impossibile prenotare un desiderio privato, eliminato o già comprato dal proprietario', async () => {
    await as(db, 'authenticated', C)
    for (const wish of [W.private, W.deleted, W.bought]) {
      expect((await rows(`select public.can_reserve_wish($1) as ok`, [wish]))[0].ok).toBe(false)
      await fails(`insert into public.reservations (wish_id) values ('${wish}')`, /row-level security/)
    }
  })

  it('un non amico non può prenotare né vedere (estraneo o richiesta in attesa)', async () => {
    for (const who of [S, P]) {
      await as(db, 'authenticated', who)
      expect((await rows(`select public.can_reserve_wish($1) as ok`, [W.book]))[0].ok).toBe(false)
      await fails(`insert into public.reservations (wish_id) values ('${W.book}')`, /row-level security/)
      expect(await rows(`select id, wish_id, wish_owner_id, status from public.reservations`)).toEqual([])
      expect(await rows(`select * from public.list_friend_reservations($1)`, [O])).toEqual([])
      expect(await rows(`select * from public.list_my_reservations()`)).toEqual([])
    }
  })

  it('né un desiderio inesistente', async () => {
    await as(db, 'authenticated', B)
    await fails(`insert into public.reservations (wish_id) values ('cccccccc-0000-4000-8000-000000000000')`, /row-level security/)
  })
})

describe('il proprietario non vede MAI le prenotazioni', () => {
  beforeAll(async () => {
    // C prenota il libro e lo segna come comprato: ce ne sono di tutti i tipi
    await as(db, 'authenticated', C)
    await reserve(W.book)
    await db.query(`update public.reservations set status = 'purchased', note = 'preso in libreria' where wish_id = $1`, [W.book])
  })

  it('né leggendo la tabella, né contando', async () => {
    await as(db, 'authenticated', O)
    expect(await rows(`select id, wish_id, wish_owner_id, status from public.reservations`)).toEqual([])
    expect(await rows(`select id, wish_id, status from public.reservations where wish_id = $1`, [W.lamp])).toEqual([])
    expect((await rows(`select count(*)::int as n from public.reservations`))[0].n).toBe(0)
    expect((await rows(`select exists (select 1 from public.reservations where wish_owner_id = $1) as e`, [O]))[0].e).toBe(false)
  })

  it('né con una join sui suoi desideri', async () => {
    await as(db, 'authenticated', O)
    const joined = await rows(`
      select w.id, r.id as reservation
      from public.wishes w left join public.reservations r on r.wish_id = w.id
      where w.user_id = $1`, [O])
    expect(joined.length).toBeGreaterThan(0)
    expect(joined.every((r) => r.reservation === null)).toBe(true)
  })

  it('né con le funzioni (RPC)', async () => {
    await as(db, 'authenticated', O)
    expect(await rows(`select * from public.list_my_reservations()`)).toEqual([])
    expect(await rows(`select * from public.list_friend_reservations($1)`, [O])).toEqual([])
    // can_reserve_wish risponde false sia per un desiderio prenotato sia per uno libero
    const answers = await rows(
      `select public.can_reserve_wish(id) as ok from public.wishes where id = any($1) order by id`,
      [[W.lamp, W.free]],
    )
    expect(answers.map((a) => a.ok)).toEqual([false, false])
  })

  it('né dagli errori: prenotare un suo desiderio dà lo stesso errore, prenotato o no', async () => {
    await as(db, 'authenticated', O)
    const reserved = await errorOf(`insert into public.reservations (wish_id) values ('${W.lamp}')`)
    const free = await errorOf(`insert into public.reservations (wish_id) values ('${W.free}')`)
    expect(reserved?.message).toMatch(/row-level security/)
    expect(reserved.message).toBe(free.message)
    expect(reserved.code).toBe(free.code)
  })

  it('né modificando o annullando (nessuna riga toccata, nessun errore)', async () => {
    await as(db, 'authenticated', O)
    const upd = await db.query(`update public.reservations set status = 'reserved' where wish_id = $1`, [W.book])
    const del = await db.query(`delete from public.reservations where wish_id = $1`, [W.lamp])
    expect(upd.affectedRows).toBe(0)
    expect(del.affectedRows).toBe(0)
    expect((await allReservations()).map((r) => r.wish_id)).toEqual([W.lamp, W.book].sort())
  })

  it('né modificando i suoi desideri (anche cambiando l’id, la prenotazione segue senza errori)', async () => {
    await as(db, 'authenticated', D)
    await reserve(W.renamed)
    await as(db, 'authenticated', O)
    const renamedTo = 'aaaaaaaa-0000-4000-8000-0000000000ff'
    await db.query(`update public.wishes set id = $1, nome = 'Cuffie nuove', updated_at = now() where id = $2`, [renamedTo, W.renamed])
    await db.query(`update public.wishes set note = 'blu', updated_at = now() where id = $1`, [W.lamp])
    const ofD = (await allReservations()).filter((r) => r.reserved_by === D)
    expect(ofD.map((r) => r.wish_id)).toEqual([renamedTo])
    W.renamed = renamedTo
  })

  it('i dati dei suoi desideri non contengono nulla sulle prenotazioni', async () => {
    await as(db, 'authenticated', O)
    const [w] = await rows(`select * from public.wishes where id = $1`, [W.lamp])
    expect(Object.keys(w).some((k) => /reserv|prenot/i.test(k))).toBe(false)
  })
})

describe('cosa vedono gli amici', () => {
  it('un amico vede la prenotazione di un altro amico, e chi è se sono amici', async () => {
    await as(db, 'authenticated', C)
    expect((await rows(`select wish_id, status from public.reservations where wish_id = $1`, [W.lamp]))).toEqual([
      { wish_id: W.lamp, status: 'reserved' },
    ])
    const list = await rows(`select * from public.list_friend_reservations($1) order by wish_id`, [O])
    expect(list).toEqual([
      { wish_id: W.lamp, status: 'reserved', mine: false, reserved_by: B },
      { wish_id: W.book, status: 'purchased', mine: true, reserved_by: C },
      { wish_id: W.renamed, status: 'reserved', mine: false, reserved_by: null }, // D non è amico di C
    ].sort((a, b) => a.wish_id.localeCompare(b.wish_id)))
  })

  it('chi non è amico di chi ha prenotato vede solo che è prenotato', async () => {
    await as(db, 'authenticated', D)
    const lamp = (await rows(`select * from public.list_friend_reservations($1)`, [O])).find((r) => r.wish_id === W.lamp)
    expect(lamp).toEqual({ wish_id: W.lamp, status: 'reserved', mine: false, reserved_by: null })
  })

  it('la nota privata la vede solo chi ha prenotato', async () => {
    await as(db, 'authenticated', B)
    await fails(`select note from public.reservations`, /permission denied/)
    expect(await rows(`select * from public.list_my_reservations()`)).toHaveLength(1)
    expect((await rows(`select note from public.list_my_reservations()`))[0].note).toBeNull()
    await as(db, 'authenticated', C)
    const [mine] = await rows(`select * from public.list_my_reservations()`)
    expect(mine).toMatchObject({ wish_id: W.book, owner_id: O, owner_username: 'matteo', status: 'purchased', note: 'preso in libreria', available: true, nome: 'Libro' })
    expect(Number(mine.prezzo)).toBe(18)
  })
})

describe('modificare e annullare', () => {
  it('solo chi ha prenotato: gli altri amici non toccano nulla', async () => {
    await as(db, 'authenticated', C)
    expect((await db.query(`update public.reservations set status = 'purchased' where wish_id = $1`, [W.lamp])).affectedRows).toBe(0)
    expect((await db.query(`delete from public.reservations where wish_id = $1`, [W.lamp])).affectedRows).toBe(0)
    expect((await allReservations()).find((r) => r.wish_id === W.lamp)).toMatchObject({ reserved_by: B, status: 'reserved' })
  })

  it('chi ha prenotato cambia stato e nota, ma non il resto', async () => {
    await as(db, 'authenticated', B)
    const res = await db.query(`update public.reservations set status = 'purchased', note = 'colore blu' where wish_id = $1`, [W.lamp])
    expect(res.affectedRows).toBe(1)
    await fails(`update public.reservations set reserved_by = '${C}' where wish_id = '${W.lamp}'`, /permission denied/)
    await fails(`update public.reservations set wish_id = '${W.free}' where wish_id = '${W.lamp}'`, /permission denied/)
    await fails(`update public.reservations set status = 'regalato' where wish_id = '${W.lamp}'`, /reservations_status_values/)
    expect((await allReservations()).find((r) => r.wish_id === W.lamp)).toMatchObject({ status: 'purchased', note: 'colore blu' })
  })

  it('la nota ha una lunghezza massima', async () => {
    await as(db, 'authenticated', B)
    await fails(`update public.reservations set note = repeat('x', 501) where wish_id = '${W.lamp}'`, /reservations_note_length/)
  })

  it('chi ha prenotato annulla, e il desiderio torna libero', async () => {
    await as(db, 'authenticated', B)
    await db.query(`update public.reservations set status = 'reserved' where wish_id = $1`, [W.lamp])
    expect((await db.query(`delete from public.reservations where wish_id = $1`, [W.lamp])).affectedRows).toBe(1)
    await as(db, 'authenticated', C)
    expect((await rows(`select public.can_reserve_wish($1) as ok`, [W.lamp]))[0].ok).toBe(true)
    await as(db, 'authenticated', B)
    await reserve(W.lamp) // la riprende
  })
})

describe('desiderio comprato o eliminato dal proprietario', () => {
  it('chi aveva prenotato lo vede "non più disponibile", senza link né foto', async () => {
    await as(db, 'authenticated', B)
    await reserve(W.toDelete)
    let mine = await rows(`select wish_id, available, link, foto_path from public.list_my_reservations() order by wish_id`)
    expect(mine.every((r) => r.available)).toBe(true)
    expect(mine.find((r) => r.wish_id === W.lamp)).toMatchObject({ link: 'https://example.com/lampada', foto_path: `${O}/${W.lamp}.jpg` })

    await as(db, 'authenticated', O)
    await db.query(`update public.wishes set stato = 'comprato', data_acquisto = now(), updated_at = now() where id = $1`, [W.lamp])
    await db.query(`update public.wishes set deleted_at = now(), updated_at = now() where id = $1`, [W.toDelete])

    await as(db, 'authenticated', B)
    mine = await rows(`select wish_id, available, nome, link, foto_path from public.list_my_reservations() order by wish_id`)
    expect(mine).toEqual([
      { wish_id: W.lamp, available: false, nome: 'Lampada', link: null, foto_path: null },
      { wish_id: W.toDelete, available: false, nome: 'Zaino', link: null, foto_path: null },
    ])
  })

  it('e può rimuoverlo dai suoi regali', async () => {
    await as(db, 'authenticated', B)
    expect((await db.query(`delete from public.reservations where wish_id = $1`, [W.toDelete])).affectedRows).toBe(1)
    expect((await rows(`select wish_id from public.list_my_reservations()`)).map((r) => r.wish_id)).toEqual([W.lamp])
  })

  it('gli altri amici non vedono le prenotazioni dei desideri eliminati', async () => {
    await as(db, 'authenticated', O)
    await db.query(`update public.wishes set deleted_at = now(), updated_at = now() where id = $1`, [W.book])
    await as(db, 'authenticated', B)
    expect(await rows(`select id, wish_id, wish_owner_id, status from public.reservations where wish_id = $1`, [W.book])).toEqual([])
    expect((await rows(`select * from public.list_friend_reservations($1)`, [O])).map((r) => r.wish_id)).not.toContain(W.book)
  })
})

describe('amicizia rimossa', () => {
  it('cancella le prenotazioni tra i due, in entrambe le direzioni, e non le altre', async () => {
    await as(db, 'authenticated', O)
    await reserve(W.ofB) // O prenota un desiderio di B
    expect((await allReservations()).map((r) => [r.reserved_by, r.wish_owner_id])).toEqual(
      expect.arrayContaining([[B, O], [O, B], [C, O], [D, O]]),
    )

    await as(db, 'authenticated', O)
    await db.query(`delete from public.friendships where '${B}' in (requester_id, addressee_id)`)

    const left = (await allReservations()).map((r) => [r.reserved_by, r.wish_owner_id])
    expect(left).not.toContainEqual([B, O])
    expect(left).not.toContainEqual([O, B])
    expect(left).toContainEqual([C, O])
    expect(left).toContainEqual([D, O])

    await as(db, 'authenticated', B)
    expect(await rows(`select * from public.list_my_reservations()`)).toEqual([])
  })
})
