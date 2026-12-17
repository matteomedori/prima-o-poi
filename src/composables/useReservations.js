import { ref, reactive, computed, watch } from 'vue'
import { supabase } from '@/lib/supabase'
import { isNetworkError, isMissingFeatureError, reservationErrorMessage, NETWORK_MESSAGE } from '@/lib/errors'
import { useAuth } from './useAuth'
import { useFriends } from './useFriends'

// Prenotazione dei regali ("Lo prendo io") sui desideri degli AMICI.
//
// Regola fondamentale: il proprietario di un desiderio non deve mai sapere se
// è prenotato. Il server non glielo mostra in nessun modo (005_reservations.sql);
// l'app, da parte sua, tiene queste informazioni separate dai miei desideri:
// niente in IndexedDB, niente nella sincronizzazione, niente nelle mie schermate.
// Qui ci sono solo le prenotazioni che ho fatto io e quelle sui desideri dei miei amici.

const { userId } = useAuth()
const { friends, listStale, listUpdatedAt } = useFriends()

const mineKey = (uid) => `pop:reservations:${uid}`
const friendKey = (uid, fid) => `pop:friend-reservations:${uid}:${fid}`
const NOTE_MAX = 500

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

function storageKeys() {
  const keys = []
  for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i))
  return keys
}

const apiError = (error, status) => Object.assign(new Error(error?.message ?? 'Errore'), error, { status })
const friendly = (e) => Object.assign(new Error(reservationErrorMessage(e)), { cause: e })

function requireOnline() {
  if (!supabase) throw new Error('Supabase non è configurato.')
  if (!navigator.onLine) throw new Error(NETWORK_MESSAGE)
}

// null = non ancora saputo; false = la migrazione 005 non è stata eseguita (si nasconde tutto)
const supported = ref(null)

function noteFeature(e) {
  if (isMissingFeatureError(e)) {
    supported.value = false
    return true
  }
  return false
}

/* ---------- I miei regali ---------- */

const mine = ref([])
const mineLoaded = ref(false)
const mineLoading = ref(false)
const mineStale = ref(false)
const mineError = ref('')

function mapMine(row) {
  return {
    id: row.id,
    wishId: row.wish_id,
    ownerId: row.owner_id,
    ownerName: row.owner_display_name || row.owner_username || '',
    status: row.status === 'purchased' ? 'purchased' : 'reserved',
    note: row.note ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    available: !!row.available,
    nome: row.nome ?? '',
    prezzo: row.prezzo == null ? null : Number(row.prezzo),
    categoria: row.categoria ?? '',
    link: row.link ?? '',
    fotoPath: row.available ? (row.foto_path ?? null) : null,
    fotoVersion: row.available && row.foto_path ? (row.foto_updated_at ?? '') : null,
  }
}

function saveMine(uid) {
  writeCache(mineKey(uid), { list: mine.value, updatedAt: new Date().toISOString() })
}

function loadMineFromCache(uid) {
  const cached = readCache(mineKey(uid))
  mine.value = Array.isArray(cached?.list) ? cached.list : []
  mineLoaded.value = !!cached
  mineStale.value = !!cached
}

let minePromise = null

/** Ricarica i regali che ho prenotato. Senza rete restano quelli salvati. */
function loadMine() {
  const uid = userId.value
  if (!supabase || !uid || supported.value === false) return Promise.resolve()
  if (minePromise) return minePromise
  const current = (async () => {
    if (!navigator.onLine) {
      mineStale.value = mineLoaded.value
      return
    }
    mineLoading.value = true
    try {
      const { data, error, status } = await supabase.rpc('list_my_reservations')
      if (error) throw apiError(error, status)
      if (userId.value !== uid) return
      supported.value = true
      mine.value = (data ?? []).map(mapMine)
      mineLoaded.value = true
      mineStale.value = false
      mineError.value = ''
      saveMine(uid)
    } catch (e) {
      if (noteFeature(e)) return
      mineStale.value = mineLoaded.value
      if (!isNetworkError(e)) mineError.value = reservationErrorMessage(e)
    } finally {
      mineLoading.value = false
    }
  })()
  minePromise = current.finally(() => {
    minePromise = null
  })
  return minePromise
}

const mineByWish = (wishId) => mine.value.find((r) => r.wishId === wishId) ?? null

function patchMine(wishId, patch) {
  const r = mineByWish(wishId)
  if (r) Object.assign(r, patch)
  if (userId.value) saveMine(userId.value)
}

/** Totali per la pagina "I miei regali". */
const totals = computed(() => {
  let reserved = 0
  let purchased = 0
  let spent = 0
  let toBuy = 0
  for (const r of mine.value) {
    if (r.status === 'purchased') {
      purchased++
      spent += r.prezzo ?? 0
    } else if (r.available) {
      reserved++
      toBuy += r.prezzo ?? 0
    }
  }
  return { count: mine.value.length, reserved, purchased, spent: round(spent), toBuy: round(toBuy) }
})
const round = (n) => Math.round(n * 100) / 100

/* ---------- Prenotazioni sui desideri di un amico ---------- */

// friendId -> { [wishId]: { status, mine, reservedBy } }
const byFriend = reactive({})

function friendReservations(fid) {
  if (!byFriend[fid]) {
    const cached = userId.value ? readCache(friendKey(userId.value, fid)) : null
    byFriend[fid] = cached && typeof cached === 'object' ? cached : {}
  }
  return byFriend[fid]
}

/** Carica chi ha prenotato cosa nella lista di un amico. */
async function loadForFriend(fid) {
  const uid = userId.value
  friendReservations(fid)
  if (!supabase || !uid || supported.value === false || !navigator.onLine) return
  try {
    const { data, error, status } = await supabase.rpc('list_friend_reservations', { p_friend_id: fid })
    if (error) throw apiError(error, status)
    if (userId.value !== uid) return
    supported.value = true
    const map = {}
    for (const r of data ?? []) {
      map[r.wish_id] = {
        status: r.status === 'purchased' ? 'purchased' : 'reserved',
        mine: !!r.mine,
        reservedBy: r.reserved_by ?? null,
      }
    }
    byFriend[fid] = map
    writeCache(friendKey(uid, fid), map)
  } catch (e) {
    if (noteFeature(e)) return
    // si tengono quelle già note: al prossimo caricamento si aggiornano
    if (!isNetworkError(e)) console.warn('Prenotazioni non disponibili', e)
  }
}

/**
 * Stato di un desiderio di un amico:
 *  { kind: 'free' } | { kind: 'mine', reservation } | { kind: 'other', reservedBy }
 * reservedBy è l'id di chi ha prenotato solo se è anche mio amico, altrimenti null.
 */
function reservationState(fid, wishId) {
  const own = mineByWish(wishId)
  const r = friendReservations(fid)[wishId]
  if (own && (!r || r.mine)) return { kind: 'mine', status: own.status, reservation: own }
  if (r?.mine) return { kind: 'mine', status: r.status, reservation: null }
  if (r) return { kind: 'other', status: r.status, reservedBy: r.reservedBy }
  return { kind: 'free' }
}

function setFriendEntry(fid, wishId, entry) {
  const map = friendReservations(fid)
  if (entry) map[wishId] = entry
  else delete map[wishId]
  if (userId.value) writeCache(friendKey(userId.value, fid), { ...map })
}

/* ---------- Azioni ---------- */

/** "Lo prendo io": prenota un desiderio di un amico. */
async function reserve(fid, wishId) {
  requireOnline()
  const { error, status } = await supabase.from('reservations').insert({ wish_id: wishId })
  if (error) {
    const e = apiError(error, status)
    noteFeature(e)
    await loadForFriend(fid) // es. qualcuno l'ha appena prenotato: lo si mostra
    throw friendly(e)
  }
  setFriendEntry(fid, wishId, { status: 'reserved', mine: true, reservedBy: userId.value })
  await Promise.all([loadMine(), loadForFriend(fid)])
}

async function updateMine(wishId, patch) {
  requireOnline()
  const { data, error, status } = await supabase
    .from('reservations')
    .update(patch)
    .eq('wish_id', wishId)
    .select('wish_id')
  if (error) throw friendly(apiError(error, status))
  if (!data?.length) {
    await loadMine()
    throw new Error('Questa prenotazione non esiste più.')
  }
}

/** Segna come comprato (o di nuovo da comprare) un regalo che ho prenotato. */
async function setPurchased(wishId, purchased) {
  const status = purchased ? 'purchased' : 'reserved'
  await updateMine(wishId, { status })
  patchMine(wishId, { status })
  const own = mineByWish(wishId)
  if (own) {
    const entry = friendReservations(own.ownerId)[wishId]
    if (entry) setFriendEntry(own.ownerId, wishId, { ...entry, status })
  }
}

/** Nota privata: la vede solo chi ha prenotato. */
async function saveNote(wishId, text) {
  const note = (text ?? '').trim().slice(0, NOTE_MAX)
  await updateMine(wishId, { note: note || null })
  patchMine(wishId, { note })
  return note
}

/** Annulla la prenotazione (o toglie un regalo non più disponibile da "I miei regali"). */
async function cancel(wishId) {
  requireOnline()
  const own = mineByWish(wishId)
  const { error, status } = await supabase.from('reservations').delete().eq('wish_id', wishId)
  if (error) throw friendly(apiError(error, status))
  mine.value = mine.value.filter((r) => r.wishId !== wishId)
  if (userId.value) saveMine(userId.value)
  if (own) setFriendEntry(own.ownerId, wishId, null)
  else for (const fid of Object.keys(byFriend)) if (byFriend[fid][wishId]?.mine) setFriendEntry(fid, wishId, null)
}

/* ---------- Avvio e uscita ---------- */

function clearAll(uid) {
  for (const key of storageKeys()) {
    if (key === mineKey(uid) || key.startsWith(`pop:friend-reservations:${uid}:`)) localStorage.removeItem(key)
  }
  resetMemory()
}

function resetMemory() {
  for (const fid of Object.keys(byFriend)) delete byFriend[fid]
  mine.value = []
  mineLoaded.value = false
  mineStale.value = false
  mineError.value = ''
}

/** Dimentica le prenotazioni viste nelle liste di chi non è più un amico. */
function forgetFormerFriends(uid) {
  const current = new Set(friends.value.map((f) => f.friendId))
  const prefix = `pop:friend-reservations:${uid}:`
  for (const key of storageKeys()) {
    if (!key.startsWith(prefix)) continue
    const fid = key.slice(prefix.length)
    if (!current.has(fid)) localStorage.removeItem(key)
  }
  for (const fid of Object.keys(byFriend)) if (!current.has(fid)) delete byFriend[fid]
  // il server ha già cancellato le mie prenotazioni sui suoi desideri
  const before = mine.value.length
  mine.value = mine.value.filter((r) => current.has(r.ownerId))
  if (mine.value.length !== before) saveMine(uid)
}

let started = false
/** Da chiamare una volta all'avvio. */
function start() {
  if (started || !supabase) return
  started = true
  watch(
    userId,
    (uid, previous) => {
      if (previous && previous !== uid) clearAll(previous) // uscita: niente regali sul telefono
      resetMemory()
      supported.value = null
      if (!uid) return
      loadMineFromCache(uid)
      loadMine()
    },
    { immediate: true },
  )
  // Elenco amici appena aggiornato dal server: via i dati di chi non è più amico
  watch(listUpdatedAt, () => {
    if (userId.value && !listStale.value) forgetFormerFriends(userId.value)
  })
  window.addEventListener('online', () => loadMine())
}

export function useReservations() {
  return {
    supported,
    mine,
    mineLoaded,
    mineLoading,
    mineStale,
    mineError,
    totals,
    loadMine,
    friendReservations,
    loadForFriend,
    reservationState,
    reserve,
    setPurchased,
    saveNote,
    cancel,
    start,
    NOTE_MAX,
  }
}
