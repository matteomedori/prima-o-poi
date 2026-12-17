<script setup>
import { ref, computed, onMounted } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import PullToRefresh from '@/components/PullToRefresh.vue'
import { useFriends } from '@/composables/useFriends'
import { useReservations } from '@/composables/useReservations'
import { useActionSheet } from '@/composables/useActionSheet'

const {
  friends,
  incoming,
  outgoing,
  listLoading,
  listStale,
  listError,
  listUpdatedAt,
  online,
  refresh,
  accept,
  removeFriendship,
  avatarOf,
} = useFriends()
const { confirm } = useActionSheet()
const { supported: giftsSupported, totals: giftTotals } = useReservations()
const showGifts = computed(() => giftsSupported.value !== false && (friends.value.length > 0 || giftTotals.value.count > 0))

// Ricarica ogni volta che si apre la pagina
onMounted(refresh)

const firstLoad = computed(() => listLoading.value && !listUpdatedAt.value)
const wishLabel = (n) => (n == null ? '' : ` · ${n} ${n === 1 ? 'desiderio' : 'desideri'}`)

/* ---------- Azioni sulle richieste ---------- */

const busyId = ref(null)
const actionError = ref('')

async function run(id, fn) {
  if (busyId.value) return
  busyId.value = id
  actionError.value = ''
  try {
    await fn()
  } catch (e) {
    actionError.value = e.message
  } finally {
    busyId.value = null
  }
}

const onAccept = (f) => run(f.id, () => accept(f.id))

async function onDecline(f) {
  const ok = await confirm({
    title: `Rifiutare la richiesta di ${f.displayName}?`,
    message: 'Non vedrà la tua lista e tu non vedrai la sua. Potrà inviarti una nuova richiesta.',
    confirmLabel: 'Rifiuta richiesta',
  })
  if (ok) await run(f.id, () => removeFriendship(f.id))
}

const onCancel = (f) => run(f.id, () => removeFriendship(f.id))
</script>

<template>
  <div class="view friends">
    <PullToRefresh :refresh="refresh" />

    <PageHeader title="Amici">
      <template #right>
        <RouterLink to="/amici/aggiungi" class="icon-btn add-btn" aria-label="Aggiungi amico">
          <AppIcon name="userPlus" :size="21" :stroke-width="1.9" />
        </RouterLink>
      </template>
      <template v-if="friends.length" #subtitle>
        {{ friends.length }} {{ friends.length === 1 ? 'amico' : 'amici' }}
      </template>
    </PageHeader>

    <div class="content">
      <p v-if="listStale && !online" class="notice-bar" role="status">
        <span class="dot" aria-hidden="true" />
        Offline, dati non aggiornati
      </p>
      <p v-else-if="listError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ listError }}
      </p>
      <p v-if="actionError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ actionError }}
      </p>

      <p v-if="firstLoad" class="loading">Caricamento…</p>

      <template v-else>
        <!-- I miei regali: quelli che ho prenotato per gli amici -->
        <div v-if="showGifts" class="group gifts-link">
          <RouterLink to="/amici/regali" class="group-row with-icon">
            <span class="row-icon"><AppIcon name="gift" :size="18" /></span>
            <span class="row-label">I miei regali</span>
            <span v-if="giftTotals.count" class="row-value">{{ giftTotals.count }}</span>
            <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
          </RouterLink>
        </div>

        <!-- Richieste in arrivo -->
        <h2 class="group-header" :class="{ first: !showGifts }">Richieste</h2>
        <div class="group">
          <div v-for="f in incoming" :key="f.id" class="group-row person">
            <UserAvatar :name="f.displayName" :blob="avatarOf(f.friendId)" :size="40" />
            <span class="who">
              <span class="name">{{ f.displayName }}</span>
              <span class="handle">@{{ f.username }}</span>
            </span>
            <button
              type="button"
              class="btn btn-primary btn-small pill"
              :disabled="busyId === f.id"
              @click="onAccept(f)"
            >
              Accetta
            </button>
            <button
              type="button"
              class="icon-btn decline"
              :disabled="busyId === f.id"
              :aria-label="`Rifiuta la richiesta di ${f.displayName}`"
              @click="onDecline(f)"
            >
              <AppIcon name="close" :size="16" :stroke-width="2.4" />
            </button>
          </div>
          <p v-if="!incoming.length" class="group-row empty-row">Nessuna richiesta in arrivo</p>
        </div>

        <!-- Richieste inviate -->
        <template v-if="outgoing.length">
          <h2 class="group-header">In attesa di risposta</h2>
          <div class="group">
            <div v-for="f in outgoing" :key="f.id" class="group-row person">
              <UserAvatar :name="f.displayName" :blob="avatarOf(f.friendId)" :size="40" />
              <span class="who">
                <span class="name">{{ f.displayName }}</span>
                <span class="handle">@{{ f.username }}</span>
              </span>
              <button
                type="button"
                class="bar-btn"
                :disabled="busyId === f.id"
                @click="onCancel(f)"
              >
                Annulla
              </button>
            </div>
          </div>
        </template>

        <!-- Amici -->
        <template v-if="friends.length">
          <h2 class="group-header">I tuoi amici</h2>
          <div class="group">
            <RouterLink
              v-for="f in friends"
              :key="f.id"
              :to="`/amici/${f.friendId}`"
              class="group-row person"
            >
              <UserAvatar :name="f.displayName" :blob="avatarOf(f.friendId)" :size="44" />
              <span class="who">
                <span class="name">{{ f.displayName }}</span>
                <span class="handle">@{{ f.username }}{{ wishLabel(f.wishCount) }}</span>
              </span>
              <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
            </RouterLink>
          </div>

          <RouterLink to="/amici/aggiungi" class="btn btn-tinted btn-block add-more">
            <AppIcon name="userPlus" :size="20" :stroke-width="1.9" />
            Aggiungi amico
          </RouterLink>
        </template>

        <EmptyState
          v-else
          illustration="friends"
          title="Nessun amico, per ora"
          text="Aggiungi i tuoi amici per vedere le loro liste dei desideri e mostrare la tua."
        >
          <RouterLink to="/amici/aggiungi" class="btn btn-primary">Aggiungi amico</RouterLink>
        </EmptyState>
      </template>
    </div>
  </div>
</template>

<style scoped>
.add-btn {
  color: var(--color-accent);
}

.group-header.first,
.gifts-link {
  margin-top: 8px;
}

.loading {
  padding: 48px 0;
  text-align: center;
  color: var(--color-text-2);
}

.person {
  min-height: 64px;
}

.group-row.person + .group-row.person::before {
  left: 68px;
}

.who {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.handle {
  font-size: var(--fs-small);
  color: var(--color-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pill {
  min-height: 36px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  box-shadow: none;
}

.decline {
  width: 36px;
  height: 36px;
  color: var(--color-text-2);
}

/* area di tocco di 44px */
.decline,
.pill {
  position: relative;
}

.decline::after,
.pill::after {
  content: '';
  position: absolute;
  inset: -4px;
}

.empty-row {
  margin: 0;
  color: var(--color-text-2);
  font-size: 15px;
}

.chevron {
  color: var(--color-text-3);
}

.add-more {
  margin-top: 24px;
}
</style>
