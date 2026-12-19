import { ref, reactive, shallowReactive, computed, watch } from 'vue'
import { supabase } from '@/lib/supabase'
import { isNetworkError, isMissingFeatureError, santaErrorMessage, NETWORK_MESSAGE } from '@/lib/errors'
import {
  cachedSantaPhoto,
  downloadSantaPhoto,
  cachedSantaAvatar,
  downloadSantaAvatar,
  pruneSanta,
} from '@/lib/friendPhotos'
import { useAuth } from './useAuth'
import { useFriends } from './useFriends'

// Secret Santa: gruppi in cui ognuno fa il regalo a un altro partecipante estratto a sorte.
//
// Regola fondamentale: nessuno vede gli abbinamenti degli altri. Il server non
// li manda mai (006_secret_santa.sql): l'app riceve solo il MIO abbinamento
// (a chi faccio il regalo) e la lista dei desideri di quella persona.
//
// Tutto si legge dal server con funzioni RPC e si tiene in una cache semplice
// (localStorage per i dati, Cache del browser per foto e avatar) per l'uso
// offline: il mio destinatario e la sua lista restano visibili anche senza rete.

const { userId } = useAuth()
const { avatarOf: friendAvatarOf } = useFriends()

const groupsKey = (uid) => `pop:santa:${uid}`
const groupKey = (uid, gid) => `pop:santa-group:${uid}:${gid}`
const revealedKey = (uid) => `pop:santa-revealed:${uid}`
const REFRESH_EVERY_MS = 30_000
const CONCURRENCY = 4
export const NOTE_MAX = 500
export const GIFT_STATUSES = ['todo', 'bought', 'given']

/* ---------- Cache ---------- */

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
    /* spazio esaurito: la cache è solo un aiuto */
  }
}

/* ---------- Errori ---------- */

const apiError = (error, status) => Object.assign(new Error(error?.message ?? 'Errore'), error, { status })
const friendly = (e) => Object.assign(new Error(santaErrorMessage(e)), { cause: e })

function requireOnline() {
  if (!supabase) throw new Error('Supabase non è configurato.')
  if (!navigator.onLine) throw new Error(NETWORK_MESSAGE)
}

// null = non ancora saputo; false = la migrazione 006 non è stata eseguita
const supported = ref(null)
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)

function noteFeature(e) {
  if (isMissingFeatureError(e)) {
    supported.value = false
    return true
  }
  return false
}

async function rpc(name, params) {
  const { data, error, status } = await supabase.rpc(name, params)
  if (error) {
    const e = apiError(error, status)
    noteFeature(e)
    throw e
  }
  supported.value = true
  return data
}

/** Chiama una funzione che modifica qualcosa: richiede la rete, errori in italiano. */
async function act(name, params) {
  requireOnline()
  try {
    return await rpc(name, params)
  } catch (e) {
    throw friendly(e)
  }
}

/* ---------- Conversione dei dati ---------- */

const num = (v) => (v == null || v === '' ? null : Number(v))
const day = (v) => (v ? String(v).slice(0, 10) : null)
const iso = (v) => (v ? new Date(v).toISOString() : null)

function mapGroup(row) {
  return {
    id: row.id,
    name: row.name ?? '',
    emoji: row.emoji || '🎁',
    budget: num(row.budget),
    exchangeDate: day(row.exchange_date),
    location: row.location ?? '',
    notes: row.notes ?? '',
    status: ['open', 'drawn', 'archived'].includes(row.status) ? row.status : 'open',
    drawnAt: iso(row.drawn_at),
    createdAt: row.created_at ?? null,
    organizerId: row.organizer_id ?? null,
    organizerName: row.organizer_name ?? '',
    isOrganizer: !!row.is_organizer,
    myStatus: row.my_status ?? null,
    myWishlistFilter: row.my_wishlist_filter ?? null,
    joinedCount: row.joined_count ?? 0,
    invitedCount: row.invited_count ?? 0,
  }
}

function mapPerson(row) {
  return {
    userId: row.user_id ?? row.receiver_id,
    username: row.username ?? '',
    displayName: row.display_name || row.username || '',
    avatarPath: row.avatar_path ?? null,
    avatarVersion: row.avatar_path ? (iso(row.avatar_updated_at) ?? '') : null,
  }
}

function mapDetail(json) {
  const members = (json.members ?? []).map((m) => ({
    ...mapPerson(m),
    status: m.status,
    isOrganizer: !!m.is_organizer,
    joinedAt: m.joined_at ?? null,
  }))
  const organizer = members.find((m) => m.isOrganizer)
  const group = mapGroup({
    ...json.group,
    organizer_name: organizer?.displayName ?? '',
    joined_count: members.filter((m) => m.status === 'joined').length,
    invited_count: members.filter((m) => m.status === 'invited').length,
  })
  const a = json.assignment
  return {
    group,
    members,
    exclusions: (json.exclusions ?? []).filter((p) => Array.isArray(p) && p.length === 2),
    // solo il MIO abbinamento: a chi faccio il regalo
    assignment: a
      ? {
          ...mapPerson(a),
          wishlistFilter: a.wishlist_filter ?? null,
          giftStatus: GIFT_STATUSES.includes(a.gift_status) ? a.gift_status : 'todo',
          giftNote: a.gift_note ?? '',
        }
      : null,
  }
}

function mapWish(row) {
  return {
    id: row.id,
    nome: row.nome ?? '',
    link: row.link ?? '',
    prezzo: num(row.prezzo),
    categoria: row.categoria ?? '',
    priorita: row.priorita ?? 'media',
    note: row.note ?? '',
    dataAggiunta: row.data_aggiunta ?? null,
    fotoPath: row.foto_path ?? null,
    fotoVersion: row.foto_path ? (row.foto_updated_at ?? '') : null,
    foto: null,
  }
}

/* ---------- I miei gruppi ---------- */

const groups = ref([])
const groupsLoaded = ref(false)
const groupsLoading = ref(false)
const groupsStale = ref(false)
const groupsError = ref('')
let lastRefresh = 0

const invites = computed(() => groups.value.filter((g) => g.myStatus === 'invited' && g.status !== 'archived'))
const activeGroups = computed(() => groups.value.filter((g) => g.myStatus === 'joined' && g.status !== 'archived'))
const archivedGroups = computed(() => groups.value.filter((g) => g.myStatus === 'joined' && g.status === 'archived'))

function saveGroups(uid) {
  writeCache(groupsKey(uid), { list: groups.value, updatedAt: new Date().toISOString() })
}

function loadGroupsFromCache(uid) {
  const cached = readCache(groupsKey(uid))
  groups.value = Array.isArray(cached?.list) ? cached.list : []
  groupsLoaded.value = !!cached
  groupsStale.value = !!cached
}

let groupsPromise = null

/** Ricarica i miei gruppi. Senza rete restano quelli salvati. */
function loadGroups() {
  const uid = userId.value
  if (!supabase || !uid || supported.value === false) return Promise.resolve()
  if (groupsPromise) return groupsPromise
  const current = (async () => {
    online.value = navigator.onLine
    if (!online.value) {
      groupsStale.value = groupsLoaded.value
      return
    }
    groupsLoading.value = true
    try {
      const data = await rpc('list_santa_groups')
      if (userId.value !== uid) return
      groups.value = (data ?? []).map(mapGroup)
      groupsLoaded.value = true
      groupsStale.value = false
      groupsError.value = ''
      lastRefresh = Date.now()
      saveGroups(uid)
      forgetOldGroups(uid)
    } catch (e) {
      if (noteFeature(e)) return
      groupsStale.value = groupsLoaded.value
      if (isNetworkError(e)) online.value = false
      else groupsError.value = santaErrorMessage(e)
    } finally {
      groupsLoading.value = false
    }
  })()
  groupsPromise = current.finally(() => {
    groupsPromise = null
  })
  return groupsPromise
}

const groupById = (gid) => groups.value.find((g) => g.id === gid) ?? null

/* ---------- Un gruppo ---------- */

// gid -> { data, loaded, loading, stale, error, missing, wishes, wishesLoaded }
const details = reactive({})

function groupState(gid) {
  if (!details[gid]) {
    const cached = userId.value ? readCache(groupKey(userId.value, gid)) : null
    details[gid] = {
      data: cached?.data ?? null,
      loaded: !!cached?.data,
      loading: false,
      stale: !!cached?.data,
      error: '',
      missing: false,
      wishes: Array.isArray(cached?.wishes) ? cached.wishes.map((w) => ({ ...w, foto: null })) : [],
      wishesLoaded: Array.isArray(cached?.wishes),
    }
    if (cached?.data) {
      loadAvatars(gid)
      loadPhotos(gid, { offlineOnly: !navigator.onLine })
    }
  }
  return details[gid]
}

function saveGroup(uid, gid) {
  const s = details[gid]
  if (!s?.data) return
  writeCache(groupKey(uid, gid), {
    data: s.data,
    wishes: s.wishesLoaded ? s.wishes.map(({ foto, ...w }) => w) : null,
    updatedAt: new Date().toISOString(),
  })
}

/** Ricarica un gruppo (e, se c'è, la lista di chi devo fare il regalo). */
async function loadGroup(gid) {
  const uid = userId.value
  const s = groupState(gid)
  if (!supabase || !uid || supported.value === false) return
  online.value = navigator.onLine
  if (!online.value) {
    s.stale = s.loaded
    return
  }
  s.loading = true
  try {
    const json = await rpc('get_santa_group', { p_group_id: gid })
    if (userId.value !== uid) return
    if (!json || !json.group) {
      // non sono (più) nel gruppo: via i dati salvati
      s.missing = true
      s.data = null
      s.loaded = true
      s.wishes = []
      localStorage.removeItem(groupKey(uid, gid))
      return
    }
    s.data = mapDetail(json)
    s.missing = false
    s.loaded = true
    s.stale = false
    s.error = ''
    // aggiorna anche la card nell'elenco
    const g = groupById(gid)
    if (g) {
      Object.assign(g, { ...s.data.group, organizerName: s.data.group.organizerName || g.organizerName })
      saveGroups(uid)
    }
    if (s.data.assignment && s.data.group.status === 'drawn') await loadWishes(gid)
    else {
      s.wishes = []
      s.wishesLoaded = !!s.data.assignment
    }
    saveGroup(uid, gid)
    loadAvatars(gid)
  } catch (e) {
    if (noteFeature(e)) return
    s.stale = s.loaded
    if (isNetworkError(e)) online.value = false
    else s.error = santaErrorMessage(e)
  } finally {
    s.loading = false
  }
}

/** Desideri della persona a cui faccio il regalo (solo la lista che ha scelto). */
async function loadWishes(gid) {
  const uid = userId.value
  const s = groupState(gid)
  const data = await rpc('list_santa_wishes', { p_group_id: gid })
  if (userId.value !== uid) return
  const previous = new Map(s.wishes.map((w) => [w.id, w]))
  s.wishes = (data ?? []).map((row) => {
    const w = mapWish(row)
    const old = previous.get(w.id)
    if (old?.foto && old.fotoPath === w.fotoPath && old.fotoVersion === w.fotoVersion) w.foto = old.foto
    return w
  })
  s.wishesLoaded = true
  saveGroup(uid, gid)
  await loadPhotos(gid)
  pruneCache(uid)
}

/** Foto: prima dalla cache, poi (se online) da Storage. */
async function loadPhotos(gid, { offlineOnly = false } = {}) {
  const s = details[gid]
  if (!s) return
  const queue = s.wishes.filter((w) => w.fotoPath && !w.foto)
  const worker = async () => {
    for (let w = queue.shift(); w; w = queue.shift()) {
      try {
        let blob = await cachedSantaPhoto(w.fotoPath, w.fotoVersion)
        if (!blob && !offlineOnly && navigator.onLine) blob = await downloadSantaPhoto(w.fotoPath, w.fotoVersion)
        if (blob) w.foto = blob
      } catch (e) {
        console.warn('Foto non disponibile', w.fotoPath, e) // resta il segnaposto
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
}

/* ---------- Avatar dei partecipanti ---------- */

// userId -> { version, blob }
const avatarBlobs = shallowReactive({})

/** Avatar di un partecipante: quello già scaricato come amico, oppure quello del gruppo. */
const avatarOf = (uid) => avatarBlobs[uid]?.blob ?? friendAvatarOf(uid) ?? null

async function loadAvatars(gid) {
  const uid = userId.value
  const data = details[gid]?.data
  if (!data) return
  const people = [...data.members, ...(data.assignment ? [data.assignment] : [])].filter(
    (p) => p.avatarPath && p.avatarVersion && avatarBlobs[p.userId]?.version !== p.avatarVersion,
  )
  const seen = new Set()
  const queue = people.filter((p) => !seen.has(p.userId) && seen.add(p.userId))
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try {
        let blob = await cachedSantaAvatar(p.userId, p.avatarVersion)
        if (!blob && navigator.onLine) blob = await downloadSantaAvatar(p.userId, p.avatarPath, p.avatarVersion)
        if (blob && userId.value === uid) avatarBlobs[p.userId] = { version: p.avatarVersion, blob }
      } catch {
        /* resta l'iniziale */
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
}

/** In cache restano solo foto e avatar dei gruppi che ho ancora. */
function pruneCache(uid) {
  const photos = []
  const avatars = []
  for (const g of groups.value) {
    const cached = details[g.id] ?? { data: readCache(groupKey(uid, g.id))?.data, wishes: readCache(groupKey(uid, g.id))?.wishes ?? [] }
    for (const w of cached.wishes ?? []) if (w.fotoPath) photos.push({ id: w.fotoPath, version: w.fotoVersion })
    const d = cached.data
    if (!d) continue
    for (const p of [...d.members, ...(d.assignment ? [d.assignment] : [])]) {
      if (p.avatarPath) avatars.push({ id: p.userId, version: p.avatarVersion })
    }
  }
  pruneSanta({ photos, avatars }).catch(() => {})
}

/** Dimentica i gruppi da cui sono uscito (o che sono stati eliminati). */
function forgetOldGroups(uid) {
  const current = new Set(groups.value.map((g) => g.id))
  const prefix = `pop:santa-group:${uid}:`
  for (const key of storageKeys()) {
    if (key.startsWith(prefix) && !current.has(key.slice(prefix.length))) localStorage.removeItem(key)
  }
  for (const gid of Object.keys(details)) if (!current.has(gid) && !details[gid].loading) delete details[gid]
  pruneCache(uid)
}

/* ---------- Rivelazione (solo la prima volta, per ogni estrazione) ---------- */

const revealed = ref({}) // gid -> drawnAt dell'estrazione già rivelata

function isRevealed(gid) {
  const drawnAt = details[gid]?.data?.group.drawnAt ?? groupById(gid)?.drawnAt
  return !!drawnAt && revealed.value[gid] === drawnAt
}

function markRevealed(gid) {
  const drawnAt = details[gid]?.data?.group.drawnAt ?? groupById(gid)?.drawnAt
  if (!drawnAt || !userId.value) return
  revealed.value = { ...revealed.value, [gid]: drawnAt }
  writeCache(revealedKey(userId.value), revealed.value)
}

/** Badge della tab: inviti in arrivo + estrazioni appena fatte, non ancora viste. */
const badgeCount = computed(
  () =>
    invites.value.filter((g) => g.status === 'open').length +
    activeGroups.value.filter((g) => g.status === 'drawn' && g.drawnAt && revealed.value[g.id] !== g.drawnAt).length,
)

/* ---------- Azioni ---------- */

function groupParams(fields) {
  const budget = fields.budget == null || fields.budget === '' ? null : Number(fields.budget)
  return {
    p_name: (fields.name ?? '').trim(),
    p_emoji: (fields.emoji ?? '').trim() || '🎁',
    p_budget: Number.isFinite(budget) ? budget : null,
    p_exchange_date: fields.exchangeDate || null,
    p_location: (fields.location ?? '').trim(),
    p_notes: (fields.notes ?? '').trim(),
  }
}

async function refreshGroup(gid) {
  await Promise.all([loadGroups(), loadGroup(gid)])
}

/** Crea un gruppo e restituisce il suo id. */
async function createGroup(fields) {
  const id = await act('create_santa_group', groupParams(fields))
  await loadGroups()
  return id
}

async function updateGroup(gid, fields) {
  await act('update_santa_group', { p_group_id: gid, ...groupParams(fields) })
  await refreshGroup(gid)
}

async function archiveGroup(gid) {
  await act('archive_santa_group', { p_group_id: gid })
  await refreshGroup(gid)
}

function dropGroup(gid) {
  const uid = userId.value
  groups.value = groups.value.filter((g) => g.id !== gid)
  delete details[gid]
  if (uid) {
    localStorage.removeItem(groupKey(uid, gid))
    saveGroups(uid)
  }
}

async function deleteGroup(gid) {
  await act('delete_santa_group', { p_group_id: gid })
  dropGroup(gid)
  await loadGroups()
}

/** Invita amici (solo prima dell'estrazione). Restituisce quanti sono stati invitati. */
async function inviteFriends(gid, ids) {
  const n = await act('invite_santa_members', { p_group_id: gid, p_user_ids: ids })
  await refreshGroup(gid)
  return n ?? 0
}

/** Link d'invito da condividere (anche con chi non è amico). */
async function getInviteLink(gid) {
  const data = await act('create_santa_invite', { p_group_id: gid })
  const row = Array.isArray(data) ? data[0] : data
  if (!row?.code) throw new Error('Non è stato possibile creare il link.')
  return { code: row.code, url: `${location.origin}/santa/invito/${row.code}`, expiresAt: row.expires_at }
}

/** Accetta o rifiuta un invito a un gruppo. */
async function respond(gid, accept) {
  await act('respond_santa_invite', { p_group_id: gid, p_accept: !!accept })
  if (accept) await refreshGroup(gid)
  else {
    dropGroup(gid)
    await loadGroups()
  }
}

async function leave(gid) {
  await act('leave_santa_group', { p_group_id: gid })
  dropGroup(gid)
  await loadGroups()
}

async function removeMember(gid, memberId) {
  await act('remove_santa_member', { p_group_id: gid, p_user_id: memberId })
  await refreshGroup(gid)
}

/** Quale lista mostro a chi mi fa il regalo: null = tutti i desideri, oppure una categoria. */
async function setWishlistFilter(gid, filter) {
  await act('set_santa_wishlist_filter', { p_group_id: gid, p_filter: filter || null })
  const s = details[gid]
  if (s?.data) s.data.group.myWishlistFilter = filter || null
  const g = groupById(gid)
  if (g) g.myWishlistFilter = filter || null
  await refreshGroup(gid)
}

/** Sostituisce le esclusioni: pairs = [[userA, userB], …]. */
async function setExclusions(gid, pairs) {
  await act('set_santa_exclusions', { p_group_id: gid, p_pairs: pairs })
  await loadGroup(gid)
}

/** Estrazione (o nuova estrazione). Il server non restituisce gli abbinamenti. */
async function draw(gid) {
  await act('draw_santa', { p_group_id: gid })
  await refreshGroup(gid)
}

/** Annulla l'estrazione (per cambiare partecipanti o esclusioni). */
async function resetDraw(gid) {
  await act('reset_santa_draw', { p_group_id: gid })
  await refreshGroup(gid)
}

/** Stato del mio regalo (todo | bought | given) e nota privata. */
async function setGift(gid, { giftStatus, giftNote } = {}) {
  requireOnline()
  const patch = {}
  if (giftStatus !== undefined) {
    if (!GIFT_STATUSES.includes(giftStatus)) throw new Error('Stato non valido.')
    patch.gift_status = giftStatus
  }
  if (giftNote !== undefined) patch.gift_note = (giftNote ?? '').trim().slice(0, NOTE_MAX) || null
  const { data, error, status } = await supabase
    .from('santa_assignments')
    .update(patch)
    .eq('group_id', gid)
    .select('group_id')
  if (error) throw friendly(apiError(error, status))
  if (!data?.length) {
    await loadGroup(gid)
    throw new Error('L’estrazione è cambiata: ricarica il gruppo.')
  }
  const a = details[gid]?.data?.assignment
  if (a) {
    if (patch.gift_status) a.giftStatus = patch.gift_status
    if ('gift_note' in patch) a.giftNote = patch.gift_note ?? ''
    if (userId.value) saveGroup(userId.value, gid)
  }
  return a
}

/**
 * Anteprima dell'invito al gruppo, anche senza accesso.
 * status: valid | expired | drawn | archived | not_found
 */
async function getInvitePreview(code) {
  const data = await act('get_santa_invite_preview', { p_code: (code ?? '').trim().toLowerCase() })
  const row = Array.isArray(data) ? data[0] : data
  const status = ['valid', 'expired', 'drawn', 'archived'].includes(row?.status) ? row.status : 'not_found'
  const thumb = row?.organizer_avatar
  return {
    status,
    groupName: row?.group_name ?? '',
    emoji: row?.emoji || '🎁',
    organizerName: row?.organizer_name ?? '',
    // solo una miniatura JPEG incorporata: mai un indirizzo esterno
    organizerAvatar: typeof thumb === 'string' && thumb.startsWith('data:image/jpeg;base64,') ? thumb : null,
    exchangeDate: day(row?.exchange_date),
    budget: num(row?.budget),
    memberCount: row?.member_count ?? 0,
  }
}

/** Entra nel gruppo con il link d'invito; restituisce l'id del gruppo. */
async function joinInvite(code) {
  const gid = await act('join_santa_invite', { p_code: (code ?? '').trim().toLowerCase() })
  await loadGroups()
  return gid
}

/* ---------- Avvio e uscita ---------- */

function resetMemory() {
  for (const gid of Object.keys(details)) delete details[gid]
  for (const uid of Object.keys(avatarBlobs)) delete avatarBlobs[uid]
  groups.value = []
  groupsLoaded.value = false
  groupsStale.value = false
  groupsError.value = ''
  revealed.value = {}
}

function clearAll(uid) {
  for (const key of storageKeys()) {
    if (key === groupsKey(uid) || key === revealedKey(uid) || key.startsWith(`pop:santa-group:${uid}:`)) {
      localStorage.removeItem(key)
    }
  }
  resetMemory()
  // le foto stanno nella cache degli amici, svuotata all'uscita (useFriends)
}

let started = false
/** Da chiamare una volta all'avvio. */
function start() {
  if (started || !supabase) return
  started = true
  watch(
    userId,
    (uid, previous) => {
      if (previous && previous !== uid) clearAll(previous) // uscita: niente Secret Santa sul telefono
      resetMemory()
      supported.value = null
      if (!uid) return
      loadGroupsFromCache(uid)
      revealed.value = readCache(revealedKey(uid)) ?? {}
      loadGroups()
    },
    { immediate: true },
  )
  window.addEventListener('online', () => {
    online.value = true
    loadGroups()
  })
  window.addEventListener('offline', () => (online.value = false))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRefresh > REFRESH_EVERY_MS) loadGroups()
  })
}

export function useSanta() {
  return {
    supported,
    online,
    groups,
    groupsLoaded,
    groupsLoading,
    groupsStale,
    groupsError,
    invites,
    activeGroups,
    archivedGroups,
    badgeCount,
    groupById,
    loadGroups,
    groupState,
    loadGroup,
    avatarOf,
    isRevealed,
    markRevealed,
    createGroup,
    updateGroup,
    archiveGroup,
    deleteGroup,
    inviteFriends,
    getInviteLink,
    respond,
    leave,
    removeMember,
    setWishlistFilter,
    setExclusions,
    draw,
    resetDraw,
    setGift,
    getInvitePreview,
    joinInvite,
    start,
    NOTE_MAX,
  }
}
