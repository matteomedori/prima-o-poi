<script setup>
import { useToast } from '@/composables/useToast'

const { toast, hideToast } = useToast()
</script>

<template>
  <div class="toast-wrap" aria-live="polite">
    <Transition name="toast">
      <button v-if="toast" :key="toast.id" type="button" class="toast" @click="hideToast">
        {{ toast.text }}
      </button>
    </Transition>
  </div>
</template>

<style scoped>
.toast-wrap {
  position: fixed;
  top: calc(var(--safe-top) + 10px);
  left: 0;
  right: 0;
  z-index: 60;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.toast {
  max-width: calc(100% - 32px);
  padding: 11px 18px;
  border: 0;
  border-radius: 999px;
  background: var(--color-text);
  color: var(--color-bg);
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  pointer-events: auto;
  cursor: pointer;
}

.toast-enter-active,
.toast-leave-active {
  transition:
    transform 0.32s cubic-bezier(0.2, 0.9, 0.3, 1.2),
    opacity 0.25s ease;
}

.toast-enter-from,
.toast-leave-to {
  transform: translateY(-140%);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active {
    transition: opacity 0.2s ease;
  }
  .toast-enter-from,
  .toast-leave-to {
    transform: none;
  }
}
</style>
