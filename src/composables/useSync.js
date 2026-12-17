import { ref, computed, watch } from 'vue'
import { supabase, PHOTO_BUCKET } from '@/lib/supabase'
import { isNetworkError, NETWORK_MESSAGE, GENERIC_MESSAGE } from '@/lib/errors'
import {
  records,
  load,
  findRecord,
  saveRecords,
  localChangeTick,
  photoFromBytes,
  LocalSaveError,
} from '@/lib/wishStore'
import { useAuth } from './useAuth'
import { useAvatar } from './useAvatar'

// Sincronizzazione offline-first:
//  1. push: invia i record locali "dirty" (foto su Storage, poi la riga su `wishes`)
//  2. pull: scarica le righe cambiate sul server dopo l'ultimo cursore (synced_at)
//  3. scarica le foto mancanti o cambiate e le mette in cache in IndexedDB
// Conflitti: vince l'updated_at più recente (controllato anche dal trigger sul server).
//
// Un errore su un singolo desiderio o una singola foto viene registrato e la
// sincronizzazione prosegue con gli altri. Solo gli errori di rete la fermano.
// Le foto locali non vengono mai tolte: una foto online sostituisce quella locale
// solo dopo essere stata scaricata e verificata.

const { userId, verifySession } = useAuth()

const status = ref('idle') // idle | syncing | synced | offline | error
const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
const lastError = ref('')
const lastErrorDetail = ref(null) // { operation, message, code, status, wishId, at, count, others }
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

/* ---------- Errori dettagliati ---------- */

/** Errore di una chiamata a Supabase, con codice e stato HTTP. */
function apiError(error, httpStatus) {
  const e = error instanceof Error ? error : Object.assign(new Error(error?.message ?? 'Errore'), error)
  e.status ??= httpStatus ?? error?.statusCode ?? null
  return e
}

function describeError(e, operation, wishId = null) {
  return {
    operation,
    wishId: wishId ?? e?.wishId ?? null,
    name: e?.name ?? null,
    message: e?.message ?? String(e),
    code: e?.code ?? e?.error ?? null,
    status: e?.status ?? e?.statusCode ?? null,
    details: e?.details || e?.hint || null,
    at: new Date().toISOString(),
  }
}

/** Contesto di una sincronizzazione: raccoglie gli errori non bloccanti. */
const newRun = () => ({ errors: [] })

function recordFailure(run, e, operation, wishId) {
  if (isNetworkError(e)) throw e // senza rete non ha senso continuare
  if (e instanceof LocalSaveError) {
    for (const f of e.failures) run.errors.push(describeError(f.error, operation, f.id))
  } else {
    run.errors.push(describeError(e, operation, wishId))
  }
}

/** Testo da copiare e incollare per segnalare l'errore. */
const errorReport = computed(() => {
  const d = lastErrorDetail.value
  if (!d) return ''
  const lines = [
    'Prima o poi · errore di sincronizzazione',
    `Quando: ${d.at}`,
    `Operazione: ${d.operation}`,
    `Messaggio: ${d.message}`,
    `Tipo: ${d.name ?? '—'}`,
    `Codice: ${d.code ?? '—'}`,
    `HTTP: ${d.status ?? '—'}`,
    d.details ? `Dettagli: ${d.details}` : null,
    `Desiderio: ${d.wishId ?? '—'}`,
    `Errori in questa sincronizzazione: ${d.count ?? 1}`,
    ...(d.others ?? []).map(
      (o, i) => `  ${i + 2}. ${o.operation} · ${o.message}${o.code ? ` · ${o.code}` : ''}${o.wishId ? ` · ${o.wishId}` : ''}`,
    ),
    `Online: ${navigator.onLine ? 'sì' : 'no'}`,
    `Dispositivo: ${navigator.userAgent}`,
  ]
  return lines.filter(Boolean).join('\n')
})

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
    visible_to_friends: r.visibleToFriends !== false,
  }
}

function fromRow(row, local) {
  const fotoRemoteVersion = row.foto_path ? iso(row.foto_updated_at) : null
  // La foto locale resta finché quella online non è stata scaricata e verificata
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
    visibleToFriends: row.visible_to_friends !== false,
    userId: row.user_id,
    updatedAt: iso(row.updated_at),
    deletedAt: iso(row.deleted_at),
    dirty: false,
    fotoDirty: false,
    fotoPath: row.deleted_at ? null : row.foto_path,
    fotoRemoteVersion,
    foto: keepFoto ? local.foto : null,
    fotoVersion: keepFoto ? local.fotoVersion : null,
    fotoBroken: keepFoto ? false : (local?.fotoBroken ?? false),
    fotoRejectedVersion: local?.fotoRejectedVersion ?? null,
  }
}

/* ---------- Storage ---------- */

async function uploadPhoto(path, blob) {
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, {
    upsert: true,
    contentType: 'image/jpeg',
    cacheControl: '0', // stesso percorso a ogni modifica: niente cache vecchie
  })
  if (error) throw apiError(error)
}

async function removePhoto(path) {
  const { error } = await supabase.storage.from(PHOTO_BUCKET).remove([path])
  if (error && isNetworkError(error)) throw apiError(error) // se il file non c'è già più, va bene così
}

/** Controlla che i byte scaricati siano davvero un'immagine mostrabile. */
async function isDisplayable(blob) {
  if (!blob || !blob.size) return false
  if (typeof createImageBitmap !== 'function') return true
  try {
    const bitmap = await createImageBitmap(blob)
    bitmap.close?.()
    return true
  } catch {
    return false
  }
}

/* ---------- Push ---------- */

/** Invia delle righe; se l'invio di gruppo fallisce, le riprova una per una. Restituisce gli id accettati. */
async function upsertRows(rows, run) {
  const { error, status: http } = await supabase.from('wishes').upsert(rows, { onConflict: 'id' })
  if (!error) return new Set(rows.map((r) => r.id))
  const err = apiError(error, http)
  if (isNetworkError(err)) throw err
  const accepted = new Set()
  for (const row of rows) {
    const res = await supabase.from('wishes').upsert([row], { onConflict: 'id' })
    if (res.error) recordFailure(run, apiError(res.error, res.status), 'Invio desiderio', row.id)
    else accepted.add(row.id)
  }
  return accepted
}

/**
 * Invia dei record al server. Con `claim: true` (migrazione) i record senza
 * account vengono assegnati all'utente, foto comprese.
 * I dati locali non vengono mai cancellati: si aggiornano solo i campi di
 * sincronizzazione dopo che il server ha confermato.
 */
async function pushRecords(list, uid, run, { claim = false } = {}) {
  let sent = 0
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK)
    const rows = []
    const applied = []

    for (const r of chunk) {
      let fotoPath = r.fotoPath
      let fotoRemoteVersion = r.fotoRemoteVersion
      let uploaded = false
      let operation = 'Preparazione desiderio'
      try {
        if (r.deletedAt) {
          operation = 'Rimozione foto'
          if (r.fotoPath) await removePhoto(r.fotoPath)
          fotoPath = null
          fotoRemoteVersion = null
        } else if (r.fotoDirty || (claim && r.foto)) {
          if (r.foto) {
            operation = 'Caricamento foto'
            fotoPath = `${uid}/${r.id}.jpg`
            await uploadPhoto(fotoPath, r.foto)
            fotoRemoteVersion = new Date().toISOString()
            uploaded = true
          } else {
            operation = 'Rimozione foto'
            if (r.fotoPath) await removePhoto(r.fotoPath)
            fotoPath = null
            fotoRemoteVersion = null
          }
        }
      } catch (e) {
        recordFailure(run, e, operation, r.id)
        continue // questo desiderio resta da sincronizzare, gli altri proseguono
      }
      rows.push(toRow(r, uid, fotoPath, fotoRemoteVersion))
      applied.push({ snapshot: r, fotoPath, fotoRemoteVersion, uploaded })
    }
    if (!rows.length) continue

    const accepted = await upsertRows(rows, run)

    // Confermato dal server: aggiorna i campi di sincronizzazione.
    // Se nel frattempo l'utente ha modificato il record, resta "dirty".
    const updates = []
    for (const { snapshot, fotoPath, fotoRemoteVersion, uploaded } of applied) {
      if (!accepted.has(snapshot.id)) continue
      const current = findRecord(snapshot.id)
      if (!current) continue
      const sameFoto = current.foto === snapshot.foto
      const unchanged = sameFoto && current.updatedAt === snapshot.updatedAt
      updates.push({
        ...current, // la foto locale resta com'è
        userId: uid,
        fotoPath,
        fotoRemoteVersion,
        fotoVersion: sameFoto ? (uploaded ? fotoRemoteVersion : current.fotoVersion) : null,
        dirty: !unchanged,
        fotoDirty: !sameFoto,
      })
    }
    try {
      await saveRecords(updates, { local: false })
    } catch (e) {
      recordFailure(run, e, 'Aggiornamento stato locale dopo l’invio')
    }
    sent += accepted.size
  }
  return sent
}

async function push(uid, run) {
  const dirty = records.value.filter((r) => r.userId === uid && r.dirty)
  await pushRecords(dirty, uid, run)
}

/* ---------- Pull ---------- */

async function pull(uid, run) {
  const cursor = localStorage.getItem(cursorKey(uid))
  const since = cursor ? new Date(time(cursor) - PULL_OVERLAP_MS).toISOString() : null
  let newest = cursor
  let offset = 0
  let complete = true

  for (;;) {
    let query = supabase
      .from('wishes')
      .select('*')
      .eq('user_id', uid)
      .order('synced_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1)
    if (since) query = query.gt('synced_at', since)
    const { data, error, status: http } = await query
    if (error) throw apiError(error, http)

    const updates = []
    for (const row of data) {
      const local = findRecord(row.id)
      // Modifica locale più recente non ancora inviata: vince quella locale
      if (local?.dirty && time(local.updatedAt) > time(row.updated_at)) continue
      updates.push(fromRow(row, local))
      if (!newest || time(row.synced_at) > time(newest)) newest = row.synced_at
    }
    try {
      await saveRecords(updates, { local: false })
    } catch (e) {
      complete = false // il cursore non avanza: le righe non salvate verranno riprese
      recordFailure(run, e, 'Salvataggio delle modifiche scaricate')
    }

    offset += data.length
    if (data.length < PAGE) break
  }
  if (newest && complete) localStorage.setItem(cursorKey(uid), newest)
}

/* ---------- Foto da scaricare ---------- */

async function downloadPhotos(uid, run) {
  const missing = records.value.filter(
    (r) =>
      r.userId === uid &&
      !r.deletedAt &&
      r.fotoPath &&
      !r.fotoDirty &&
      r.fotoVersion !== r.fotoRemoteVersion &&
      r.fotoRejectedVersion !== r.fotoRemoteVersion, // versione già verificata come non valida
  )
  for (const r of missing) {
    try {
      const { data, error } = await supabase.storage.from(PHOTO_BUCKET).download(r.fotoPath)
      if (error) {
        if (/not.?found/i.test(error.message ?? '') || error.statusCode === '404') continue
        throw apiError(error)
      }
      // Blob "in memoria" creato dai byte: sicuro da salvare in IndexedDB su Safari
      const foto = photoFromBytes(await data.arrayBuffer(), 'image/jpeg')
      if (!(await isDisplayable(foto))) {
        // Non la si riscarica finché online non arriva una versione nuova
        const current = findRecord(r.id)
        if (current) {
          await saveRecords([{ ...current, fotoRejectedVersion: r.fotoRemoteVersion }], { local: false })
        }
        throw Object.assign(new Error('La foto scaricata non è un’immagine valida'), {
          code: 'invalid_image',
        })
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
      await saveRecords([{ ...current, foto, fotoVersion: r.fotoRemoteVersion, fotoBroken: false }], {
        local: false,
      })
    } catch (e) {
      // La copia locale (se c'è) resta: l'app continua a mostrarla
      recordFailure(run, e, 'Download foto', r.id)
    }
  }
}

/* ---------- Esecuzione ---------- */

function finishRun(run) {
  if (run.errors.length) {
    const [first, ...others] = run.errors
    lastErrorDetail.value = { ...first, count: run.errors.length, others: others.slice(0, 9) }
    lastError.value = GENERIC_MESSAGE
    status.value = 'error'
    console.error('Sincronizzazione: errori', run.errors)
  } else {
    lastErrorDetail.value = null
    lastError.value = ''
    status.value = 'synced'
    lastSyncedAt.value = new Date().toISOString()
  }
}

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
  const run = newRun()
  let step = 'Verifica della sessione'
  try {
    const ok = await verifySession()
    if (!ok) {
      // Token non rinnovabile adesso (rete instabile): si riprova più tardi
      status.value = 'offline'
      return
    }
    step = 'Invio delle modifiche'
    await push(uid, run)
    step = 'Download delle modifiche'
    await pull(uid, run)
    step = 'Download delle foto'
    await downloadPhotos(uid, run)
    step = 'Immagine del profilo'
    try {
      await useAvatar().syncAvatar(uid)
    } catch (e) {
      recordFailure(run, e, 'Immagine del profilo') // non blocca il resto
    }
    finishRun(run)
  } catch (e) {
    console.error('Sincronizzazione', step, e)
    lastErrorDetail.value = { ...describeError(e, step), count: run.errors.length + 1, others: run.errors.slice(0, 9) }
    if (isNetworkError(e)) {
      status.value = 'offline'
      lastError.value = NETWORK_MESSAGE
    } else {
      status.value = 'error'
      lastError.value = GENERIC_MESSAGE
    }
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
 * Restituisce { ok, count, failed, message }.
 */
async function migrateLocal() {
  const uid = userId.value
  if (!supabase || !uid) return { ok: false, count: 0, message: GENERIC_MESSAGE }
  if (!navigator.onLine) return { ok: false, count: 0, message: NETWORK_MESSAGE }
  if (running) await running
  migrating.value = true
  const run = newRun()
  try {
    await load()
    if (!(await verifySession())) return { ok: false, count: 0, message: NETWORK_MESSAGE }
    const list = records.value.filter((r) => r.userId == null && !r.deletedAt)
    const sent = await pushRecords(list, uid, run, { claim: true })
    if (run.errors.length) {
      finishRun(run)
      return {
        ok: false,
        count: sent,
        failed: list.length - sent,
        message: `${list.length - sent} ${list.length - sent === 1 ? 'desiderio non è stato caricato' : 'desideri non sono stati caricati'}: trovi i dettagli in Impostazioni.`,
      }
    }
    localStorage.removeItem(declinedKey(uid))
    syncNow()
    return { ok: true, count: sent }
  } catch (e) {
    console.error('Migrazione', e)
    lastErrorDetail.value = { ...describeError(e, 'Caricamento dei desideri nell’account'), count: 1, others: [] }
    return { ok: false, count: 0, message: isNetworkError(e) ? NETWORK_MESSAGE : GENERIC_MESSAGE }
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
    lastErrorDetail,
    errorReport,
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
