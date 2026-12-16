<script setup>
import { ref, computed, onMounted } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import { useWishes, STATES } from '@/composables/useWishes'
import { useStandalone } from '@/composables/useStandalone'
import { useActionSheet } from '@/composables/useActionSheet'
import { formatBytes } from '@/utils/format'

const { wishes, exportBackup, parseBackup, replaceAll } = useWishes()
const { isStandalone } = useStandalone()
const { confirm } = useActionSheet()

const wantedCount = computed(() => wishes.value.filter((w) => w.stato === STATES.WANTED).length)
const boughtCount = computed(() => wishes.value.length - wantedCount.value)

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

/* ---------- Esportazione ---------- */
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

/* ---------- Importazione ---------- */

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
      message: `I ${wishes.value.length} desideri attuali verranno sostituiti. L’operazione non si può annullare.`,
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
      <h2 class="group-header first">Backup</h2>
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
  </div>
</template>

<style scoped>
.group-header.first {
  margin-top: 8px;
}

dl {
  margin: 0;
}

dd {
  margin: 0;
}

.group-row:disabled,
.group-row.disabled {
  opacity: 0.4;
  pointer-events: none;
}
</style>
