import { reactive } from 'vue'

// Stato condiviso: un solo action sheet alla volta, montato in App.vue
const state = reactive({ open: false, title: '', message: '', actions: [], cancelLabel: 'Annulla' })
let resolver = null

/**
 * Apre un action sheet stile iOS e restituisce il `value` dell'azione scelta,
 * oppure null se l'utente annulla.
 * actions: [{ label, value, destructive?, run? }]
 * run: funzione eseguita subito nel tocco (prima che la promessa si risolva)
 */
function ask({ title = '', message = '', actions = [], cancelLabel = 'Annulla' }) {
  resolver?.(null)
  Object.assign(state, { open: true, title, message, actions, cancelLabel })
  return new Promise((resolve) => (resolver = resolve))
}

function choose(value) {
  state.open = false
  const resolve = resolver
  resolver = null
  resolve?.(value)
}

/** Scorciatoia per una conferma con una sola azione. Restituisce true/false. */
async function confirm({ title, message, confirmLabel, destructive = true }) {
  const result = await ask({
    title,
    message,
    actions: [{ label: confirmLabel, value: true, destructive }],
  })
  return result === true
}

export function useActionSheet() {
  return { state, ask, choose, confirm }
}
