import { ref, onMounted, onBeforeUnmount } from 'vue'

/**
 * Indica se l'app gira come PWA installata (aperta dalla schermata Home)
 * oppure dentro Safari.
 */
export function useStandalone() {
  const isStandalone = ref(false)
  const media = window.matchMedia('(display-mode: standalone)')

  const update = () => {
    isStandalone.value = media.matches || window.navigator.standalone === true
  }

  onMounted(() => {
    update()
    media.addEventListener('change', update)
  })
  onBeforeUnmount(() => media.removeEventListener('change', update))

  return { isStandalone }
}
