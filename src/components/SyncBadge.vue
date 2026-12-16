<script setup>
import { useSync } from '@/composables/useSync'

const { statusKey, statusLabel, syncNow } = useSync()
</script>

<template>
  <button
    v-if="statusKey !== 'disabled'"
    type="button"
    class="sync-badge"
    :class="statusKey"
    :aria-label="`${statusLabel}. Tocca per sincronizzare ora.`"
    @click="syncNow()"
  >
    <span class="dot" aria-hidden="true" />
    <span>{{ statusLabel }}</span>
  </button>
</template>

<style scoped>
.sync-badge {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-text-2);
  font-size: var(--fs-small);
  cursor: pointer;
}

/* area di tocco di 44px senza ingrandire il testo */
.sync-badge::after {
  content: '';
  position: absolute;
  inset: -14px -8px;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-success);
}

.syncing .dot {
  background: var(--color-amber);
  animation: pulse 1.2s ease-in-out infinite;
}

.offline .dot {
  background: var(--color-gray);
}

.error .dot {
  background: var(--color-danger);
}

.error {
  color: var(--color-danger);
}

@keyframes pulse {
  50% {
    opacity: 0.3;
  }
}
</style>
