// Archivio locale (IndexedDB) dell'immagine del profilo, uno per account.
// Database separato da quello dei desideri: non tocca i loro dati né la loro versione.
//
// Come per le foto dei desideri, i byte sono salvati come ArrayBuffer e MAI come
// Blob: su Safari iOS un Blob letto da IndexedDB può diventare illeggibile se il
// record viene riscritto (vedi wishStore.js).
//
// Record: {
//   userId,
//   bytes,    // ArrayBuffer | null (null = nessuna foto)
//   type,     // 'image/jpeg'
//   thumb,    // miniatura (data URL) da inviare al server, o null
//   dirty,    // modifica da caricare alla prossima sincronizzazione
//   version,  // avatar_updated_at del server a cui corrispondono i byte (null = mai sincronizzato)
//   change,   // contatore delle modifiche locali (per non perderne una durante il caricamento)
//   source,   // ArrayBuffer | null: la foto scelta (già ridotta e nel verso giusto), per
//             // "Modifica ritaglio". Solo su questo telefono, non viene sincronizzata.
//   sourceType,
//   crop,     // { zoom, cx, cy } | null: il ritaglio usato (vedi utils/crop.js)
// }
import { openDB } from 'idb'

const DB_NAME = 'prima-o-poi-avatar'
const STORE = 'avatars'

let dbPromise = null
function getDB() {
  dbPromise ??= openDB(DB_NAME, 1, {
    upgrade(db) {
      db.createObjectStore(STORE, { keyPath: 'userId' })
    },
  })
  return dbPromise
}

const isArrayBuffer = (v) => Object.prototype.toString.call(v) === '[object ArrayBuffer]'

export async function readAvatarRecord(userId) {
  if (!userId) return null
  return (await (await getDB()).get(STORE, userId)) ?? null
}

export async function writeAvatarRecord(record) {
  if (!record?.userId) throw new Error('Manca l’utente dell’avatar')
  for (const field of ['bytes', 'source']) {
    if (record[field] != null && !isArrayBuffer(record[field])) {
      throw new TypeError('L’avatar va salvato come ArrayBuffer, non come Blob')
    }
  }
  const crop = record.crop
  const validCrop = crop && [crop.zoom, crop.cx, crop.cy].every(Number.isFinite) ? { zoom: crop.zoom, cx: crop.cx, cy: crop.cy } : null
  await (await getDB()).put(STORE, {
    userId: record.userId,
    bytes: record.bytes ?? null,
    type: record.type || 'image/jpeg',
    thumb: record.thumb ?? null,
    dirty: !!record.dirty,
    version: record.version ?? null,
    change: record.change ?? 0,
    source: record.source ?? null,
    sourceType: record.sourceType || 'image/jpeg',
    crop: record.source ? validCrop : null,
  })
}
