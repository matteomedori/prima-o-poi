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

/* ---------- Avatar degli amici (bucket "avatars") ---------- */

// Stessa cache delle foto (si svuota insieme all'uscita), chiavi separate:
// /__friend-avatar/{friendId}?v={avatar_updated_at}
const AVATAR_PREFIX = '/__friend-avatar/'
export const AVATAR_BUCKET = 'avatars'
const avatarKey = (friendId, version) =>
  new URL(`${AVATAR_PREFIX}${friendId}?v=${encodeURIComponent(version ?? '')}`, location.origin).href

/** Avatar già in cache per quella versione, oppure null. */
export async function cachedFriendAvatar(friendId, version) {
  const cache = await openCache()
  const res = await cache?.match(avatarKey(friendId, version)).catch(() => null)
  return res ? toBlob(await res.arrayBuffer()) : null
}

/** Scarica l'avatar (con i permessi dell'utente) e lo mette in cache. */
export async function downloadFriendAvatar(friendId, path, version) {
  const { data, error } = await supabase.storage.from(AVATAR_BUCKET).download(path)
  if (error) throw Object.assign(new Error(error.message ?? 'Download non riuscito'), error)
  const bytes = await data.arrayBuffer()
  const cache = await openCache()
  await cache
    ?.put(avatarKey(friendId, version), new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }))
    .catch(() => {})
  return toBlob(bytes)
}

/** Toglie dalla cache gli avatar non più attuali (keep: [{ friendId, version }]). */
export async function pruneFriendAvatars(keep = []) {
  const cache = await openCache()
  if (!cache) return
  const keepSet = new Set(keep.map(({ friendId, version }) => avatarKey(friendId, version)))
  const prefix = new URL(AVATAR_PREFIX, location.origin).href
  for (const req of await cache.keys()) {
    if (req.url.startsWith(prefix) && !keepSet.has(req.url)) await cache.delete(req)
  }
}

/* ---------- Secret Santa: foto e avatar del mio destinatario e dei compagni di gruppo ---------- */

// Stessa cache (si svuota all'uscita), chiavi separate da quelle degli amici:
// la pulizia della cache degli amici non le tocca, così il destinatario resta
// visibile offline anche se non è un amico.
//   /__santa-photo/{percorso}?v={versione}   /__santa-avatar/{userId}?v={versione}
const SANTA_PHOTO_PREFIX = '/__santa-photo/'
const SANTA_AVATAR_PREFIX = '/__santa-avatar/'
const santaKey = (prefix, id, version) =>
  new URL(`${prefix}${id}?v=${encodeURIComponent(version ?? '')}`, location.origin).href

async function cachedSanta(prefix, id, version) {
  const cache = await openCache()
  const res = await cache?.match(santaKey(prefix, id, version)).catch(() => null)
  return res ? toBlob(await res.arrayBuffer()) : null
}

async function downloadSanta(prefix, bucket, id, path, version) {
  const { data, error } = await supabase.storage.from(bucket).download(path)
  if (error) throw Object.assign(new Error(error.message ?? 'Download non riuscito'), error)
  const bytes = await data.arrayBuffer()
  const cache = await openCache()
  await cache
    ?.put(santaKey(prefix, id, version), new Response(bytes, { headers: { 'Content-Type': 'image/jpeg' } }))
    .catch(() => {})
  return toBlob(bytes)
}

export const cachedSantaPhoto = (path, version) => cachedSanta(SANTA_PHOTO_PREFIX, path, version)
export const downloadSantaPhoto = (path, version) => downloadSanta(SANTA_PHOTO_PREFIX, PHOTO_BUCKET, path, path, version)
export const cachedSantaAvatar = (userId, version) => cachedSanta(SANTA_AVATAR_PREFIX, userId, version)
export const downloadSantaAvatar = (userId, path, version) =>
  downloadSanta(SANTA_AVATAR_PREFIX, AVATAR_BUCKET, userId, path, version)

/** Toglie le foto e gli avatar Secret Santa non più usati (keep: chiavi { id, version }). */
export async function pruneSanta({ photos = [], avatars = [] } = {}) {
  const cache = await openCache()
  if (!cache) return
  const keep = new Set([
    ...photos.map(({ id, version }) => santaKey(SANTA_PHOTO_PREFIX, id, version)),
    ...avatars.map(({ id, version }) => santaKey(SANTA_AVATAR_PREFIX, id, version)),
  ])
  const prefixes = [SANTA_PHOTO_PREFIX, SANTA_AVATAR_PREFIX].map((p) => new URL(p, location.origin).href)
  for (const req of await cache.keys()) {
    if (prefixes.some((p) => req.url.startsWith(p)) && !keep.has(req.url)) await cache.delete(req)
  }
}
