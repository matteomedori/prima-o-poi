import { ref, computed } from 'vue'
import { openDB } from 'idb'
import { uuid } from '@/utils/id'
import { parsePrice } from '@/utils/format'
import { blobToDataURL, dataURLToBlob } from '@/utils/image'

const DB_NAME = 'lista-desideri'
const DB_VERSION = 1
const STORE = 'wishes'
const BACKUP_VERSION = 1

export const PRIORITIES = ['bassa', 'media', 'alta']
export const STATES = { WANTED: 'desiderato', BOUGHT: 'comprato' }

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

// Stato condiviso tra tutti i componenti (singleton a livello di modulo)
const wishes = ref([])
const loaded = ref(false)
const error = ref(null)
let loadPromise = null

const text = (v) => (v == null ? '' : String(v).trim())

/** Crea un record pulito e serializzabile (niente Proxy di Vue) da salvare in IndexedDB. */
function toRecord(data) {
  const bought = data.stato === STATES.BOUGHT
  return {
    id: data.id || uuid(),
    nome: text(data.nome),
    link: text(data.link),
    prezzo: parsePrice(data.prezzo),
    foto: data.foto instanceof Blob ? data.foto : null,
    categoria: text(data.categoria),
    priorita: PRIORITIES.includes(data.priorita) ? data.priorita : 'media',
    note: text(data.note),
    stato: bought ? STATES.BOUGHT : STATES.WANTED,
    dataAggiunta: data.dataAggiunta || new Date().toISOString(),
    dataAcquisto: bought ? data.dataAcquisto || new Date().toISOString() : null,
  }
}

function load() {
  loadPromise ??= getDB()
    .then((db) => db.getAll(STORE))
    .then((list) => {
      wishes.value = list
      loaded.value = true
    })
    .catch((e) => {
      console.error(e)
      error.value = e
      loadPromise = null
    })
  return loadPromise
}

async function addWish(data) {
  const record = toRecord({ ...data, id: undefined, dataAggiunta: undefined })
  if (!record.nome) throw new Error('Il nome è obbligatorio')
  await (await getDB()).put(STORE, record)
  wishes.value = [...wishes.value, record]
  return record
}

async function updateWish(id, changes) {
  const current = wishes.value.find((w) => w.id === id)
  if (!current) throw new Error('Desiderio non trovato')
  const record = toRecord({ ...current, ...changes, id })
  if (!record.nome) throw new Error('Il nome è obbligatorio')
  await (await getDB()).put(STORE, record)
  wishes.value = wishes.value.map((w) => (w.id === id ? record : w))
  return record
}

async function deleteWish(id) {
  await (await getDB()).delete(STORE, id)
  wishes.value = wishes.value.filter((w) => w.id !== id)
}

const markBought = (id) =>
  updateWish(id, { stato: STATES.BOUGHT, dataAcquisto: new Date().toISOString() })

const restoreWish = (id) => updateWish(id, { stato: STATES.WANTED, dataAcquisto: null })

const getWish = (id) => wishes.value.find((w) => w.id === id) ?? null

const categories = computed(() =>
  [...new Set(wishes.value.map((w) => w.categoria).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'it'),
  ),
)

/** Crea il file di backup: JSON con le foto convertite in base64 (data URL). */
async function exportBackup() {
  const desideri = await Promise.all(
    wishes.value.map(async (w) => ({
      ...w,
      foto: w.foto ? await blobToDataURL(w.foto) : null,
    })),
  )
  const json = JSON.stringify(
    { app: 'lista-desideri', versione: BACKUP_VERSION, esportatoIl: new Date().toISOString(), desideri },
    null,
    2,
  )
  const date = new Date().toISOString().slice(0, 10)
  return new File([json], `desideri-backup-${date}.json`, { type: 'application/json' })
}

/** Legge e valida un file di backup. Non modifica i dati: vedi replaceAll(). */
async function parseBackup(file) {
  let data
  try {
    data = JSON.parse(await file.text())
  } catch {
    throw new Error('Il file non è un JSON valido')
  }
  const list = Array.isArray(data) ? data : data?.desideri
  if (!Array.isArray(list)) throw new Error('Il file non è un backup della lista desideri')

  return Promise.all(
    list
      .filter((x) => x && typeof x === 'object' && text(x.nome))
      .map(async (x) =>
        toRecord({
          ...x,
          foto:
            typeof x.foto === 'string' && x.foto.startsWith('data:image/')
              ? await dataURLToBlob(x.foto)
              : null,
        }),
      ),
  )
}

/** Sostituisce tutti i desideri salvati con quelli passati. */
async function replaceAll(records) {
  const db = await getDB()
  const tx = db.transaction(STORE, 'readwrite')
  await tx.store.clear()
  await Promise.all(records.map((r) => tx.store.put(r)))
  await tx.done
  wishes.value = records
}

export function useWishes() {
  return {
    wishes,
    loaded,
    error,
    categories,
    load,
    getWish,
    addWish,
    updateWish,
    deleteWish,
    markBought,
    restoreWish,
    exportBackup,
    parseBackup,
    replaceAll,
  }
}
