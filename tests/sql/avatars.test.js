// Migrazione 004: avatar. Chi legge, chi scrive, anteprima dell'invito.
import { describe, it, expect, beforeAll } from 'vitest'
import { createDb, migrate, as, asAdmin } from './supabaseSim.js'

const A = '11111111-1111-4111-8111-111111111111' // matteo: ha l'avatar
const B = '22222222-2222-4222-8222-222222222222' // giulia: amica (accettata)
const C = '33333333-3333-4333-8333-333333333333' // luca: ha chiesto l'amicizia ad A (in attesa)
const D = '44444444-4444-4444-8444-444444444444' // dario: estraneo
const E = '55555555-5555-4555-8555-555555555555' // elena: A le ha chiesto l'amicizia (in attesa)

const avatarOf = (uid) => `${uid}/avatar.jpg`
const THUMB = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='

let db
const rows = async (q, params) => (await db.query(q, params)).rows
const fails = async (q, re, params) => {
  let err
  try {
    await db.query(q, params)
  } catch (e) {
    err = e
  }
  expect(err, `doveva fallire: ${q}`).toBeTruthy()
  if (re) expect(err.message).toMatch(re)
}
/** Avatar (oggetti Storage) visibili all'utente corrente */
const visibleAvatars = async () =>
  (await rows(`select name from storage.objects where bucket_id = 'avatars' order by name`)).map((r) => r.name)

beforeAll(async () => {
  db = await createDb()
  await migrate(db)
  await db.exec(`
    insert into auth.users values
      ('${A}', 'matteo@example.com', '{"username":"matteo"}'),
      ('${B}', 'giulia@example.com', '{"username":"giulia"}'),
      ('${C}', 'luca@example.com',   '{"username":"luca"}'),
      ('${D}', 'dario@example.com',  '{"username":"dario"}'),
      ('${E}', 'elena@example.com',  '{"username":"elena"}');
    insert into public.friendships (requester_id, addressee_id, status, accepted_at) values
      ('${A}', '${B}', 'accepted', now());
    insert into public.friendships (requester_id, addressee_id, status) values
      ('${C}', '${A}', 'pending'),
      ('${A}', '${E}', 'pending');
  `)
  // A carica il proprio avatar e aggiorna il profilo, come fa l'app
  await as(db, 'authenticated', A)
  await db.query(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [avatarOf(A)])
  await db.query(
    `update public.profiles set avatar_path = $1, avatar_updated_at = now(), avatar_thumb = $2 where id = $3`,
    [avatarOf(A), THUMB, A],
  )
})

describe('bucket avatars', () => {
  it('è privato e accetta solo JPEG piccoli', async () => {
    await asAdmin(db)
    const [bucket] = await rows(`select * from storage.buckets where id = 'avatars'`)
    expect(bucket.public).toBe(false)
    expect(bucket.allowed_mime_types).toEqual(['image/jpeg'])
    expect(Number(bucket.file_size_limit)).toBeLessThanOrEqual(1048576)
  })
})

describe('chi legge l’avatar', () => {
  it('l’utente stesso', async () => {
    await as(db, 'authenticated', A)
    expect(await visibleAvatars()).toEqual([avatarOf(A)])
  })

  it('un amico (accettato)', async () => {
    await as(db, 'authenticated', B)
    expect(await visibleAvatars()).toEqual([avatarOf(A)])
  })

  it('chi ha una richiesta in attesa, in entrambe le direzioni', async () => {
    await as(db, 'authenticated', C) // C ha chiesto ad A
    expect(await visibleAvatars()).toEqual([avatarOf(A)])
    await as(db, 'authenticated', E) // A ha chiesto a E
    expect(await visibleAvatars()).toEqual([avatarOf(A)])
  })

  it('un estraneo no, e nemmeno chi non ha fatto l’accesso', async () => {
    await as(db, 'authenticated', D)
    expect(await visibleAvatars()).toEqual([])
    await as(db, 'anon') // come in Supabase: la tabella è accessibile, le righe le filtra la RLS
    expect(await visibleAvatars()).toEqual([])
  })

  it('dopo una richiesta rifiutata o un’amicizia rimossa non si vede più', async () => {
    await as(db, 'authenticated', A)
    await db.query(`delete from public.friendships where requester_id = $1 and addressee_id = $2`, [A, E])
    await as(db, 'authenticated', E)
    expect(await visibleAvatars()).toEqual([])
  })

  it('i file con un nome diverso da {id}/avatar.jpg non sono leggibili da altri', async () => {
    await asAdmin(db)
    await db.query(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [`${A}/altro.jpg`])
    await as(db, 'authenticated', B)
    expect(await visibleAvatars()).toEqual([avatarOf(A)])
    await asAdmin(db)
    await db.query(`delete from storage.objects where name = $1`, [`${A}/altro.jpg`])
  })
})

describe('nessuno scrive l’avatar altrui', () => {
  it('Storage: niente caricamenti nella cartella di un altro o con un altro nome', async () => {
    await as(db, 'authenticated', B)
    await fails(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, /row-level security/, [
      avatarOf(A),
    ])
    await fails(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, /row-level security/, [
      `${B}/foto.jpg`,
    ])
    // il proprio sì
    await db.query(`insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [avatarOf(B)])
  })

  it('Storage: niente sostituzioni o eliminazioni dell’avatar di un altro', async () => {
    await as(db, 'authenticated', B) // B vede l'avatar di A ma non può toccarlo
    const upd = await db.query(`update storage.objects set name = name where bucket_id = 'avatars' and name = $1`, [
      avatarOf(A),
    ])
    expect(upd.affectedRows).toBe(0)
    const del = await db.query(`delete from storage.objects where bucket_id = 'avatars' and name = $1`, [avatarOf(A)])
    expect(del.affectedRows).toBe(0)
    await asAdmin(db)
    expect(await rows(`select 1 from storage.objects where name = $1`, [avatarOf(A)])).toHaveLength(1)
  })

  it('Profilo: niente modifiche all’avatar di un altro, né percorsi fuori dalla propria cartella', async () => {
    await as(db, 'authenticated', B)
    const res = await db.query(`update public.profiles set avatar_path = null, avatar_thumb = null where id = $1`, [A])
    expect(res.affectedRows).toBe(0)
    await fails(
      `update public.profiles set avatar_path = $1, avatar_updated_at = now() where id = $2`,
      /profiles_avatar_path_format/,
      [avatarOf(A), B],
    )
    await fails(
      `update public.profiles set avatar_path = $1, avatar_thumb = 'javascript:alert(1)' where id = $2`,
      /profiles_avatar_thumb_format/,
      [avatarOf(B), B],
    )
    await asAdmin(db)
    expect((await rows(`select avatar_path from public.profiles where id = $1`, [A]))[0].avatar_path).toBe(avatarOf(A))
  })
})

describe('list_friend_avatars', () => {
  it('restituisce percorso e versione solo per amici e richieste in attesa', async () => {
    await as(db, 'authenticated', B)
    const res = await db.query(`select * from public.list_friend_avatars()`)
    expect(res.fields.map((f) => f.name)).toEqual(['friend_id', 'avatar_path', 'avatar_updated_at'])
    expect(res.rows.map((r) => [r.friend_id, r.avatar_path])).toEqual([[A, avatarOf(A)]])

    await as(db, 'authenticated', C)
    expect((await rows(`select * from public.list_friend_avatars()`)).map((r) => r.friend_id)).toEqual([A])

    await as(db, 'authenticated', D)
    expect(await rows(`select * from public.list_friend_avatars()`)).toEqual([])
  })

  it('non è utilizzabile senza login', async () => {
    await as(db, 'anon')
    await fails(`select * from public.list_friend_avatars()`, /permission denied/)
  })
})

describe('ricerca e anteprima dell’invito', () => {
  it('la ricerca non restituisce l’avatar (l’app lo mostra solo per amici e richieste)', async () => {
    await as(db, 'authenticated', D)
    const res = await db.query(`select * from public.search_profiles('matteo')`)
    expect(res.fields.map((f) => f.name)).not.toContain('avatar_path')
    expect(JSON.stringify(res.rows)).not.toMatch(/avatar|base64/)
  })

  it('get_invite_preview restituisce la miniatura di chi invita e nient’altro', async () => {
    await as(db, 'authenticated', A)
    const [{ code }] = await rows(`select code from public.create_invite()`)
    await as(db, 'anon')
    const res = await db.query(`select * from public.get_invite_preview($1)`, [code])
    expect(res.fields.map((f) => f.name)).toEqual(['username', 'display_name', 'status', 'avatar_url'])
    expect(res.rows).toEqual([{ username: 'matteo', display_name: 'matteo', status: 'valid', avatar_url: THUMB }])
  })

  it('senza avatar la miniatura è vuota (e non può restare da sola)', async () => {
    await as(db, 'authenticated', A)
    await fails(`update public.profiles set avatar_path = null where id = $1`, /profiles_avatar_consistent/, [A])
    await db.query(
      `update public.profiles set avatar_path = null, avatar_updated_at = null, avatar_thumb = null where id = $1`,
      [A],
    )
    const [{ code }] = await rows(`select code from public.create_invite()`)
    await as(db, 'anon')
    expect((await rows(`select avatar_url from public.get_invite_preview($1)`, [code]))[0].avatar_url).toBeNull()
  })
})
