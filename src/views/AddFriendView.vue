<script setup>
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import SearchField from '@/components/SearchField.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import { useFriends } from '@/composables/useFriends'
import { useAuth } from '@/composables/useAuth'
import { useGoBack } from '@/composables/useGoBack'

const { search, sendRequest, accept, getInviteLink, markInviteShared, avatarOf } = useFriends()
// Nella ricerca la foto si vede solo per amici e richieste in corso (come sul server): gli altri hanno l'iniziale
const resultAvatar = (p) => (p.relation && p.relation !== 'none' ? avatarOf(p.id) : null)
const { profile } = useAuth()
const goBack = useGoBack()

/* ---------- Ricerca per nome utente (mentre scrivi) ---------- */

const query = ref('')
const results = ref([])
const searching = ref(false)
const searchError = ref('')
const searched = ref('') // la ricerca a cui si riferiscono i risultati
let timer = null
let seq = 0

const clean = (q) => q.trim().replace(/^@/, '').toLowerCase()

watch(query, (q) => {
  clearTimeout(timer)
  const s = clean(q)
  searchError.value = ''
  if (s.length < 2) {
    results.value = []
    searched.value = ''
    searching.value = false
    return
  }
  searching.value = true
  timer = setTimeout(() => runSearch(s), 300)
})

async function runSearch(s) {
  const mine = ++seq
  try {
    const list = await search(s)
    if (mine !== seq) return // nel frattempo è stata scritta un'altra lettera
    results.value = list
    searched.value = s
  } catch (e) {
    if (mine !== seq) return
    results.value = []
    searchError.value = e.message
  } finally {
    if (mine === seq) searching.value = false
  }
}

onBeforeUnmount(() => clearTimeout(timer))

const busyId = ref(null)
async function act(person) {
  busyId.value = person.id
  searchError.value = ''
  try {
    if (person.relation === 'none') {
      await sendRequest(person.id)
      person.relation = 'outgoing'
    } else if (person.relation === 'incoming') {
      await accept(person.friendshipId)
      person.relation = 'friend'
    }
  } catch (e) {
    searchError.value = e.message
  } finally {
    busyId.value = null
  }
}

/* ---------- Invito con un link ---------- */

const invite = ref(null) // { url, code }
const inviteBusy = ref(false)
const inviteError = ref('')
const inviteMessage = ref('')
const showLink = ref(false)

// Il link viene preparato subito: così il foglio di condivisione si apre al tocco
// (Safari lo permette solo come risposta immediata a un tocco).
async function prepareInvite() {
  inviteError.value = ''
  try {
    invite.value = await getInviteLink()
  } catch (e) {
    invite.value = null
    inviteError.value = e.message
  }
}
onMounted(prepareInvite)

const shareText = () => {
  const name = profile.value?.display_name || profile.value?.username
  return `${name ? `${name} ti invita` : 'Ti invito'} su Prima o poi: così vediamo le nostre liste dei desideri.`
}

async function shareInvite() {
  inviteMessage.value = ''
  if (!invite.value) {
    inviteBusy.value = true
    await prepareInvite()
    inviteBusy.value = false
    if (!invite.value) return
  }
  const { url } = invite.value
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Prima o poi', text: shareText(), url })
      done()
    } catch (e) {
      if (e?.name === 'AbortError') return // condivisione annullata: il link resta valido
      showLink.value = true // es. non permesso: si può copiare il link
    }
  } else {
    await copyLink()
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(invite.value.url)
    done('Link copiato: incollalo in un messaggio.')
  } catch {
    showLink.value = true
    inviteMessage.value = 'Tieni premuto il link per copiarlo.'
  }
}

// Ogni link vale per una sola persona: il prossimo invito ne crea uno nuovo
function done(message = 'Invito inviato. Quando lo accetta, lo trovi tra i tuoi amici.') {
  markInviteShared()
  inviteMessage.value = message
  invite.value = null
  showLink.value = false
  prepareInvite()
}

const relationLabel = { outgoing: 'Richiesta inviata', friend: 'Siete amici' }
</script>

<template>
  <div class="form-sheet">
    <header class="sheet-bar">
      <button type="button" class="bar-btn" @click="goBack('/amici')">Chiudi</button>
      <span class="sheet-title">Aggiungi amico</span>
      <span />
    </header>

    <div class="body">
      <!-- Invito -->
      <section class="invite">
        <span class="invite-icon"><AppIcon name="link" :size="26" :stroke-width="1.9" /></span>
        <h2>Invita con un link</h2>
        <p>Mandalo su WhatsApp, Messaggi o dove vuoi: chi lo apre diventa tuo amico.</p>
        <button
          type="button"
          class="btn btn-primary btn-block"
          :disabled="inviteBusy"
          @click="shareInvite"
        >
          <AppIcon name="share" :size="20" />
          {{ inviteBusy ? 'Preparo il link…' : 'Invita con un link' }}
        </button>
        <div v-if="showLink && invite" class="link-box">
          <span class="link-text">{{ invite.url }}</span>
          <button type="button" class="bar-btn strong" @click="copyLink">Copia</button>
        </div>
        <p v-if="inviteError" class="error-text" role="alert">{{ inviteError }}</p>
        <p v-else-if="inviteMessage" class="success-text" role="status">{{ inviteMessage }}</p>
        <p v-else class="hint">Il link vale per una sola persona e scade dopo 7 giorni.</p>
      </section>

      <!-- Ricerca -->
      <h2 class="group-header">Cerca per nome utente</h2>
      <SearchField v-model="query" placeholder="Nome utente" />

      <p v-if="searchError" class="error-text status" role="alert">{{ searchError }}</p>
      <p v-else-if="clean(query).length > 0 && clean(query).length < 2" class="status">
        Scrivi almeno 2 caratteri.
      </p>
      <p v-else-if="searching && !results.length" class="status">Cerco…</p>
      <p v-else-if="searched && !results.length" class="status">
        Nessun utente trovato con “{{ searched }}”.
      </p>

      <div v-if="results.length" class="group results" :class="{ dim: searching }">
        <div v-for="p in results" :key="p.id" class="group-row person">
          <UserAvatar :name="p.displayName" :blob="resultAvatar(p)" :size="40" />
          <span class="who">
            <span class="name">{{ p.displayName }}</span>
            <span class="handle">@{{ p.username }}</span>
          </span>
          <RouterLink
            v-if="p.relation === 'friend'"
            :to="`/amici/${p.id}`"
            class="bar-btn"
          >
            Siete amici
          </RouterLink>
          <span v-else-if="relationLabel[p.relation]" class="state">{{ relationLabel[p.relation] }}</span>
          <button
            v-else
            type="button"
            class="btn btn-primary btn-small pill"
            :disabled="busyId === p.id"
            @click="act(p)"
          >
            {{ p.relation === 'incoming' ? 'Accetta' : 'Aggiungi' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.form-sheet {
  position: fixed;
  inset: 0;
  z-index: 60;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  background: var(--color-bg);
}

.sheet-bar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  height: calc(var(--header-h) + var(--safe-top));
  padding: var(--safe-top) calc(12px + var(--safe-right)) 0 calc(12px + var(--safe-left));
  background: var(--color-bar);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  box-shadow: inset 0 -0.5px 0 var(--color-separator);
}

.sheet-title {
  font-size: 17px;
  font-weight: 600;
}

.body {
  padding: 16px calc(var(--gutter) + var(--safe-right)) calc(32px + var(--safe-bottom))
    calc(var(--gutter) + var(--safe-left));
}

.invite {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 24px 20px 20px;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
  text-align: center;
}

.invite-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--color-accent-soft);
  color: var(--color-accent);
}

.invite h2 {
  font-size: var(--fs-title);
  font-weight: 600;
}

.invite p {
  max-width: 300px;
  color: var(--color-text-2);
}

.invite .btn {
  margin-top: 8px;
}

.invite .hint,
.invite .error-text,
.invite .success-text {
  font-size: var(--fs-small);
}

.invite .error-text {
  color: var(--color-danger);
}

.invite .success-text {
  color: var(--color-success);
}

.link-box {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 4px 4px 4px 12px;
  border-radius: var(--radius-control);
  background: var(--color-fill);
}

.link-text {
  flex: 1;
  min-width: 0;
  font-size: var(--fs-small);
  overflow-wrap: anywhere;
  text-align: left;
  user-select: all;
  -webkit-user-select: all;
}

.status {
  margin: 16px 16px 0;
  color: var(--color-text-2);
  font-size: 15px;
}

.results {
  margin-top: 16px;
  transition: opacity 0.2s ease;
}

.results.dim {
  opacity: 0.6;
}

.person {
  min-height: 60px;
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
}

.state {
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.pill {
  position: relative;
  min-height: 36px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  box-shadow: none;
}

.pill::after {
  content: '';
  position: absolute;
  inset: -4px;
}
</style>
