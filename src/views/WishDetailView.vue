<script setup>
import { ref, computed, watch } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import WishPhoto from '@/components/WishPhoto.vue'
import PriorityDot from '@/components/PriorityDot.vue'
import Celebration from '@/components/Celebration.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { useFriends } from '@/composables/useFriends'
import { useReservations } from '@/composables/useReservations'
import { useGoBack } from '@/composables/useGoBack'
import { useActionSheet } from '@/composables/useActionSheet'
import { useScroll } from '@/composables/useScroll'
import { useToast } from '@/composables/useToast'
import { formatPrice, formatDate, toHref, hostname } from '@/utils/format'

const props = defineProps({
  id: { type: String, required: true },
  // Desiderio di un amico: sola lettura (con la prenotazione "Lo prendo io")
  friendId: { type: String, default: null },
})

const { loaded: ownLoaded, getWish, deleteWish, markBought, restoreWish } = useWishes()
const { friendList, loadFriendWishes, friendById, avatarOf, online } = useFriends()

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

/* ---------- Regalo: "Lo prendo io" (solo sui desideri degli amici) ---------- */
// Sui MIEI desideri non si carica né si mostra nulla delle prenotazioni.

const gifts = readonly ? useReservations() : null
const { showToast } = useToast()
if (readonly) {
  gifts.loadForFriend(props.friendId)
  gifts.loadMine()
}

const giftsOn = computed(() => readonly && gifts.supported.value !== false)
const friendName = computed(() => friendById(props.friendId)?.displayName || 'il tuo amico')
const gift = computed(() => (readonly ? gifts.reservationState(props.friendId, props.id) : { kind: 'free' }))
const giftPurchased = computed(() => gift.value.status === 'purchased')
// Chi ha prenotato, se è anche mio amico (altrimenti "un altro amico")
const reserver = computed(() => (gift.value.kind === 'other' && gift.value.reservedBy ? friendById(gift.value.reservedBy) : null))

const giftBusy = ref(false)
const giftError = ref('')

async function giftAction(fn) {
  if (giftBusy.value) return
  giftBusy.value = true
  giftError.value = ''
  try {
    await fn()
  } catch (e) {
    giftError.value = e.message
  } finally {
    giftBusy.value = false
  }
}

async function onReserve() {
  const name = friendName.value
  const ok = await confirm({
    title: 'Lo prendi tu?',
    message: `Gli altri amici di ${name} vedranno che è prenotato. ${name} non lo saprà.`,
    confirmLabel: 'Lo prendo io 🎁',
    destructive: false,
  })
  if (!ok) return
  await giftAction(async () => {
    await gifts.reserve(props.friendId, props.id)
    showToast('Prenotato! Lo trovi in “I miei regali”.')
  })
}

const onTogglePurchased = () => giftAction(() => gifts.setPurchased(props.id, !giftPurchased.value))

async function onCancelReservation() {
  const ok = await confirm({
    title: 'Annullare la prenotazione?',
    message: `Il desiderio torna libero: gli altri amici di ${friendName.value} potranno prenderlo.`,
    confirmLabel: 'Annulla prenotazione',
  })
  if (ok) await giftAction(() => gifts.cancel(props.id))
}

// Nota privata: si salva quando si esce dal campo
const noteDraft = ref('')
const noteSaved = ref(false)
watch(
  () => gift.value.reservation?.note,
  (note) => {
    noteDraft.value = note ?? ''
  },
  { immediate: true },
)

async function onSaveNote() {
  const current = gift.value.reservation?.note ?? ''
  if (noteDraft.value.trim() === current.trim()) return
  noteSaved.value = false
  await giftAction(async () => {
    noteDraft.value = await gifts.saveNote(props.id, noteDraft.value)
    noteSaved.value = true
  })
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

          <!-- Regalo per un amico: lui non lo vede mai -->
          <section v-if="giftsOn" class="gift" :class="{ 'after-primary': href }" aria-label="Regalo">
            <template v-if="gift.kind === 'free'">
              <button
                type="button"
                class="btn btn-tinted btn-block gift-btn"
                :disabled="giftBusy || !online"
                @click="onReserve"
              >
                Lo prendo io 🎁
              </button>
              <p class="gift-hint">
                {{
                  online
                    ? `${friendName} non saprà che l’hai prenotato.`
                    : 'Sei offline: potrai prenotarlo quando torni online.'
                }}
              </p>
            </template>

            <template v-else-if="gift.kind === 'mine'">
              <p class="gift-badge mine">
                <span aria-hidden="true">🎁</span>
                Lo prendi tu
                <span v-if="giftPurchased" class="gift-state">· comprato</span>
              </p>
              <div class="group gift-actions">
                <button
                  type="button"
                  class="group-row with-icon"
                  :disabled="giftBusy || !online"
                  @click="onTogglePurchased"
                >
                  <span class="row-icon">
                    <AppIcon :name="giftPurchased ? 'restore' : 'check'" :size="18" :stroke-width="2.2" />
                  </span>
                  <span class="row-label">{{ giftPurchased ? 'Non ancora comprato' : 'Segna come comprato' }}</span>
                </button>
                <button
                  type="button"
                  class="group-row with-icon danger"
                  :disabled="giftBusy || !online"
                  @click="onCancelReservation"
                >
                  <span class="row-icon"><AppIcon name="close" :size="16" :stroke-width="2.4" /></span>
                  <span class="row-label">Annulla prenotazione</span>
                </button>
              </div>

              <template v-if="gift.reservation">
                <h2 class="group-header">Nota privata</h2>
                <div class="group">
                  <textarea
                    v-model="noteDraft"
                    class="gift-note"
                    rows="3"
                    :maxlength="gifts.NOTE_MAX"
                    placeholder="Dove comprarlo, la taglia, un’idea per il biglietto…"
                    aria-label="Nota privata"
                    :disabled="!online"
                    @input="noteSaved = false"
                    @blur="onSaveNote"
                  />
                </div>
                <p class="group-footer">
                  Solo tu vedi questa nota.<template v-if="noteSaved"> Salvata.</template>
                </p>
              </template>
              <p v-if="!online" class="gift-hint">Sei offline: le modifiche saranno possibili quando torni online.</p>
            </template>

            <p v-else class="gift-badge other">
              <UserAvatar
                v-if="reserver"
                :name="reserver.displayName"
                :blob="avatarOf(reserver.friendId)"
                :size="24"
              />
              <span v-else aria-hidden="true">🎁</span>
              Già prenotato da {{ reserver ? reserver.displayName : 'un altro amico' }}
            </p>

            <p v-if="giftError" class="error-text gift-error" role="alert">{{ giftError }}</p>
          </section>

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

/* ---------- Regalo ("Lo prendo io") ---------- */

.gift.after-primary {
  margin-top: 12px;
}

.gift-btn {
  min-height: 52px;
  font-size: 17px;
}

.gift-hint {
  margin: 8px 16px 0;
  font-size: var(--fs-small);
  color: var(--color-text-2);
  text-align: center;
}

.gift-badge {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 48px;
  padding: 8px 16px;
  border-radius: var(--radius-control);
  font-weight: 600;
  text-align: center;
}

.gift-badge.mine {
  background: var(--color-accent-soft);
  color: var(--color-accent-strong);
}

.gift-badge.other {
  background: var(--color-fill);
  color: var(--color-text-2);
}

.gift-state {
  font-weight: 500;
}

.gift-actions {
  margin-top: 12px;
}

.gift-actions .group-row:disabled {
  opacity: 0.5;
}

.gift-note {
  display: block;
  width: 100%;
  padding: 12px 16px;
  border: 0;
  background: none;
  color: var(--color-text);
  font: inherit;
  font-size: var(--fs-body);
  resize: vertical;
  outline: none;
}

.gift-error {
  margin: 8px 16px 0;
  text-align: center;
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
