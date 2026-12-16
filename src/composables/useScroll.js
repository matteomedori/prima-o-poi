import { ref, onMounted, onBeforeUnmount } from 'vue'

/**
 * Posizione e direzione dello scroll della finestra (solo UI).
 * La direzione cambia solo dopo qualche pixel, per evitare sfarfallii.
 */
export function useScroll() {
  const y = ref(0)
  const direction = ref('up')
  let lastY = 0
  let ticking = false

  const update = () => {
    const current = Math.max(0, window.scrollY) // iOS può dare valori negativi nel rimbalzo
    if (Math.abs(current - lastY) > 8) {
      direction.value = current > lastY ? 'down' : 'up'
      lastY = current
    }
    y.value = current
    ticking = false
  }

  const onScroll = () => {
    if (ticking) return
    ticking = true
    requestAnimationFrame(update)
  }

  onMounted(() => {
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
  })
  onBeforeUnmount(() => window.removeEventListener('scroll', onScroll))

  return { y, direction }
}
