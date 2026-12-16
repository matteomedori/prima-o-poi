<script setup>
import { PRIORITY_LABELS } from '@/utils/format'

defineProps({
  level: { type: String, default: 'media' },
  label: { type: Boolean, default: true },
})
</script>

<template>
  <span class="priority" :class="level" :title="`Priorità ${PRIORITY_LABELS[level]}`">
    <span class="dot" aria-hidden="true" />
    <span v-if="label">{{ PRIORITY_LABELS[level] ?? level }}</span>
    <span v-else class="visually-hidden">Priorità {{ PRIORITY_LABELS[level] }}</span>
  </span>
</template>

<style scoped>
.priority {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
  white-space: nowrap;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--dot);
}

.alta {
  --dot: var(--color-accent);
}
.media {
  --dot: var(--color-amber);
}
.bassa {
  --dot: var(--color-gray);
}
</style>
