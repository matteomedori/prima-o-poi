<script setup>
import { computed } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import WishCard from '@/components/WishCard.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { formatPrice } from '@/utils/format'

const { wishes, loaded, restoreWish } = useWishes()

const bought = computed(() =>
  wishes.value
    .filter((w) => w.stato === STATES.BOUGHT)
    .sort((a, b) => (b.dataAcquisto ?? '').localeCompare(a.dataAcquisto ?? '')),
)

const spent = computed(() => bought.value.reduce((sum, w) => sum + (w.prezzo ?? 0), 0))
</script>

<template>
  <div class="view">
    <PageHeader title="Storico">
      <template v-if="loaded && bought.length" #subtitle>
        {{ bought.length }} {{ bought.length === 1 ? 'acquisto' : 'acquisti' }} ·
        <strong class="total">{{ formatPrice(spent) }}</strong>
      </template>
    </PageHeader>

    <div v-if="loaded" class="content">
      <ul v-if="bought.length" class="wish-grid">
        <li v-for="(wish, i) in bought" :key="wish.id">
          <WishCard :wish="wish" :index="i" show-purchase-date>
            <template #actions>
              <button type="button" class="restore" @click="restoreWish(wish.id)">
                <AppIcon name="restore" :size="16" />
                Rimetti in lista
              </button>
            </template>
          </WishCard>
        </li>
      </ul>

      <EmptyState
        v-else
        illustration="bag"
        title="Ancora nessun acquisto"
        text="Quando segni un desiderio come comprato, lo ritrovi qui con la data dell’acquisto."
      >
        <RouterLink to="/" class="btn btn-tinted btn-small">Vai alla lista</RouterLink>
      </EmptyState>
    </div>
  </div>
</template>

<style scoped>
.total {
  color: var(--color-accent);
  font-weight: 600;
}

.wish-grid {
  list-style: none;
  margin: 0;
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

.restore {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  min-height: 44px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: var(--fs-small);
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.15s ease;
}

.restore:active {
  transform: scale(0.96);
}
</style>
