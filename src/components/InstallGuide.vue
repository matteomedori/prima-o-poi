<script setup>
import { ref, computed } from 'vue'
import { detectPlatform, canPromptInstall, appInstalled, promptInstall } from '@/lib/platform'

// Istruzioni per installare l'app, diverse per piattaforma.
// "Continua nel browser" porta a `continueTo` (es. il profilo dell'amico).
const props = defineProps({
  continueTo: { type: [String, Object], default: '/' },
  email: { type: String, default: '' },
  platform: { type: String, default: () => detectPlatform() },
})

// Link da aprire in Safari: la pagina d'installazione (il link d'invito ormai è usato)
const installUrl = `${globalThis.location?.origin ?? ''}/installa`
const copyState = ref('') // '' | copied | manual
const installError = ref('')

const loginHint = computed(() =>
  props.email ? `con la stessa email (${props.email}) e password` : 'con la stessa email e password',
)

async function copyLink() {
  try {
    await navigator.clipboard.writeText(installUrl)
    copyState.value = 'copied'
  } catch {
    copyState.value = 'manual' // si mostra il link da selezionare a mano
  }
}

async function install() {
  installError.value = ''
  try {
    const outcome = await promptInstall()
    if (outcome === 'unavailable') installError.value = 'Usa il menu del browser per installare l’app.'
  } catch {
    installError.value = 'Installazione non riuscita: usa il menu del browser.'
  }
}
</script>

<template>
  <div class="install-guide">
    <!-- iPhone/iPad in Safari -->
    <template v-if="platform === 'ios-safari'">
      <ol class="group steps">
        <li class="group-row step">
          <span class="num">1</span>
          <span class="text">
            Tocca <strong>Condividi</strong>
            <svg class="ios-share" viewBox="0 0 24 24" aria-label="icona Condividi" role="img">
              <path d="M12 2.8v11.4" />
              <path d="M8.2 6.4 12 2.6l3.8 3.8" />
              <path d="M8.6 9.6H6.4a1.4 1.4 0 0 0-1.4 1.4v8.6a1.4 1.4 0 0 0 1.4 1.4h11.2a1.4 1.4 0 0 0 1.4-1.4V11a1.4 1.4 0 0 0-1.4-1.4h-2.2" />
            </svg>
            nella barra di Safari
            <small>Se non lo vedi, tocca prima ••• in basso.</small>
          </span>
        </li>
        <li class="group-row step">
          <span class="num">2</span>
          <span class="text">
            Scorri e scegli <strong>Aggiungi a schermata Home</strong>
            <svg class="ios-add" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
              <path d="M12 8v8M8 12h8" />
            </svg>
          </span>
        </li>
        <li class="group-row step">
          <span class="num">3</span>
          <span class="text">
            Lascia attivo <strong>Apri come app web</strong> e tocca <strong>Aggiungi</strong>
          </span>
        </li>
        <li class="group-row step">
          <span class="num">4</span>
          <span class="text">
            Apri <strong>Prima o poi</strong> dalla schermata Home e accedi {{ loginHint }}
          </span>
        </li>
      </ol>
      <p class="group-footer">L’app installata è separata da Safari: per questo serve accedere di nuovo.</p>
    </template>

    <!-- iPhone/iPad in Chrome, Firefox, app di messaggi… -->
    <template v-else-if="platform === 'ios-other'">
      <div class="callout">
        <strong>Apri questo link in Safari per installare l’app</strong>
        <p>Su iPhone le app web si installano solo da Safari. Copia il link e incollalo nella barra degli indirizzi di Safari.</p>
        <button type="button" class="btn btn-primary btn-block" @click="copyLink">
          {{ copyState === 'copied' ? 'Link copiato ✓' : 'Copia link' }}
        </button>
        <p v-if="copyState === 'manual'" class="manual-link">
          Tieni premuto per copiare: <span class="selectable">{{ installUrl }}</span>
        </p>
      </div>
    </template>

    <!-- Android -->
    <template v-else-if="platform === 'android'">
      <p v-if="appInstalled" class="callout success">
        <strong>App installata</strong>
        Aprila dalla schermata Home e accedi {{ loginHint }}.
      </p>
      <template v-else-if="canPromptInstall">
        <button type="button" class="btn btn-primary btn-block" @click="install">Installa app</button>
        <p class="group-footer">Poi apri Prima o poi e accedi {{ loginHint }}.</p>
      </template>
      <template v-else>
        <ol class="group steps">
          <li class="group-row step">
            <span class="num">1</span>
            <span class="text">Apri il menu <strong class="kebab">⋮</strong> del browser, in alto a destra</span>
          </li>
          <li class="group-row step">
            <span class="num">2</span>
            <span class="text">
              Scegli <strong>Installa app</strong> (o <strong>Aggiungi a schermata Home</strong>)
            </span>
          </li>
          <li class="group-row step">
            <span class="num">3</span>
            <span class="text">Apri <strong>Prima o poi</strong> e accedi {{ loginHint }}</span>
          </li>
        </ol>
      </template>
      <p v-if="installError" class="group-footer error-text">{{ installError }}</p>
    </template>

    <!-- Computer -->
    <template v-else>
      <RouterLink :to="continueTo" replace class="btn btn-primary btn-block">Continua nel browser</RouterLink>
      <button v-if="canPromptInstall" type="button" class="btn btn-tinted btn-block install-desktop" @click="install">
        Installa app
      </button>
      <p class="group-footer">Sul telefono puoi installarla aprendo il sito e accedendo con lo stesso account.</p>
    </template>

    <RouterLink v-if="platform !== 'desktop'" :to="continueTo" replace class="continue">
      Continua nel browser
    </RouterLink>
  </div>
</template>

<style scoped>
.install-guide {
  width: 100%;
  text-align: left;
}

.steps {
  margin: 0;
  padding: 0;
  list-style: none;
}

.step {
  align-items: flex-start;
  padding-top: 12px;
  padding-bottom: 12px;
}

.num {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-size: 14px;
  font-weight: 700;
}

.text {
  flex: 1;
  min-width: 0;
  padding-top: 2px;
  line-height: 1.4;
}

.text small {
  display: block;
  margin-top: 4px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

/* Le icone come le disegna iOS (blu di sistema) */
.ios-share,
.ios-add {
  display: inline-block;
  width: 22px;
  height: 22px;
  margin: 0 2px;
  vertical-align: -5px;
  fill: none;
  stroke: #007aff;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.ios-add {
  stroke: currentColor;
}

@media (prefers-color-scheme: dark) {
  .ios-share {
    stroke: #0a84ff;
  }
}

.kebab {
  display: inline-block;
  padding: 0 4px;
  font-size: 18px;
  line-height: 1;
}

.callout {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border-radius: var(--radius-control);
  background: var(--color-surface);
  box-shadow: var(--shadow-card);
}

.callout p {
  margin: 0;
  color: var(--color-text-2);
  font-size: 15px;
}

.callout.success {
  display: block;
  margin: 0;
  line-height: 1.45;
}

.callout.success strong {
  display: block;
  margin-bottom: 4px;
  color: var(--color-success);
}

.manual-link {
  overflow-wrap: anywhere;
}

.selectable {
  color: var(--color-text);
  user-select: all;
  -webkit-user-select: all;
}

.install-desktop {
  margin-top: 12px;
}

.continue {
  display: block;
  width: fit-content;
  margin: 24px auto 0;
  padding: 8px 12px;
  color: var(--color-accent);
  font-weight: 500;
  text-decoration: none;
}
</style>
