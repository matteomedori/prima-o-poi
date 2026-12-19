<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import UserAvatar from '@/components/UserAvatar.vue'
import InstallGuide from '@/components/InstallGuide.vue'
import AppLogo from '@/components/AppLogo.vue'
import { useAuth } from '@/composables/useAuth'
import { useSanta } from '@/composables/useSanta'
import { santaErrorCode } from '@/lib/errors'
import { isStandalone } from '@/lib/platform'
import { formatPrice, formatDay } from '@/utils/format'

// Link d'invito a un gruppo Secret Santa (/santa/invito/CODICE), di solito aperto in Safari.
// - Anteprima (nome del gruppo, organizzatore, data, budget), anche senza accesso
// - Senza accesso: crea account / accedi → si torna qui con ?entra=1 e si entra nel gruppo
// - Con accesso: "Partecipo"; nell'app installata porta al gruppo, nel browser spiega
//   come installare l'app (come per gli inviti degli amici)
const props = defineProps({
  code: { type: String, required: true },
})

const route = useRoute()
const router = useRouter()
const { user, userId } = useAuth()
const { getInvitePreview, joinInvite } = useSanta()

// loading | preview | invalid | joining | done | error
const state = ref('loading')
const preview = ref(null)
const groupId = ref(null)
const errorMessage = ref('')
const invalidStatus = ref('')

const invitePath = computed(() => `/santa/invito/${props.code}`)
const organizer = computed(() => preview.value?.organizerName || 'Qualcuno')

const INVALID = {
  expired: { title: 'Invito scaduto', text: 'I link d’invito valgono 14 giorni. Chiedi all’organizzatore un link nuovo.' },
  drawn: {
    title: 'Estrazione già fatta',
    text: 'Questo gruppo ha già fatto l’estrazione. Chiedi all’organizzatore di annullarla per farti entrare.',
  },
  archived: { title: 'Gruppo archiviato', text: 'Questo Secret Santa è concluso.' },
  not_found: { title: 'Invito non trovato', text: 'Il link potrebbe essere incompleto. Chiedi all’organizzatore di rimandarlo.' },
  full: { title: 'Gruppo pieno', text: 'Questo gruppo ha già il numero massimo di partecipanti.' },
}
const invalidTitle = computed(() => INVALID[invalidStatus.value]?.title ?? 'Invito non valido')
const invalidText = computed(() => INVALID[invalidStatus.value]?.text ?? errorMessage.value)

const facts = computed(() => {
  const p = preview.value
  if (!p) return []
  const list = []
  if (p.exchangeDate) list.push(formatDay(p.exchangeDate, { weekday: true }))
  if (p.budget != null) list.push(`Budget ${formatPrice(p.budget)}`)
  if (p.memberCount) list.push(`${p.memberCount} ${p.memberCount === 1 ? 'partecipante' : 'partecipanti'}`)
  return list
})

async function loadPreview() {
  state.value = 'loading'
  errorMessage.value = ''
  try {
    preview.value = await getInvitePreview(props.code)
    if (preview.value.status !== 'valid') {
      invalidStatus.value = preview.value.status
      state.value = 'invalid'
      return false
    }
    state.value = 'preview'
    return true
  } catch (e) {
    errorMessage.value = e.message
    state.value = 'error'
    return false
  }
}

async function join() {
  state.value = 'joining'
  errorMessage.value = ''
  try {
    groupId.value = await joinInvite(props.code)
    if (isStandalone()) {
      router.replace(`/santa/${groupId.value}`)
      return
    }
    state.value = 'done'
  } catch (e) {
    errorMessage.value = e.message
    const code = santaErrorCode(e)
    const known = {
      santa_invite_expired: 'expired',
      santa_already_drawn: 'drawn',
      santa_group_archived: 'archived',
      santa_invite_not_found: 'not_found',
      santa_group_full: 'full',
    }[code]
    if (known) {
      invalidStatus.value = known
      state.value = 'invalid'
    } else {
      state.value = 'error'
    }
  }
}

async function start() {
  const ok = await loadPreview()
  // tornati qui dopo aver creato l'account o fatto l'accesso: si entra subito
  if (ok && userId.value && route.query.entra) await join()
}

function goToAccount(mode) {
  router.push({ name: 'welcome', query: { redirect: `${invitePath.value}?entra=1`, mode } })
}

onMounted(start)
</script>

<template>
  <div class="view invite">
    <AppLogo :size="26" class="brand" />

    <template v-if="state === 'loading' || state === 'joining'">
      <h1>{{ state === 'joining' ? 'Ti aggiungo al gruppo…' : 'Un momento…' }}</h1>
    </template>

    <!-- Anteprima -->
    <template v-else-if="state === 'preview'">
      <div class="group-badge">
        <span class="emoji" aria-hidden="true">{{ preview.emoji }}</span>
        <UserAvatar :name="organizer" :src="preview.organizerAvatar" :size="40" class="organizer" />
      </div>
      <p class="kicker">Secret Santa</p>
      <h1>{{ preview.groupName }}</h1>
      <p class="lead">{{ organizer }} ti invita a partecipare: ognuno fa un regalo a un altro, estratto a sorte.</p>
      <ul v-if="facts.length" class="facts">
        <li v-for="f in facts" :key="f">{{ f }}</li>
      </ul>
      <div class="actions">
        <template v-if="user">
          <button type="button" class="btn btn-primary btn-block" @click="join">Partecipo</button>
          <RouterLink to="/santa" replace class="btn btn-tinted btn-block">Non ora</RouterLink>
        </template>
        <template v-else>
          <button type="button" class="btn btn-primary btn-block" @click="goToAccount('signup')">
            Crea account e partecipa
          </button>
          <button type="button" class="btn btn-tinted btn-block" @click="goToAccount('login')">
            Ho già un account
          </button>
        </template>
      </div>
    </template>

    <!-- Invito non più valido -->
    <template v-else-if="state === 'invalid'">
      <h1>{{ invalidTitle }}</h1>
      <p>{{ invalidText }}</p>
      <div class="actions">
        <RouterLink :to="user ? '/santa' : '/'" replace class="btn btn-primary btn-block">
          Apri l’app comunque
        </RouterLink>
      </div>
    </template>

    <!-- Entrato, nel browser: installare l'app -->
    <template v-else-if="state === 'done'">
      <div class="group-badge">
        <span class="emoji" aria-hidden="true">{{ preview?.emoji ?? '🎁' }}</span>
        <span class="check" aria-hidden="true">✓</span>
      </div>
      <h1>Sei nel gruppo!</h1>
      <p class="lead">
        Quando {{ organizer }} farà l’estrazione, scoprirai a chi fare il regalo. Installa l’app per ritrovarlo sulla
        schermata Home.
      </p>
      <InstallGuide :continue-to="`/santa/${groupId}`" :email="user?.email ?? ''" />
    </template>

    <template v-else>
      <h1>Qualcosa non ha funzionato</h1>
      <p class="error">{{ errorMessage }}</p>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-block" @click="start">Riprova</button>
        <RouterLink :to="user ? '/santa' : '/'" replace class="btn btn-tinted btn-block">Apri l’app comunque</RouterLink>
      </div>
    </template>
  </div>
</template>

<style scoped>
.invite {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  max-width: 480px;
  min-height: 100dvh;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 40px) calc(24px + var(--safe-right)) calc(40px + var(--safe-bottom))
    calc(24px + var(--safe-left));
  text-align: center;
}

.brand {
  margin-bottom: 24px;
}

.group-badge {
  position: relative;
  margin-bottom: 8px;
}

.emoji {
  width: 96px;
  height: 96px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 28px;
  background: var(--color-accent-soft);
  font-size: 56px;
  line-height: 1;
}

.organizer,
.check {
  position: absolute;
  right: -10px;
  bottom: -6px;
  border: 3px solid var(--color-bg);
}

.check {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--color-success);
  color: #fff;
  font-weight: 700;
}

.kicker {
  font-size: var(--fs-small);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--color-accent-strong);
}

h1 {
  max-width: 340px;
  font-size: var(--fs-title);
  font-weight: 700;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

p {
  max-width: 320px;
  color: var(--color-text-2);
}

.facts {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.facts li {
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--color-fill);
  color: var(--color-text-2);
  font-size: var(--fs-small);
  font-weight: 500;
}

.error {
  color: var(--color-text);
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 320px;
  margin-top: 16px;
}
</style>
