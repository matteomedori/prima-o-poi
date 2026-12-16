<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'

// Trascina in giù dall'inizio della pagina per aggiornare (come in iOS).
const props = defineProps({
  refresh: { type: Function, required: true },
})

const THRESHOLD = 70
const pull = ref(0)
const refreshing = ref(false)
let startY = null

const progress = computed(() => Math.min(pull.value / THRESHOLD, 1))
const visible = computed(() => refreshing.value || pull.value > 4)

function onStart(e) {
  if (refreshing.value || window.scrollY > 0 || e.touches.length !== 1) return
  startY = e.touches[0].clientY
}

function onMove(e) {
  if (startY == null) return
  const dy = e.touches[0].clientY - startY
  if (dy <= 0 || window.scrollY > 0) {
    pull.value = 0
    return
  }
  pull.value = Math.min(dy * 0.5, THRESHOLD * 1.4)
}

async function onEnd() {
  if (startY == null) return
  startY = null
  const ready = pull.value >= THRESHOLD
  pull.value = 0
  if (!ready) return
  refreshing.value = true
  navigator.vibrate?.(10)
  try {
    await props.refresh()
  } finally {
    refreshing.value = false
  }
}

onMounted(() => {
  window.addEventListener('touchstart', onStart, { passive: true })
  window.addEventListener('touchmove', onMove, { passive: true })
  window.addEventListener('touchend', onEnd)
  window.addEventListener('touchcancel', onEnd)
})
onBeforeUnmount(() => {
  window.removeEventListener('touchstart', onStart)
  window.removeEventListener('touchmove', onMove)
  window.removeEventListener('touchend', onEnd)
  window.removeEventListener('touchcancel', onEnd)
})

defineExpose({ refreshing })
</script>

<template>
  <div
    class="ptr"
    :class="{ visible, refreshing }"
    :style="{ '--p': progress, '--y': `${refreshing ? 56 : pull.value}px` }"
    role="status"
    :aria-label="refreshing ? 'Aggiornamento in corso' : undefined"
  >
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <circle cx="12" cy="12" r="9" class="track" />
      <circle cx="12" cy="12" r="9" class="arc" pathLength="100" />
    </svg>
  </div>
</template>

<style scoped>
.ptr {
  position: fixed;
  top: calc(var(--safe-top) + 4px);
  left: 50%;
  z-index: 45;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin-left: -18px;
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: var(--shadow-card), inset 0 0 0 0.5px var(--color-separator);
  color: var(--color-accent);
  opacity: 0;
  transform: translateY(calc(var(--y) - 40px)) scale(calc(0.6 + var(--p) * 0.4));
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.ptr.visible {
  opacity: 1;
}

.ptr:not(.visible) {
  transition: opacity 0.15s ease, transform 0.3s var(--ease-out);
}

.track {
  fill: none;
  stroke: var(--color-fill);
  stroke-width: 2.5;
}

.arc {
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-dasharray: calc(var(--p) * 75) 100;
  transform: rotate(-90deg);
  transform-origin: center;
}

.refreshing .arc {
  stroke-dasharray: 60 100;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(270deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .refreshing .arc {
    animation-duration: 2s;
  }
}
</style>
