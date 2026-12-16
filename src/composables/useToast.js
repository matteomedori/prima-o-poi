import { ref } from 'vue'

// Un breve messaggio in alto che sparisce da solo (resta visibile cambiando pagina)
const toast = ref(null) // { id, text }
let timer = null
let nextId = 1

function showToast(text, ms = 3200) {
  clearTimeout(timer)
  toast.value = { id: nextId++, text }
  timer = setTimeout(hideToast, ms)
}

function hideToast() {
  clearTimeout(timer)
  toast.value = null
}

export function useToast() {
  return { toast, showToast, hideToast }
}
