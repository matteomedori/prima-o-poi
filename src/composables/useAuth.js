import { ref, computed } from 'vue'
import { supabase, isSupabaseConfigured, configError } from '@/lib/supabase'
import { authErrorMessage, dbErrorMessage, isNetworkError, NETWORK_MESSAGE } from '@/lib/errors'

// L'utente collegato è salvato anche qui, oltre che nella sessione di Supabase:
// se l'app parte offline con il token scaduto, Supabase non restituisce la sessione
// (non può rinnovarla senza rete) ma l'utente deve poter usare l'app lo stesso.
// Si esce solo con "Esci" o se Supabase dichiara la sessione non più valida.
const USER_KEY = 'pop:auth-user'
const PROFILE_KEY = 'pop:profile'

const readJSON = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

const user = ref(readJSON(USER_KEY)) // { id, email }
const cachedProfile = readJSON(PROFILE_KEY)
const profile = ref(cachedProfile?.id === user.value?.id ? cachedProfile : null) // { id, username, display_name }
const hasSession = ref(false)
const userId = computed(() => user.value?.id ?? null)

export const USERNAME_RULE =
  'Da 3 a 20 caratteri: lettere minuscole, numeri, punto e trattino basso.'
export const normalizeUsername = (s) => (s ?? '').trim().replace(/^@/, '').toLowerCase()
const isValidUsername = (s) => /^[a-z0-9_.]{3,20}$/.test(s)
const isValidEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

function setUser(u) {
  if (u) {
    user.value = { id: u.id, email: u.email }
    localStorage.setItem(USER_KEY, JSON.stringify(user.value))
  } else {
    user.value = null
    profile.value = null
    localStorage.removeItem(USER_KEY)
    localStorage.removeItem(PROFILE_KEY)
  }
}

function setProfile(p) {
  profile.value = p ? { id: user.value?.id, username: p.username, display_name: p.display_name } : null
  if (profile.value) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile.value))
}

async function fetchProfile() {
  if (!supabase || !userId.value || !navigator.onLine) return
  const { data, error } = await supabase
    .from('profiles')
    .select('username, display_name')
    .eq('id', userId.value)
    .maybeSingle()
  if (!error && data) setProfile(data)
}

/**
 * Controlla la sessione con Supabase. Restituisce true se c'è una sessione valida.
 * Fa uscire l'utente solo se Supabase risponde che la sessione non esiste più,
 * mai per un errore di rete.
 */
async function verifySession() {
  if (!supabase) return false
  const { data, error } = await supabase.auth.getSession()
  const session = data?.session
  if (session?.user) {
    hasSession.value = true
    if (session.user.id !== user.value?.id || session.user.email !== user.value?.email) {
      setUser(session.user)
    }
    return true
  }
  hasSession.value = false
  if (!error && user.value && navigator.onLine) setUser(null) // nessuna sessione salvata
  if (error && !isNetworkError(error) && error.name === 'AuthSessionMissingError') setUser(null)
  return false
}

let initPromise = null
function init() {
  initPromise ??= (async () => {
    if (!supabase) return
    supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        hasSession.value = false
        setUser(null)
        return
      }
      if (session?.user) {
        hasSession.value = true
        const changed = session.user.id !== user.value?.id || session.user.email !== user.value?.email
        if (changed) setUser(session.user)
        // Niente chiamate a Supabase dentro questo callback: si rimandano
        if (changed || !profile.value) setTimeout(fetchProfile, 0)
      }
    })
    if (user.value) {
      // Avvio immediato (anche offline); la verifica avviene in background
      setTimeout(() => {
        verifySession()
          .then((ok) => ok && fetchProfile())
          .catch(() => {})
      }, 0)
      return
    }
    try {
      await verifySession()
    } catch {
      /* offline: si resta sulla schermata di accesso */
    }
  })()
  return initPromise
}

function requireOnline() {
  if (!supabase) throw new Error(configError)
  if (!navigator.onLine) throw new Error(NETWORK_MESSAGE)
}

async function signIn({ email, password }) {
  requireOnline()
  const cleanEmail = (email ?? '').trim().toLowerCase()
  if (!isValidEmail(cleanEmail)) throw new Error('Inserisci un indirizzo email valido.')
  if (!password) throw new Error('Inserisci la password.')
  const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password })
  if (error) throw new Error(authErrorMessage(error))
  setUser(data.user)
  hasSession.value = true
  await fetchProfile().catch(() => {})
}

async function signUp({ email, password, username }) {
  requireOnline()
  const cleanEmail = (email ?? '').trim().toLowerCase()
  const cleanUsername = normalizeUsername(username)
  if (!isValidEmail(cleanEmail)) throw new Error('Inserisci un indirizzo email valido.')
  if (!isValidUsername(cleanUsername)) throw new Error(`Nome utente non valido. ${USERNAME_RULE}`)
  if ((password ?? '').length < 8) throw new Error('La password deve avere almeno 8 caratteri.')

  const { data: available, error: rpcError } = await supabase.rpc('username_available', {
    p_username: cleanUsername,
  })
  if (rpcError) throw new Error(dbErrorMessage(rpcError))
  if (available === false) throw new Error('Nome utente già preso: scegline un altro.')

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: { data: { username: cleanUsername, display_name: cleanUsername } },
  })
  if (error) throw new Error(authErrorMessage(error))
  if (!data.session) {
    // Succede solo se in Supabase la conferma dell'email è attiva
    throw new Error('Account creato: conferma l’email dal link che ti abbiamo inviato, poi accedi.')
  }
  setUser(data.user)
  hasSession.value = true
  setProfile({ username: cleanUsername, display_name: cleanUsername })
}

async function signOut() {
  if (supabase) {
    // scope "local": funziona anche offline e chiude solo questo dispositivo
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
  }
  hasSession.value = false
  setUser(null)
}

async function updateUsername(raw) {
  requireOnline()
  const username = normalizeUsername(raw)
  if (!isValidUsername(username)) throw new Error(`Nome utente non valido. ${USERNAME_RULE}`)
  if (username === profile.value?.username) return
  const { data, error } = await supabase
    .from('profiles')
    .update({ username })
    .eq('id', userId.value)
    .select('username, display_name')
    .single()
  if (error) throw new Error(dbErrorMessage(error))
  setProfile(data)
}

async function updatePassword(password) {
  requireOnline()
  if ((password ?? '').length < 8) throw new Error('La password deve avere almeno 8 caratteri.')
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw new Error(authErrorMessage(error))
}

export function useAuth() {
  return {
    user,
    userId,
    profile,
    hasSession,
    isConfigured: isSupabaseConfigured,
    configError,
    init,
    verifySession,
    fetchProfile,
    signIn,
    signUp,
    signOut,
    updateUsername,
    updatePassword,
  }
}
