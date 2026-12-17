<script>
// Le card compaiono con l'animazione sfalsata solo al primo caricamento della sessione
let cardsAlreadyShown = false
</script>

<script setup>
import { computed, ref, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import AppLogo from '@/components/AppLogo.vue'
import AppIcon from '@/components/AppIcon.vue'
import SearchField from '@/components/SearchField.vue'
import CategoryChips from '@/components/CategoryChips.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import EmptyState from '@/components/EmptyState.vue'
import WishCard from '@/components/WishCard.vue'
import SyncBadge from '@/components/SyncBadge.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { useListFilters } from '@/composables/useListFilters'
import { useScroll } from '@/composables/useScroll'
import { formatPrice } from '@/utils/format'

const { wishes, loaded, error } = useWishes()
const { search, category, sort } = useListFilters()
const { y, direction } = useScroll()

/* ---------- Dati della lista ---------- */

const PRIORITY_RANK = { alta: 0, media: 1, bassa: 2 }

const wanted = computed(() => wishes.value.filter((w) => w.stato === STATES.WANTED))

const listCategories = computed(() =>
  [...new Set(wanted.value.map((w) => w.categoria).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'it'),
  ),
)

// Se la categoria filtrata non esiste più (es. ultimo desiderio comprato), azzera il filtro
watch(listCategories, (cats) => {
  if (category.value && !cats.includes(category.value)) category.value = ''
})

const byDate = (a, b) => b.dataAggiunta.localeCompare(a.dataAggiunta)
// I desideri senza prezzo vanno sempre in fondo
const byPrice = (dir) => (a, b) =>
  (a.prezzo == null) - (b.prezzo == null) || dir * ((a.prezzo ?? 0) - (b.prezzo ?? 0)) || byDate(a, b)

const SORT_OPTIONS = [
  { value: 'data', label: 'Più recenti', compare: byDate },
  { value: 'prezzo-asc', label: 'Prezzo: dal più basso', compare: byPrice(1) },
  { value: 'prezzo-desc', label: 'Prezzo: dal più alto', compare: byPrice(-1) },
  {
    value: 'priorita',
    label: 'Priorità',
    compare: (a, b) => PRIORITY_RANK[a.priorita] - PRIORITY_RANK[b.priorita] || byDate(a, b),
  },
]

const list = computed(() => {
  const q = search.value.trim().toLowerCase()
  let items = wanted.value
  if (category.value) items = items.filter((w) => w.categoria === category.value)
  if (q) {
    items = items.filter((w) =>
      [w.nome, w.categoria, w.note].some((t) => t && t.toLowerCase().includes(q)),
    )
  }
  const compare = SORT_OPTIONS.find((o) => o.value === sort.value)?.compare ?? byDate
  return [...items].sort(compare)
})

const total = computed(() => list.value.reduce((sum, w) => sum + (w.prezzo ?? 0), 0))
const isFiltered = computed(() => !!(search.value.trim() || category.value))

function resetFilters() {
  search.value = ''
  category.value = ''
}

/* ---------- UI ---------- */

const sortOpen = ref(false)
function chooseSort(value) {
  sort.value = value
  sortOpen.value = false
}

const fabHidden = computed(() => direction.value === 'down' && y.value > 80)

const animateCards = !cardsAlreadyShown
watch(
  loaded,
  (ok) => {
    if (ok) setTimeout(() => (cardsAlreadyShown = true), 1000)
  },
  { immediate: true },
)
</script>

<template>
  <div class="view home">
    <PageHeader title="Prima o poi" brand>
      <template #title><AppLogo :size="34" /></template>
      <template #bar-title><AppLogo :size="19" /></template>
      <template v-if="loaded" #subtitle>
        {{ list.length }} {{ list.length === 1 ? 'desiderio' : 'desideri' }} ·
        <strong class="total">{{ formatPrice(total) }}</strong>
      </template>
      <template #meta><SyncBadge /></template>
    </PageHeader>

    <div class="content">
      <div v-if="wanted.length" class="controls">
        <div class="search-row">
          <SearchField v-model="search" />
          <button
            type="button"
            class="icon-btn sort-btn"
            :class="{ active: sort !== 'data' }"
            aria-label="Ordina"
            @click="sortOpen = true"
          >
            <AppIcon name="sort" :size="20" :stroke-width="1.8" />
          </button>
        </div>
        <CategoryChips v-if="listCategories.length" v-model="category" :categories="listCategories" />
      </div>

      <p v-if="error" class="error-text">Impossibile leggere i dati salvati: {{ error.message }}</p>

      <template v-else-if="loaded">
        <ul v-if="list.length" class="wish-grid">
          <li v-for="(wish, i) in list" :key="wish.id">
            <WishCard :wish="wish" :index="i" :animate="animateCards" />
          </li>
        </ul>

        <EmptyState
          v-else-if="!wanted.length"
          illustration="gift"
          title="La tua lista è vuota"
          text="Salva qui le cose che ti piacerebbe avere, con foto, prezzo e link."
        >
          <RouterLink to="/nuovo" class="btn btn-primary">Aggiungi il primo desiderio</RouterLink>
        </EmptyState>

        <EmptyState
          v-else
          illustration="search"
          title="Nessun risultato"
          :text="
            search.trim()
              ? `Nessun desiderio corrisponde a “${search.trim()}”.`
              : 'Nessun desiderio in questa categoria.'
          "
        >
          <button v-if="isFiltered" type="button" class="btn btn-tinted btn-small" @click="resetFilters">
            Azzera filtri
          </button>
        </EmptyState>
      </template>
    </div>

    <RouterLink
      v-if="wanted.length"
      to="/nuovo"
      class="fab"
      :class="{ hidden: fabHidden }"
      aria-label="Aggiungi desiderio"
    >
      <AppIcon name="plus" :size="28" :stroke-width="2.4" />
    </RouterLink>

    <BottomSheet :open="sortOpen" title="Ordina per" @close="sortOpen = false">
      <div class="group">
        <button
          v-for="option in SORT_OPTIONS"
          :key="option.value"
          type="button"
          class="group-row"
          :aria-pressed="sort === option.value"
          @click="chooseSort(option.value)"
        >
          <span class="row-label">{{ option.label }}</span>
          <AppIcon v-if="sort === option.value" name="check" :size="20" class="check" />
        </button>
      </div>
    </BottomSheet>
  </div>
</template>

<style scoped>
/* Totale in corallo, semibold: nel tema scuro resta leggibile (6,89:1 sullo sfondo) */
/* discreto: il corallo resta al logotipo */
.total {
  color: var(--color-text-2);
  font-weight: 600;
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
}

.search-row {
  display: flex;
  gap: 8px;
}

.sort-btn {
  position: relative;
  border-radius: var(--radius-control);
  color: var(--color-text-2);
}

/* pallino quando l'ordinamento non è quello predefinito */
.sort-btn.active {
  color: var(--color-accent);
}

.sort-btn.active::after {
  content: '';
  position: absolute;
  top: 8px;
  right: 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-fill);
}

.wish-grid {
  list-style: none;
  margin: 0;
  /* l'ultima card non finisce mai sotto il pulsante +: la shell aggiunge già
     tab bar + safe area, qui si aggiunge l'ingombro del pulsante */
  padding: 0 0 calc(var(--fab-size) + 2 * var(--fab-gap));
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (min-width: 640px) {
  .wish-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.check {
  color: var(--color-accent);
}

.fab {
  position: fixed;
  right: calc(20px + var(--safe-right));
  bottom: calc(var(--tabbar-h) + var(--safe-bottom) + var(--fab-gap));
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: center;
  width: var(--fab-size);
  height: var(--fab-size);
  border-radius: 50%;
  background: var(--color-accent-strong);
  color: var(--color-on-accent-strong);
  box-shadow: var(--shadow-float);
  transition: transform 0.35s var(--ease-out), opacity 0.25s ease;
}

.fab:active {
  transform: scale(0.92);
}

.fab.hidden {
  transform: translateY(calc(100% + 32px));
  opacity: 0;
  pointer-events: none;
}

@media (prefers-color-scheme: dark) {
  .fab {
    box-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.15);
  }
}
</style>
