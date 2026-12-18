<script setup>
import { ref, reactive, computed, onMounted, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import PasswordField from '@/components/PasswordField.vue'
import SyncBadge from '@/components/SyncBadge.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import AvatarCropper from '@/components/AvatarCropper.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { useAuth, USERNAME_RULE, DISPLAY_NAME_MAX } from '@/composables/useAuth'
import { useSync } from '@/composables/useSync'
import { useAvatar } from '@/composables/useAvatar'
import { useStandalone } from '@/composables/useStandalone'
import { useActionSheet } from '@/composables/useActionSheet'
import { formatBytes } from '@/utils/format'
import { prepareAvatarSource } from '@/utils/image'

const router = useRouter()
const { wishes, exportBackup, parseBackup, replaceAll } = useWishes()
const { user, profile, signOut, updateUsername, updateDisplayName, updatePassword } = useAuth()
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
const { ask, confirm } = useActionSheet()

const wantedCount = computed(() => wishes.value.filter((w) => w.stato === STATES.WANTED).length)
const boughtCount = computed(() => wishes.value.length - wantedCount.value)

/* ---------- Immagine del profilo ---------- */

const { myAvatar, hasAvatarSource, avatarBusy, saveCroppedAvatar, getAvatarSource, removeMyAvatar } = useAvatar()
const displayName = computed(() => profile.value?.display_name || profile.value?.username || user.value?.email || '')
const avatarMessage = ref('')
const avatarError = ref(false)
const fileInput = ref(null)
const preparing = ref(false)
const editor = shallowRef(null) // { source: Blob, crop } mentre l'editor di ritaglio è aperto

const showMessage = (text, isError = false) => {
  avatarMessage.value = text
  avatarError.value = isError
}

// "Cambia foto": senza foto apre subito la scelta (fotocamera o galleria);
// con una foto già impostata chiede cosa fare.
async function onChangePhoto() {
  if (!myAvatar.value) {
    fileInput.value?.click() // dentro il tocco: su iPhone non si può fare dopo un await
    return
  }
  const choice = await ask({
    title: 'Foto del profilo',
    actions: [
      // "run" apre la scelta della foto nel tocco stesso (vedi ActionSheet.vue)
      { label: 'Scegli nuova foto', value: 'new', run: () => fileInput.value?.click() },
      ...(hasAvatarSource.value ? [{ label: 'Modifica ritaglio', value: 'edit' }] : []),
      { label: 'Rimuovi foto', value: 'remove', destructive: true },
    ],
  })
  if (choice === 'edit') openSavedSource()
  else if (choice === 'remove') onAvatarRemove()
}

// Foto scelta: ridotta e girata nel verso giusto, poi si apre l'editor
async function onAvatarFile(event) {
  const file = event.target.files?.[0]
  event.target.value = '' // permette di riselezionare lo stesso file
  if (!file) return
  showMessage('')
  preparing.value = true
  try {
    const { blob } = await prepareAvatarSource(file)
    editor.value = { source: blob, crop: null }
  } catch {
    showMessage('Impossibile leggere questa immagine.', true)
  } finally {
    preparing.value = false
  }
}

// "Modifica ritaglio": riapre l'editor sulla foto di partenza salvata sul telefono
async function openSavedSource() {
  showMessage('')
  const saved = await getAvatarSource().catch(() => null)
  if (!saved) {
    showMessage('La foto di partenza non è più su questo telefono: scegline una nuova.', true)
    return
  }
  editor.value = { source: saved.blob, crop: saved.crop }
}

async function onCropDone({ blob, thumb, crop }) {
  const { source } = editor.value
  try {
    await saveCroppedAvatar({ blob, thumb, source, crop })
    editor.value = null
    showMessage(navigator.onLine ? '' : 'Foto salvata: verrà caricata appena torni online.')
  } catch (e) {
    editor.value = null
    showMessage(e.message, true)
  }
}

async function onAvatarRemove() {
  showMessage('')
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

// Nome visualizzato: quello che vedono gli amici (vuoto = il nome utente)
const nameSheet = reactive({ open: false, value: '', error: '', busy: false })
function openName() {
  const p = profile.value
  // se coincide con il nome utente non è stato scelto: il campo parte vuoto
  const value = p?.display_name && p.display_name !== p.username ? p.display_name : ''
  Object.assign(nameSheet, { open: true, value, error: '' })
}
async function saveName() {
  nameSheet.busy = true
  nameSheet.error = ''
  try {
    await updateDisplayName(nameSheet.value)
    nameSheet.open = false
    accountMessage.value = 'Nome aggiornato.'
  } catch (e) {
    nameSheet.error = e.message
  } finally {
    nameSheet.busy = false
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
          <button
            type="button"
            class="btn btn-tinted btn-small"
            :disabled="avatarBusy || preparing"
            @click="onChangePhoto"
          >
            {{ preparing ? 'Preparazione…' : avatarBusy ? 'Salvataggio…' : 'Cambia foto' }}
          </button>
          <!-- Senza "capture": su iPhone si sceglie tra fotocamera e libreria foto -->
          <input
            ref="fileInput"
            type="file"
            accept="image/*"
            class="visually-hidden"
            tabindex="-1"
            aria-hidden="true"
            @change="onAvatarFile"
          />
        </div>
        <p v-if="avatarMessage" class="avatar-message" :class="{ 'error-text': avatarError }" role="status">
          {{ avatarMessage }}
        </p>
      </section>

      <AvatarCropper
        v-if="editor"
        :source="editor.source"
        :initial-crop="editor.crop"
        @cancel="editor = null"
        @done="onCropDone"
      />

      <!-- Account -->
      <h2 class="group-header">Account</h2>
      <div class="group">
        <div class="group-row">
          <span class="row-label">Email</span>
          <span class="row-value">{{ user?.email }}</span>
        </div>
        <button type="button" class="group-row" @click="openName">
          <span class="row-label">Nome</span>
          <span class="row-value">{{ profile?.display_name || profile?.username || '—' }}</span>
          <AppIcon name="back" :size="16" class="chevron" />
        </button>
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

    <!-- Nome (visualizzato) -->
    <BottomSheet :open="nameSheet.open" title="Nome" @close="nameSheet.open = false">
      <form novalidate @submit.prevent="saveName">
        <div class="group">
          <label class="group-row">
            <input
              v-model="nameSheet.value"
              class="row-input"
              type="text"
              aria-label="Nome"
              :placeholder="profile?.username ?? ''"
              autocomplete="off"
              autocapitalize="words"
              :maxlength="DISPLAY_NAME_MAX"
              enterkeyhint="done"
            />
            <span class="name-count" aria-hidden="true">{{ nameSheet.value.length }}/{{ DISPLAY_NAME_MAX }}</span>
          </label>
        </div>
        <p class="group-footer">
          È il nome che vedono i tuoi amici, sopra il tuo @{{ profile?.username }}. Se lo lasci vuoto si usa il
          nome utente.
        </p>
        <p v-if="nameSheet.error" class="group-footer error-text" role="alert">
          {{ nameSheet.error }}
        </p>
        <button type="submit" class="btn btn-primary btn-block sheet-submit" :disabled="nameSheet.busy">
          {{ nameSheet.busy ? 'Salvataggio…' : 'Salva' }}
        </button>
      </form>
    </BottomSheet>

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

.name-count {
  flex: none;
  font-size: var(--fs-small);
  color: var(--color-text-3);
  font-variant-numeric: tabular-nums;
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
