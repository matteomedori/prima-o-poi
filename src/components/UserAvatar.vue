<script setup>
import { computed, ref, watch, onBeforeUnmount } from 'vue'

// Avatar di una persona: la foto se c'è (Blob o URL), altrimenti l'iniziale
// su un colore stabile ricavato dal nome. Se la foto non si carica, torna l'iniziale.
const props = defineProps({
  name: { type: String, default: '' },
  size: { type: Number, default: 44 },
  blob: { type: Blob, default: null },
  src: { type: String, default: null },
})

const hue = computed(() => {
  let h = 0
  for (const ch of props.name || '?') h = (h * 31 + ch.codePointAt(0)) % 360
  return h
})
const initial = computed(() => Array.from((props.name || '').trim())[0]?.toUpperCase() || '?')

// URL temporaneo per il Blob, liberato quando cambia o il componente sparisce
const blobUrl = ref(null)
const failed = ref(false)
watch(
  () => props.blob,
  (blob) => {
    if (blobUrl.value) URL.revokeObjectURL(blobUrl.value)
    blobUrl.value = blob ? URL.createObjectURL(blob) : null
    failed.value = false
  },
  { immediate: true },
)
watch(
  () => props.src,
  () => (failed.value = false),
)
onBeforeUnmount(() => blobUrl.value && URL.revokeObjectURL(blobUrl.value))

const imageUrl = computed(() => (failed.value ? null : blobUrl.value || props.src || null))
</script>

<template>
  <span
    class="avatar"
    :class="{ 'has-image': imageUrl }"
    :style="{ '--h': hue, width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px` }"
    aria-hidden="true"
  >
    <img v-if="imageUrl" :src="imageUrl" alt="" draggable="false" @error="failed = true" />
    <template v-else>{{ initial }}</template>
  </span>
</template>

<style scoped>
.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 50%;
  background: linear-gradient(150deg, hsl(var(--h) 75% 84%), hsl(calc(var(--h) + 40) 70% 72%));
  color: hsl(var(--h) 45% 26%);
  font-weight: 700;
  line-height: 1;
  user-select: none;
  -webkit-user-select: none;
}

.avatar.has-image {
  background: var(--color-fill);
}

img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

@media (prefers-color-scheme: dark) {
  .avatar:not(.has-image) {
    background: linear-gradient(150deg, hsl(var(--h) 40% 34%), hsl(calc(var(--h) + 40) 40% 24%));
    color: hsl(var(--h) 70% 88%);
  }
}
</style>
