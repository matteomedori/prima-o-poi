import { shallowRef, ref, watch } from 'vue'
import { supabase } from '@/lib/supabase'
import { readAvatarRecord, writeAvatarRecord } from '@/lib/avatarStore'
import { localChangeTick } from '@/lib/wishStore'
import { makeAvatar } from '@/utils/image'
import { useAuth } from './useAuth'

// La mia immagine del profilo, offline-first come i desideri:
// - si salva subito sul telefono (IndexedDB, come ArrayBuffer) e si vede subito;
// - viene caricata (o rimossa) alla prossima sincronizzazione (vedi useSync);
// - una foto cambiata da un altro dispositivo viene scaricata.
// I byte locali non vengono mai tolti finché il server non ha confermato.

export const AVATAR_BUCKET = 'avatars'
const avatarPath = (uid) => `${uid}/avatar.jpg`
const iso = (v) => (v ? new Date(v).toISOString() : null)

const { userId } = useAuth()

const myAvatar = shallowRef(null) // Blob creato dai byte (stabile anche su Safari) o null
const hasAvatarSource = ref(false) // c'è la foto originale per "Modifica ritaglio"
const avatarBusy = ref(false)
let shownFor = null

const blobFrom = (record) => (record?.bytes ? new Blob([record.bytes], { type: record.type || 'image/jpeg' }) : null)

function show(uid, record) {
  if (uid !== userId.value) return
  shownFor = uid
  myAvatar.value = blobFrom(record)
  hasAvatarSource.value = !!(record?.bytes && record?.source)
}

async function loadMyAvatar(uid = userId.value) {
  if (!uid) {
    myAvatar.value = null
    hasAvatarSource.value = false
    shownFor = null
    return
  }
  try {
    show(uid, await readAvatarRecord(uid))
  } catch {
    /* archivio non disponibile: resta l'iniziale */
  }
}

/** Nuova foto (da fotocamera o galleria): ritaglio quadrato 512×512, salvataggio locale. */
async function setMyAvatar(file) {
  const uid = userId.value
  if (!uid) throw new Error('Accedi per cambiare la foto del profilo.')
  avatarBusy.value = true
  try {
    let made
    try {
      made = await makeAvatar(file)
    } catch {
      throw new Error('Impossibile leggere questa immagine.')
    }
    const previous = await readAvatarRecord(uid)
    const record = {
      userId: uid,
      bytes: await made.blob.arrayBuffer(), // byte, non Blob (vedi avatarStore.js)
      type: 'image/jpeg',
      thumb: made.thumb,
      dirty: true,
      version: previous?.version ?? null,
      change: (previous?.change ?? 0) + 1,
    }
    await writeAvatarRecord(record)
    show(uid, record)
    localChangeTick.value++ // fa partire la sincronizzazione
  } finally {
    avatarBusy.value = false
  }
}

/**
 * Salva l'avatar scelto nell'editor di ritaglio: { blob } (512×512 JPEG), { thumb },
 * la foto di partenza { source } (Blob, già ridotta) e il ritaglio { crop } per
 * poterlo modificare in seguito. Tutto come ArrayBuffer (vedi avatarStore.js).
 */
async function saveCroppedAvatar({ blob, thumb, source = null, crop = null }) {
  const uid = userId.value
  if (!uid) throw new Error('Accedi per cambiare la foto del profilo.')
  avatarBusy.value = true
  try {
    const previous = await readAvatarRecord(uid)
    const record = {
      userId: uid,
      bytes: await blob.arrayBuffer(),
      type: 'image/jpeg',
      thumb,
      dirty: true,
      version: previous?.version ?? null,
      change: (previous?.change ?? 0) + 1,
      source: source ? await source.arrayBuffer() : null,
      sourceType: source?.type || 'image/jpeg',
      crop,
    }
    await writeAvatarRecord(record)
    show(uid, record)
    localChangeTick.value++ // fa partire la sincronizzazione
  } finally {
    avatarBusy.value = false
  }
}

/** La foto di partenza e il ritaglio usato, per riaprire l'editor; null se non c'è più. */
async function getAvatarSource() {
  const record = await readAvatarRecord(userId.value)
  if (!record?.bytes || !record.source) return null
  return { blob: new Blob([record.source], { type: record.sourceType || 'image/jpeg' }), crop: record.crop ?? null }
}

/** Rimuove la foto: subito sul telefono, dal server alla prossima sincronizzazione. */
async function removeMyAvatar() {
  const uid = userId.value
  if (!uid) return
  const previous = await readAvatarRecord(uid)
  const record = {
    userId: uid,
    bytes: null,
    thumb: null,
    dirty: true,
    version: previous?.version ?? null,
    change: (previous?.change ?? 0) + 1,
  }
  await writeAvatarRecord(record)
  show(uid, record)
  localChangeTick.value++
}

/* ---------- Sincronizzazione (chiamata da useSync, online e con sessione valida) ---------- */

function apiError(error, status) {
  return Object.assign(new Error(error?.message ?? 'Errore'), error, { status: status ?? error?.statusCode ?? null })
}

/** La migrazione 004 non è ancora stata eseguita su Supabase. */
const missingColumn = (error) => error?.code === '42703' || error?.code === 'PGRST204'

async function pushAvatar(uid, record) {
  const path = avatarPath(uid)
  const version = record.bytes ? new Date().toISOString() : null
  if (record.bytes) {
    const { error } = await supabase.storage
      .from(AVATAR_BUCKET)
      .upload(path, new Blob([record.bytes], { type: 'image/jpeg' }), {
        upsert: true,
        contentType: 'image/jpeg',
        cacheControl: '0',
      })
    if (error) throw apiError(error)
  }
  const { error, status } = await supabase
    .from('profiles')
    .update(
      record.bytes
        ? { avatar_path: path, avatar_updated_at: version, avatar_thumb: record.thumb ?? null }
        : { avatar_path: null, avatar_updated_at: null, avatar_thumb: null },
    )
    .eq('id', uid)
  if (error) throw apiError(error, status)
  if (!record.bytes) {
    // Dopo aver aggiornato il profilo: se la rimozione del file fallisce, nessuno lo vede più comunque
    await supabase.storage.from(AVATAR_BUCKET).remove([path]).catch(() => {})
  }

  // Segna come sincronizzato solo se nel frattempo non è cambiato di nuovo
  const latest = await readAvatarRecord(uid)
  if (latest?.change === record.change) {
    const synced = { ...latest, dirty: false, version }
    await writeAvatarRecord(synced)
    show(uid, synced)
  }
}

async function pullAvatar(uid, record) {
  const { data, error, status } = await supabase
    .from('profiles')
    .select('avatar_path, avatar_updated_at')
    .eq('id', uid)
    .maybeSingle()
  if (error) {
    if (missingColumn(error)) return // 004 non ancora eseguita: niente avatar online
    throw apiError(error, status)
  }
  const remoteVersion = data?.avatar_path ? iso(data.avatar_updated_at) : null

  if (!remoteVersion) {
    // Rimossa da un altro dispositivo: si toglie solo una foto già sincronizzata
    if (record?.bytes && record.version) {
      const cleared = { ...record, bytes: null, thumb: null, version: null, source: null, crop: null }
      await writeAvatarRecord(cleared)
      show(uid, cleared)
    }
    return
  }
  if (record?.bytes && iso(record.version) === remoteVersion) return // già aggiornata

  const { data: blob, error: dlError } = await supabase.storage.from(AVATAR_BUCKET).download(data.avatar_path)
  if (dlError) throw apiError(dlError)
  const bytes = await blob.arrayBuffer()
  if (!bytes.byteLength) throw new Error('La foto del profilo scaricata è vuota')

  const latest = await readAvatarRecord(uid)
  if (latest?.dirty) return // una modifica locale ha la precedenza: verrà caricata
  const updated = {
    userId: uid,
    bytes,
    type: 'image/jpeg',
    thumb: latest?.thumb ?? null,
    dirty: false,
    version: remoteVersion,
    change: latest?.change ?? 0,
  }
  await writeAvatarRecord(updated)
  show(uid, updated)
}

/** Carica la modifica locale, oppure scarica quella fatta altrove. Lancia un errore se non riesce. */
async function syncAvatar(uid) {
  if (!supabase || !uid) return
  const record = await readAvatarRecord(uid)
  if (record?.dirty) await pushAvatar(uid, record)
  else await pullAvatar(uid, record)
}

let started = false
function start() {
  if (started) return
  started = true
  watch(userId, (uid) => uid !== shownFor && loadMyAvatar(uid), { immediate: true })
}

export function useAvatar() {
  return {
    myAvatar,
    hasAvatarSource,
    avatarBusy,
    loadMyAvatar,
    setMyAvatar,
    saveCroppedAvatar,
    getAvatarSource,
    removeMyAvatar,
    syncAvatar,
    start,
  }
}
