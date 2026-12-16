import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

// Una chiave segreta (service_role / sb_secret_) non deve MAI finire nel browser.
const looksSecret =
  typeof key === 'string' && (key.startsWith('sb_secret_') || /service_role/.test(atobSafe(key)))

function atobSafe(jwt) {
  try {
    return atob(jwt.split('.')[1] ?? '')
  } catch {
    return ''
  }
}

if (looksSecret) {
  console.error(
    'VITE_SUPABASE_PUBLISHABLE_KEY contiene una chiave SEGRETA. Usa la chiave publishable (sb_publishable_…).',
  )
}

export const isSupabaseConfigured = Boolean(url && key && !looksSecret)

export const configError = !url || !key
  ? 'Supabase non è configurato: compila VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY in .env.local.'
  : looksSecret
    ? 'La chiave configurata è segreta: usa la chiave publishable.'
    : ''

export const supabase = isSupabaseConfigured
  ? createClient(url, key, {
      auth: {
        persistSession: true, // sessione salvata: non serve rifare il login
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'prima-o-poi-auth',
      },
    })
  : null

export const PHOTO_BUCKET = 'wish-photos'
