import { ref, computed, watch } from 'vue'
import { supabase, PHOTO_BUCKET } from '@/lib/supabase'
import { isNetworkError, NETWORK_MESSAGE, GENERIC_MESSAGE } from '@/lib/errors'
import { records, load, findRecord, saveRecords, localChangeTick } from '@/lib/wishStore'
import { useAuth } from './useAuth'

// Sincronizzazione offline-first:
//  1. push: invia i record locali "dirty" (foto su Storage, poi la riga su `wishes`)
//  2. pull: scarica le righe cambiate sul server dopo l'ultimo cursore (synced_at)
//  3. scarica le foto mancanti o cambiate e le mette in cache in IndexedDB
// Conflitti: vince l'updated_at più recente (controllato anche dal trigger sul server).

const { userId, verifySession } = useAuth()

const status = ref('idle') // idle | syncing | synced | offline | error
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
const lastError = ref('')
const lastSyncedAt = ref(null)
const migrating = ref(false)

const CHUNK = 20 // record per richiesta (le foto vanno caricate una per una)
const PAGE = 500
const PULL_OVERLAP_MS = 10_000 // rilegge gli ultimi secondi: nessuna riga persa per pochi ms

const cursorKey = (uid) => `pop:sync-cursor:${uid}`
const declinedKey = (uid) => `pop:migration-declined:${uid}`
const iso = (v) => (v ? new Date(v).toISOString() : null)
const time = (v) => (v ? Date.parse(v) : 0)

const pendingCount = computed(
  () => records.value.filter((r) => r.userId && r.userId === userId.value && r.dirty).length,
)
const localOnlyCount = computed(
  () => records.value.filter((r) => r.userId == null && !r.deletedAt).length,
)

const statusKey = computed(() => {
  if (!supabase) return 'disabled'
  if (!online.value || status.value === 'offline') return 'offline'
  if (status.value === 'error') return 'error'
  if (status.value === 'syncing' || pendingCount.value > 0) return 'syncing'
  return 'synced'
})

const statusLabel = computed(
  () =>
    ({
      disabled: 'Sincronizzazione non configurata',
      offline: 'Offline, sincronizzerò dopo',
      error: 'Sincronizzazione non riuscita',
      syncing: 'In sincronizzazione…',
      synced: 'Sincronizzato',
    })[statusKey.value],
)

/* ---------- Conversione locale <-> server ---------- */

function toRow(r, uid, fotoPath, fotoRemoteVersion) {
  return {
    id: r.id,
    user_id: uid,
    nome: r.nome,
    link: r.link ?? '',
    prezzo: r.prezzo,
    foto_path: fotoPath,
    foto_updated_at: fotoRemoteVersion,
    categoria: r.categoria ?? '',
    priorita: r.priorita,
    note: r.note ?? '',
    stato: r.stato,
    data_aggiunta: r.dataAggiunta,
    data_acquisto: r.dataAcquisto,
    updated_at: r.updatedAt,
    deleted_at: r.deletedAt,
  }
}

function fromRow(row, local) {
  const fotoRemoteVersion = row.foto_path ? iso(row.foto_updated_at) : null
  // La foto in cache resta finché non arriva quella nuova (scaricata dopo)
  const keepFoto = !row.deleted_at && row.foto_path && local?.foto
  return {
    id: row.id,
    nome: row.nome,
    link: row.link ?? '',
    prezzo: row.prezzo == null ? null : Number(row.prezzo),
    categoria: row.categoria ?? '',
    priorita: row.priorita,
    note: row.note ?? '',
    stato: row.stato,
    dataAggiunta: iso(row.data_aggiunta),
    dataAcquisto: iso(row.data_acquisto),
    userId: row.user_id,
    updatedAt: iso(row.updated_at),
    deletedAt: iso(row.deleted_at),
    dirty: false,
    fotoDirty: false,
    fotoPath: row.deleted_at ? null : row.foto_path,
    fotoRemoteVersion,
    foto: keepFoto ? local.foto : null,
    fotoVersion: keepFoto ? local.fotoVersion : null,
  }
}

/* ---------- Storage ---------- */

async function uploadPhoto(path, blob) {
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, {
    upsert: true,
    contentType: 'image/jpeg',
    cacheControl: '0', // stesso percorso a ogni modifica: niente cache vecchie
  })
  if (error) throw error
}

async function removePhoto(path) {
  const { error } = await supabase.storage.from(PHOTO_BUCKET).remove([path])
  if (error && isNetworkError(error)) throw error // se il file non c'è già più, va bene così
}

/* ---------- Push ---------- */

/**
 * Invia dei record al server. Con `claim: true` (migrazione) i record senza
 * account vengono assegnati all'utente, foto comprese.
 * I dati locali non vengono mai cancellati: si aggiornano solo i campi di
 * sincronizzazione dopo che il server ha confermato.
 */
async function pushRecords(list, uid, { claim = false } = {}) {
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK)
    const rows = []
    const applied = []

    for (const r of chunk) {
      let fotoPath = r.fotoPath
      let fotoRemoteVersion = r.fotoRemoteVersion
      let uploaded = false
      if (r.deletedAt) {
        if (r.fotoPath) await removePhoto(r.fotoPath)
        fotoPath = null
        fotoRemoteVersion = null
      } else if (r.fotoDirty || (claim && r.foto)) {
        if (r.foto) {
          fotoPath = `${uid}/${r.id}.jpg`
          await uploadPhoto(fotoPath, r.foto)
          fotoRemoteVersion = new Date().toISOString()
          uploaded = true
        } else {
          if (r.fotoPath) await removePhoto(r.fotoPath)
          fotoPath = null
          fotoRemoteVersion = null
        }
      }
      rows.push(toRow(r, uid, fotoPath, fotoRemoteVersion))
      applied.push({ snapshot: r, fotoPath, fotoRemoteVersion, uploaded })
    }

    const { error } = await supabase.from('wishes').upsert(rows, { onConflict: 'id' })
    if (error) throw error

    // Confermato dal server: aggiorna i campi di sincronizzazione.
    // Se nel frattempo l'utente ha modificato il record, resta "dirty".
    const updates = []
    for (const { snapshot, fotoPath, fotoRemoteVersion, uploaded } of applied) {
      const current = findRecord(snapshot.id)
      if (!current) continue
      const sameFoto = current.foto === snapshot.foto
      const unchanged = sameFoto && current.updatedAt === snapshot.updatedAt
      updates.push({
        ...current,
        userId: uid,
        fotoPath,
        fotoRemoteVersion,
        fotoVersion: sameFoto ? (uploaded ? fotoRemoteVersion : current.fotoVersion) : null,
        dirty: !unchanged,
        fotoDirty: !sameFoto,
      })
    }
    await saveRecords(updates, { local: false })
  }
}

async function push(uid) {
  const dirty = records.value.filter((r) => r.userId === uid && r.dirty)
  await pushRecords(dirty, uid)
}

/* ---------- Pull ---------- */

async function pull(uid) {
  const cursor = localStorage.getItem(cursorKey(uid))
  const since = cursor ? new Date(time(cursor) - PULL_OVERLAP_MS).toISOString() : null
  let newest = cursor
  let offset = 0

  for (;;) {
    let query = supabase
      .from('wishes')
      .select('*')
      .eq('user_id', uid)
      .order('synced_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (since) query = query.gt('synced_at', since)
    const { data, error } = await query
    if (error) throw error

    const updates = []
    for (const row of data) {
      const local = findRecord(row.id)
      // Modifica locale più recente non ancora inviata: vince quella locale
      if (local?.dirty && time(local.updatedAt) > time(row.updated_at)) continue
      updates.push(fromRow(row, local))
      if (!newest || time(row.synced_at) > time(newest)) newest = row.synced_at
    }
    await saveRecords(updates, { local: false })

    offset += data.length
    if (data.length < PAGE) break
  }
  if (newest) localStorage.setItem(cursorKey(uid), newest)
}

/* ---------- Foto da scaricare ---------- */

async function downloadPhotos(uid) {
  const missing = records.value.filter(
    (r) =>
      r.userId === uid &&
      !r.deletedAt &&
      r.fotoPath &&
      !r.fotoDirty &&
      r.fotoVersion !== r.fotoRemoteVersion,
  )
  for (const r of missing) {
    const { data, error } = await supabase.storage.from(PHOTO_BUCKET).download(r.fotoPath)
    if (error) {
      if (isNetworkError(error)) throw error
      continue // foto non trovata: si riprova alla prossima sincronizzazione
    }
    const current = findRecord(r.id)
    if (
      !current ||
      current.fotoDirty ||
      current.fotoPath !== r.fotoPath ||
      current.fotoRemoteVersion !== r.fotoRemoteVersion
    ) {
      continue
    }
    const blob = data.type === 'image/jpeg' ? data : new Blob([data], { type: 'image/jpeg' })
    await saveRecords([{ ...current, foto: blob, fotoVersion: r.fotoRemoteVersion }], {
      local: false,
    })
  }
}

/* ---------- Esecuzione ---------- */

let running = null
let rerun = false

async function runOnce() {
  const uid = userId.value
  if (!supabase || !uid) return
  await load()
  online.value = navigator.onLine
  if (!online.value) {
    status.value = 'offline'
    return
  }
  status.value = 'syncing'
  try {
    const ok = await verifySession()
    if (!ok) {
      // Token non rinnovabile adesso (rete instabile): si riprova più tardi
      status.value = 'offline'
      return
    }
    await push(uid)
    await pull(uid)
    await downloadPhotos(uid)
    status.value = 'synced'
    lastError.value = ''
    lastSyncedAt.value = new Date().toISOString()
  } catch (e) {
    console.error('Sincronizzazione', e)
    const network = isNetworkError(e)
    status.value = network ? 'offline' : 'error'
    lastError.value = network ? NETWORK_MESSAGE : GENERIC_MESSAGE
  }
}

/** Avvia una sincronizzazione (o ne accoda un'altra se ce n'è già una in corso). */
function syncNow() {
  if (running) {
    rerun = true
    return running
  }
  running = (async () => {
    do {
      rerun = false
      await runOnce()
    } while (rerun)
  })().finally(() => {
    running = null
  })
  return running
}

let debounceTimer = null
function scheduleSync(delay = 1500) {
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(syncNow, delay)
}

/**
 * Migrazione: carica nell'account i desideri creati prima del login.
 * Restituisce { ok, count, message }.
 */
async function migrateLocal() {
  const uid = userId.value
  if (!supabase || !uid) return { ok: false, message: GENERIC_MESSAGE }
  if (!navigator.onLine) return { ok: false, message: NETWORK_MESSAGE }
  if (running) await running
  migrating.value = true
  try {
    await load()
    if (!(await verifySession())) return { ok: false, message: NETWORK_MESSAGE }
    const list = records.value.filter((r) => r.userId == null && !r.deletedAt)
    await pushRecords(list, uid, { claim: true })
    localStorage.removeItem(declinedKey(uid))
    syncNow()
    return { ok: true, count: list.length }
  } catch (e) {
    console.error('Migrazione', e)
    return { ok: false, message: isNetworkError(e) ? NETWORK_MESSAGE : GENERIC_MESSAGE }
  } finally {
    migrating.value = false
  }
}

const isMigrationDeclined = (uid) => !!localStorage.getItem(declinedKey(uid))
const declineMigration = (uid) => localStorage.setItem(declinedKey(uid), '1')

let started = false
/** Da chiamare una volta all'avvio: collega gli eventi che fanno partire la sincronizzazione. */
function start() {
  if (started || !supabase) return
  started = true
  window.addEventListener('online', () => {
    online.value = true
    syncNow()
  })
  window.addEventListener('offline', () => {
    online.value = false
    status.value = 'offline'
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') syncNow()
  })
  watch(localChangeTick, () => scheduleSync())
  watch(userId, (uid) => uid && syncNow(), { immediate: true })
}

export function useSync() {
  return {
    status,
    statusKey,
    statusLabel,
    online,
    lastError,
    lastSyncedAt,
    pendingCount,
    localOnlyCount,
    migrating,
    start,
    syncNow,
    migrateLocal,
    isMigrationDeclined,
    declineMigration,
  }
}
