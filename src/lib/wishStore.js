// Archivio locale (IndexedDB): la fonte dei dati sul dispositivo.
// Contiene TUTTI i record: anche quelli eliminati (tombstone, per la sincronizzazione)
// e quelli di altri account usati su questo telefono. Il filtro lo fa useWishes.
//
// FOTO: in IndexedDB vengono salvate come byte (ArrayBuffer + tipo), NON come Blob.
// Su Safari iOS un Blob letto da IndexedDB è un riferimento a un file interno:
// se il record viene riscritto con lo stesso Blob, quel file può essere invalidato
// e la foto diventa illeggibile ("Error preparing Blob/File data", immagine vuota).
// In memoria l'app continua a usare dei Blob, ma creati dai byte (sicuri).
import { shallowRef, ref } from 'vue'
import { openDB } from 'idb'

const DB_NAME = 'lista-desideri' // nome storico: non cambiarlo, conterrebbe un database vuoto
const DB_VERSION = 1
const STORE = 'wishes'

let dbPromise = null
function getDB() {
  dbPromise ??= openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      const store = db.createObjectStore(STORE, { keyPath: 'id' })
      store.createIndex('stato', 'stato')
    },
  })
  return dbPromise
}

export const records = shallowRef([])
export const loaded = ref(false)
export const error = ref(null)
// Aumenta a ogni modifica fatta dall'utente: la sincronizzazione lo osserva
export const localChangeTick = ref(0)

/** Campi di sincronizzazione, con valori predefiniti per i record creati prima degli account. */
export function withSyncMeta(r) {
  return {
    userId: null, // null = desiderio solo su questo telefono, non ancora in un account
    updatedAt: r.dataAggiunta ?? new Date().toISOString(),
    deletedAt: null,
    dirty: false, // modifiche da inviare
    fotoDirty: false, // foto da caricare (o da rimuovere) su Storage
    fotoPath: null, // percorso della foto su Storage
    fotoRemoteVersion: null, // versione della foto sul server
    fotoVersion: null, // versione della foto salvata qui (uguale alla remota = in cache)
    ...r,
  }
}

/* ---------- Foto: byte <-> Blob ---------- */

// Byte già noti per i Blob creati in memoria: evita di rileggerli a ogni salvataggio
const bytesOf = new WeakMap()

/** Crea un Blob "in memoria" (non legato a file di IndexedDB) e ne ricorda i byte. */
export function photoFromBytes(buffer, type = 'image/jpeg') {
  const blob = new Blob([buffer], { type: type || 'image/jpeg' })
  bytesOf.set(blob, buffer)
  return blob
}

async function photoToBytes(blob) {
  const known = bytesOf.get(blob)
  if (known) return known
  const buffer = await blob.arrayBuffer()
  bytesOf.set(blob, buffer)
  return buffer
}

function dataUrlToBytes(dataUrl) {
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl)
  if (!match) throw new Error('Formato foto non riconosciuto')
  const [, type, isBase64, payload] = match
  const binary = isBase64 ? atob(payload) : decodeURIComponent(payload)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { buffer: bytes.buffer, type: type || 'image/jpeg' }
}

/**
 * Legge la foto di un record salvato, in qualsiasi formato usato finora:
 *  - nuovo: fotoData (ArrayBuffer) + fotoType
 *  - vecchio: foto come Blob (anche "rotto" su Safari), data URL base64, ArrayBuffer
 * Restituisce { foto, broken, legacy }.
 */
export async function decodeStoredPhoto(raw) {
  if (raw.fotoData instanceof ArrayBuffer) {
    return { foto: photoFromBytes(raw.fotoData, raw.fotoType), broken: false, legacy: false }
  }
  const old = raw.foto
  if (old == null) return { foto: null, broken: false, legacy: false }
  try {
    if (old instanceof Blob) {
      const buffer = await old.arrayBuffer()
      if (!buffer.byteLength) throw new Error('Foto vuota')
      return { foto: photoFromBytes(buffer, old.type), broken: false, legacy: true }
    }
    if (old instanceof ArrayBuffer) {
      return { foto: photoFromBytes(old), broken: false, legacy: true }
    }
    if (ArrayBuffer.isView(old)) {
      const copy = old.buffer.slice(old.byteOffset, old.byteOffset + old.byteLength)
      return { foto: photoFromBytes(copy), broken: false, legacy: true }
    }
    if (typeof old === 'string' && old.startsWith('data:')) {
      const { buffer, type } = dataUrlToBytes(old)
      return { foto: photoFromBytes(buffer, type), broken: false, legacy: true }
    }
  } catch (e) {
    console.warn('Foto locale illeggibile', raw.id, e)
  }
  return { foto: null, broken: true, legacy: true }
}

/** Converte un record "di memoria" nel formato salvato in IndexedDB. */
async function encodeRecord(record) {
  const { foto, ...rest } = record
  const stored = { ...rest, fotoData: null, fotoType: null }
  if (foto instanceof Blob) {
    stored.fotoData = await photoToBytes(foto)
    stored.fotoType = foto.type || 'image/jpeg'
  }
  return stored
}

/* ---------- Caricamento ---------- */

let loadPromise = null
export function load() {
  loadPromise ??= (async () => {
    try {
      const db = await getDB()
      const rawList = await db.getAll(STORE)
      const list = []
      const toRewrite = []
      for (const raw of rawList) {
        const { foto, broken, legacy } = await decodeStoredPhoto(raw)
        const { fotoData, fotoType, ...rest } = raw // eslint-disable-line no-unused-vars
        const record = withSyncMeta({ ...rest, foto })
        if (broken) {
          // Copia locale illeggibile: se c'è una copia online, la si riscarica
          record.fotoBroken = true
          if (record.fotoPath) record.fotoVersion = null
        } else if (legacy) {
          toRewrite.push(record) // riscrive nel nuovo formato (byte), una volta sola
        }
        list.push(record)
      }
      records.value = list
      loaded.value = true
      if (toRewrite.length) {
        saveRecords(toRewrite, { local: false }).catch((e) =>
          console.warn('Conversione foto nel nuovo formato non riuscita', e),
        )
      }
    } catch (e) {
      console.error(e)
      error.value = e
      loadPromise = null
    }
  })()
  return loadPromise
}

export const findRecord = (id) => records.value.find((r) => r.id === id) ?? null

/** Errore di scrittura su IndexedDB, con gli id dei record non salvati. */
export class LocalSaveError extends Error {
  constructor(failures) {
    const first = failures[0]
    super(`Salvataggio sul dispositivo non riuscito: ${first.error?.name ?? ''} ${first.error?.message ?? ''}`.trim())
    this.name = 'LocalSaveError'
    this.failures = failures // [{ id, error }]
    this.wishId = first.id
  }
}

function applyInMemory(list) {
  const byId = new Map(records.value.map((r) => [r.id, r]))
  for (const r of list) byId.set(r.id, r)
  records.value = [...byId.values()]
}

/**
 * Salva (inserisce o sostituisce) dei record.
 * `local: true` = modifica dell'utente, da sincronizzare.
 * Se la scrittura di gruppo fallisce, riprova record per record: un record
 * problematico non blocca gli altri. Lancia LocalSaveError con quelli non salvati.
 */
export async function saveRecords(list, { local = true } = {}) {
  if (!list.length) return
  // I byte delle foto vanno preparati PRIMA di aprire la transazione
  // (una transazione IndexedDB si chiude se si attende altro)
  const encoded = []
  const failures = []
  for (const r of list) {
    try {
      encoded.push({ record: r, stored: await encodeRecord(r) })
    } catch (e) {
      failures.push({ id: r.id, error: e })
    }
  }

  const db = await getDB()
  let saved = []
  try {
    const tx = db.transaction(STORE, 'readwrite')
    await Promise.all([...encoded.map((e) => tx.store.put(e.stored)), tx.done])
    saved = encoded.map((e) => e.record)
  } catch {
    for (const e of encoded) {
      try {
        await db.put(STORE, e.stored)
        saved.push(e.record)
      } catch (err) {
        failures.push({ id: e.record.id, error: err })
      }
    }
  }

  applyInMemory(saved)
  if (local && saved.length) localChangeTick.value++
  if (failures.length) throw new LocalSaveError(failures)
}

/** Elimina definitivamente dei record (solo quelli mai entrati in un account). */
export async function removeRecords(ids) {
  if (!ids.length) return
  const db = await getDB()
  const tx = db.transaction(STORE, 'readwrite')
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done])
  const set = new Set(ids)
  records.value = records.value.filter((r) => !set.has(r.id))
}
