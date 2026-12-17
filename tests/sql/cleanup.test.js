// Eliminare un utente: i suoi dati spariscono a cascata; i file di Storage no
// (vanno tolti dalla dashboard). Le query di manutenzione sono di sola lettura.
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createDb, migrate, asAdmin } from './supabaseSim.js'

const maintenance = (name) =>
  readFileSync(fileURLToPath(new URL(`../../supabase/maintenance/${name}`, import.meta.url)), 'utf8')
const ORPHANS = maintenance('controllo_orfani.sql')
const USER_FILES = maintenance('file_di_un_utente.sql').replace('nome_utente_di_prova', 'prova')

const T = '11111111-1111-4111-8111-111111111111' // account di prova da eliminare
const K = '22222222-2222-4222-8222-222222222222' // account che resta
const WT = 'aaaaaaaa-0000-4000-8000-000000000001' // desiderio di T
const WK = 'aaaaaaaa-0000-4000-8000-000000000002' // desiderio di K

let db
const rows = async (q, params) => (await db.query(q, params)).rows
const count = async (q) => Number((await rows(q))[0].n)
const orphans = async () => Object.fromEntries((await rows(ORPHANS)).map((r) => [r.controllo, Number(r.orfani)]))

beforeAll(async () => {
  db = await createDb()
  await migrate(db)
  await asAdmin(db)
  await db.exec(`
    insert into auth.users values
      ('${T}', 'prova@example.com', '{"username":"prova"}'),
      ('${K}', 'resta@example.com', '{"username":"resta"}');
    insert into public.friendships (requester_id, addressee_id, status) values ('${T}', '${K}', 'accepted');
    insert into public.friend_invites (code, created_by) values ('${'a'.repeat(32)}', '${T}');
    insert into public.friend_invites (code, created_by, used_at, used_by) values ('${'b'.repeat(32)}', '${K}', now(), '${T}');
    insert into public.wishes (id, user_id, nome, foto_path) values
      ('${WT}', '${T}', 'Desiderio di prova', '${T}/${WT}.jpg'),
      ('${WK}', '${K}', 'Desiderio che resta', null);
    insert into public.reservations (wish_id, reserved_by) values ('${WK}', '${T}'), ('${WT}', '${K}');
    insert into storage.objects (bucket_id, name) values
      ('wish-photos', '${T}/${WT}.jpg'),
      ('avatars', '${T}/avatar.jpg'),
      ('avatars', '${K}/avatar.jpg');
  `)
})

describe('chiavi verso auth.users', () => {
  it('tutte ON DELETE CASCADE (used_by degli inviti: SET NULL, l’invito è di chi l’ha creato)', async () => {
    await asAdmin(db)
    const fks = await rows(`
      select conrelid::regclass::text as tabella, a.attname as colonna, confdeltype as azione
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
      order by 1, 2`)
    expect(fks.length).toBeGreaterThanOrEqual(8)
    for (const fk of fks) {
      const expected = fk.tabella === 'friend_invites' && fk.colonna === 'used_by' ? 'n' : 'c'
      expect(`${fk.tabella}.${fk.colonna}:${fk.azione}`).toBe(`${fk.tabella}.${fk.colonna}:${expected}`)
    }
    // e le prenotazioni seguono il desiderio
    const [res] = await rows(`
      select confdeltype as azione from pg_constraint
      where conrelid = 'public.reservations'::regclass and confrelid = 'public.wishes'::regclass`)
    expect(res.azione).toBe('c')
  })
})

describe('query di manutenzione', () => {
  it('sono di sola lettura', () => {
    for (const sql of [ORPHANS, USER_FILES]) {
      const code = sql.replace(/--.*$/gm, '')
      expect(code).not.toMatch(/\b(delete|update|insert|drop|alter|truncate|create|grant|revoke)\b/i)
    }
  })

  it('prima della pulizia: elenca dati e file dell’utente di prova', async () => {
    await asAdmin(db)
    const res = await rows(USER_FILES)
    const summary = res.find((r) => r.tipo === 'riepilogo')
    expect(summary).toMatchObject({ dettaglio: 'prova', cartella: T })
    expect(Number(summary.desideri)).toBe(1)
    expect(Number(summary.amicizie)).toBe(1)
    expect(Number(summary.inviti)).toBe(1)
    expect(Number(summary.prenotazioni)).toBe(2)
    expect(Number(summary.file)).toBe(2)
    expect(res.filter((r) => r.tipo === 'file').map((r) => r.dettaglio).sort()).toEqual(
      [`avatars/${T}/avatar.jpg`, `wish-photos/${T}/${WT}.jpg`],
    )
    expect(Object.values(await orphans()).every((n) => n === 0)).toBe(true)
  })

  it('eliminando l’utente spariscono le sue righe; il controllo segnala solo i file rimasti', async () => {
    await asAdmin(db)
    await db.query(`delete from auth.users where id = $1`, [T]) // come Authentication → Users → Delete user

    expect(await count(`select count(*) as n from public.profiles where id = '${T}'`)).toBe(0)
    expect(await count(`select count(*) as n from public.wishes where user_id = '${T}'`)).toBe(0)
    expect(await count(`select count(*) as n from public.friendships`)).toBe(0)
    expect(await count(`select count(*) as n from public.friend_invites where created_by = '${T}'`)).toBe(0)
    expect(await count(`select count(*) as n from public.reservations`)).toBe(0) // sue e sui suoi desideri
    // l'invito di K che T aveva usato resta, senza riferimento
    expect((await rows(`select used_by from public.friend_invites where created_by = '${K}'`))[0].used_by).toBeNull()
    // i dati di K restano
    expect(await count(`select count(*) as n from public.wishes where user_id = '${K}'`)).toBe(1)

    expect(await orphans()).toEqual({
      'profiles senza utente': 0,
      'wishes senza utente': 0,
      'friendships con un utente inesistente': 0,
      'friend_invites senza creatore': 0,
      'reservations con utente o desiderio inesistente': 0,
      'file wish-photos di utenti inesistenti': 1,
      'file avatars di utenti inesistenti': 1,
    })
    const avatars = (await rows(ORPHANS)).find((r) => r.controllo === 'file avatars di utenti inesistenti')
    expect(avatars.esempi).toEqual([`${T}/avatar.jpg`])
  })
})
