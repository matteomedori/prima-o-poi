<script setup>
defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, default: '' },
})
const emit = defineEmits(['close'])
</script>

<template>
  <Teleport to="body">
    <Transition name="backdrop">
      <div v-if="open" class="backdrop" @click="emit('close')" />
    </Transition>
    <Transition name="sheet">
      <div v-if="open" class="sheet" role="dialog" aria-modal="true" :aria-label="title">
        <div class="grabber" aria-hidden="true" />
        <div class="sheet-header">
          <h2>{{ title }}</h2>
          <button type="button" class="icon-btn close" aria-label="Chiudi" @click="emit('close')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <slot />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(0, 0, 0, 0.32);
}

.sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 91;
  max-height: 85dvh;
  overflow-y: auto;
  padding: 8px calc(var(--gutter) + var(--safe-right)) calc(16px + var(--safe-bottom))
    calc(var(--gutter) + var(--safe-left));
  border-radius: var(--radius-card) var(--radius-card) 0 0;
  background: var(--color-bg);
  box-shadow: var(--shadow-sheet);
  overscroll-behavior: contain;
}

.grabber {
  width: 36px;
  height: 5px;
  margin: 0 auto 8px;
  border-radius: 3px;
  background: var(--color-text-3);
  opacity: 0.6;
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

h2 {
  font-size: var(--fs-title);
  font-weight: 600;
}

.close {
  width: 32px;
  height: 32px;
  color: var(--color-text-2);
  position: relative;
}

/* area di tocco 44px */
.close::after {
  content: '';
  position: absolute;
  inset: -6px;
}

.backdrop-enter-active,
.backdrop-leave-active {
  transition: opacity 0.3s ease;
}
.backdrop-enter-from,
.backdrop-leave-to {
  opacity: 0;
}

.sheet-enter-active {
  transition: transform 0.4s var(--ease-out);
}
.sheet-leave-active {
  transition: transform 0.28s ease-in;
}
.sheet-enter-from,
.sheet-leave-to {
  transform: translateY(100%);
}
</style>
