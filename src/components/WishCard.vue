<script setup>
import WishPhoto from './WishPhoto.vue'
import PriorityDot from './PriorityDot.vue'
import AppIcon from './AppIcon.vue'
import { formatPrice, formatDate } from '@/utils/format'

defineProps({
  wish: { type: Object, required: true },
  showPurchaseDate: { type: Boolean, default: false },
  index: { type: Number, default: 0 },
  animate: { type: Boolean, default: false },
  // Destinazione del tocco (per i desideri degli amici è un'altra pagina)
  to: { type: String, default: null },
  // Solo nella lista di un amico: 'mine' (lo prendo io) | 'other' (prenotato da un altro).
  // Le mie liste non lo passano mai: il proprietario non deve sapere dei regali.
  reservation: { type: String, default: null },
})
</script>

<template>
  <article class="wish-card" :class="{ animate }" :style="{ '--i': Math.min(index, 12) }">
    <RouterLink :to="to ?? `/desiderio/${wish.id}`" class="main">
      <WishPhoto :blob="wish.foto" :name="wish.nome" :category="wish.categoria" class="photo" />
      <span v-if="reservation" class="gift-badge" :class="reservation">
        <span aria-hidden="true">🎁</span>
        <span class="visually-hidden">{{ reservation === 'mine' ? 'Lo prendi tu' : 'Già prenotato' }}</span>
      </span>
      <div class="body">
        <h3 class="name">{{ wish.nome }}</h3>
        <div class="meta">
          <span v-if="wish.prezzo != null" class="price">{{ formatPrice(wish.prezzo) }}</span>
          <span v-else class="no-price">—</span>
          <span class="badges">
            <!-- Privato: non visibile agli amici -->
            <span v-if="wish.visibleToFriends === false" class="lock" title="Solo per te">
              <AppIcon name="lock" :size="14" :stroke-width="2.2" />
              <span class="visually-hidden">Privato, non visibile agli amici</span>
            </span>
            <!-- Solo la priorità alta viene evidenziata -->
            <PriorityDot v-if="!showPurchaseDate && wish.priorita === 'alta'" level="alta" />
          </span>
        </div>
        <p v-if="showPurchaseDate" class="date">{{ formatDate(wish.dataAcquisto) }}</p>
      </div>
    </RouterLink>
    <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
  </article>
</template>

<style scoped>
.wish-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
  transition: transform 0.2s var(--ease-out);
}

/* Leggera pressione al tocco */
.wish-card:has(.main:active) {
  transform: scale(0.97);
}

/* Comparsa sfalsata al primo caricamento */
.wish-card.animate {
  animation: card-in 0.5s var(--ease-out) both;
  animation-delay: calc(var(--i) * 45ms);
}

@keyframes card-in {
  from {
    opacity: 0;
    transform: translateY(16px) scale(0.98);
  }
}

.main {
  position: relative;
  display: flex;
  flex-direction: column;
  color: inherit;
  text-decoration: none;
  -webkit-touch-callout: none;
}

.photo {
  width: 100%;
  aspect-ratio: 4 / 5;
}

.body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 12px 12px;
}

.name {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.price {
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.no-price {
  color: var(--color-text-3);
}

.badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lock {
  display: inline-flex;
  color: var(--color-text-3);
}

.date {
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

/* Regalo prenotato (solo nelle liste degli amici) */
.gift-badge {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.9);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  font-size: 15px;
  line-height: 1;
}

.gift-badge.mine {
  background: var(--color-accent);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.9), 0 1px 4px rgba(0, 0, 0, 0.18);
}

.actions {
  padding: 0 8px 8px;
  margin-top: auto;
}
</style>
