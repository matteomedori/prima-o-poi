import { reactive } from 'vue'
import { fetchLinkPreview, fetchPreviewImage } from '@/lib/linkPreview'
import { resizeImage } from '@/utils/image'
import { extractUrl, toHref, hostname } from '@/utils/format'

// Anteprima automatica dal link nel form di un desiderio.
//
// - Nuovo desiderio: dopo "Incolla link" o 600 ms dopo aver smesso di scrivere,
//   chiede nome, foto e prezzo alla funzione e compila SOLO i campi vuoti.
// - Desiderio esistente: solo con il pulsante esplicito (refreshFromLink), che
//   prima chiede conferma e poi può sovrascrivere.
// - "Annulla" rimette i campi com'erano (quelli toccati dopo restano come sono).
// - Offline non chiama nulla; un errore non blocca mai il salvataggio.

export const FAIL_MESSAGE = 'Non sono riuscito a leggere questa pagina, compila a mano.'
const MESSAGES = {
  rate_limited: 'Troppe ricerche in poco tempo: compila a mano o riprova più tardi.',
  blocked_by_site: 'Questo sito non lascia leggere le sue pagine in automatico: compila a mano.',
}
const NAME_MAX = 300
const FIELDS = ['nome', 'prezzo', 'foto', 'link']

/** URL http(s) con un dominio vero, oppure null. */
export function previewUrl(link) {
  const href = toHref(extractUrl(link ?? ''))
  if (!href) return null
  try {
    const url = new URL(href)
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return null
    return url.href
  } catch {
    return null
  }
}

/** Prezzo per il campo del form, come lo scriverebbe l'utente: 29,9 → "29,90", 30 → "30". */
export function priceForInput(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')
}

const isEuro = (currency) => !currency || String(currency).toUpperCase() === 'EUR'

export function useLinkPreview(
  form,
  {
    fetchPreview = fetchLinkPreview,
    fetchImage = fetchPreviewImage,
    processImage = (blob) => resizeImage(blob, { maxSize: 1024, quality: 0.8 }), // come le foto normali
    isOnline = () => navigator.onLine,
    debounceMs = 600,
  } = {},
) {
  // status: idle | loading | done | error
  const state = reactive({ status: 'idle', siteName: '', message: '', filled: [] })
  let timer = null
  let seq = 0 // ogni ricerca ha un numero: le risposte vecchie si ignorano
  let lastUrl = null // l'ultimo link già cercato (o compilato): non si ricerca di nuovo
  let undoData = null // { before: {campo: valore}, after: {campo: valore} }

  const reset = () => Object.assign(state, { status: 'idle', siteName: '', message: '', filled: [] })

  /** Scarica i dettagli; null se offline, link non valido o ricerca superata da un'altra. */
  async function lookup(url, { withImage }) {
    const mySeq = ++seq
    state.status = 'loading'
    state.message = ''
    try {
      const data = await fetchPreview(url)
      if (mySeq !== seq) return null
      let foto = null
      if (data.image && withImage) {
        try {
          foto = await processImage(await fetchImage(data.image))
        } catch {
          // la foto non è indispensabile: si compila il resto
        }
      }
      if (mySeq !== seq) return null
      const title = typeof data.title === 'string' ? data.title.trim().slice(0, NAME_MAX) : ''
      const price = typeof data.price === 'number' && Number.isFinite(data.price) && isEuro(data.currency) ? data.price : null
      const finalUrl = previewUrl(data.finalUrl) ? data.finalUrl : null
      return { title, price, foto, finalUrl, siteName: data.siteName || hostname(finalUrl ?? url) }
    } catch (e) {
      if (mySeq !== seq) return null
      Object.assign(state, { status: 'error', message: MESSAGES[e?.code] ?? FAIL_MESSAGE, siteName: '', filled: [] })
      return null
    }
  }

  /** Applica i dettagli: solo ai campi vuoti, oppure a tutti (overwrite). Ricorda come erano. */
  function apply(found, { overwrite = false, requestedUrl }) {
    const changes = {}
    if (found.title && (overwrite || !form.nome.trim())) changes.nome = found.title
    if (found.price != null && (overwrite || !String(form.prezzo ?? '').trim())) changes.prezzo = priceForInput(found.price)
    if (found.foto && (overwrite || !form.foto)) changes.foto = found.foto
    // link accorciato o con tracciamento → URL finale pulito (solo se il link non è cambiato nel frattempo)
    if (found.finalUrl && found.finalUrl !== form.link && previewUrl(form.link) === requestedUrl) changes.link = found.finalUrl

    const filled = Object.keys(changes).filter((k) => k !== 'link')
    if (!filled.length && !changes.link) {
      // niente da compilare (campi già pieni o dettagli vuoti)
      if (!found.title && found.price == null && !found.foto) {
        Object.assign(state, { status: 'error', message: FAIL_MESSAGE, siteName: '', filled: [] })
      } else reset()
      return
    }
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, form[k]]))
    Object.assign(form, changes)
    undoData = { before, after: changes }
    if (changes.link) lastUrl = previewUrl(changes.link)
    if (filled.length) Object.assign(state, { status: 'done', siteName: found.siteName, message: '', filled })
    else reset()
  }

  /** Cerca i dettagli del link attuale e compila i campi vuoti. */
  async function run() {
    clearTimeout(timer)
    const url = previewUrl(form.link)
    if (!url) {
      if (state.status !== 'done') reset()
      return
    }
    if (url === lastUrl) return
    if (!isOnline()) {
      reset() // offline: nessuna chiamata e nessun errore
      return
    }
    lastUrl = url
    undoData = null
    const found = await lookup(url, { withImage: !form.foto })
    if (found) apply(found, { requestedUrl: url })
  }

  /** Il link è cambiato (scrivendo): si cerca 600 ms dopo l'ultima modifica. */
  function onLinkInput() {
    clearTimeout(timer)
    const url = previewUrl(form.link)
    if (!url || url === lastUrl) return
    if (state.status === 'error' || state.status === 'done') reset()
    timer = setTimeout(run, debounceMs)
  }

  /** Dopo "Incolla link": subito. */
  const runNow = () => run()

  /**
   * Desiderio esistente: cerca i dettagli e, dopo la conferma, sovrascrive.
   * confirm(changes) riceve l'elenco dei campi che cambierebbero e restituisce true/false.
   */
  async function refreshFromLink(confirm) {
    clearTimeout(timer)
    const url = previewUrl(form.link)
    if (!url) return
    if (!isOnline()) {
      Object.assign(state, { status: 'error', message: 'Sei offline: riprova quando sei collegato a internet.' })
      return
    }
    const found = await lookup(url, { withImage: true })
    if (!found) return
    const changes = []
    if (found.title && found.title !== form.nome) changes.push('nome')
    if (found.price != null && priceForInput(found.price) !== String(form.prezzo ?? '')) changes.push('prezzo')
    if (found.foto) changes.push('foto')
    if (!changes.length) {
      Object.assign(state, { status: 'error', message: 'Nessun dettaglio nuovo trovato in questa pagina.' })
      return
    }
    reset()
    if (!(await confirm(changes, found.siteName))) return
    apply(
      {
        ...found,
        title: changes.includes('nome') ? found.title : '',
        price: changes.includes('prezzo') ? found.price : null,
      },
      { overwrite: true, requestedUrl: url },
    )
  }

  /** "Annulla": rimette i campi com'erano, se nel frattempo non sono stati cambiati a mano. */
  function undo() {
    if (!undoData) return reset()
    for (const key of FIELDS) {
      if (key in undoData.after && form[key] === undoData.after[key]) form[key] = undoData.before[key]
    }
    // il link ripristinato non va ricercato
    lastUrl = previewUrl(form.link)
    undoData = null
    reset()
  }

  /** Il form si chiude: nessuna risposta in arrivo deve più toccarlo. */
  function cancel() {
    clearTimeout(timer)
    seq++
  }

  return { state, onLinkInput, runNow, run, refreshFromLink, undo, cancel }
}
