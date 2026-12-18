<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import UserAvatar from '@/components/UserAvatar.vue'
import InstallGuide from '@/components/InstallGuide.vue'
import AppLogo from '@/components/AppLogo.vue'
import { useAuth } from '@/composables/useAuth'
import { useFriends } from '@/composables/useFriends'
import { isStandalone } from '@/lib/platform'

// Link d'invito (/invito/CODICE). Di solito si apre in Safari, non nell'app installata.
// - Senza accesso: anteprima (chi invita) → crea account / accedi → si torna qui
// - Con accesso: accetta l'invito; nell'app installata porta al profilo dell'amico,
//   nel browser spiega come installare l'app.
const props = defineProps({
  code: { type: String, required: true },
})

const router = useRouter()
const { user, userId } = useAuth()
const { acceptInvite, getInvitePreview, avatarOf } = useFriends()

// loading | preview | invalid | accepting | done | error
const state = ref('loading')
const preview = ref(null) // { status, displayName }
const friend = ref(null) // { friendId, displayName }
const errorMessage = ref('')
const invalidStatus = ref('') // used | expired | not_found | other

const inviterName = computed(() => preview.value?.displayName || friend.value?.displayName || '')
const invitePath = computed(() => `/invito/${props.code}`)

const INVALID = {
  used: {
    title: 'Invito già usato',
    text: (name) =>
      `Questo link è già stato usato. Chiedi ${name ? `a ${name}` : 'a chi te l’ha mandato'} un link nuovo.`,
  },
  expired: {
    title: 'Invito scaduto',
    text: (name) =>
      `I link d’invito valgono 7 giorni. Chiedi ${name ? `a ${name}` : 'a chi te l’ha mandato'} un link nuovo.`,
  },
  not_found: {
    title: 'Invito non trovato',
    text: () => 'Il link potrebbe essere incompleto. Chiedi a chi te l’ha mandato di rimandarlo.',
  },
}
const invalidTitle = computed(() => INVALID[invalidStatus.value]?.title ?? 'Invito non accettato')
const invalidText = computed(
  () => INVALID[invalidStatus.value]?.text(inviterName.value) ?? errorMessage.value,
)

async function loadPreview() {
  state.value = 'loading'
  errorMessage.value = ''
  try {
    preview.value = await getInvitePreview(props.code)
    if (preview.value.status === 'valid') {
      state.value = 'preview'
    } else {
      invalidStatus.value = preview.value.status
      state.value = 'invalid'
    }
  } catch (e) {
    errorMessage.value = e.message
    state.value = 'error'
  }
}

async function accept() {
  state.value = 'accepting'
  errorMessage.value = ''
  try {
    friend.value = await acceptInvite(props.code)
    if (isStandalone()) {
      router.replace(`/amici/${friend.value.friendId}`)
      return
    }
    state.value = 'done'
  } catch (e) {
    const code = e.cause?.message ?? ''
    const known = ['invite_used', 'invite_expired', 'invite_not_found'].find((k) => code.includes(k))
    errorMessage.value = e.message
    if (known) {
      invalidStatus.value = known.replace('invite_', '')
      state.value = 'invalid'
    } else if (code.includes('invite_own')) {
      invalidStatus.value = 'other'
      state.value = 'invalid'
    } else {
      state.value = 'error'
    }
  }
}

const start = () => (userId.value ? accept() : loadPreview())
const retry = start

function goToAccount(mode) {
  router.push({ name: 'welcome', query: { redirect: invitePath.value, mode } })
}

onMounted(start)
</script>

<template>
  <div class="view invite">
    <AppLogo :size="26" class="brand" />

    <!-- Caricamento -->
    <template v-if="state === 'loading' || state === 'accepting'">
      <h1>{{ state === 'accepting' ? 'Accetto l’invito…' : 'Un momento…' }}</h1>
    </template>

    <!-- Anteprima prima dell'accesso -->
    <template v-else-if="state === 'preview'">
      <div class="inviter">
        <UserAvatar :name="inviterName" :src="preview.avatarUrl" :size="88" />
        <img src="/favicon.svg" alt="" class="badge-logo" width="36" height="36" />
      </div>
      <h1>{{ inviterName }} ti ha invitato su Prima o poi</h1>
      <p v-if="preview.username" class="handle">@{{ preview.username }}</p>
      <p class="lead">
        La lista dei desideri da condividere con gli amici: niente più regali sbagliati.
      </p>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-block" @click="goToAccount('signup')">
          Crea account
        </button>
        <button type="button" class="btn btn-tinted btn-block" @click="goToAccount('login')">
          Ho già un account
        </button>
      </div>
    </template>

    <!-- Invito scaduto, usato, inesistente o proprio -->
    <template v-else-if="state === 'invalid'">
      <h1>{{ invalidTitle }}</h1>
      <p>{{ invalidText }}</p>
      <div class="actions">
        <RouterLink :to="user ? '/amici' : '/'" replace class="btn btn-primary btn-block">
          Apri l’app comunque
        </RouterLink>
      </div>
    </template>

    <!-- Amicizia creata, nel browser: installare l'app -->
    <template v-else-if="state === 'done'">
      <div class="inviter">
        <UserAvatar :name="friend.displayName" :blob="avatarOf(friend.friendId)" :size="72" />
        <span class="check" aria-hidden="true">✓</span>
      </div>
      <h1>Siete amici!</h1>
      <p class="handle">{{ friend.displayName }}<template v-if="friend.username"> · @{{ friend.username }}</template></p>
      <p class="lead">
        Ora installa l’app: così ritrovi la lista di {{ friend.displayName }} sulla schermata Home.
      </p>
      <InstallGuide :continue-to="`/amici/${friend.friendId}`" :email="user?.email ?? ''" />
    </template>

    <!-- Errore (es. senza connessione) -->
    <template v-else>
      <h1>Qualcosa non ha funzionato</h1>
      <p class="error">{{ errorMessage }}</p>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-block" @click="retry">Riprova</button>
        <RouterLink :to="user ? '/amici' : '/'" replace class="btn btn-tinted btn-block">
          Apri l’app comunque
        </RouterLink>
      </div>
    </template>
  </div>
</template>

<style scoped>
.handle {
  margin-top: -4px;
  color: var(--color-text-2);
  font-size: var(--fs-small);
}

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

/* Logotipo in cima, in tutti gli stati della pagina */
.brand {
  margin-bottom: 24px;
}

.inviter {
  position: relative;
  margin-bottom: 12px;
}

.badge-logo,
.check {
  position: absolute;
  right: -8px;
  bottom: -4px;
  border: 3px solid var(--color-bg);
  border-radius: 11px;
}

.check {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--color-success);
  color: #fff;
  font-weight: 700;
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

.lead {
  margin-bottom: 16px;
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
