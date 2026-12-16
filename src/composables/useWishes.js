import { computed } from 'vue'
import { uuid } from '@/utils/id'
import { parsePrice } from '@/utils/format'
import { blobToDataURL, dataURLToBlob } from '@/utils/image'
import {
  records,
  loaded,
  error,
  load,
  findRecord,
  saveRecords,
  removeRecords,
} from '@/lib/wishStore'
import { useAuth } from './useAuth'

// Interfaccia verso le viste invariata rispetto alla versione solo locale.
// Ogni modifica viene salvata subito in IndexedDB e marcata "da sincronizzare":
// l'invio a Supabase lo fa useSync.

const BACKUP_VERSION = 1

export const PRIORITIES = ['bassa', 'media', 'alta']
export const STATES = { WANTED: 'desiderato', BOUGHT: 'comprato' }

const { userId } = useAuth()

const text = (v) => (v == null ? '' : String(v).trim())
const now = () => new Date().toISOString()

// Versione di una modifica: adesso, ma sempre DOPO la versione da cui si parte.
// Se l'orologio di un altro dispositivo era avanti, una modifica fatta qui dopo
// aver visto la sua versione deve comunque risultare più recente.
const nextVersion = (record) =>
  new Date(Math.max(Date.now(), (Date.parse(record?.updatedAt) || 0) + 1)).toISOString()

/** Campi del desiderio, puliti e serializzabili (niente Proxy di Vue). */
function normalizeDomain(data) {
  const bought = data.stato === STATES.BOUGHT
  return {
    nome: text(data.nome),
    link: text(data.link),
    prezzo: parsePrice(data.prezzo),
    foto: data.foto instanceof Blob ? data.foto : null,
    categoria: text(data.categoria),
    priorita: PRIORITIES.includes(data.priorita) ? data.priorita : 'media',
    note: text(data.note),
    stato: bought ? STATES.BOUGHT : STATES.WANTED,
    dataAggiunta: data.dataAggiunta || now(),
    dataAcquisto: bought ? data.dataAcquisto || now() : null,
    // Se false, il desiderio lo vede solo il proprietario (non gli amici)
    visibleToFriends: data.visibleToFriends !== false,
  }
}

// Visibili: non eliminati, dell'account collegato oppure ancora "solo su questo telefono"
const wishes = computed(() =>
  records.value.filter(
    (r) => !r.deletedAt && (r.userId == null || r.userId === userId.value),
  ),
)

const getWish = (id) => wishes.value.find((w) => w.id === id) ?? null

async function addWish(data) {
  const domain = normalizeDomain({ ...data, dataAggiunta: undefined })
  if (!domain.nome) throw new Error('Il nome è obbligatorio')
  const record = {
    id: uuid(),
    ...domain,
    userId: userId.value,
    updatedAt: now(),
    deletedAt: null,
    dirty: true,
    fotoDirty: !!domain.foto,
    fotoPath: null,
    fotoRemoteVersion: null,
    fotoVersion: null,
  }
  await saveRecords([record])
  return record
}

async function updateWish(id, changes) {
  const current = getWish(id)
  if (!current) throw new Error('Desiderio non trovato')
  const domain = normalizeDomain({ ...current, ...changes })
  if (!domain.nome) throw new Error('Il nome è obbligatorio')
  const fotoChanged = domain.foto !== current.foto
  const record = {
    ...current,
    ...domain,
    updatedAt: nextVersion(current),
    dirty: true,
    fotoDirty: current.fotoDirty || fotoChanged,
    fotoVersion: fotoChanged ? null : current.fotoVersion,
  }
  await saveRecords([record])
  return record
}

async function deleteWish(id) {
  const current = getWish(id)
  if (!current) return
  if (current.userId == null) {
    // Mai entrato in un account: si può cancellare davvero
    await removeRecords([id])
    return
  }
  // Eliminazione "soft": deleted_at si propaga agli altri dispositivi
  const t = nextVersion(current)
  await saveRecords([
    { ...current, foto: null, deletedAt: t, updatedAt: t, dirty: true, fotoDirty: true },
  ])
}

const markBought = (id) => updateWish(id, { stato: STATES.BOUGHT, dataAcquisto: now() })

const restoreWish = (id) => updateWish(id, { stato: STATES.WANTED, dataAcquisto: null })

const categories = computed(() =>
  [...new Set(wishes.value.map((w) => w.categoria).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'it'),
  ),
)

/* ---------- Backup ---------- */

/** Crea il file di backup: JSON con le foto convertite in base64 (data URL). */
async function exportBackup() {
  const desideri = await Promise.all(
    wishes.value.map(async (w) => ({
      id: w.id,
      nome: w.nome,
      link: w.link,
      prezzo: w.prezzo,
      foto: w.foto ? await blobToDataURL(w.foto) : null,
      categoria: w.categoria,
      priorita: w.priorita,
      note: w.note,
      stato: w.stato,
      dataAggiunta: w.dataAggiunta,
      dataAcquisto: w.dataAcquisto,
      visibileAgliAmici: w.visibleToFriends !== false,
    })),
  )
  const json = JSON.stringify(
    { app: 'lista-desideri', versione: BACKUP_VERSION, esportatoIl: now(), desideri },
    null,
    2,
  )
  const date = now().slice(0, 10)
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
      .map(async (x) => ({
        id: typeof x.id === 'string' && x.id ? x.id : uuid(),
        ...normalizeDomain({
          ...x,
          visibleToFriends: x.visibileAgliAmici ?? x.visibleToFriends,
          foto:
            typeof x.foto === 'string' && x.foto.startsWith('data:image/')
              ? await dataURLToBlob(x.foto)
              : null,
        }),
      })),
  )
}

/**
 * Sostituisce i desideri visibili con quelli del backup.
 * Con un account, quelli non presenti nel backup vengono eliminati (soft delete,
 * così l'eliminazione arriva anche agli altri dispositivi) e quelli importati
 * vengono marcati da sincronizzare.
 */
async function replaceAll(list) {
  const t = now()
  const uid = userId.value
  const importIds = new Set(list.map((r) => r.id))
  const scope = wishes.value

  const hardDelete = scope.filter((r) => r.userId == null && !importIds.has(r.id)).map((r) => r.id)
  const tombstones = scope
    .filter((r) => r.userId != null && !importIds.has(r.id))
    .map((r) => {
      const v = nextVersion(r)
      return { ...r, foto: null, deletedAt: v, updatedAt: v, dirty: true, fotoDirty: true }
    })

  const imported = list.map((r) => {
    const existing = findRecord(r.id)
    // Stesso id ma di un altro account su questo telefono: serve un id nuovo
    const clash = existing && existing.userId && existing.userId !== uid
    return {
      ...r,
      id: clash ? uuid() : r.id,
      userId: uid,
      updatedAt: clash ? t : nextVersion(existing),
      deletedAt: null,
      dirty: true,
      fotoDirty: true,
      fotoPath: clash ? null : (existing?.fotoPath ?? null),
      fotoRemoteVersion: clash ? null : (existing?.fotoRemoteVersion ?? null),
      fotoVersion: null,
    }
  })

  await removeRecords(hardDelete)
  await saveRecords([...tombstones, ...imported])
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
