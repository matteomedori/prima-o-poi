// Migrazione 002 (amici): chi vede cosa, richieste, inviti e ricerca profili.
import { describe, it, expect, beforeAll } from 'vitest'
import { createDb, migrate, as, asAdmin } from './supabaseSim.js'

const A = '11111111-1111-4111-8111-111111111111' // matteo: proprietario dei desideri
const B = '22222222-2222-4222-8222-222222222222' // giulia: amica (accettata)
const C = '33333333-3333-4333-8333-333333333333' // luca: richiesta in attesa con A
const D = '44444444-4444-4444-8444-444444444444' // estraneo
const E = '55555555-5555-4555-8555-555555555555' // anna: arriva con un invito
const F = '66666666-6666-4666-8666-666666666666' // marco_x: per gli inviti scaduti/usati

const W = {
  visible: 'aaaaaaaa-0000-4000-8000-000000000001',
  private: 'aaaaaaaa-0000-4000-8000-000000000002',
  deleted: 'aaaaaaaa-0000-4000-8000-000000000003',
  bought: 'aaaaaaaa-0000-4000-8000-000000000004',
}
const photo = (wish) => `${A}/${wish}.jpg`

let db
const rows = async (q, params) => (await db.query(q, params)).rows
const count = async (q) => (await rows(q))[0].n
const fails = async (q, re) => {
  let err
  try {
    await db.query(q)
  } catch (e) {
    err = e
  }
  expect(err, `doveva fallire: ${q}`).toBeTruthy()
  if (re) expect(err.message).toMatch(re)
  return err
}

/** Desideri di A e foto visibili all'utente corrente */
const visibleWishesOfA = async () =>
  (await rows(`select id from public.wishes where user_id = '${A}' order by id`)).map((r) => r.id)
const visiblePhotosOfA = async () =>
  (await rows(`select name from storage.objects where name like '${A}/%' order by name`)).map((r) => r.name)

beforeAll(async () => {
  db = await createDb()
  await migrate(db)

  await db.exec(`
    insert into auth.users values
      ('${A}', 'matteo@example.com', '{"username":"matteo"}'),
      ('${B}', 'giulia@example.com', '{"username":"giulia"}'),
      ('${C}', 'luca@example.com',   '{"username":"luca"}'),
      ('${D}', 'dario@example.com',  '{"username":"dario"}'),
      ('${E}', 'anna@example.com',   '{"username":"anna"}'),
      ('${F}', 'marco@example.com',  '{"username":"marco_x"}');
    insert into public.wishes (id, user_id, nome, foto_path, visible_to_friends, deleted_at, stato) values
      ('${W.visible}', '${A}', 'Lampada',  '${photo(W.visible)}', true,  null,  'desiderato'),
      ('${W.private}', '${A}', 'Segreto',  '${photo(W.private)}', false, null,  'desiderato'),
      ('${W.deleted}', '${A}', 'Vecchio',  '${photo(W.deleted)}', true,  now(), 'desiderato'),
      ('${W.bought}',  '${A}', 'Comprato', null,                  true,  null,  'comprato');
    insert into storage.objects (bucket_id, name) values
      ('wish-photos', '${photo(W.visible)}'),
      ('wish-photos', '${photo(W.private)}'),
      ('wish-photos', '${photo(W.deleted)}');
  `)

  // B chiede l'amicizia ad A e A accetta; C chiede ad A (resta in attesa)
  await as(db, 'authenticated', B)
  await db.query(`insert into public.friendships (addressee_id) values ('${A}')`)
  await as(db, 'authenticated', A)
  await db.query(`update public.friendships set status = 'accepted' where requester_id = '${B}'`)
  await as(db, 'authenticated', C)
  await db.query(`insert into public.friendships (addressee_id) values ('${A}')`)
})

describe('migrazione', () => {
  it('aggiunge visible_to_friends con default true', async () => {
    await asAdmin(db)
    const [col] = await rows(`
      select data_type, is_nullable, column_default from information_schema.columns
      where table_schema = 'public' and table_name = 'wishes' and column_name = 'visible_to_friends'`)
    expect(col).toMatchObject({ data_type: 'boolean', is_nullable: 'NO', column_default: 'true' })
  })

  it('attiva la RLS su tutte le tabelle', async () => {
    await asAdmin(db)
    const list = await rows(`
      select relname, relrowsecurity from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`)
    expect(list.map((r) => r.relname)).toEqual([
      'friend_invites', 'friendships', 'profiles', 'reservations',
      'santa_assignments', 'santa_exclusions', 'santa_groups', 'santa_invites', 'santa_members',
      'wishes',
    ])
    expect(list.every((r) => r.relrowsecurity)).toBe(true)
  })
})

describe('chi vede i desideri e le foto di A', () => {
  it('A vede tutti i propri desideri, anche privati ed eliminati, e tutte le foto', async () => {
    await as(db, 'authenticated', A)
    expect(await visibleWishesOfA()).toEqual(Object.values(W).sort())
    expect(await visiblePhotosOfA()).toHaveLength(3)
  })

  it('un estraneo non vede niente', async () => {
    await as(db, 'authenticated', D)
    expect(await visibleWishesOfA()).toEqual([])
    expect(await visiblePhotosOfA()).toEqual([])
    expect(await count(`select count(*)::int as n from public.profiles where id = '${A}'`)).toBe(0)
  })

  it('un utente non collegato non vede niente', async () => {
    await as(db, 'anon')
    await fails(`select * from public.wishes`, /permission denied/)
    await fails(`select * from public.friendships`, /permission denied/)
    await fails(`select * from public.friend_invites`, /permission denied/)
    expect(await count(`select count(*)::int as n from storage.objects`)).toBe(0)
  })

  it('con una richiesta solo in attesa non si vede niente (in nessuna direzione)', async () => {
    await as(db, 'authenticated', C)
    expect(await visibleWishesOfA()).toEqual([])
    expect(await visiblePhotosOfA()).toEqual([])
    expect(await count(`select count(*)::int as n from public.profiles where id = '${A}'`)).toBe(0)
  })

  it('un amico vede solo i desideri visibili e non eliminati, e solo le loro foto', async () => {
    await as(db, 'authenticated', B)
    expect(await visibleWishesOfA()).toEqual([W.visible, W.bought].sort())
    expect(await visiblePhotosOfA()).toEqual([photo(W.visible)])
    expect(await count(`select count(*)::int as n from public.profiles where id = '${A}'`)).toBe(1)
  })

  it('se A rende privato un desiderio, l’amico non lo vede più (né la sua foto)', async () => {
    await as(db, 'authenticated', A)
    await db.query(
      `update public.wishes set visible_to_friends = false, updated_at = now() + interval '1 second' where id = '${W.visible}'`,
    )
    await as(db, 'authenticated', B)
    expect(await visibleWishesOfA()).toEqual([W.bought])
    expect(await visiblePhotosOfA()).toEqual([])
    await as(db, 'authenticated', A)
    await db.query(
      `update public.wishes set visible_to_friends = true, updated_at = now() + interval '2 seconds' where id = '${W.visible}'`,
    )
  })

  it('una foto il cui nome non corrisponde al desiderio non è visibile all’amico', async () => {
    await asAdmin(db)
    await db.query(`insert into storage.objects (bucket_id, name) values ('wish-photos', '${A}/orfana.jpg')`)
    await as(db, 'authenticated', B)
    expect(await visiblePhotosOfA()).toEqual([photo(W.visible)])
  })
})

describe('nessuno può modificare i desideri altrui', () => {
  it('l’amico non può modificare, eliminare o rendere visibili i desideri di A', async () => {
    await as(db, 'authenticated', B)
    expect(await rows(`update public.wishes set nome = 'hack' where id = '${W.visible}' returning id`)).toEqual([])
    expect(
      await rows(`update public.wishes set visible_to_friends = true where id = '${W.private}' returning id`),
    ).toEqual([])
    await fails(`delete from public.wishes where id = '${W.visible}'`, /permission denied/)
    // upsert con l'id di un desiderio di A (come farebbe la sincronizzazione)
    await fails(
      `insert into public.wishes (id, user_id, nome, updated_at) values ('${W.visible}', '${B}', 'hack', now() + interval '4 minutes')
       on conflict (id) do update set nome = excluded.nome, updated_at = excluded.updated_at`,
      /row-level security/,
    )
    await fails(
      `insert into public.wishes (id, user_id, nome) values (gen_random_uuid(), '${A}', 'finto')`,
      /row-level security/,
    )
    await asAdmin(db)
    const [w] = await rows(`select nome from public.wishes where id = '${W.visible}'`)
    expect(w.nome).toBe('Lampada')
  })

  it('l’amico non può caricare, sostituire o eliminare le foto di A', async () => {
    await as(db, 'authenticated', B)
    await fails(
      `insert into storage.objects (bucket_id, name) values ('wish-photos', '${A}/${W.private}.jpg')`,
      /row-level security/,
    )
    expect(await rows(`update storage.objects set name = name where name like '${A}/%' returning id`)).toEqual([])
    expect(await rows(`delete from storage.objects where name like '${A}/%' returning id`)).toEqual([])
  })
})

describe('richieste di amicizia', () => {
  it('non si può essere amici di se stessi', async () => {
    await as(db, 'authenticated', D)
    await fails(`insert into public.friendships (addressee_id) values ('${D}')`, /row-level security|friendships_not_self/)
  })

  it('non si può creare un’amicizia già accettata o a nome di altri', async () => {
    await as(db, 'authenticated', D)
    await fails(`insert into public.friendships (addressee_id, status) values ('${A}', 'accepted')`, /permission denied/)
    await fails(`insert into public.friendships (requester_id, addressee_id) values ('${B}', '${A}')`, /permission denied/)
  })

  it('una sola richiesta per coppia, in entrambe le direzioni', async () => {
    await as(db, 'authenticated', A)
    await fails(`insert into public.friendships (addressee_id) values ('${C}')`, /duplicate key|unique/)
    await fails(`insert into public.friendships (addressee_id) values ('${B}')`, /duplicate key|unique/)
  })

  it('solo il destinatario può accettare', async () => {
    await as(db, 'authenticated', C) // mittente
    expect(
      await rows(`update public.friendships set status = 'accepted' where requester_id = '${C}' returning id`),
    ).toEqual([])
    await as(db, 'authenticated', D) // estraneo
    expect(await rows(`update public.friendships set status = 'accepted' returning id`)).toEqual([])
    expect(await count(`select count(*)::int as n from public.friendships`)).toBe(0)
  })

  it('i partecipanti non si possono cambiare', async () => {
    await as(db, 'authenticated', A)
    await fails(`update public.friendships set requester_id = '${D}' where requester_id = '${C}'`, /permission denied/)
    await fails(`update public.friendships set accepted_at = now() where requester_id = '${C}'`, /permission denied/)
  })

  it('il destinatario può rifiutare, il mittente annullare', async () => {
    await as(db, 'authenticated', D)
    await db.query(`insert into public.friendships (addressee_id) values ('${E}')`)
    expect(await rows(`delete from public.friendships where addressee_id = '${E}' returning id`)).toHaveLength(1)

    await db.query(`insert into public.friendships (addressee_id) values ('${E}')`)
    await as(db, 'authenticated', E)
    expect(await rows(`delete from public.friendships where requester_id = '${D}' returning id`)).toHaveLength(1)
  })

  it('accettando, accepted_at è impostato dal server e l’amicizia non torna in attesa', async () => {
    await as(db, 'authenticated', D)
    await db.query(`insert into public.friendships (addressee_id) values ('${E}')`)
    await as(db, 'authenticated', E)
    const [f] = await rows(
      `update public.friendships set status = 'accepted' where requester_id = '${D}' returning status, accepted_at`,
    )
    expect(f.status).toBe('accepted')
    expect(f.accepted_at).toBeInstanceOf(Date)
    await asAdmin(db)
    await fails(`update public.friendships set status = 'pending' where requester_id = '${D}'`, /friendship_already_accepted/)
    // entrambi possono rimuovere l'amicizia
    await as(db, 'authenticated', D)
    expect(await rows(`delete from public.friendships where addressee_id = '${E}' returning id`)).toHaveLength(1)
  })

  it('un estraneo non vede né elimina le amicizie altrui', async () => {
    await as(db, 'authenticated', D)
    expect(await count(`select count(*)::int as n from public.friendships`)).toBe(0)
    expect(await rows(`delete from public.friendships returning id`)).toEqual([])
  })

  it('list_friendships restituisce amici e richieste con la direzione giusta', async () => {
    await as(db, 'authenticated', A)
    const list = await rows(`select * from public.list_friendships() order by username`)
    expect(list.map((r) => [r.username, r.direction])).toEqual([
      ['giulia', 'friend'],
      ['luca', 'incoming'],
    ])
    // solo i desideri visibili, non eliminati, da comprare
    expect(list.find((r) => r.username === 'giulia').wish_count).toBe(0)
    await as(db, 'authenticated', B)
    const [a] = await rows(`select * from public.list_friendships()`)
    expect(a).toMatchObject({ username: 'matteo', direction: 'friend', wish_count: 1 })
    expect(Object.keys(a)).not.toContain('email')
    await as(db, 'authenticated', C)
    expect((await rows(`select direction from public.list_friendships()`))[0].direction).toBe('outgoing')
  })

  it('rimuovendo l’amicizia, l’ex amico non vede più niente', async () => {
    await as(db, 'authenticated', A)
    const [f] = await rows(`select id from public.friendships where requester_id = '${B}'`)
    await db.query(`delete from public.friendships where id = '${f.id}'`)
    await as(db, 'authenticated', B)
    expect(await visibleWishesOfA()).toEqual([])
    expect(await visiblePhotosOfA()).toEqual([])
    // ripristina per i test successivi
    await db.query(`insert into public.friendships (addressee_id) values ('${A}')`)
    await as(db, 'authenticated', A)
    await db.query(`update public.friendships set status = 'accepted' where requester_id = '${B}'`)
  })
})

describe('link d’invito', () => {
  let code

  it('create_invite genera un codice casuale lungo', async () => {
    await as(db, 'authenticated', A)
    ;[{ code }] = await rows(`select * from public.create_invite()`)
    expect(code).toMatch(/^[0-9a-f]{32}$/)
    const [{ code: other }] = await rows(`select * from public.create_invite()`)
    expect(other).not.toBe(code)
  })

  it('gli inviti si creano solo con la funzione e non sono leggibili dagli altri', async () => {
    await as(db, 'authenticated', D)
    await fails(`insert into public.friend_invites (code) values ('${'0'.repeat(32)}')`, /permission denied/)
    expect(await count(`select count(*)::int as n from public.friend_invites`)).toBe(0)
    await as(db, 'anon')
    await fails(`select * from public.create_invite()`, /permission denied/)
    await fails(`select * from public.accept_invite('${code}')`, /permission denied/)
  })

  it('chi l’ha creato non può accettare il proprio invito', async () => {
    await as(db, 'authenticated', A)
    await fails(`select * from public.accept_invite('${code}')`, /invite_own/)
  })

  it('un codice inesistente o malformato non funziona', async () => {
    await as(db, 'authenticated', E)
    await fails(`select * from public.accept_invite('${'f'.repeat(32)}')`, /invite_not_found/)
    await fails(`select * from public.accept_invite('abc')`, /invite_not_found/)
    await fails(`select * from public.accept_invite(null)`, /invite_not_found/)
  })

  it('accettare un invito crea subito l’amicizia', async () => {
    await as(db, 'authenticated', E)
    const [friend] = await rows(`select * from public.accept_invite('${code}')`)
    expect(friend).toEqual({ friend_id: A, username: 'matteo', display_name: 'matteo' })
    expect(await visibleWishesOfA()).toEqual([W.visible, W.bought].sort())
    // riaprire il link da amici non dà errori
    expect(await rows(`select * from public.accept_invite('${code}')`)).toHaveLength(1)
  })

  it('un invito già usato non funziona per altri', async () => {
    await as(db, 'authenticated', F)
    await fails(`select * from public.accept_invite('${code}')`, /invite_used/)
    expect(await visibleWishesOfA()).toEqual([])
  })

  it('un invito scaduto non funziona', async () => {
    await as(db, 'authenticated', A)
    const [{ code: old }] = await rows(`select * from public.create_invite()`)
    await asAdmin(db)
    await db.query(`update public.friend_invites set expires_at = now() - interval '1 minute' where code = '${old}'`)
    await as(db, 'authenticated', F)
    await fails(`select * from public.accept_invite('${old}')`, /invite_expired/)
    expect(await visibleWishesOfA()).toEqual([])
  })

  it('un invito accetta anche una richiesta già in attesa tra i due', async () => {
    await as(db, 'authenticated', A)
    const [{ code: c2 }] = await rows(`select * from public.create_invite()`)
    await as(db, 'authenticated', C) // C aveva già chiesto l'amicizia ad A
    await db.query(`select * from public.accept_invite('${c2}')`)
    expect(await visibleWishesOfA()).toEqual([W.visible, W.bought].sort())
  })
})

describe('ricerca profili', () => {
  it('trova per nome utente esatto o per prefisso, senza esporre email', async () => {
    await as(db, 'authenticated', D)
    const res = await db.query(`select * from public.search_profiles('MAR')`)
    expect(res.fields.map((f) => f.name)).toEqual(['id', 'username', 'display_name', 'relation', 'friendship_id'])
    expect(res.rows.map((r) => r.username)).toEqual(['marco_x'])
    expect(JSON.stringify(res.rows)).not.toMatch(/@example\.com/)
    expect((await rows(`select username from public.search_profiles('@giulia')`))[0].username).toBe('giulia')
  })

  it('“_” e “%” non sono caratteri jolly; servono almeno 2 caratteri', async () => {
    await as(db, 'authenticated', D)
    expect(await rows(`select * from public.search_profiles('m_')`)).toEqual([])
    expect(await rows(`select * from public.search_profiles('%')`)).toEqual([])
    expect(await rows(`select * from public.search_profiles('m')`)).toEqual([])
    expect((await rows(`select username from public.search_profiles('marco_')`))[0].username).toBe('marco_x')
  })

  it('non restituisce se stessi e indica il rapporto con chi cerca', async () => {
    await as(db, 'authenticated', A)
    expect(await rows(`select * from public.search_profiles('matteo')`)).toEqual([])
    const rel = async (q) => (await rows(`select relation from public.search_profiles('${q}')`))[0]?.relation
    expect(await rel('giulia')).toBe('friend')
    expect(await rel('dario')).toBe('none')
    await as(db, 'authenticated', D)
    await db.query(`insert into public.friendships (addressee_id) values ('${F}')`)
    expect(await rel('marco_x')).toBe('outgoing')
    await as(db, 'authenticated', F)
    expect(await rel('dario')).toBe('incoming')
  })

  it('le email non sono leggibili in nessun modo', async () => {
    await as(db, 'authenticated', B)
    await fails(`select email from auth.users`, /permission denied/)
    await fails(`select email from public.profiles`, /column "email" does not exist/)
    await as(db, 'anon')
    await fails(`select * from public.search_profiles('gi')`, /permission denied/)
  })
})
