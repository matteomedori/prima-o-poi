// Archivio locale (IndexedDB): la fonte dei dati sul dispositivo.
// Contiene TUTTI i record: anche quelli eliminati (tombstone, per la sincronizzazione)
// e quelli di altri account usati su questo telefono. Il filtro lo fa useWishes.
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

let loadPromise = null
export function load() {
  loadPromise ??= getDB()
    .then((db) => db.getAll(STORE))
    .then((list) => {
      records.value = list.map(withSyncMeta)
      loaded.value = true
    })
    .catch((e) => {
      console.error(e)
      error.value = e
      loadPromise = null
    })
  return loadPromise
}

export const findRecord = (id) => records.value.find((r) => r.id === id) ?? null

/**
 * Salva (inserisce o sostituisce) dei record.
 * `local: true` = modifica dell'utente, da sincronizzare.
 */
export async function saveRecords(list, { local = true } = {}) {
  if (!list.length) return
  const db = await getDB()
  const tx = db.transaction(STORE, 'readwrite')
  await Promise.all([...list.map((r) => tx.store.put(r)), tx.done])
  const byId = new Map(records.value.map((r) => [r.id, r]))
  for (const r of list) byId.set(r.id, r)
  records.value = [...byId.values()]
  if (local) localChangeTick.value++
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
