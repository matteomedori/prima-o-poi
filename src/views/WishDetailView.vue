<script setup>
import { ref, computed } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import WishPhoto from '@/components/WishPhoto.vue'
import PriorityDot from '@/components/PriorityDot.vue'
import Celebration from '@/components/Celebration.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { useFriends } from '@/composables/useFriends'
import { useGoBack } from '@/composables/useGoBack'
import { useActionSheet } from '@/composables/useActionSheet'
import { useScroll } from '@/composables/useScroll'
import { formatPrice, formatDate, toHref, hostname } from '@/utils/format'

const props = defineProps({
  id: { type: String, required: true },
  // Desiderio di un amico: sola lettura
  friendId: { type: String, default: null },
})

const { loaded: ownLoaded, getWish, deleteWish, markBought, restoreWish } = useWishes()
const { friendList, loadFriendWishes } = useFriends()

const readonly = !!props.friendId
const friendWishes = readonly ? friendList(props.friendId) : null
// Aperto direttamente (es. da un link): la lista dell'amico va caricata
if (readonly && !friendWishes.loaded) loadFriendWishes(props.friendId)
const loaded = computed(() => (readonly ? friendWishes.loaded && !friendWishes.loading : ownLoaded.value))
const goBack = useGoBack()
const { confirm } = useActionSheet()
const { y } = useScroll()

const wish = computed(() =>
  readonly ? (friendWishes.wishes.find((w) => w.id === props.id) ?? null) : getWish(props.id),
)
const bought = computed(() => wish.value?.stato === STATES.BOUGHT)
const listPath = computed(() =>
  readonly ? `/amici/${props.friendId}` : bought.value ? '/storico' : '/',
)
const href = computed(() => toHref(wish.value?.link))

// La barra in alto diventa piena quando la foto hero è quasi uscita dallo schermo
const heroHeight = Math.min(window.innerWidth * 1.25, window.innerHeight * 0.6)
const barSolid = computed(() => y.value > heroHeight - 72)

/* ---------- Azioni ---------- */

const celebrating = ref(false)
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function onMarkBought() {
  if (celebrating.value) return
  celebrating.value = true
  await Promise.all([markBought(props.id), wait(reducedMotion ? 700 : 1300)])
  goBack('/')
}

async function onRestore() {
  await restoreWish(props.id)
  goBack('/storico')
}

async function onDelete() {
  const back = listPath.value
  const ok = await confirm({
    title: `Eliminare “${wish.value.nome}”?`,
    message: 'Il desiderio e la sua foto verranno cancellati. L’operazione non si può annullare.',
    confirmLabel: 'Elimina desiderio',
  })
  if (!ok) return
  await deleteWish(props.id)
  goBack(back)
}
</script>

<template>
  <div class="view detail">
    <!-- Barra sovrapposta: pulsanti tondi sfocati sopra la foto -->
    <header class="overlay-bar" :class="{ solid: barSolid }">
      <button type="button" class="round-btn" aria-label="Indietro" @click="goBack(listPath)">
        <AppIcon name="back" :size="22" :stroke-width="2.4" />
      </button>
      <span class="bar-title">{{ wish?.nome }}</span>
      <RouterLink
        v-if="wish && !readonly"
        :to="`/desiderio/${id}/modifica`"
        class="round-btn"
        aria-label="Modifica"
      >
        <AppIcon name="pencil" :size="19" :stroke-width="2" />
      </RouterLink>
      <span v-else />
    </header>

    <template v-if="wish">
      <WishPhoto
        :blob="wish.foto"
        :name="wish.nome"
        :category="wish.categoria"
        class="hero"
        :style="{ height: `${heroHeight}px` }"
      />

      <div class="sheet">
        <div class="content">
          <div class="title-block">
            <p v-if="wish.categoria" class="category">{{ wish.categoria }}</p>
            <h1>{{ wish.nome }}</h1>
            <p v-if="wish.prezzo != null" class="price">{{ formatPrice(wish.prezzo) }}</p>
            <p v-else class="price muted">Prezzo non indicato</p>
            <div class="meta">
              <PriorityDot :level="wish.priorita" />
              <span class="sep" aria-hidden="true">·</span>
              <span v-if="bought">Comprato il {{ formatDate(wish.dataAcquisto) }}</span>
              <span v-else>Aggiunto il {{ formatDate(wish.dataAggiunta) }}</span>
            </div>
          </div>

          <!-- Azione principale -->
          <a
            v-if="href"
            :href="href"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-primary btn-block primary-action"
          >
            Apri link
            <span class="host">{{ hostname(href) }}</span>
            <AppIcon name="external" :size="18" />
          </a>
          <button
            v-else-if="!bought && !readonly"
            type="button"
            class="btn btn-primary btn-block primary-action"
            @click="onMarkBought"
          >
            <AppIcon name="check" :size="20" :stroke-width="2.5" />
            Segna come comprato
          </button>

          <template v-if="wish.note || (wish.link && !href)">
            <h2 class="group-header">Note</h2>
            <div class="group notes">
              <p v-if="wish.note">{{ wish.note }}</p>
              <p v-if="wish.link && !href" class="raw-link">{{ wish.link }}</p>
            </div>
          </template>

          <!-- Azioni secondarie (solo sui propri desideri) -->
          <div v-if="!readonly" class="group actions">
            <button
              v-if="!bought && href"
              type="button"
              class="group-row with-icon"
              @click="onMarkBought"
            >
              <span class="row-icon"><AppIcon name="check" :size="18" :stroke-width="2.4" /></span>
              <span class="row-label">Segna come comprato</span>
            </button>
            <button v-if="bought" type="button" class="group-row with-icon" @click="onRestore">
              <span class="row-icon"><AppIcon name="restore" :size="18" /></span>
              <span class="row-label">Rimetti nella lista</span>
            </button>
            <RouterLink :to="`/desiderio/${id}/modifica`" class="group-row with-icon">
              <span class="row-icon"><AppIcon name="pencil" :size="17" /></span>
              <span class="row-label">Modifica</span>
            </RouterLink>
            <button type="button" class="group-row with-icon danger" @click="onDelete">
              <span class="row-icon"><AppIcon name="trash" :size="18" /></span>
              <span class="row-label">Elimina</span>
            </button>
          </div>
        </div>
      </div>
    </template>

    <div v-else-if="loaded" class="not-found">
      <h1>Desiderio non trovato</h1>
      <p v-if="readonly" class="not-found-text">Forse è stato comprato, eliminato o reso privato.</p>
      <RouterLink :to="listPath" class="btn btn-tinted btn-small">Torna alla lista</RouterLink>
    </div>

    <Celebration v-if="celebrating" />
  </div>
</template>

<style scoped>
/* ---------- Barra sovrapposta ---------- */

.overlay-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 40;
  display: grid;
  grid-template-columns: 44px 1fr 44px;
  align-items: center;
  gap: 8px;
  height: calc(var(--header-h) + var(--safe-top) + 12px);
  padding: calc(var(--safe-top) + 6px) calc(12px + var(--safe-right)) 6px calc(12px + var(--safe-left));
  transition: background-color 0.25s ease, box-shadow 0.25s ease;
}

.overlay-bar.solid {
  background: var(--color-bar);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  box-shadow: inset 0 -0.5px 0 var(--color-separator);
}

.round-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.32);
  -webkit-backdrop-filter: saturate(160%) blur(16px);
  backdrop-filter: saturate(160%) blur(16px);
  color: #fff;
  cursor: pointer;
  transition: background-color 0.25s ease, color 0.25s ease, transform 0.15s ease;
}

.round-btn:active {
  transform: scale(0.92);
}

.solid .round-btn {
  background: var(--color-fill);
  color: var(--color-text);
}

.bar-title {
  font-size: 17px;
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  transition: opacity 0.2s ease;
}

.solid .bar-title {
  opacity: 1;
}

/* ---------- Hero e contenuto ---------- */

.hero {
  width: 100%;
}

/* Il contenuto sale leggermente sopra la foto, con angoli arrotondati */
.sheet {
  position: relative;
  margin-top: calc(-1 * var(--radius-card));
  padding-top: 24px;
  border-radius: var(--radius-card) var(--radius-card) 0 0;
  background: var(--color-bg);
}

.title-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 24px;
}

.category {
  font-size: var(--fs-small);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--color-accent);
}

h1 {
  font-size: 28px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

.price {
  margin-top: 4px;
  font-size: var(--fs-large);
  font-weight: 700;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}

.price.muted {
  font-size: var(--fs-title);
  font-weight: 500;
  color: var(--color-text-3);
}

.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.primary-action {
  min-height: 56px;
  font-size: 17px;
}

.host {
  font-weight: 400;
  opacity: 0.85;
  max-width: 40vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notes {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
}

.notes p {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.raw-link {
  color: var(--color-text-2);
  font-size: var(--fs-small);
}

.actions {
  margin-top: 24px;
}

.not-found {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  padding: calc(var(--safe-top) + 120px) 24px 48px;
  text-align: center;
}

.not-found h1 {
  font-size: var(--fs-title);
}

.not-found-text {
  color: var(--color-text-2);
}
</style>
