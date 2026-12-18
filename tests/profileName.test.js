// Nome visualizzato (display_name): alla registrazione è il nome utente,
// segue il nome utente finché non viene personalizzato, si modifica da Impostazioni.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { server } from './helpers/supabaseMock.js'
import { network } from './setup.js'
import { NETWORK_MESSAGE } from '@/lib/errors'

vi.mock('@/lib/supabase', () => import('./helpers/supabaseMock.js'))

const ME = '11111111-1111-4111-8111-111111111111'

let auth, normalizeDisplayName, DISPLAY_NAME_MAX
const profileUpdates = () => server.calls.filter((c) => c.table === 'profiles' && c.op === 'update').map((c) => c.patch)
const stored = () => server.profiles.get(ME)

beforeAll(async () => {
  server.uid = ME
  const mod = await import('@/composables/useAuth')
  auth = mod.useAuth()
  normalizeDisplayName = mod.normalizeDisplayName
  DISPLAY_NAME_MAX = mod.DISPLAY_NAME_MAX
})

beforeEach(() => {
  server.calls.length = 0
})

describe('registrazione', () => {
  it('il nome visualizzato è il nome utente (mai altro: né email né altri campi)', async () => {
    await auth.signUp({ email: ' Martina.Venturi02@example.com ', password: 'password1', username: ' @Kiaps ' })
    const call = server.calls.find((c) => c.auth === 'signUp')
    expect(call.data).toEqual({ username: 'kiaps', display_name: 'kiaps' })
    expect(auth.profile.value).toMatchObject({ username: 'kiaps', display_name: 'kiaps' })
    expect(JSON.stringify(call.data)).not.toMatch(/martina|venturi/i)
  })

  it('a meno che un nome non venga passato esplicitamente', async () => {
    await auth.signUp({ email: 'a@example.com', password: 'password1', username: 'kiaps', displayName: '  Martina   V. ' })
    expect(server.calls.find((c) => c.auth === 'signUp').data).toEqual({ username: 'kiaps', display_name: 'Martina V.' })
  })

  it('un nome esplicito troppo lungo dà un errore chiaro', async () => {
    await expect(
      auth.signUp({ email: 'a@example.com', password: 'password1', username: 'kiaps', displayName: 'x'.repeat(41) }),
    ).rejects.toThrow('Il nome può avere al massimo 40 caratteri.')
  })
})

describe('cambio del nome utente', () => {
  it('se il nome non è stato personalizzato, cambia insieme al nome utente (il bug di "martima")', async () => {
    await auth.signUp({ email: 'a@example.com', password: 'password1', username: 'martima' })
    server.calls.length = 0
    await auth.updateUsername('kiaps')
    expect(profileUpdates()).toEqual([{ username: 'kiaps', display_name: 'kiaps' }])
    expect(auth.profile.value).toMatchObject({ username: 'kiaps', display_name: 'kiaps' })
  })

  it('se il nome è stato scelto, resta quello', async () => {
    await auth.updateDisplayName('Martina')
    server.calls.length = 0
    await auth.updateUsername('kiaps_02')
    expect(profileUpdates()).toEqual([{ username: 'kiaps_02' }])
    expect(auth.profile.value).toMatchObject({ username: 'kiaps_02', display_name: 'Martina' })
  })
})

describe('Impostazioni → Nome', () => {
  it('salva il nome ripulito dagli spazi', async () => {
    await auth.updateDisplayName('  Marti\n  V.  ')
    expect(profileUpdates()).toEqual([{ display_name: 'Marti V.' }])
    expect(stored().display_name).toBe('Marti V.')
    expect(auth.profile.value.display_name).toBe('Marti V.')
  })

  it('al massimo 40 caratteri', async () => {
    expect(DISPLAY_NAME_MAX).toBe(40)
    await auth.updateDisplayName('é'.repeat(40))
    expect(auth.profile.value.display_name).toBe('é'.repeat(40))
    await expect(auth.updateDisplayName('x'.repeat(41))).rejects.toThrow('Il nome può avere al massimo 40 caratteri.')
    expect(auth.profile.value.display_name).toBe('é'.repeat(40))
  })

  it('vuoto: si usa il nome utente', async () => {
    await auth.updateDisplayName('   ')
    expect(profileUpdates().at(-1)).toEqual({ display_name: auth.profile.value.username })
    expect(auth.profile.value.display_name).toBe('kiaps_02')
  })

  it('senza modifiche non chiama il server', async () => {
    await auth.updateDisplayName('kiaps_02')
    expect(profileUpdates()).toEqual([])
  })

  it('offline: errore comprensibile e nome invariato', async () => {
    network.online = false
    await expect(auth.updateDisplayName('Altro')).rejects.toThrow(NETWORK_MESSAGE)
    network.online = true
    expect(auth.profile.value.display_name).toBe('kiaps_02')
  })

  it('normalizeDisplayName: spazi e caratteri di controllo', () => {
    expect(normalizeDisplayName('  a\t\tb \u0007 c ')).toBe('a b c')
    expect(normalizeDisplayName(null)).toBe('')
  })
})
