<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import WishPhoto from '@/components/WishPhoto.vue'
import PullToRefresh from '@/components/PullToRefresh.vue'
import { useFriends } from '@/composables/useFriends'
import { useReservations } from '@/composables/useReservations'
import { useActionSheet } from '@/composables/useActionSheet'
import { useGoBack } from '@/composables/useGoBack'
import { cachedFriendPhoto, downloadFriendPhoto } from '@/lib/friendPhotos'
import { formatPrice } from '@/utils/format'

// I miei regali: i desideri degli amici che ho prenotato, raggruppati per amico.
const goBack = useGoBack()
const { confirm } = useActionSheet()
const { friendById, avatarOf, online, refresh } = useFriends()
const { supported, mine, mineLoaded, mineLoading, mineStale, mineError, totals, loadMine, cancel } = useReservations()

async function reload() {
  await Promise.all([loadMine(), refresh()])
}
onMounted(loadMine)

const nameOf = (r) => friendById(r.ownerId)?.displayName || r.ownerName || 'Un amico'

// Gruppi per amico (in ordine di nome), con il totale di ognuno
const groups = computed(() => {
  const map = new Map()
  for (const r of mine.value) {
    if (!map.has(r.ownerId)) map.set(r.ownerId, { ownerId: r.ownerId, name: nameOf(r), items: [], spent: 0 })
    const g = map.get(r.ownerId)
    g.items.push(r)
    if (r.status === 'purchased') g.spent += r.prezzo ?? 0
  }
  const order = (r) => (r.available ? (r.status === 'reserved' ? 0 : 1) : 2)
  for (const g of map.values()) g.items.sort((a, b) => order(a) - order(b) || a.nome.localeCompare(b.nome, 'it'))
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'it'))
})

const statusLabel = (r) => {
  if (!r.available) return r.status === 'purchased' ? 'Comprato · non più disponibile' : 'Non più disponibile'
  return r.status === 'purchased' ? 'Comprato' : 'Prenotato'
}

/* ---------- Foto (dalla cache delle foto degli amici, poi online) ---------- */

const photos = reactive({}) // wishId -> Blob
watch(
  mine,
  async (list) => {
    for (const r of list) {
      if (!r.fotoPath || photos[r.wishId]) continue
      try {
        let blob = await cachedFriendPhoto(r.fotoPath, r.fotoVersion)
        if (!blob && navigator.onLine) blob = await downloadFriendPhoto(r.fotoPath, r.fotoVersion)
        if (blob) photos[r.wishId] = blob
      } catch {
        /* resta il segnaposto */
      }
    }
  },
  { immediate: true },
)

/* ---------- Rimuovere un regalo non più disponibile ---------- */

const busyId = ref(null)
const actionError = ref('')

async function onRemove(r) {
  const ok = await confirm({
    title: `Togliere “${r.nome}” dai tuoi regali?`,
    message:
      r.status === 'purchased'
        ? 'Non sarà più contato nel totale speso.'
        : `${nameOf(r)} l’ha tolto dalla lista o l’ha già comprato.`,
    confirmLabel: 'Rimuovi',
  })
  if (!ok) return
  busyId.value = r.wishId
  actionError.value = ''
  try {
    await cancel(r.wishId)
  } catch (e) {
    actionError.value = e.message
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <div class="view gifts">
    <PullToRefresh :refresh="reload" />

    <PageHeader title="I miei regali">
      <template #left>
        <button type="button" class="bar-btn back" @click="goBack('/amici')">
          <AppIcon name="back" :size="24" :stroke-width="2.4" />
          Amici
        </button>
      </template>
      <template v-if="totals.count" #subtitle>
        {{ totals.count }} {{ totals.count === 1 ? 'regalo' : 'regali' }} · solo tu vedi questa pagina
      </template>
    </PageHeader>

    <div class="content">
      <p v-if="mineStale && !online" class="notice-bar" role="status">
        <span class="dot" aria-hidden="true" />
        Offline, dati non aggiornati
      </p>
      <p v-else-if="mineError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ mineError }}
      </p>
      <p v-if="actionError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ actionError }}
      </p>

      <EmptyState
        v-if="supported === false"
        illustration="gift"
        title="Prenotazioni non ancora attive"
        text="Manca un aggiornamento del database: quando sarà fatto, potrai prenotare i regali per i tuoi amici."
      />

      <p v-else-if="!mineLoaded" class="loading">
        {{ online ? 'Caricamento…' : 'Sei offline: i tuoi regali saranno visibili quando torni online.' }}
      </p>

      <EmptyState
        v-else-if="!mine.length"
        illustration="gift"
        title="Nessun regalo prenotato"
        text="Apri la lista di un amico e tocca “Lo prendo io” su un desiderio: gli altri amici vedranno che è prenotato, lui no."
      >
        <RouterLink to="/amici" class="btn btn-tinted btn-small">Vai agli amici</RouterLink>
      </EmptyState>

      <template v-else>
        <!-- Riepilogo -->
        <div class="summary">
          <div class="stat">
            <span class="stat-value">{{ totals.reserved }}</span>
            <span class="stat-label">da comprare</span>
          </div>
          <div class="stat">
            <span class="stat-value">{{ totals.purchased }}</span>
            <span class="stat-label">{{ totals.purchased === 1 ? 'comprato' : 'comprati' }}</span>
          </div>
          <div class="stat spent">
            <span class="stat-value">{{ formatPrice(totals.spent) }}</span>
            <span class="stat-label">totale speso</span>
          </div>
        </div>
        <p v-if="totals.toBuy" class="summary-footer">
          Ancora da comprare: {{ formatPrice(totals.toBuy) }}
        </p>

        <!-- Per amico -->
        <section v-for="g in groups" :key="g.ownerId" class="friend-group">
          <h2 class="friend-head">
            <UserAvatar :name="g.name" :blob="avatarOf(g.ownerId)" :size="28" />
            <span class="friend-name">Per {{ g.name }}</span>
            <span v-if="g.spent" class="friend-spent">{{ formatPrice(g.spent) }}</span>
          </h2>
          <div class="group">
            <template v-for="r in g.items" :key="r.wishId">
              <RouterLink
                v-if="r.available"
                :to="`/amici/${r.ownerId}/desiderio/${r.wishId}`"
                class="group-row gift-row"
              >
                <WishPhoto :blob="photos[r.wishId] ?? null" :name="r.nome" :category="r.categoria" class="thumb" />
                <span class="info">
                  <span class="name">{{ r.nome }}</span>
                  <span class="sub">
                    {{ r.prezzo != null ? formatPrice(r.prezzo) : 'Prezzo non indicato' }}
                    <template v-if="r.note"> · {{ r.note }}</template>
                  </span>
                </span>
                <span class="chip" :class="r.status">{{ statusLabel(r) }}</span>
                <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
              </RouterLink>

              <div v-else class="group-row gift-row unavailable">
                <WishPhoto :blob="null" :name="r.nome" :category="r.categoria" class="thumb" />
                <span class="info">
                  <span class="name">{{ r.nome || 'Desiderio' }}</span>
                  <span class="sub">{{ statusLabel(r) }}</span>
                </span>
                <button
                  type="button"
                  class="bar-btn remove"
                  :disabled="busyId === r.wishId || !online"
                  @click="onRemove(r)"
                >
                  Rimuovi
                </button>
              </div>
            </template>
          </div>
        </section>

        <p v-if="mineLoading" class="loading small">Aggiornamento…</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.back {
  gap: 2px;
  margin-left: -8px;
}

.loading {
  padding: 48px 0;
  text-align: center;
  color: var(--color-text-2);
}

.loading.small {
  padding: 16px 0 0;
  font-size: var(--fs-small);
}

/* ---------- Riepilogo ---------- */

.summary {
  display: grid;
  grid-template-columns: 1fr 1fr 1.4fr;
  gap: 8px;
  margin-top: 8px;
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding: 12px;
  border-radius: var(--radius-control);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.stat-value {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stat.spent .stat-value {
  color: var(--color-accent-strong);
}

.stat-label {
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.summary-footer {
  margin: 8px 4px 0;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

/* ---------- Gruppi per amico ---------- */

.friend-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 28px 4px 10px;
  font-size: 17px;
  font-weight: 600;
}

.friend-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.friend-spent {
  font-size: var(--fs-small);
  font-weight: 500;
  color: var(--color-text-2);
  font-variant-numeric: tabular-nums;
}

.gift-row {
  min-height: 72px;
}

.group-row.gift-row + .group-row.gift-row::before {
  left: 80px;
}

.thumb {
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: 10px;
  overflow: hidden;
}

.info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sub {
  font-size: var(--fs-small);
  color: var(--color-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip {
  flex: none;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  font-size: 13px;
  font-weight: 600;
}

.chip.reserved {
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.chip.purchased {
  background: color-mix(in srgb, var(--color-success) 16%, transparent);
  color: color-mix(in srgb, var(--color-success) 75%, var(--color-text));
}

.chevron {
  flex: none;
  color: var(--color-text-3);
}

.unavailable .thumb,
.unavailable .name {
  opacity: 0.55;
}

.remove {
  flex: none;
  color: var(--color-danger);
}
</style>
