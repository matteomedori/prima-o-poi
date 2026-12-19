<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import WishPhoto from '@/components/WishPhoto.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import PullToRefresh from '@/components/PullToRefresh.vue'
import SantaReveal from '@/components/SantaReveal.vue'
import { useSanta } from '@/composables/useSanta'
import { useFriends } from '@/composables/useFriends'
import { useWishes } from '@/composables/useWishes'
import { useAuth } from '@/composables/useAuth'
import { useActionSheet } from '@/composables/useActionSheet'
import { useGoBack } from '@/composables/useGoBack'
import { formatPrice, formatDay, countdownLabel, toHref } from '@/utils/format'

// Dettaglio di un gruppo Secret Santa.
// Mostra SOLO il mio abbinamento: il server non manda mai quelli degli altri.
const props = defineProps({
  groupId: { type: String, required: true },
})

const router = useRouter()
const goBack = useGoBack()
const { ask, confirm } = useActionSheet()
const { userId } = useAuth()
const { friends } = useFriends()
const { wishes: myWishes } = useWishes()
const santa = useSanta()
const { online, avatarOf, isRevealed, markRevealed, NOTE_MAX } = santa

const state = santa.groupState(props.groupId)
const data = computed(() => state.data)
const group = computed(() => data.value?.group ?? null)
const members = computed(() => data.value?.members ?? [])
const assignment = computed(() => data.value?.assignment ?? null)
const isOrganizer = computed(() => !!group.value?.isOrganizer)
const isJoined = computed(() => group.value?.myStatus === 'joined')
const isInvited = computed(() => group.value?.myStatus === 'invited')
const status = computed(() => group.value?.status ?? 'open')
const joined = computed(() => members.value.filter((m) => m.status === 'joined'))
const canEdit = computed(() => isOrganizer.value && status.value !== 'archived')
const nameOf = (uid) => members.value.find((m) => m.userId === uid)?.displayName ?? 'Qualcuno'

const reload = () => santa.loadGroup(props.groupId)
onMounted(reload)

const busy = ref(false)
const actionError = ref('')
const actionMessage = ref('')

/** Esegue un'azione mostrando l'errore in italiano (e niente doppi tocchi). */
async function run(fn, message = '') {
  if (busy.value) return false
  busy.value = true
  actionError.value = ''
  actionMessage.value = ''
  try {
    await fn()
    actionMessage.value = message
    return true
  } catch (e) {
    actionError.value = e.message
    return false
  } finally {
    busy.value = false
  }
}

/* ---------- Informazioni ---------- */

const countdown = computed(() => (group.value?.exchangeDate ? countdownLabel(group.value.exchangeDate) : ''))

const STATUS_LABEL = { joined: 'Partecipa', invited: 'Invitato', declined: 'Ha rifiutato' }

/* ---------- Invito ricevuto ---------- */

async function answer(accept) {
  const ok = await run(() => santa.respond(props.groupId, accept))
  if (ok && !accept) router.replace('/santa')
}

/* ---------- Il mio abbinamento ---------- */

const revealed = computed(() => isRevealed(props.groupId))
const receiverAvatar = computed(() => (assignment.value ? avatarOf(assignment.value.userId) : null))
const GIFT_LABELS = { todo: 'Da comprare', bought: 'Comprato', given: 'Consegnato' }

async function setGiftStatus(giftStatus) {
  if (!assignment.value || assignment.value.giftStatus === giftStatus) return
  await run(() => santa.setGift(props.groupId, { giftStatus }))
}

const note = ref('')
watch(
  () => assignment.value?.giftNote,
  (v) => (note.value = v ?? ''),
  { immediate: true },
)
const noteSaved = ref(false)
async function saveNote() {
  if (!assignment.value || note.value.trim() === (assignment.value.giftNote ?? '')) return
  noteSaved.value = false
  if (await run(() => santa.setGift(props.groupId, { giftNote: note.value }))) noteSaved.value = true
}

const receiverFilter = computed(() => assignment.value?.wishlistFilter ?? null)

/* ---------- La mia lista per chi mi fa il regalo ---------- */

const filterSheet = ref(false)
// Categorie dei miei desideri visibili agli amici e ancora da comprare
const myCategories = computed(() => {
  const counts = new Map()
  for (const w of myWishes.value) {
    if (w.stato !== 'desiderato' || w.visibleToFriends === false || !w.categoria) continue
    counts.set(w.categoria, (counts.get(w.categoria) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'it')).map(([name, count]) => ({ name, count }))
})
const visibleCount = computed(
  () => myWishes.value.filter((w) => w.stato === 'desiderato' && w.visibleToFriends !== false).length,
)
const myFilter = computed(() => group.value?.myWishlistFilter ?? null)

async function chooseFilter(filter) {
  filterSheet.value = false
  if ((filter || null) === myFilter.value) return
  await run(() => santa.setWishlistFilter(props.groupId, filter), 'Lista aggiornata.')
}

/* ---------- Organizzatore: dopo l'estrazione, prima va annullata ---------- */

async function unlockIfDrawn(what) {
  if (status.value !== 'drawn') return true
  const ok = await confirm({
    title: 'Annullare l’estrazione?',
    message: `Per ${what} l’estrazione va annullata: dopo dovrai rifarla e tutti riceveranno un nuovo abbinamento.`,
    confirmLabel: 'Annulla estrazione',
  })
  return ok && (await run(() => santa.resetDraw(props.groupId)))
}

/* ---------- Invita amici ---------- */

const inviteSheet = ref(false)
const selected = reactive(new Set())
const invitable = computed(() => {
  const inGroup = new Map(members.value.map((m) => [m.userId, m.status]))
  return friends.value.filter((f) => inGroup.get(f.friendId) !== 'joined' && inGroup.get(f.friendId) !== 'invited')
})

async function openInvite() {
  if (!(await unlockIfDrawn('invitare altre persone'))) return
  selected.clear()
  inviteSheet.value = true
}

function toggle(id) {
  if (selected.has(id)) selected.delete(id)
  else selected.add(id)
}

async function sendInvites() {
  const ids = [...selected]
  if (!ids.length) return
  const ok = await run(
    () => santa.inviteFriends(props.groupId, ids),
    ids.length === 1 ? 'Invito inviato.' : `${ids.length} inviti inviati.`,
  )
  if (ok) inviteSheet.value = false
}

/* ---------- Invita con un link ---------- */

const link = ref(null)
const showLink = ref(false)

async function shareLink() {
  if (!(await unlockIfDrawn('far entrare altre persone'))) return
  actionError.value = ''
  actionMessage.value = ''
  if (!link.value) {
    const ok = await run(async () => {
      link.value = await santa.getInviteLink(props.groupId)
    })
    if (!ok) return
  }
  const text = `Partecipa al Secret Santa “${group.value.name}” su Prima o poi`
  if (navigator.share) {
    try {
      await navigator.share({ title: group.value.name, text, url: link.value.url })
      actionMessage.value = 'Link condiviso: chi lo apre entra nel gruppo.'
    } catch (e) {
      if (e?.name !== 'AbortError') showLink.value = true
    }
  } else {
    await copyLink()
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(link.value.url)
    actionMessage.value = 'Link copiato: incollalo in un messaggio.'
  } catch {
    showLink.value = true
    actionMessage.value = 'Tieni premuto il link per copiarlo.'
  }
}

/* ---------- Esclusioni ---------- */

const exclusionSheet = ref(false)
const pairs = ref([]) // copia modificabile
const pick = reactive({ a: '', b: '' })
const pairKey = ([a, b]) => [a, b].sort().join('|')
const candidates = computed(() => members.value.filter((m) => m.status !== 'declined'))

async function openExclusions() {
  if (!(await unlockIfDrawn('cambiare le esclusioni'))) return
  pairs.value = (data.value?.exclusions ?? []).map((p) => [...p])
  pick.a = ''
  pick.b = ''
  exclusionSheet.value = true
}

const canAddPair = computed(
  () => pick.a && pick.b && pick.a !== pick.b && !pairs.value.some((p) => pairKey(p) === pairKey([pick.a, pick.b])),
)

function addPair() {
  if (!canAddPair.value) return
  pairs.value = [...pairs.value, [pick.a, pick.b]]
  pick.a = ''
  pick.b = ''
}

function removePair(p) {
  pairs.value = pairs.value.filter((x) => pairKey(x) !== pairKey(p))
}

async function saveExclusions() {
  const ok = await run(() => santa.setExclusions(props.groupId, pairs.value), 'Esclusioni salvate.')
  if (ok) exclusionSheet.value = false
}

/* ---------- Estrazione ---------- */

async function startDraw() {
  const ok = await confirm({
    title: 'Avviare l’estrazione?',
    message: `Ognuno dei ${joined.value.length} partecipanti riceverà in sorte una persona a cui fare il regalo. Nessuno, nemmeno tu, potrà vedere gli abbinamenti degli altri.`,
    confirmLabel: 'Avvia estrazione',
    destructive: false,
  })
  if (ok) await run(() => santa.draw(props.groupId), 'Estrazione fatta! Ognuno vede solo il proprio abbinamento.')
}

async function redoDraw() {
  const ok = await confirm({
    title: 'Rifare l’estrazione?',
    message:
      'Tutti riceveranno un nuovo abbinamento: quello di adesso non varrà più, anche per chi ha già comprato il regalo. Avvisa i partecipanti.',
    confirmLabel: 'Rifai estrazione',
  })
  if (ok) await run(() => santa.draw(props.groupId), 'Nuova estrazione fatta: avvisa i partecipanti.')
}

/* ---------- Partecipanti ---------- */

async function onMember(m) {
  if (!canEdit.value || m.userId === userId.value) return
  const choice = await ask({
    title: m.displayName,
    message: STATUS_LABEL[m.status],
    actions: [{ label: 'Togli dal gruppo', value: 'remove', destructive: true }],
  })
  if (choice !== 'remove') return
  const ok = await confirm({
    title: `Togliere ${m.displayName} dal gruppo?`,
    message:
      status.value === 'drawn' && m.status === 'joined'
        ? 'L’estrazione è già fatta: verrà annullata e dovrai rifarla per tutti.'
        : 'Potrai invitarlo di nuovo.',
    confirmLabel: 'Togli dal gruppo',
  })
  if (ok) await run(() => santa.removeMember(props.groupId, m.userId))
}

/* ---------- Menu ---------- */

async function openMenu() {
  const actions = []
  if (canEdit.value) {
    actions.push({ label: 'Modifica gruppo', value: 'edit' })
    actions.push({ label: 'Archivia gruppo', value: 'archive' })
  }
  if (isOrganizer.value) actions.push({ label: 'Elimina gruppo', value: 'delete', destructive: true })
  else if (isJoined.value) actions.push({ label: 'Esci dal gruppo', value: 'leave', destructive: true })
  const choice = await ask({ title: group.value?.name ?? '', actions })
  if (choice === 'edit') router.push(`/santa/${props.groupId}/modifica`)
  else if (choice === 'archive') await archive()
  else if (choice === 'delete') await remove()
  else if (choice === 'leave') await leaveGroup()
}

async function archive() {
  const ok = await confirm({
    title: 'Archiviare il gruppo?',
    message: 'Resterà tra gli archiviati, in sola lettura. Chi fa il regalo non vedrà più la lista dei desideri.',
    confirmLabel: 'Archivia',
    destructive: false,
  })
  if (ok) await run(() => santa.archiveGroup(props.groupId))
}

async function remove() {
  const ok = await confirm({
    title: 'Eliminare il gruppo?',
    message: 'Spariranno partecipanti, esclusioni ed estrazione, per tutti. Non si può annullare.',
    confirmLabel: 'Elimina gruppo',
  })
  if (ok && (await run(() => santa.deleteGroup(props.groupId)))) router.replace('/santa')
}

async function leaveGroup() {
  const ok = await confirm({
    title: 'Uscire dal gruppo?',
    message:
      status.value === 'drawn'
        ? 'L’estrazione è già fatta: uscendo verrà annullata e l’organizzatore dovrà rifarla per tutti.'
        : 'Potrai rientrare solo con un nuovo invito.',
    confirmLabel: 'Esci dal gruppo',
  })
  if (ok && (await run(() => santa.leave(props.groupId)))) router.replace('/santa')
}
</script>

<template>
  <div class="view santa-group">
    <PullToRefresh :refresh="reload" />

    <PageHeader :title="group?.name || 'Secret Santa'">
      <template #left>
        <button type="button" class="bar-btn back" @click="goBack('/santa')">
          <AppIcon name="back" :size="24" :stroke-width="2.4" />
          Santa
        </button>
      </template>
      <template #right>
        <button
          v-if="group && (isOrganizer || isJoined)"
          type="button"
          class="icon-btn"
          aria-label="Altre azioni"
          :disabled="!online"
          @click="openMenu"
        >
          <AppIcon name="more" :size="22" :stroke-width="3" />
        </button>
      </template>
      <template v-if="group" #subtitle>
        {{ group.isOrganizer ? 'Organizzi tu' : `Organizza ${group.organizerName || 'qualcuno'}` }}
        · {{ joined.length }} {{ joined.length === 1 ? 'partecipante' : 'partecipanti' }}
      </template>
    </PageHeader>

    <div class="content">
      <p v-if="state.stale && !online" class="notice-bar" role="status">
        <span class="dot" aria-hidden="true" />
        Offline, dati non aggiornati
      </p>
      <p v-else-if="state.error" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ state.error }}
      </p>
      <p v-if="actionError" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ actionError }}
      </p>
      <p v-else-if="actionMessage" class="notice-bar success" role="status">
        <span class="dot" aria-hidden="true" />
        {{ actionMessage }}
      </p>

      <EmptyState
        v-if="state.missing"
        illustration="gift"
        title="Non sei in questo gruppo"
        text="Forse ne sei uscito, o il gruppo è stato eliminato."
      >
        <RouterLink to="/santa" class="btn btn-tinted btn-small">Torna ai gruppi</RouterLink>
      </EmptyState>

      <p v-else-if="!group" class="loading">
        {{ online ? 'Caricamento…' : 'Sei offline: il gruppo sarà visibile quando torni online.' }}
      </p>

      <template v-else>
        <!-- Informazioni -->
        <section class="info-card">
          <span class="big-emoji" aria-hidden="true">{{ group.emoji }}</span>
          <div class="facts">
            <p v-if="group.exchangeDate" class="fact">
              <AppIcon name="calendar" :size="18" />
              <span>{{ formatDay(group.exchangeDate, { weekday: true }) }}</span>
            </p>
            <p v-if="countdown" class="countdown">{{ countdown }}</p>
            <p v-if="group.budget != null" class="fact">
              <AppIcon name="gift" :size="18" />
              <span>Budget {{ formatPrice(group.budget) }}</span>
            </p>
            <p v-if="group.location" class="fact">
              <AppIcon name="pin" :size="18" />
              <span>{{ group.location }}</span>
            </p>
          </div>
          <p v-if="group.notes" class="notes">{{ group.notes }}</p>
          <p v-if="status === 'archived'" class="chip-status">Archiviato</p>
        </section>

        <!-- Invito da accettare -->
        <section v-if="isInvited" class="invite-box">
          <p>
            <strong>{{ group.organizerName || 'L’organizzatore' }}</strong> ti ha invitato a questo Secret Santa.
          </p>
          <p v-if="status === 'drawn'" class="sub">
            L’estrazione è già fatta: chiedi di rifarla per poter entrare.
          </p>
          <div class="row-actions">
            <button
              type="button"
              class="btn btn-primary btn-small"
              :disabled="busy || !online || status !== 'open'"
              @click="answer(true)"
            >
              Partecipo
            </button>
            <button type="button" class="btn btn-small" :disabled="busy || !online" @click="answer(false)">Rifiuta</button>
          </div>
        </section>

        <!-- Il mio abbinamento -->
        <template v-if="assignment && status !== 'open'">
          <SantaReveal
            class="reveal"
            :name="assignment.displayName"
            :username="assignment.username"
            :avatar="receiverAvatar"
            :revealed="revealed"
            @revealed="markRevealed(groupId)"
          />

          <template v-if="revealed">
            <h2 class="group-header">Il mio regalo</h2>
            <div class="segmented gift-status" role="radiogroup" aria-label="Stato del regalo">
              <button
                v-for="(label, key) in GIFT_LABELS"
                :key="key"
                type="button"
                role="radio"
                :aria-checked="assignment.giftStatus === key"
                :class="{ active: assignment.giftStatus === key }"
                :disabled="busy || !online || status === 'archived'"
                @click="setGiftStatus(key)"
              >
                {{ label }}
              </button>
            </div>
            <div class="group note-group">
              <textarea
                v-model="note"
                class="note"
                rows="2"
                :maxlength="NOTE_MAX"
                placeholder="Idee, dove comprarlo, quanto ho speso…"
                aria-label="Nota privata sul regalo"
                :disabled="!online || status === 'archived'"
                @blur="saveNote"
              />
            </div>
            <p class="group-footer">{{ noteSaved ? 'Nota salvata. ' : '' }}Solo tu vedi stato e nota.</p>

            <!-- La sua lista (sola lettura) -->
            <template v-if="status === 'drawn'">
              <h2 class="group-header">
                La lista di {{ assignment.displayName }}
                <template v-if="receiverFilter"> · {{ receiverFilter }}</template>
              </h2>
              <div v-if="state.wishes.length" class="group">
                <div v-for="w in state.wishes" :key="w.id" class="group-row wish-row">
                  <WishPhoto :blob="w.foto" :name="w.nome" :category="w.categoria" class="thumb" />
                  <span class="wish-info">
                    <span class="wish-name">{{ w.nome }}</span>
                    <span class="wish-sub">
                      {{ w.prezzo != null ? formatPrice(w.prezzo) : 'Prezzo non indicato' }}
                      <template v-if="w.categoria"> · {{ w.categoria }}</template>
                    </span>
                    <span v-if="w.note" class="wish-note">{{ w.note }}</span>
                  </span>
                  <a
                    v-if="toHref(w.link)"
                    :href="toHref(w.link)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="btn btn-tinted btn-small open-link"
                  >
                    Apri link
                  </a>
                </div>
              </div>
              <p v-else-if="!state.wishesLoaded" class="loading small">
                {{ online ? 'Caricamento…' : 'Sei offline: la lista sarà visibile quando torni online.' }}
              </p>
              <p v-else class="empty-list">
                {{ assignment.displayName }} non ha ancora desideri in questa lista. Puoi sempre chiedere a chi lo
                conosce bene… senza farti scoprire!
              </p>
            </template>
          </template>
        </template>

        <p v-else-if="isJoined && status === 'open'" class="waiting">
          <span aria-hidden="true">⏳</span>
          {{ isOrganizer ? 'Quando ci sono tutti, avvia l’estrazione.' : `Aspettiamo l’estrazione di ${group.organizerName || 'chi organizza'}.` }}
        </p>

        <!-- Organizzatore -->
        <template v-if="canEdit">
          <h2 class="group-header">Organizza</h2>
          <div class="group">
            <button type="button" class="group-row with-icon" :disabled="busy || !online" @click="openInvite">
              <span class="row-icon"><AppIcon name="userPlus" :size="18" /></span>
              <span class="row-label">Invita amici</span>
              <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
            </button>
            <button type="button" class="group-row with-icon" :disabled="busy || !online" @click="shareLink">
              <span class="row-icon"><AppIcon name="share" :size="18" /></span>
              <span class="row-label">Invita con un link</span>
            </button>
            <div v-if="showLink && link" class="group-row link-row">
              <span class="link-text">{{ link.url }}</span>
              <button type="button" class="bar-btn strong" @click="copyLink">Copia</button>
            </div>
            <button type="button" class="group-row with-icon" :disabled="busy || !online" @click="openExclusions">
              <span class="row-icon"><AppIcon name="ban" :size="18" /></span>
              <span class="row-label">Esclusioni</span>
              <span class="row-value">{{ data.exclusions.length || 'Nessuna' }}</span>
              <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
            </button>
          </div>
          <p class="group-footer">
            Il link vale 14 giorni per chiunque, anche chi non è tuo amico, fino all’estrazione.
          </p>

          <button
            v-if="status === 'open'"
            type="button"
            class="btn btn-primary btn-block draw-btn"
            :disabled="busy || !online || joined.length < 3"
            @click="startDraw"
          >
            <AppIcon name="shuffle" :size="20" />
            {{ busy ? 'Un momento…' : 'Avvia estrazione' }}
          </button>
          <p v-if="status === 'open' && joined.length < 3" class="group-footer">
            Servono almeno 3 partecipanti (ora {{ joined.length }}).
          </p>
          <button
            v-if="status === 'drawn'"
            type="button"
            class="btn btn-block redo-btn"
            :disabled="busy || !online"
            @click="redoDraw"
          >
            <AppIcon name="shuffle" :size="20" />
            Rifai estrazione
          </button>
        </template>

        <!-- Partecipanti -->
        <h2 class="group-header">Partecipanti</h2>
        <div class="group">
          <component
            :is="canEdit && m.userId !== userId ? 'button' : 'div'"
            v-for="m in members"
            :key="m.userId"
            :type="canEdit && m.userId !== userId ? 'button' : undefined"
            class="group-row member-row"
            :class="m.status"
            @click="onMember(m)"
          >
            <UserAvatar :name="m.displayName" :blob="avatarOf(m.userId)" :size="36" />
            <span class="member-info">
              <span class="member-name">
                {{ m.displayName }}<template v-if="m.userId === userId"> (tu)</template>
              </span>
              <span class="member-sub">
                @{{ m.username }}<template v-if="m.isOrganizer"> · organizza</template>
              </span>
            </span>
            <span class="member-status" :class="m.status">{{ STATUS_LABEL[m.status] }}</span>
          </component>
        </div>

        <!-- La mia lista -->
        <template v-if="isJoined && status !== 'archived'">
          <h2 class="group-header">La mia lista</h2>
          <div class="group">
            <button type="button" class="group-row" :disabled="busy || !online" @click="filterSheet = true">
              <span class="row-label">Cosa vede chi mi fa il regalo</span>
              <span class="row-value">{{ myFilter || 'Tutti i desideri' }}</span>
              <AppIcon name="chevron" :size="18" :stroke-width="2.2" class="chevron" />
            </button>
          </div>
          <p class="group-footer">Vede solo i desideri visibili agli amici e non ancora comprati.</p>
        </template>

        <div v-if="isJoined && !isOrganizer" class="group leave">
          <button type="button" class="group-row danger" :disabled="busy || !online" @click="leaveGroup">
            <span class="row-label">Esci dal gruppo</span>
          </button>
        </div>
      </template>
    </div>

    <!-- Foglio: invita amici -->
    <BottomSheet :open="inviteSheet" title="Invita amici" @close="inviteSheet = false">
      <p v-if="!invitable.length" class="sheet-empty">
        Tutti i tuoi amici sono già nel gruppo. Per gli altri usa “Invita con un link”.
      </p>
      <div v-else class="group">
        <label v-for="f in invitable" :key="f.friendId" class="group-row pick-row">
          <UserAvatar :name="f.displayName" :blob="avatarOf(f.friendId)" :size="32" />
          <span class="row-label">{{ f.displayName }}</span>
          <input
            type="checkbox"
            class="check"
            :checked="selected.has(f.friendId)"
            :aria-label="`Invita ${f.displayName}`"
            @change="toggle(f.friendId)"
          />
        </label>
      </div>
      <button
        v-if="invitable.length"
        type="button"
        class="btn btn-primary btn-block sheet-btn"
        :disabled="!selected.size || busy"
        @click="sendInvites"
      >
        {{ selected.size ? `Invita (${selected.size})` : 'Scegli chi invitare' }}
      </button>
    </BottomSheet>

    <!-- Foglio: esclusioni -->
    <BottomSheet :open="exclusionSheet" title="Esclusioni" @close="exclusionSheet = false">
      <p class="sheet-text">Coppie che non possono pescarsi a vicenda (es. chi vive insieme).</p>
      <div v-if="pairs.length" class="group">
        <div v-for="p in pairs" :key="pairKey(p)" class="group-row">
          <span class="row-label">{{ nameOf(p[0]) }} <span aria-hidden="true">↔</span> {{ nameOf(p[1]) }}</span>
          <button
            type="button"
            class="bar-btn remove-pair"
            :aria-label="`Togli ${nameOf(p[0])} e ${nameOf(p[1])}`"
            @click="removePair(p)"
          >
            Togli
          </button>
        </div>
      </div>
      <div class="pair-picker">
        <select v-model="pick.a" aria-label="Prima persona">
          <option value="">Persona…</option>
          <option v-for="m in candidates" :key="m.userId" :value="m.userId">{{ m.displayName }}</option>
        </select>
        <span aria-hidden="true">↔</span>
        <select v-model="pick.b" aria-label="Seconda persona">
          <option value="">Persona…</option>
          <option v-for="m in candidates" :key="m.userId" :value="m.userId" :disabled="m.userId === pick.a">
            {{ m.displayName }}
          </option>
        </select>
        <button type="button" class="btn btn-tinted btn-small" :disabled="!canAddPair" @click="addPair">Aggiungi</button>
      </div>
      <button type="button" class="btn btn-primary btn-block sheet-btn" :disabled="busy" @click="saveExclusions">
        Salva esclusioni
      </button>
    </BottomSheet>

    <!-- Foglio: quale lista mostro -->
    <BottomSheet :open="filterSheet" title="La mia lista" @close="filterSheet = false">
      <p class="sheet-text">Scegli quali desideri può vedere chi ti fa il regalo in questo gruppo.</p>
      <div class="group" role="radiogroup" aria-label="Lista da mostrare">
        <button
          type="button"
          role="radio"
          class="group-row"
          :aria-checked="!myFilter"
          @click="chooseFilter(null)"
        >
          <span class="row-label">Tutti i desideri</span>
          <span class="row-value">{{ visibleCount }}</span>
          <AppIcon v-if="!myFilter" name="check" :size="18" :stroke-width="2.6" class="checkmark" />
        </button>
        <button
          v-for="c in myCategories"
          :key="c.name"
          type="button"
          role="radio"
          class="group-row"
          :aria-checked="myFilter === c.name"
          @click="chooseFilter(c.name)"
        >
          <span class="row-label">{{ c.name }}</span>
          <span class="row-value">{{ c.count }}</span>
          <AppIcon v-if="myFilter === c.name" name="check" :size="18" :stroke-width="2.6" class="checkmark" />
        </button>
      </div>
      <p v-if="!myCategories.length" class="sheet-text">
        Per mostrare una sola categoria, assegnala ai tuoi desideri dalla Lista.
      </p>
    </BottomSheet>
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
  padding: 16px 0;
  font-size: var(--fs-small);
}

.notice-bar.success {
  color: color-mix(in srgb, var(--color-success) 70%, var(--color-text));
}

.notice-bar.success .dot {
  background: var(--color-success);
}

/* ---------- Informazioni ---------- */

.info-card {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 12px 16px;
  align-items: center;
  padding: 16px;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.big-emoji {
  width: 72px;
  height: 72px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 20px;
  background: var(--color-accent-soft);
  font-size: 42px;
  line-height: 1;
}

.facts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.fact {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text);
  font-size: 15px;
  overflow-wrap: anywhere;
}

.fact svg {
  flex: none;
  color: var(--color-text-2);
}

.countdown {
  font-size: 15px;
  font-weight: 700;
  color: var(--color-accent-strong);
}

.notes {
  grid-column: 1 / -1;
  color: var(--color-text-2);
  font-size: 15px;
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.chip-status {
  grid-column: 1 / -1;
  justify-self: start;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  background: var(--color-fill);
  color: var(--color-text-2);
  font-size: 12px;
  font-weight: 600;
}

/* ---------- Invito ---------- */

.invite-box {
  margin-top: 16px;
  padding: 16px;
  border-radius: var(--radius-card);
  background: var(--color-accent-soft);
}

.invite-box .sub {
  margin-top: 4px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.row-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

/* ---------- Abbinamento ---------- */

.reveal {
  margin-top: 16px;
}

.gift-status {
  margin-bottom: 12px;
}

.note {
  display: block;
  width: 100%;
  min-height: 64px;
  padding: 12px 16px;
  border: 0;
  background: none;
  color: var(--color-text);
  font-size: var(--fs-body);
  resize: vertical;
  outline: none;
}

.waiting {
  margin-top: 16px;
  padding: 14px 16px;
  border-radius: var(--radius-control);
  background: var(--color-fill);
  color: var(--color-text-2);
  font-size: 15px;
}

.wish-row {
  align-items: flex-start;
  padding-top: 12px;
  padding-bottom: 12px;
}

.group-row.wish-row + .group-row.wish-row::before {
  left: 80px;
}

.thumb {
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: 10px;
  overflow: hidden;
}

.wish-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wish-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.wish-sub,
.wish-note {
  font-size: var(--fs-small);
  color: var(--color-text-2);
  overflow-wrap: anywhere;
}

.open-link {
  flex: none;
  align-self: center;
  min-height: 36px;
  padding: 0 12px;
  font-size: 14px;
}

.empty-list {
  padding: 16px;
  border-radius: var(--radius-control);
  background: var(--color-fill);
  color: var(--color-text-2);
  font-size: 15px;
}

/* ---------- Organizzatore ---------- */

.chevron {
  flex: none;
  color: var(--color-text-3);
}

.link-row {
  font-size: var(--fs-small);
}

.link-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: all;
  -webkit-user-select: all;
  color: var(--color-text-2);
}

.draw-btn,
.redo-btn {
  margin-top: 20px;
}

.redo-btn {
  color: var(--color-danger);
}

/* ---------- Partecipanti ---------- */

.member-row {
  min-height: 56px;
}

.group-row.member-row + .group-row.member-row::before {
  left: 64px;
}

.member-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.member-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-sub {
  font-size: var(--fs-small);
  color: var(--color-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-status {
  flex: none;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  font-size: 12px;
  font-weight: 600;
  background: var(--color-fill);
  color: var(--color-text-2);
}

.member-status.joined {
  background: color-mix(in srgb, var(--color-success) 16%, transparent);
  color: color-mix(in srgb, var(--color-success) 75%, var(--color-text));
}

.member-row.declined .member-name {
  opacity: 0.55;
}

.leave {
  margin-top: 32px;
}

/* ---------- Fogli ---------- */

.sheet-text,
.sheet-empty {
  margin: 0 4px 12px;
  color: var(--color-text-2);
  font-size: 15px;
}

.sheet-btn {
  margin-top: 16px;
}

.pick-row .check {
  width: 22px;
  height: 22px;
  accent-color: var(--color-accent-strong);
}

.pair-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.pair-picker select {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-control);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 15px;
  box-shadow: inset 0 0 0 0.5px var(--color-separator);
}

.remove-pair {
  color: var(--color-danger);
}

.checkmark {
  flex: none;
  color: var(--color-accent);
}
</style>
