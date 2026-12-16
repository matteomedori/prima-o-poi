import { supabase, PHOTO_BUCKET } from '@/lib/supabase'

// Foto dei desideri degli amici: scaricate da Storage (bucket privato, con i
// permessi dell'utente) e tenute nella Cache del browser, separata dai dati
// dei miei desideri. Servono a mostrarle anche offline.
// La chiave contiene la versione della foto: una foto cambiata viene riscaricata.

const CACHE_NAME = 'pop-friend-photos-v1'
const PREFIX = '/__friend-photo/'

const hasCache = () => typeof caches !== 'undefined'
const keyFor = (path, version) =>
  new URL(`${PREFIX}${path}?v=${encodeURIComponent(version ?? '')}`, location.origin).href

async function openCache() {
  if (!hasCache()) return null
  try {
    return await caches.open(CACHE_NAME)
  } catch {
    return null // es. navigazione privata
  }
}

/** Blob "in memoria" creato dai byte: stabile anche su Safari. */
const toBlob = (buffer) => new Blob([buffer], { type: 'image/jpeg' })

/** Foto già in cache, oppure null. */
export async function cachedFriendPhoto(path, version) {
  const cache = await openCache()
  const res = await cache?.match(keyFor(path, version)).catch(() => null)
  return res ? toBlob(await res.arrayBuffer()) : null
}

/** Scarica la foto (e la mette in cache). Lancia un errore se non riesce. */
export async function downloadFriendPhoto(path, version) {
  const { data, error } = await supabase.storage.from(PHOTO_BUCKET).download(path)
  if (error) throw Object.assign(new Error(error.message ?? 'Download non riuscito'), error)
  const bytes = await data.arrayBuffer()
  const cache = await openCache()
  await cache
    ?.put(keyFor(path, version), new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }))
    .catch(() => {})
  return toBlob(bytes)
}

/** Toglie dalla cache le foto di un amico che non servono più (o tutte, con keep vuoto). */
export async function pruneFriendPhotos(friendId, keep = []) {
  const cache = await openCache()
  if (!cache) return
  const keepSet = new Set(keep.map(({ path, version }) => keyFor(path, version)))
  const prefix = new URL(`${PREFIX}${friendId}/`, location.origin).href
  for (const req of await cache.keys()) {
    if (req.url.startsWith(prefix) && !keepSet.has(req.url)) await cache.delete(req)
  }
}

/** Cancella tutte le foto degli amici (all'uscita dall'account). */
export async function clearFriendPhotos() {
  if (hasCache()) await caches.delete(CACHE_NAME).catch(() => {})
}
