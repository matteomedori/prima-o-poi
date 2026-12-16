import { ref, onMounted, onBeforeUnmount } from 'vue'
import { isStandalone as detectStandalone } from '@/lib/platform'

/**
 * Indica se l'app gira come PWA installata (aperta dalla schermata Home)
 * oppure dentro Safari.
 */
export function useStandalone() {
  const isStandalone = ref(false)
  const media = window.matchMedia('(display-mode: standalone)')

  const update = () => {
    isStandalone.value = detectStandalone()
  }

  onMounted(() => {
    update()
    media.addEventListener('change', update)
  })
  onBeforeUnmount(() => media.removeEventListener('change', update))

  return { isStandalone }
}
