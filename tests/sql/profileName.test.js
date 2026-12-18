// Nome visualizzato: cosa scrive il trigger alla registrazione e chi può cambiarlo.
import { describe, it, expect, beforeAll } from 'vitest'
import { createDb, migrate, as, asAdmin } from './supabaseSim.js'

const K = '11111111-1111-4111-8111-111111111111'
const M = '22222222-2222-4222-8222-222222222222'
const N = '33333333-3333-4333-8333-333333333333'

let db
const profile = async (id) => {
  await asAdmin(db)
  return (await db.query(`select username, display_name from public.profiles where id = $1`, [id])).rows[0]
}

beforeAll(async () => {
  db = await createDb()
  await migrate(db)
  await db.exec(`
    insert into auth.users values
      ('${K}', 'martina.venturi02@example.com', '{"username":"kiaps","display_name":"kiaps"}'),
      ('${M}', 'matteo@example.com', '{"username":"matteo"}'),
      ('${N}', 'nina@example.com', '{"username":"nina","display_name":"  "}');
  `)
})

describe('registrazione (trigger handle_new_user)', () => {
  it('usa il nome passato dall’app, altrimenti il nome utente; mai l’email', async () => {
    expect(await profile(K)).toEqual({ username: 'kiaps', display_name: 'kiaps' })
    expect(await profile(M)).toEqual({ username: 'matteo', display_name: 'matteo' })
    expect(await profile(N)).toEqual({ username: 'nina', display_name: 'nina' })
  })
})

describe('modifica del nome', () => {
  it('ognuno cambia il proprio nome', async () => {
    await as(db, 'authenticated', K)
    const res = await db.query(`update public.profiles set display_name = 'Martina' where id = $1`, [K])
    expect(res.affectedRows).toBe(1)
    expect(await profile(K)).toEqual({ username: 'kiaps', display_name: 'Martina' })
  })

  it('non quello degli altri', async () => {
    await as(db, 'authenticated', K)
    const res = await db.query(`update public.profiles set display_name = 'Intruso' where id = $1`, [M])
    expect(res.affectedRows).toBe(0)
    expect((await profile(M)).display_name).toBe('matteo')
  })
})
