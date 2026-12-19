<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import PullToRefresh from '@/components/PullToRefresh.vue'
import { useSanta } from '@/composables/useSanta'
import { formatPrice, formatDay, countdownLabel } from '@/utils/format'

// Secret Santa: i miei gruppi e gli inviti in arrivo.
const router = useRouter()
const {
  supported,
  online,
  groupsLoaded,
  groupsLoading,
  groupsStale,
  groupsError,
  invites,
  activeGroups,
  archivedGroups,
  isRevealed,
  loadGroups,
  respond,
} = useSanta()

onMounted(loadGroups)

const STATUS = { open: 'In preparazione', drawn: 'Estrazione fatta', archived: 'Archiviato' }

function statusLabel(g) {
  if (g.status === 'drawn' && !isRevealed(g.id)) return 'Scopri a chi fai il regalo!'
  return STATUS[g.status]
}

function details(g) {
  const parts = []
  if (g.exchangeDate) parts.push(formatDay(g.exchangeDate))
  if (g.budget != null) parts.push(`Budget ${formatPrice(g.budget)}`)
  parts.push(`${g.joinedCount} ${g.joinedCount === 1 ? 'partecipante' : 'partecipanti'}`)
  return parts.join(' · ')
}

/* ---------- Inviti ---------- */

const busyId = ref(null)
const actionError = ref('')

async function answer(g, accept) {
  busyId.value = g.id
  actionError.value = ''
  try {
    await respond(g.id, accept)
    if (accept) router.push(`/santa/${g.id}`)
  } catch (e) {
    actionError.value = e.message
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <div class="view santa">
    <PullToRefresh :refresh="loadGroups" />

    <PageHeader title="Secret Santa">
      <template v-if="supported !== false" #subtitle>
        Ognuno fa un regalo a un altro, estratto a sorte
      </template>
    </PageHeader>

    <div class="content">
      <p v-if="groupsStale && !online" class="notice-bar" role="status">
        <span class="dot" aria-hidden="true" />
        Offline, dati non aggiornati
      </p>
      <p v-else-if="groupsError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ groupsError }}
      </p>
      <p v-if="actionError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ actionError }}
      </p>

      <EmptyState
        v-if="supported === false"
        illustration="gift"
        title="Secret Santa non ancora attivo"
        text="Manca un aggiornamento del database: quando sarà fatto, potrai creare i tuoi gruppi."
      />

      <p v-else-if="!groupsLoaded" class="loading">
        {{ online ? 'Caricamento…' : 'Sei offline: i tuoi gruppi saranno visibili quando torni online.' }}
      </p>

      <template v-else>
        <!-- Inviti in arrivo -->
        <section v-if="invites.length" aria-labelledby="santa-invites">
          <h2 id="santa-invites" class="group-header">Inviti</h2>
          <div class="group">
            <div v-for="g in invites" :key="g.id" class="group-row invite-row">
              <span class="emoji" aria-hidden="true">{{ g.emoji }}</span>
              <span class="info">
                <span class="name">{{ g.name }}</span>
                <span class="sub">{{ g.organizerName || 'Qualcuno' }} ti invita · {{ details(g) }}</span>
                <span class="invite-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-small"
                    :disabled="busyId === g.id || !online || g.status !== 'open'"
                    @click="answer(g, true)"
                  >
                    Partecipo
                  </button>
                  <button
                    type="button"
                    class="btn btn-small"
                    :disabled="busyId === g.id || !online"
                    @click="answer(g, false)"
                  >
                    Rifiuta
                  </button>
                </span>
                <span v-if="g.status === 'drawn'" class="sub">
                  L’estrazione è già fatta: chiedi a {{ g.organizerName || 'chi organizza' }} di rifarla per entrare.
                </span>
              </span>
            </div>
          </div>
        </section>

        <!-- I miei gruppi -->
        <h2 v-if="activeGroups.length" class="group-header">I miei gruppi</h2>
        <ul v-if="activeGroups.length" class="cards">
          <li v-for="g in activeGroups" :key="g.id">
            <RouterLink :to="`/santa/${g.id}`" class="card" :class="{ fresh: g.status === 'drawn' && !isRevealed(g.id) }">
              <span class="card-emoji" aria-hidden="true">{{ g.emoji }}</span>
              <span class="info">
                <span class="name">{{ g.name }}</span>
                <span class="sub">{{ details(g) }}</span>
                <span class="card-foot">
                  <span class="status" :class="g.status">{{ statusLabel(g) }}</span>
                  <span v-if="g.exchangeDate && countdownLabel(g.exchangeDate)" class="countdown">
                    {{ countdownLabel(g.exchangeDate) }}
                  </span>
                </span>
              </span>
              <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
            </RouterLink>
          </li>
        </ul>

        <EmptyState
          v-if="!activeGroups.length && !invites.length"
          illustration="gift"
          title="Nessun gruppo"
          text="Crea un gruppo con amici o parenti: ognuno riceverà in sorte una persona a cui fare il regalo, e nessuno saprà chi ha pescato chi."
        />

        <RouterLink to="/santa/nuovo" class="btn btn-primary btn-block create" :class="{ disabled: !online }">
          <AppIcon name="plus" :size="20" :stroke-width="2.4" />
          Crea gruppo
        </RouterLink>
        <p v-if="!online" class="group-footer">Per creare un gruppo serve la connessione.</p>

        <!-- Archiviati -->
        <template v-if="archivedGroups.length">
          <h2 class="group-header">Archiviati</h2>
          <div class="group">
            <RouterLink v-for="g in archivedGroups" :key="g.id" :to="`/santa/${g.id}`" class="group-row archived-row">
              <span class="emoji small" aria-hidden="true">{{ g.emoji }}</span>
              <span class="row-label">{{ g.name }}</span>
              <span class="row-value">{{ g.exchangeDate ? formatDay(g.exchangeDate) : '' }}</span>
              <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
            </RouterLink>
          </div>
        </template>

        <p v-if="groupsLoading" class="loading small">Aggiornamento…</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.loading {
  padding: 48px 0;
  text-align: center;
  color: var(--color-text-2);
}

.loading.small {
  padding: 16px 0 0;
  font-size: var(--fs-small);
}

.group-header:first-child {
  margin-top: 8px;
}

/* ---------- Inviti ---------- */

.invite-row {
  align-items: flex-start;
  padding-top: 14px;
  padding-bottom: 14px;
}

.emoji {
  flex: none;
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: var(--color-accent-soft);
  font-size: 26px;
  line-height: 1;
}

.emoji.small {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  font-size: 18px;
}

.info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.sub {
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.invite-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

/* ---------- Card dei gruppi ---------- */

.cards {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
  color: var(--color-text);
  text-decoration: none;
  transition: transform 0.15s ease;
}

.card:active {
  transform: scale(0.98);
}

/* estrazione appena fatta, non ancora vista */
.card.fresh {
  box-shadow: var(--shadow-card), inset 0 0 0 2px var(--color-accent);
}

.card-emoji {
  flex: none;
  width: 56px;
  height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  background: var(--color-accent-soft);
  font-size: 32px;
  line-height: 1;
}

.card-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-top: 4px;
}

.status {
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  background: var(--color-fill);
  color: var(--color-text-2);
  font-size: 12px;
  font-weight: 600;
}

.status.drawn {
  background: color-mix(in srgb, var(--color-success) 16%, transparent);
  color: color-mix(in srgb, var(--color-success) 75%, var(--color-text));
}

.fresh .status.drawn {
  background: var(--color-accent-strong);
  color: var(--color-on-accent-strong);
}

.countdown {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-accent-strong);
}

.chevron {
  flex: none;
  color: var(--color-text-3);
}

.create {
  margin-top: 24px;
}

.archived-row .row-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.archived-row .row-value {
  font-size: var(--fs-small);
  white-space: nowrap;
}
</style>
