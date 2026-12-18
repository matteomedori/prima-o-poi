// Da dove arriva una navigazione, per decidere la transizione di pagina.
//
// Lo swipe dal bordo sinistro di iOS (e il tasto indietro/avanti del browser)
// fa già la sua animazione nativa e poi genera un popstate: se l'app animasse
// anche lei, la pagina appena lasciata ricomparirebbe e scivolerebbe via di
// nuovo (doppia animazione). In quel caso la pagina di destinazione si mostra
// subito, senza transizione.
//
// Anche i pulsanti dell'app ("‹ Amici", "Annulla", "Chiudi"…) tornano indietro
// con router.back(), che genera lo stesso popstate: prima di farlo chiamano
// markAppNavigation(), così la loro transizione resta.

let fromPopstate = false
let fromApp = false

/** Il prossimo popstate l'ha chiesto l'app (un suo pulsante), non iOS né il browser. */
export function markAppNavigation() {
  fromApp = true
}

/** Transizione per una navigazione dell'app: il form (modal) sale dal basso e ci riscende. */
export function pageTransition(to, from) {
  return to.meta.modal ? 'sheet-up' : from.meta.modal ? 'sheet-down' : 'none'
}

/**
 * Proprietà del <Transition> delle pagine. Senza transizione css è false:
 * la pagina vecchia sparisce subito, invece di restare un fotogramma sotto la nuova.
 */
export function transitionProps(meta) {
  const name = meta?.transition || 'none'
  return { name, css: name !== 'none' }
}

/**
 * Collega il router: a ogni navigazione imposta to.meta.transition,
 * 'none' se è arrivata da un popstate nativo (swipe di iOS, tasti del browser).
 */
export function installNavigationSource(router, target = typeof window !== 'undefined' ? window : null) {
  // il popstate arriva sempre prima della fine della navigazione che provoca
  target?.addEventListener('popstate', () => {
    fromPopstate = true
  })
  router.afterEach((to, from) => {
    const native = fromPopstate && !fromApp
    fromPopstate = false
    fromApp = false
    to.meta.transition = native ? 'none' : pageTransition(to, from)
  })
}
