import { useRouter } from 'vue-router'
import { markAppNavigation } from '@/router/navigationSource'

/**
 * Torna alla pagina precedente se esiste nella cronologia dell'app,
 * altrimenti va a `fallback` (es. app aperta direttamente su un dettaglio).
 */
export function useGoBack() {
  const router = useRouter()
  return (fallback = '/') => {
    if (window.history.state?.back) {
      markAppNavigation() // pulsante dell'app: la transizione resta
      router.back()
    }
    else router.replace(fallback)
  }
}
