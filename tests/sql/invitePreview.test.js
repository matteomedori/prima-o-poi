// Migrazioni 003 e 004: anteprima pubblica del link d'invito (con miniatura dell'avatar).
import { describe, it, expect, beforeAll } from 'vitest'
import { createDb, migrate, as, asAdmin } from './supabaseSim.js'

const A = '11111111-1111-4111-8111-111111111111' // matteo: crea gli inviti
const B = '22222222-2222-4222-8222-222222222222' // giulia: ne usa uno

let db
const codes = {}
const preview = async (code) => {
  const res = await db.query(`select * from public.get_invite_preview($1)`, [code])
  return res
}

beforeAll(async () => {
  db = await createDb()
  await migrate(db)
  await db.exec(`
    insert into auth.users values
      ('${A}', 'matteo@example.com', '{"username":"matteo","display_name":"Matteo"}'),
      ('${B}', 'giulia@example.com', '{"username":"giulia"}');
  `)
  await as(db, 'authenticated', A)
  for (const name of ['valid', 'used', 'expired']) {
    codes[name] = (await db.query(`select code from public.create_invite()`)).rows[0].code
  }
  await as(db, 'authenticated', B)
  await db.query(`select * from public.accept_invite($1)`, [codes.used])
  await asAdmin(db)
  await db.query(`update public.friend_invites set expires_at = now() - interval '1 minute' where code = $1`, [
    codes.expired,
  ])
})

describe('get_invite_preview', () => {
  it('funziona senza login e restituisce solo nome di chi invita e stato', async () => {
    await as(db, 'anon')
    const res = await preview(codes.valid)
    expect(res.fields.map((f) => f.name)).toEqual(['username', 'display_name', 'status', 'avatar_url'])
    expect(res.rows).toEqual([{ username: 'matteo', display_name: 'Matteo', status: 'valid', avatar_url: null }])
    expect(JSON.stringify(res.rows)).not.toMatch(/@example\.com|1111/)
  })

  it('distingue inviti usati, scaduti e inesistenti', async () => {
    await as(db, 'anon')
    expect((await preview(codes.used)).rows[0].status).toBe('used')
    expect((await preview(codes.expired)).rows[0].status).toBe('expired')
    for (const bad of ['f'.repeat(32), 'abc', '', null, "' or 1=1 --"]) {
      expect((await preview(bad)).rows).toEqual([{ username: null, display_name: null, status: 'not_found', avatar_url: null }])
    }
  })

  it('accetta il codice con spazi o maiuscole (copiato a mano)', async () => {
    await as(db, 'anon')
    expect((await preview(` ${codes.valid.toUpperCase()} `)).rows[0].status).toBe('valid')
  })

  it('funziona anche da collegati e non consuma l’invito', async () => {
    await as(db, 'authenticated', B)
    expect((await preview(codes.valid)).rows[0].status).toBe('valid')
    await asAdmin(db)
    const [row] = (await db.query(`select used_at from public.friend_invites where code = $1`, [codes.valid])).rows
    expect(row.used_at).toBeNull()
  })

  it('senza login inviti e profili restano inaccessibili', async () => {
    await as(db, 'anon')
    for (const q of [
      `select * from public.friend_invites`,
      `select * from public.profiles`,
      `select * from public.accept_invite('${codes.valid}')`,
    ]) {
      await expect(db.query(q)).rejects.toThrow(/permission denied/)
    }
  })
})
