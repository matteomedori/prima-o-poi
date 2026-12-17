import { ref, reactive, shallowReactive, computed, watch } from 'vue'
import { supabase } from '@/lib/supabase'
import { isNetworkError, friendErrorMessage, NETWORK_MESSAGE } from '@/lib/errors'
import {
  cachedFriendPhoto,
  downloadFriendPhoto,
  pruneFriendPhotos,
  clearFriendPhotos,
  cachedFriendAvatar,
  downloadFriendAvatar,
  pruneFriendAvatars,
} from '@/lib/friendPhotos'
import { useAuth } from './useAuth'

// Amici e liste dei desideri degli amici (sola lettura).
// Queste liste NON entrano nella sincronizzazione dei miei desideri (IndexedDB):
// si caricano online e si tengono in una cache semplice (localStorage per i
// dati, Cache del browser per le foto) per mostrarle anche offline, segnalando
// che potrebbero non essere aggiornate.

const { userId } = useAuth()

const listKey = (uid) => `pop:friends:${uid}`
const wishesKey = (uid, fid) => `pop:friend-wishes:${uid}:${fid}`
const inviteKey = (uid) => `pop:invite:${uid}`

const WISH_COLUMNS =
  'id, nome, link, prezzo, foto_path, foto_updated_at, categoria, priorita, note, stato, data_aggiunta'
const REFRESH_EVERY_MS = 30_000 // al ritorno in primo piano, non più spesso di così
const PHOTO_CONCURRENCY = 4

/** Chiavi salvate in localStorage (copiate: si possono rimuovere durante il giro). */
function storageKeys() {
  const keys = []
  for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i))
  return keys
}

function readCache(key) {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

function writeCache(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* spazio esaurito: la cache è solo un aiuto, si va avanti senza */
  }
}

function apiError(error, status) {
  return Object.assign(new Error(error?.message ?? 'Errore'), error, { status })
}

/** Errore con il messaggio in italiano (e l'originale in `cause`). */
const friendly = (e) => Object.assign(new Error(friendErrorMessage(e)), { cause: e })

function requireOnline() {
  if (!supabase) throw new Error('Supabase non è configurato.')
  if (!navigator.onLine) throw new Error(NETWORK_MESSAGE)
}

async function rpc(name, params) {
  const { data, error, status } = await supabase.rpc(name, params)
  if (error) throw apiError(error, status)
  return data ?? []
}

/* ---------- Elenco amici e richieste ---------- */

const friendships = ref([]) // { id, status, direction, friendId, username, displayName, ... }
const listUpdatedAt = ref(null)
const listLoading = ref(false)
const listStale = ref(false) // si stanno mostrando dati salvati, non aggiornati
const listError = ref('')
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)

const byName = (a, b) => a.displayName.localeCompare(b.displayName, 'it')
const friends = computed(() => friendships.value.filter((f) => f.direction === 'friend').sort(byName))
const incoming = computed(() => friendships.value.filter((f) => f.direction === 'incoming'))
const outgoing = computed(() => friendships.value.filter((f) => f.direction === 'outgoing'))
const incomingCount = computed(() => incoming.value.length)

const friendById = (fid) => friends.value.find((f) => f.friendId === fid) ?? null

function mapFriendship(row) {
  return {
    id: row.id,
    status: row.status,
    direction: row.direction,
    friendId: row.friend_id,
    username: row.username,
    displayName: row.display_name || row.username,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    wishCount: row.wish_count ?? null,
    avatarPath: null,
    avatarVersion: null,
  }
}

const iso = (v) => (v ? new Date(v).toISOString() : null)

/**
 * Avatar di amici e richieste (percorso e versione), oppure null se non
 * disponibili (es. migrazione 004 non ancora eseguita): l'app mostra le iniziali.
 */
async function fetchFriendAvatars() {
  try {
    const rows = await rpc('list_friend_avatars')
    if (!Array.isArray(rows)) return null
    return new Map(
      rows.map((r) => [r.friend_id, { path: r.avatar_path ?? null, version: r.avatar_path ? iso(r.avatar_updated_at) : null }]),
    )
  } catch (e) {
    if (isNetworkError(e)) throw e
    return null
  }
}

/** Unisce gli avatar alle amicizie; se non sono arrivati si tengono quelli già noti. */
function withAvatars(list, avatars, previous) {
  const before = new Map(previous.map((f) => [f.friendId, f]))
  return list.map((f) => {
    const a = avatars ? avatars.get(f.friendId) : before.get(f.friendId)
    return { ...f, avatarPath: a?.path ?? a?.avatarPath ?? null, avatarVersion: a?.version ?? a?.avatarVersion ?? null }
  })
}

function saveList(uid) {
  writeCache(listKey(uid), { list: friendships.value, updatedAt: listUpdatedAt.value })
}

function loadListFromCache(uid) {
  const cached = readCache(listKey(uid))
  friendships.value = Array.isArray(cached?.list) ? cached.list : []
  listUpdatedAt.value = cached?.updatedAt ?? null
  listStale.value = !!cached
}

let refreshPromise = null
let lastRefresh = 0

/** Ricarica amici e richieste. Senza rete restano quelli salvati. */
function refresh() {
  const uid = userId.value
  if (!supabase || !uid) return Promise.resolve()
  if (refreshPromise) return refreshPromise // una sola ricarica alla volta
  const current = (async () => {
    listLoading.value = true
    online.value = navigator.onLine
    try {
      if (!online.value) {
        listStale.value = true
        return
      }
      const data = await rpc('list_friendships')
      const avatars = await fetchFriendAvatars()
      if (userId.value !== uid) return // nel frattempo l'utente è cambiato
      friendships.value = withAvatars(data.map(mapFriendship), avatars, friendships.value)
      listUpdatedAt.value = new Date().toISOString()
      listStale.value = false
      listError.value = ''
      lastRefresh = Date.now()
      saveList(uid)
      forgetFormerFriends(uid)
      loadFriendAvatars()
    } catch (e) {
      listStale.value = true
      if (isNetworkError(e)) online.value = false
      else listError.value = friendErrorMessage(e)
    } finally {
      listLoading.value = false
    }
  })()
  // Si libera solo DOPO l'assegnazione: anche se la funzione finisce subito (offline)
  refreshPromise = current.finally(() => {
    refreshPromise = null
  })
  return refreshPromise
}

/* ---------- Avatar di amici e richieste ---------- */

// friendId -> { version, blob }: quello mostrato (anche offline, dalla cache)
const avatarBlobs = shallowReactive({})
let avatarsRun = 0

/** Immagine del profilo di un amico o di chi ha una richiesta in corso, oppure null. */
const avatarOf = (fid) => avatarBlobs[fid]?.blob ?? null

/**
 * Mostra gli avatar: prima dalla cache, poi (se online) da Storage.
 * Una versione nuova sostituisce la vecchia solo quando è stata scaricata.
 */
async function loadFriendAvatars() {
  const uid = userId.value
  const run = ++avatarsRun
  const people = friendships.value.filter((f) => f.avatarPath && f.avatarVersion)
  const wanted = new Set(people.map((f) => f.friendId))
  for (const fid of Object.keys(avatarBlobs)) if (!wanted.has(fid)) delete avatarBlobs[fid]

  const queue = people.filter((f) => avatarBlobs[f.friendId]?.version !== f.avatarVersion)
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      try {
        let blob = await cachedFriendAvatar(f.friendId, f.avatarVersion)
        if (!blob && navigator.onLine) blob = await downloadFriendAvatar(f.friendId, f.avatarPath, f.avatarVersion)
        if (blob && run === avatarsRun && userId.value === uid) {
          avatarBlobs[f.friendId] = { version: f.avatarVersion, blob }
        }
      } catch (e) {
        console.warn('Avatar non disponibile', f.friendId, e) // resta l'iniziale (o la versione precedente)
      }
    }
  }
  await Promise.all(Array.from({ length: PHOTO_CONCURRENCY }, worker))
  // In cache restano solo gli avatar mostrati adesso
  if (run === avatarsRun && userId.value === uid) {
    await pruneFriendAvatars(Object.entries(avatarBlobs).map(([friendId, a]) => ({ friendId, version: a.version })))
  }
}

/* ---------- Desideri di un amico ---------- */

// friendId -> { wishes, updatedAt, loaded, loading, stale, error }
const lists = reactive({})

function mapWish(row) {
  return {
    id: row.id,
    nome: row.nome,
    link: row.link ?? '',
    prezzo: row.prezzo == null ? null : Number(row.prezzo),
    categoria: row.categoria ?? '',
    priorita: row.priorita,
    note: row.note ?? '',
    stato: row.stato,
    dataAggiunta: row.data_aggiunta,
    dataAcquisto: null,
    fotoPath: row.foto_path ?? null,
    fotoVersion: row.foto_path ? (row.foto_updated_at ?? '') : null,
    foto: null,
  }
}

/** Stato della lista di un amico (creato dalla cache, se c'è). */
function friendList(fid) {
  if (!lists[fid]) {
    const cached = userId.value ? readCache(wishesKey(userId.value, fid)) : null
    lists[fid] = {
      wishes: Array.isArray(cached?.wishes) ? cached.wishes.map((w) => ({ ...w, foto: null })) : [],
      updatedAt: cached?.updatedAt ?? null,
      loaded: !!cached,
      loading: false,
      stale: !!cached,
      error: '',
    }
    if (cached) loadPhotos(fid, { offlineOnly: !navigator.onLine })
  }
  return lists[fid]
}

const getFriendWish = (fid, wishId) => friendList(fid).wishes.find((w) => w.id === wishId) ?? null

/** Mostra le foto: prima dalla cache, poi (se online) da Storage. */
async function loadPhotos(fid, { offlineOnly = false } = {}) {
  const list = lists[fid]
  if (!list) return
  const queue = list.wishes.filter((w) => w.fotoPath && !w.foto)
  const worker = async () => {
    for (let w = queue.shift(); w; w = queue.shift()) {
      try {
        let blob = await cachedFriendPhoto(w.fotoPath, w.fotoVersion)
        if (!blob && !offlineOnly && navigator.onLine) blob = await downloadFriendPhoto(w.fotoPath, w.fotoVersion)
        if (blob) w.foto = blob
      } catch (e) {
        console.warn('Foto amico non disponibile', w.fotoPath, e)
        // resta il segnaposto
      }
    }
  }
  await Promise.all(Array.from({ length: PHOTO_CONCURRENCY }, worker))
}

/** Ricarica la lista dei desideri di un amico. */
async function loadFriendWishes(fid) {
  const uid = userId.value
  const list = friendList(fid)
  if (!supabase || !uid) return
  online.value = navigator.onLine
  if (!online.value) {
    list.stale = list.loaded
    return
  }
  list.loading = true
  try {
    const { data, error, status } = await supabase
      .from('wishes')
      .select(WISH_COLUMNS)
      .eq('user_id', fid)
      .eq('stato', 'desiderato')
      .eq('visible_to_friends', true)
      .is('deleted_at', null)
      .order('data_aggiunta', { ascending: false })
    if (error) throw apiError(error, status)
    if (userId.value !== uid) return

    // Le foto già caricate restano, se non sono cambiate
    const previous = new Map(list.wishes.map((w) => [w.id, w]))
    list.wishes = data.map((row) => {
      const w = mapWish(row)
      const old = previous.get(w.id)
      if (old?.foto && old.fotoPath === w.fotoPath && old.fotoVersion === w.fotoVersion) w.foto = old.foto
      return w
    })
    list.updatedAt = new Date().toISOString()
    list.loaded = true
    list.stale = false
    list.error = ''
    writeCache(wishesKey(uid, fid), {
      wishes: list.wishes.map(({ foto, ...w }) => w),
      updatedAt: list.updatedAt,
    })

    const friend = friendById(fid)
    if (friend && friend.wishCount !== list.wishes.length) {
      friend.wishCount = list.wishes.length
      saveList(uid)
    }

    await loadPhotos(fid)
    const keep = list.wishes.filter((w) => w.fotoPath).map((w) => ({ path: w.fotoPath, version: w.fotoVersion }))
    await pruneFriendPhotos(fid, keep)
  } catch (e) {
    list.stale = list.loaded
    if (isNetworkError(e)) online.value = false
    else list.error = friendErrorMessage(e)
  } finally {
    list.loading = false
  }
}

/** Dimentica i dati salvati di chi non è più un amico. */
function forgetFormerFriends(uid) {
  const current = new Set(friends.value.map((f) => f.friendId))
  const prefix = `pop:friend-wishes:${uid}:`
  for (const key of storageKeys()) {
    if (!key.startsWith(prefix)) continue
    const fid = key.slice(prefix.length)
    if (current.has(fid)) continue
    localStorage.removeItem(key)
    delete lists[fid]
    pruneFriendPhotos(fid, []).catch(() => {})
  }
}

/* ---------- Richieste di amicizia ---------- */

/** Cerca profili per nome utente (esatto o iniziale). */
async function search(query) {
  const q = (query ?? '').trim().replace(/^@/, '').toLowerCase()
  if (q.length < 2 || !/^[a-z0-9_.]+$/.test(q)) return []
  requireOnline()
  try {
    const data = await rpc('search_profiles', { p_query: q })
    return data.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name || r.username,
      relation: r.relation,
      friendshipId: r.friendship_id,
    }))
  } catch (e) {
    throw friendly(e)
  }
}

async function sendRequest(profileId) {
  requireOnline()
  const { error } = await supabase.from('friendships').insert({ addressee_id: profileId })
  if (error) {
    await refresh()
    throw friendly(error)
  }
  await refresh()
}

async function accept(friendshipId) {
  requireOnline()
  const { data, error } = await supabase
    .from('friendships')
    .update({ status: 'accepted' })
    .eq('id', friendshipId)
    .select('id')
  if (error) throw friendly(error)
  await refresh()
  if (!data?.length) throw new Error('Questa richiesta non è più disponibile.')
}

/** Rifiuta o annulla una richiesta, oppure rimuove un amico. */
async function removeFriendship(friendshipId) {
  requireOnline()
  const uid = userId.value
  const { error } = await supabase.from('friendships').delete().eq('id', friendshipId)
  if (error) throw friendly(error)
  friendships.value = friendships.value.filter((f) => f.id !== friendshipId)
  if (uid) {
    saveList(uid)
    forgetFormerFriends(uid)
  }
  await refresh()
}

/* ---------- Inviti ---------- */

/** Link d'invito pronto da condividere (riusa quello non ancora condiviso). */
async function getInviteLink() {
  const uid = userId.value
  if (!uid) throw new Error('Accedi per invitare un amico.')
  let invite = readCache(inviteKey(uid))
  if (!invite || Date.parse(invite.expiresAt) < Date.now() + 60 * 60e3) {
    requireOnline()
    try {
      const [row] = await rpc('create_invite')
      invite = { code: row.code, expiresAt: row.expires_at }
    } catch (e) {
      throw friendly(e)
    }
    writeCache(inviteKey(uid), invite)
  }
  return { code: invite.code, url: `${location.origin}/invito/${invite.code}`, expiresAt: invite.expiresAt }
}

/** Dopo averlo condiviso, l'invito non si riusa: vale per una sola persona. */
function markInviteShared() {
  if (userId.value) localStorage.removeItem(inviteKey(userId.value))
}

/** Accetta un invito e restituisce il nuovo amico { friendId, username, displayName }. */
async function acceptInvite(code) {
  requireOnline()
  let row
  try {
    ;[row] = await rpc('accept_invite', { p_code: (code ?? '').trim().toLowerCase() })
  } catch (e) {
    throw friendly(e)
  }
  await refresh()
  if (!row) throw new Error('Invito non valido.')
  return { friendId: row.friend_id, username: row.username, displayName: row.display_name || row.username }
}

/**
 * Anteprima di un invito, anche senza aver fatto l'accesso:
 * chi invita e se l'invito è ancora valido.
 * status: 'valid' | 'used' | 'expired' | 'not_found'
 */
async function getInvitePreview(code) {
  requireOnline()
  let row
  try {
    ;[row] = await rpc('get_invite_preview', { p_code: (code ?? '').trim().toLowerCase() })
  } catch (e) {
    throw friendly(e)
  }
  const status = ['valid', 'used', 'expired'].includes(row?.status) ? row.status : 'not_found'
  const thumb = row?.avatar_url
  return {
    status,
    username: row?.username ?? null,
    displayName: row?.display_name || row?.username || null,
    // solo una miniatura JPEG incorporata: mai un indirizzo esterno
    avatarUrl: typeof thumb === 'string' && thumb.startsWith('data:image/jpeg;base64,') ? thumb : null,
  }
}

/* ---------- Primo accesso nell'app installata ---------- */

const welcomedKey = (uid) => `pop:pwa-welcomed:${uid}`

/**
 * Al primo accesso nell'app installata restituisce quanti amici ha già l'utente
 * (di solito li ha appena aggiunti da un invito aperto in Safari).
 * Le volte successive restituisce 0.
 */
async function friendsOnFirstAppLogin() {
  const uid = userId.value
  if (!uid || localStorage.getItem(welcomedKey(uid))) return 0
  writeCache(welcomedKey(uid), true)
  try {
    await refresh()
  } catch {
    return 0
  }
  return userId.value === uid ? friends.value.length : 0
}

/* ---------- Avvio e uscita ---------- */

function clearAll(uid) {
  for (const key of storageKeys()) {
    if (
      key === listKey(uid) ||
      key === inviteKey(uid) ||
      key.startsWith(`pop:friend-wishes:${uid}:`)
    ) {
      localStorage.removeItem(key)
    }
  }
  for (const fid of Object.keys(lists)) delete lists[fid]
  for (const fid of Object.keys(avatarBlobs)) delete avatarBlobs[fid]
  avatarsRun++
  friendships.value = []
  listUpdatedAt.value = null
  listStale.value = false
  listError.value = ''
  clearFriendPhotos()
}

let started = false
/** Da chiamare una volta all'avvio. */
function start() {
  if (started || !supabase) return
  started = true
  watch(
    userId,
    (uid, previous) => {
      if (previous && previous !== uid) clearAll(previous) // uscita: niente dati degli amici sul telefono
      for (const fid of Object.keys(lists)) delete lists[fid]
      for (const fid of Object.keys(avatarBlobs)) delete avatarBlobs[fid]
      if (!uid) return
      loadListFromCache(uid)
      loadFriendAvatars()
      refresh()
    },
    { immediate: true },
  )
  window.addEventListener('online', () => {
    online.value = true
    refresh()
  })
  window.addEventListener('offline', () => (online.value = false))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRefresh > REFRESH_EVERY_MS) refresh()
  })
}

export function useFriends() {
  return {
    friendships,
    friends,
    incoming,
    outgoing,
    incomingCount,
    listUpdatedAt,
    listLoading,
    listStale,
    listError,
    online,
    friendById,
    avatarOf,
    loadFriendAvatars,
    refresh,
    friendList,
    getFriendWish,
    loadFriendWishes,
    search,
    sendRequest,
    accept,
    removeFriendship,
    getInviteLink,
    markInviteShared,
    acceptInvite,
    getInvitePreview,
    friendsOnFirstAppLogin,
    start,
  }
}
