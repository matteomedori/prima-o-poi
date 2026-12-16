<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  blob: { type: Blob, default: null },
  name: { type: String, default: '' },
  category: { type: String, default: '' },
})

// Le foto sono Blob in IndexedDB: per mostrarle serve un object URL,
// da liberare quando cambia la foto o il componente sparisce.
const url = ref(null)
const failed = ref(false) // immagine non decodificabile: si mostra il segnaposto
const revoke = () => url.value && URL.revokeObjectURL(url.value)
watch(
  () => props.blob,
  (blob) => {
    revoke()
    failed.value = false
    url.value = blob ? URL.createObjectURL(blob) : null
  },
  { immediate: true },
)
onBeforeUnmount(revoke)

/* ---------- Segnaposto: gradiente dal nome + emoji o iniziale ---------- */

const hue = computed(() => {
  let h = 0
  for (const ch of props.name || '?') h = (h * 31 + ch.codePointAt(0)) % 360
  return h
})

const CATEGORY_EMOJI = [
  [['casa', 'arred', 'mobil', 'decor'], '🏠'],
  [['libr', 'lettur', 'fumett'], '📚'],
  [['tech', 'elettr', 'computer', 'telefon', 'gadget'], '💻'],
  [['vestit', 'abbigl', 'moda', 'maglia'], '👕'],
  [['scarp', 'sneaker'], '👟'],
  [['viagg', 'vacanz'], '✈️'],
  [['gioc', 'game', 'videogioc'], '🎮'],
  [['music', 'vinil', 'concert'], '🎵'],
  [['sport', 'palestr', 'fitness', 'bici'], '⚽'],
  [['bellezz', 'trucc', 'cosmet', 'profum'], '💄'],
  [['cucin', 'cibo', 'ristor'], '🍳'],
  [['giardin', 'piant', 'fiori'], '🌿'],
  [['gioiell', 'orolog', 'access'], '💍'],
  [['film', 'serie', 'cinema'], '🎬'],
  [['arte', 'disegn', 'pittur'], '🎨'],
  [['bambin', 'bimb', 'giocattol'], '🧸'],
  [['animal', 'cane', 'gatto'], '🐾'],
  [['auto', 'moto'], '🚗'],
  [['regal'], '🎁'],
  [['foto', 'camera'], '📷'],
]

const emoji = computed(() => {
  const c = (props.category || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
  if (!c) return ''
  return CATEGORY_EMOJI.find(([keys]) => keys.some((k) => c.includes(k)))?.[1] ?? ''
})

const initial = computed(() => Array.from((props.name || '').trim())[0]?.toUpperCase() || '★')
</script>

<template>
  <div class="wish-photo" :style="{ '--h': hue }">
    <img v-if="url && !failed" :src="url" :alt="name" draggable="false" @error="failed = true" />
    <div v-else class="placeholder" aria-hidden="true">
      <span class="glyph" :class="{ emoji }">{{ emoji || initial }}</span>
    </div>
  </div>
</template>

<style scoped>
.wish-photo {
  position: relative;
  overflow: hidden;
  container-type: inline-size;
  background: var(--color-fill);
}

img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(circle at 25% 20%, hsl(var(--h) 90% 94%) 0%, transparent 60%),
    linear-gradient(150deg, hsl(var(--h) 75% 86%), hsl(calc(var(--h) + 40) 70% 76%));
}

.glyph {
  font-size: min(38cqi, 120px);
  font-weight: 700;
  line-height: 1;
  color: hsl(var(--h) 40% 35% / 0.55);
  letter-spacing: -0.02em;
}

.glyph.emoji {
  font-size: min(34cqi, 110px);
  filter: drop-shadow(0 4px 12px hsl(var(--h) 50% 30% / 0.25));
}

@media (prefers-color-scheme: dark) {
  .placeholder {
    background:
      radial-gradient(circle at 25% 20%, hsl(var(--h) 45% 32%) 0%, transparent 60%),
      linear-gradient(150deg, hsl(var(--h) 35% 24%), hsl(calc(var(--h) + 40) 40% 16%));
  }

  .glyph {
    color: hsl(var(--h) 60% 82% / 0.6);
  }
}
</style>
