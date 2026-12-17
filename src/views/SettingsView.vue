<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import PasswordField from '@/components/PasswordField.vue'
import SyncBadge from '@/components/SyncBadge.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { useAuth, USERNAME_RULE } from '@/composables/useAuth'
import { useSync } from '@/composables/useSync'
import { useAvatar } from '@/composables/useAvatar'
import { useStandalone } from '@/composables/useStandalone'
import { useActionSheet } from '@/composables/useActionSheet'
import { formatBytes } from '@/utils/format'

const router = useRouter()
const { wishes, exportBackup, parseBackup, replaceAll } = useWishes()
const { user, profile, signOut, updateUsername, updatePassword } = useAuth()
const {
  statusKey,
  lastErrorDetail,
  errorReport,
  lastSyncedAt,
  pendingCount,
  localOnlyCount,
  migrating,
  syncNow,
  migrateLocal,
} = useSync()
const { isStandalone } = useStandalone()
const { confirm } = useActionSheet()

const wantedCount = computed(() => wishes.value.filter((w) => w.stato === STATES.WANTED).length)
const boughtCount = computed(() => wishes.value.length - wantedCount.value)

/* ---------- Immagine del profilo ---------- */

const { myAvatar, avatarBusy, setMyAvatar, removeMyAvatar } = useAvatar()
const displayName = computed(() => profile.value?.display_name || profile.value?.username || user.value?.email || '')
const avatarMessage = ref('')
const avatarError = ref(false)

async function onAvatarChange(event) {
  const file = event.target.files?.[0]
  event.target.value = '' // permette di riselezionare lo stesso file
  if (!file) return
  avatarMessage.value = ''
  try {
    await setMyAvatar(file)
    avatarError.value = false
    avatarMessage.value = navigator.onLine ? '' : 'Foto salvata: verrà caricata appena torni online.'
  } catch (e) {
    avatarError.value = true
    avatarMessage.value = e.message
  }
}

async function onAvatarRemove() {
  const ok = await confirm({
    title: 'Rimuovere la foto del profilo?',
    message: 'Al suo posto i tuoi amici vedranno l’iniziale del tuo nome.',
    confirmLabel: 'Rimuovi foto',
  })
  if (!ok) return
  avatarMessage.value = ''
  avatarError.value = false
  await removeMyAvatar()
}

/* ---------- Account ---------- */

const accountMessage = ref('')

const usernameSheet = reactive({ open: false, value: '', error: '', busy: false })
function openUsername() {
  Object.assign(usernameSheet, { open: true, value: profile.value?.username ?? '', error: '' })
}
async function saveUsername() {
  usernameSheet.busy = true
  usernameSheet.error = ''
  try {
    await updateUsername(usernameSheet.value)
    usernameSheet.open = false
    accountMessage.value = 'Nome utente aggiornato.'
  } catch (e) {
    usernameSheet.error = e.message
  } finally {
    usernameSheet.busy = false
  }
}

const passwordSheet = reactive({ open: false, value: '', error: '', busy: false })
function openPassword() {
  Object.assign(passwordSheet, { open: true, value: '', error: '' })
}
async function savePassword() {
  passwordSheet.busy = true
  passwordSheet.error = ''
  try {
    await updatePassword(passwordSheet.value)
    passwordSheet.open = false
    passwordSheet.value = ''
    accountMessage.value = 'Password aggiornata.'
  } catch (e) {
    passwordSheet.error = e.message
  } finally {
    passwordSheet.busy = false
  }
}

async function onSignOut() {
  const pending = pendingCount.value
  const ok = await confirm({
    title: 'Vuoi uscire dall’account?',
    message: pending
      ? `${pending} ${pending === 1 ? 'modifica non è ancora stata sincronizzata: resterà' : 'modifiche non sono ancora state sincronizzate: resteranno'} su questo telefono e verrà inviata al prossimo accesso.`
      : 'I tuoi desideri restano salvati nell’account e su questo telefono.',
    confirmLabel: 'Esci',
  })
  if (!ok) return
  await signOut()
  router.replace({ name: 'welcome' })
}

/* ---------- Sincronizzazione ---------- */

const migrationMessage = ref('')
const lastSyncLabel = computed(() =>
  lastSyncedAt.value
    ? new Date(lastSyncedAt.value).toLocaleString('it-IT', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'mai in questa sessione',
)

const copyState = ref('') // '' | 'copied' | 'failed'
async function copyReport() {
  const text = errorReport.value
  let ok = false
  try {
    await navigator.clipboard.writeText(text)
    ok = true
  } catch {
    // Fallback per i browser che non permettono l'accesso agli appunti
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    area.setSelectionRange(0, text.length)
    ok = document.execCommand?.('copy') ?? false
    area.remove()
  }
  copyState.value = ok ? 'copied' : 'failed'
  setTimeout(() => (copyState.value = ''), 2500)
}

async function onMigrate() {
  migrationMessage.value = ''
  const result = await migrateLocal()
  migrationMessage.value = result.ok
    ? `${result.count} ${result.count === 1 ? 'desiderio caricato' : 'desideri caricati'} nell’account.`
    : `${result.message} I desideri restano su questo telefono.`
}

/* ---------- Backup ---------- */

const busy = ref(false)
const message = ref('')
const messageType = ref('success')
const exportFile = ref(null)
const storageUsed = ref(null)

const notify = (text, type = 'success') => {
  message.value = text
  messageType.value = type
}

async function refreshStorage() {
  const estimate = await navigator.storage?.estimate?.().catch(() => null)
  storageUsed.value = estimate?.usage ?? null
}
onMounted(refreshStorage)

// Due passaggi: prima si prepara il file (operazione asincrona), poi lo si condivide.
// Safari permette navigator.share solo come risposta diretta a un tocco.
async function prepareExport() {
  busy.value = true
  message.value = ''
  try {
    exportFile.value = await exportBackup()
  } catch (e) {
    notify(`Esportazione non riuscita: ${e.message}`, 'error')
  } finally {
    busy.value = false
  }
}

async function saveExport() {
  const file = exportFile.value
  if (!file) return
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Backup Prima o poi' })
      notify('Backup esportato.')
      return
    } catch (e) {
      if (e.name === 'AbortError') return // l'utente ha chiuso il foglio di condivisione
    }
  }
  // Fallback: download classico (desktop o browser senza Web Share)
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = file.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  notify('Backup scaricato.')
}

async function onImport(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  busy.value = true
  message.value = ''
  try {
    const records = await parseBackup(file)
    const ok = await confirm({
      title: `Il backup contiene ${records.length} desideri`,
      message: `I ${wishes.value.length} desideri attuali verranno sostituiti, anche nell’account e sugli altri dispositivi. L’operazione non si può annullare.`,
      confirmLabel: 'Sostituisci i dati',
    })
    if (!ok) return
    await replaceAll(records)
    exportFile.value = null
    notify(`Importati ${records.length} desideri.`)
    refreshStorage()
  } catch (e) {
    notify(`Importazione non riuscita: ${e.message}`, 'error')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="view">
    <PageHeader title="Impostazioni" />

    <div class="content">
      <!-- Immagine del profilo -->
      <section class="profile-card" aria-label="Immagine del profilo">
        <UserAvatar :name="displayName" :blob="myAvatar" :size="104" class="profile-avatar" />
        <p class="profile-name">{{ displayName }}</p>
        <p v-if="profile?.username" class="profile-handle">@{{ profile.username }}</p>
        <div class="avatar-actions">
          <!-- Senza "capture": su iPhone si sceglie tra fotocamera e libreria foto -->
          <label class="btn btn-tinted btn-small" :class="{ disabled: avatarBusy }">
            {{ avatarBusy ? 'Elaborazione…' : 'Cambia foto' }}
            <input
              type="file"
              accept="image/*"
              class="visually-hidden"
              :disabled="avatarBusy"
              @change="onAvatarChange"
            />
          </label>
          <button v-if="myAvatar && !avatarBusy" type="button" class="btn btn-small" @click="onAvatarRemove">
            Rimuovi foto
          </button>
        </div>
        <p v-if="avatarMessage" class="avatar-message" :class="{ 'error-text': avatarError }" role="status">
          {{ avatarMessage }}
        </p>
      </section>

      <!-- Account -->
      <h2 class="group-header">Account</h2>
      <div class="group">
        <div class="group-row">
          <span class="row-label">Email</span>
          <span class="row-value">{{ user?.email }}</span>
        </div>
        <button type="button" class="group-row" @click="openUsername">
          <span class="row-label">Nome utente</span>
          <span class="row-value">{{ profile?.username ? `@${profile.username}` : '—' }}</span>
          <AppIcon name="back" :size="16" class="chevron" />
        </button>
        <button type="button" class="group-row" @click="openPassword">
          <span class="row-label">Cambia password</span>
          <AppIcon name="back" :size="16" class="chevron" />
        </button>
        <button type="button" class="group-row danger" @click="onSignOut">
          <span class="row-label">Esci</span>
        </button>
      </div>
      <p v-if="accountMessage" class="group-footer success-text" role="status">{{ accountMessage }}</p>

      <!-- Sincronizzazione -->
      <h2 class="group-header">Sincronizzazione</h2>
      <div class="group">
        <div class="group-row">
          <span class="row-label">Stato</span>
          <SyncBadge />
        </div>
        <button
          type="button"
          class="group-row with-icon"
          :disabled="statusKey === 'syncing' && pendingCount === 0"
          @click="syncNow()"
        >
          <span class="row-icon"><AppIcon name="restore" :size="17" /></span>
          <span class="row-label">Sincronizza ora</span>
        </button>
        <button
          v-if="localOnlyCount"
          type="button"
          class="group-row with-icon"
          :disabled="migrating"
          @click="onMigrate"
        >
          <span class="row-icon"><AppIcon name="upload" :size="17" /></span>
          <span class="row-label">
            {{
              migrating
                ? 'Caricamento…'
                : `Carica ${localOnlyCount} ${localOnlyCount === 1 ? 'desiderio' : 'desideri'} nell’account`
            }}
          </span>
        </button>
      </div>
      <p v-if="migrationMessage" class="group-footer" role="status">{{ migrationMessage }}</p>
      <p v-else-if="statusKey === 'error'" class="group-footer error-text">
        Alcuni dati non sono stati sincronizzati: i dettagli sono qui sotto.
      </p>
      <p v-else class="group-footer">
        Ultima sincronizzazione: {{ lastSyncLabel }}.
        <template v-if="localOnlyCount">
          {{ localOnlyCount }} {{ localOnlyCount === 1 ? 'desiderio è' : 'desideri sono' }} solo su
          questo telefono.
        </template>
      </p>

      <!-- Ultimo errore: da copiare e inviare per la diagnosi -->
      <template v-if="lastErrorDetail">
        <h2 class="group-header">Ultimo errore</h2>
        <div class="group error-box">
          <pre class="error-report">{{ errorReport }}</pre>
        </div>
        <div class="error-actions">
          <button type="button" class="btn btn-small" @click="copyReport">
            {{ copyState === 'copied' ? 'Copiato' : 'Copia dettagli' }}
          </button>
          <button type="button" class="btn btn-tinted btn-small" @click="syncNow()">Riprova</button>
        </div>
        <p v-if="copyState === 'failed'" class="group-footer">
          Copia non riuscita: tieni premuto sul testo per selezionarlo.
        </p>
      </template>

      <!-- Backup -->
      <h2 class="group-header">Backup</h2>
      <div class="group">
        <button
          type="button"
          class="group-row with-icon"
          :disabled="busy"
          @click="exportFile ? saveExport() : prepareExport()"
        >
          <span class="row-icon">
            <AppIcon :name="exportFile ? 'share' : 'upload'" :size="17" />
          </span>
          <span class="row-label">
            {{ exportFile ? 'Salva o condividi il backup' : busy ? 'Preparazione…' : 'Esporta backup' }}
          </span>
          <span v-if="exportFile" class="row-value">{{ formatBytes(exportFile.size) }}</span>
        </button>
        <label class="group-row with-icon" :class="{ disabled: busy }">
          <span class="row-icon"><AppIcon name="download" :size="17" /></span>
          <span class="row-label">Importa backup</span>
          <!-- niente "accept": su iOS alcuni filtri rendono i .json non selezionabili -->
          <input type="file" class="visually-hidden" :disabled="busy" @change="onImport" />
        </label>
      </div>
      <p v-if="message" class="group-footer" :class="`${messageType}-text`" role="status">
        {{ message }}
      </p>
      <p v-else class="group-footer">
        Il backup è un file JSON con tutti i desideri e le foto. Salvalo su File o iCloud Drive.
      </p>

      <!-- Informazioni -->
      <h2 class="group-header">Informazioni</h2>
      <dl class="group">
        <div class="group-row">
          <dt class="row-label">Desideri in lista</dt>
          <dd class="row-value">{{ wantedCount }}</dd>
        </div>
        <div class="group-row">
          <dt class="row-label">Comprati</dt>
          <dd class="row-value">{{ boughtCount }}</dd>
        </div>
        <div class="group-row">
          <dt class="row-label">Spazio usato</dt>
          <dd class="row-value">{{ formatBytes(storageUsed) }}</dd>
        </div>
        <div class="group-row">
          <dt class="row-label">Modalità</dt>
          <dd class="row-value">{{ isStandalone ? 'App installata' : 'Browser' }}</dd>
        </div>
      </dl>
      <p v-if="!isStandalone" class="group-footer">
        Per installare l’app su iPhone: in Safari tocca Condividi e poi “Aggiungi a schermata Home”.
      </p>
    </div>

    <!-- Nome utente -->
    <BottomSheet :open="usernameSheet.open" title="Nome utente" @close="usernameSheet.open = false">
      <form novalidate @submit.prevent="saveUsername">
        <div class="group">
          <label class="group-row">
            <span class="prefix">@</span>
            <input
              v-model="usernameSheet.value"
              class="row-input"
              type="text"
              aria-label="Nome utente"
              autocomplete="off"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
              maxlength="21"
            />
          </label>
        </div>
        <p class="group-footer">{{ USERNAME_RULE }}</p>
        <p v-if="usernameSheet.error" class="group-footer error-text" role="alert">
          {{ usernameSheet.error }}
        </p>
        <button
          type="submit"
          class="btn btn-primary btn-block sheet-submit"
          :disabled="usernameSheet.busy || !usernameSheet.value.trim()"
        >
          {{ usernameSheet.busy ? 'Salvataggio…' : 'Salva' }}
        </button>
      </form>
    </BottomSheet>

    <!-- Cambia password -->
    <BottomSheet :open="passwordSheet.open" title="Cambia password" @close="passwordSheet.open = false">
      <form novalidate @submit.prevent="savePassword">
        <!-- campo nascosto: dice al portachiavi iCloud per quale account salvare la password -->
        <input
          type="email"
          class="visually-hidden"
          autocomplete="username"
          :value="user?.email"
          readonly
          tabindex="-1"
          aria-hidden="true"
        />
        <div class="group">
          <div class="group-row">
            <PasswordField
              v-model="passwordSheet.value"
              label="Nuova password"
              placeholder="Nuova password (almeno 8 caratteri)"
              autocomplete="new-password"
              :minlength="8"
            />
          </div>
        </div>
        <p v-if="passwordSheet.error" class="group-footer error-text" role="alert">
          {{ passwordSheet.error }}
        </p>
        <button
          type="submit"
          class="btn btn-primary btn-block sheet-submit"
          :disabled="passwordSheet.busy || passwordSheet.value.length < 8"
        >
          {{ passwordSheet.busy ? 'Salvataggio…' : 'Cambia password' }}
        </button>
      </form>
    </BottomSheet>
  </div>
</template>

<style scoped>
.group-header.first {
  margin-top: 8px;
}

/* ---------- Immagine del profilo ---------- */

.profile-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 8px 0 4px;
  text-align: center;
}

.profile-avatar {
  box-shadow: var(--shadow-card);
}

.profile-name {
  margin-top: 12px;
  font-size: var(--fs-title);
  font-weight: 700;
  overflow-wrap: anywhere;
}

.profile-handle {
  color: var(--color-text-2);
  font-size: 15px;
}

.avatar-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 14px;
}

.avatar-actions label {
  cursor: pointer;
}

.avatar-message {
  max-width: 320px;
  margin-top: 10px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

dl {
  margin: 0;
}

dd {
  margin: 0;
}

.chevron {
  flex: none;
  transform: rotate(180deg);
  color: var(--color-text-3);
}

.prefix {
  color: var(--color-text-2);
}

.error-box {
  padding: 12px 16px;
}

.error-report {
  margin: 0;
  font-family: ui-monospace, 'SF Mono', Menlo, monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--color-text-2);
  user-select: text;
  -webkit-user-select: text;
}

.error-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}

.error-actions .btn {
  flex: 1;
}

.sheet-submit {
  margin-top: 16px;
}

.group-row:disabled,
.group-row.disabled {
  opacity: 0.4;
  pointer-events: none;
}
</style>
