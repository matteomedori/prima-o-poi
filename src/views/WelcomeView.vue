<script setup>
import { ref, reactive, computed } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { safeRedirect } from '@/router'
import PasswordField from '@/components/PasswordField.vue'
import AppLogo from '@/components/AppLogo.vue'
import { useAuth, USERNAME_RULE, normalizeUsername } from '@/composables/useAuth'
import { useSync } from '@/composables/useSync'
import { useFriends } from '@/composables/useFriends'
import { useToast } from '@/composables/useToast'
import { isStandalone } from '@/lib/platform'

const router = useRouter()
const route = useRoute()
// Arrivati da un link d'invito: dopo l'accesso si torna lì
const redirect = safeRedirect(route.query.redirect)
const invited = !!redirect?.startsWith('/invito/')
const santaInvited = !!redirect?.startsWith('/santa/invito/')
const { signIn, signUp, isConfigured, configError } = useAuth()

// Dalla pagina d'invito si arriva con ?mode=signup (Crea account) o ?mode=login (Ho già un account)
const requestedMode = ['login', 'signup'].includes(route.query.mode) ? route.query.mode : null
const mode = ref(requestedMode ?? (invited || santaInvited ? 'signup' : 'login')) // login | signup
const isSignup = computed(() => mode.value === 'signup')

const form = reactive({ email: '', password: '', username: '' })
const busy = ref(false)
const errorMessage = ref('')
const { online } = useSync()
const { friendsOnFirstAppLogin } = useFriends()
const { showToast } = useToast()

/**
 * Primo accesso nell'app installata: chi ha accettato un invito in Safari
 * ritrova subito i suoi amici.
 */
async function welcomeToInstalledApp() {
  if (redirect || !isStandalone()) return false
  const count = await friendsOnFirstAppLogin()
  if (!count) return false
  showToast(count === 1 ? 'Hai già 1 amico' : `Hai già ${count} amici`)
  router.replace({ name: 'friends' })
  return true
}

const canSubmit = computed(
  () =>
    isConfigured &&
    !busy.value &&
    form.email.trim() &&
    form.password.length >= (isSignup.value ? 8 : 1) &&
    (!isSignup.value || normalizeUsername(form.username).length >= 3),
)

function switchMode(next) {
  mode.value = next
  errorMessage.value = ''
}

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  errorMessage.value = ''
  try {
    if (isSignup.value) await signUp({ ...form })
    else await signIn({ email: form.email, password: form.password })
    if (await welcomeToInstalledApp()) return
    router.replace(redirect ?? { name: 'home' })
  } catch (e) {
    errorMessage.value = e.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="welcome">
    <div class="hero">
      <h1><AppLogo :size="38" /></h1>
      <p class="tagline">La tua lista dei desideri, al sicuro e su tutti i tuoi dispositivi.</p>
    </div>

    <div class="segmented mode" role="tablist" aria-label="Accedi o crea account">
      <button
        type="button"
        role="tab"
        :aria-selected="!isSignup"
        :class="{ active: !isSignup }"
        @click="switchMode('login')"
      >
        Accedi
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="isSignup"
        :class="{ active: isSignup }"
        @click="switchMode('signup')"
      >
        Crea account
      </button>
    </div>

    <p v-if="invited" class="notice invited">
      Hai ricevuto un invito: {{ isSignup ? 'crea un account' : 'accedi' }} per diventare amici.
    </p>
    <p v-else-if="santaInvited" class="notice invited">
      Sei invitato a un Secret Santa: {{ isSignup ? 'crea un account' : 'accedi' }} per partecipare.
    </p>
    <p v-if="!isConfigured" class="notice error-text">{{ configError }}</p>
    <p v-else-if="!online" class="notice">
      Sei offline: per accedere o creare un account serve la connessione.
    </p>

    <!-- Un vero <form> con autocomplete corretti: iPhone propone il portachiavi iCloud -->
    <form :key="mode" novalidate @submit.prevent="submit">
      <div class="group">
        <label class="group-row">
          <span class="row-label">Email</span>
          <input
            v-model="form.email"
            class="row-input"
            type="email"
            inputmode="email"
            autocomplete="email"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="nome@esempio.it"
            enterkeyhint="next"
          />
        </label>
        <label v-if="isSignup" class="group-row">
          <span class="row-label">Nome utente</span>
          <input
            v-model="form.username"
            class="row-input"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="es. matteo"
            maxlength="21"
            enterkeyhint="next"
          />
        </label>
        <div class="group-row">
          <span class="row-label">Password</span>
          <PasswordField
            v-model="form.password"
            :autocomplete="isSignup ? 'new-password' : 'current-password'"
            :placeholder="isSignup ? 'Almeno 8 caratteri' : 'Password'"
            :minlength="isSignup ? 8 : undefined"
          />
        </div>
      </div>
      <p v-if="isSignup" class="group-footer">
        Nome utente: {{ USERNAME_RULE.charAt(0).toLowerCase() + USERNAME_RULE.slice(1) }}
      </p>

      <p v-if="errorMessage" class="form-error error-text" role="alert">{{ errorMessage }}</p>

      <button type="submit" class="btn btn-primary btn-block submit" :disabled="!canSubmit">
        {{ busy ? 'Un momento…' : isSignup ? 'Crea account' : 'Accedi' }}
      </button>
    </form>
  </div>
</template>

<style scoped>
.welcome {
  max-width: 480px;
  min-height: 100dvh;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 48px) calc(var(--gutter) + var(--safe-right))
    calc(32px + var(--safe-bottom)) calc(var(--gutter) + var(--safe-left));
}

.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  margin-bottom: 32px;
}

h1 {
  margin-top: 8px;
}

.tagline {
  max-width: 300px;
  margin-top: 14px;
  color: var(--color-text-2);
}

.mode {
  margin-bottom: 16px;
}

.notice {
  margin: 0 4px 16px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.notice.invited {
  padding: 12px 14px;
  margin: 0 0 16px;
  border-radius: var(--radius-control);
  background: var(--color-accent-soft);
  color: var(--color-text);
  font-size: 15px;
}

.row-label {
  flex: 0 0 104px;
}

.form-error {
  margin: 12px 4px 0;
}

.submit {
  margin-top: 24px;
}
</style>
