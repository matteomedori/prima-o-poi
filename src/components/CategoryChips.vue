<script setup>
const model = defineModel({ type: String, default: '' })

defineProps({
  categories: { type: Array, required: true },
  // Chip "Tutti" per azzerare il filtro; nel form i chip sono solo suggerimenti
  allLabel: { type: String, default: 'Tutti' },
  showAll: { type: Boolean, default: true },
})

const normalize = (s) => (s ?? '').trim().toLocaleLowerCase('it')
const isActive = (c) => normalize(model.value) === normalize(c)
const toggle = (c) => (model.value = isActive(c) ? '' : c)
</script>

<template>
  <div class="chip-scroller" role="group" aria-label="Categorie">
    <button
      v-if="showAll"
      type="button"
      class="chip"
      :class="{ active: !model }"
      :aria-pressed="!model"
      @click="model = ''"
    >
      {{ allLabel }}
    </button>
    <button
      v-for="c in categories"
      :key="c"
      type="button"
      class="chip"
      :class="{ active: isActive(c) }"
      :aria-pressed="isActive(c)"
      @click="toggle(c)"
    >
      {{ c }}
    </button>
  </div>
</template>

<style scoped>
/* Riga che scorre in orizzontale, da bordo a bordo dello schermo */
.chip-scroller {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  margin: 0 calc(-1 * (var(--gutter) + var(--safe-right))) 0
    calc(-1 * (var(--gutter) + var(--safe-left)));
  padding: 4px calc(var(--gutter) + var(--safe-right)) 4px calc(var(--gutter) + var(--safe-left));
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.chip-scroller::-webkit-scrollbar {
  display: none;
}
</style>
