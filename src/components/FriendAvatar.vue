<script setup>
import { computed } from 'vue'

const props = defineProps({
  name: { type: String, default: '' },
  size: { type: Number, default: 44 },
})

// Colore stabile ricavato dal nome (come il segnaposto delle foto)
const hue = computed(() => {
  let h = 0
  for (const ch of props.name || '?') h = (h * 31 + ch.codePointAt(0)) % 360
  return h
})
const initial = computed(() => Array.from((props.name || '').trim())[0]?.toUpperCase() || '?')
</script>

<template>
  <span
    class="avatar"
    :style="{ '--h': hue, width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px` }"
    aria-hidden="true"
  >
    {{ initial }}
  </span>
</template>

<style scoped>
.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: linear-gradient(150deg, hsl(var(--h) 75% 84%), hsl(calc(var(--h) + 40) 70% 72%));
  color: hsl(var(--h) 45% 26%);
  font-weight: 700;
  line-height: 1;
  user-select: none;
  -webkit-user-select: none;
}

@media (prefers-color-scheme: dark) {
  .avatar {
    background: linear-gradient(150deg, hsl(var(--h) 40% 34%), hsl(calc(var(--h) + 40) 40% 24%));
    color: hsl(var(--h) 70% 88%);
  }
}
</style>
