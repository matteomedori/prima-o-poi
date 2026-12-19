<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useSanta } from '@/composables/useSanta'
import { useGoBack } from '@/composables/useGoBack'
import { parsePrice } from '@/utils/format'

// Crea o modifica un gruppo Secret Santa (foglio dal basso, come il form dei desideri).
const props = defineProps({
  groupId: { type: String, default: null },
})

const router = useRouter()
const goBack = useGoBack()
const { groupState, loadGroup, createGroup, updateGroup, online } = useSanta()

const isEdit = computed(() => !!props.groupId)
const EMOJIS = ['🎁', '🎄', '🎅', '⛄️', '🦌', '⭐️', '🍪', '🔔', '❄️', '🧦']
const NAME_MAX = 60

const form = reactive({ name: '', emoji: '🎁', budget: '', exchangeDate: '', location: '', notes: '' })
const saving = ref(false)
const error = ref('')
const nameError = ref(false)
const notFound = ref(false)

function fill(g) {
  Object.assign(form, {
    name: g.name,
    emoji: g.emoji,
    budget: g.budget == null ? '' : String(g.budget).replace('.', ','),
    exchangeDate: g.exchangeDate ?? '',
    location: g.location,
    notes: g.notes,
  })
}

onMounted(async () => {
  if (!isEdit.value) return
  const s = groupState(props.groupId)
  if (s.data) fill(s.data.group)
  await loadGroup(props.groupId)
  if (s.missing || (s.loaded && !s.data?.group.isOrganizer)) notFound.value = true
  else if (s.data) fill(s.data.group)
})

const backTarget = computed(() => (isEdit.value ? `/santa/${props.groupId}` : '/santa'))
const budgetValue = computed(() => (form.budget.trim() ? parsePrice(form.budget) : null))
const budgetInvalid = computed(() => !!form.budget.trim() && budgetValue.value == null)

async function save() {
  error.value = ''
  nameError.value = !form.name.trim()
  if (nameError.value || budgetInvalid.value || saving.value) return
  saving.value = true
  try {
    const fields = { ...form, budget: budgetValue.value }
    if (isEdit.value) {
      await updateGroup(props.groupId, fields)
      goBack(backTarget.value)
    } else {
      const id = await createGroup(fields)
      router.replace(`/santa/${id}`)
    }
  } catch (e) {
    error.value = e.message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="form-sheet">
    <header class="sheet-bar">
      <button type="button" class="bar-btn" @click="goBack(backTarget)">Annulla</button>
      <span class="sheet-title">{{ isEdit ? 'Modifica gruppo' : 'Nuovo gruppo' }}</span>
      <button type="submit" form="santa-form" class="bar-btn strong" :disabled="saving || !online || notFound">
        {{ saving ? 'Salvo…' : isEdit ? 'Salva' : 'Crea' }}
      </button>
    </header>

    <div v-if="notFound" class="not-found">Solo l’organizzatore può modificare il gruppo.</div>

    <form v-else id="santa-form" class="fields" novalidate @submit.prevent="save">
      <p v-if="!online" class="notice-bar" role="status">
        <span class="dot" aria-hidden="true" />
        Sei offline: per salvare serve la connessione.
      </p>

      <div class="preview" aria-hidden="true">{{ form.emoji }}</div>
      <div class="emojis" role="radiogroup" aria-label="Emoji del gruppo">
        <button
          v-for="e in EMOJIS"
          :key="e"
          type="button"
          role="radio"
          class="emoji-btn"
          :class="{ active: form.emoji === e }"
          :aria-checked="form.emoji === e"
          @click="form.emoji = e"
        >
          {{ e }}
        </button>
      </div>

      <h2 id="santa-name-label" class="group-header">Nome <span aria-hidden="true">*</span></h2>
      <div class="group" :class="{ invalid: nameError }">
        <div class="group-row">
          <input
            v-model="form.name"
            class="row-input"
            type="text"
            :maxlength="NAME_MAX"
            placeholder="Es. Natale con gli amici"
            aria-labelledby="santa-name-label"
            aria-required="true"
            :aria-invalid="nameError"
            autocomplete="off"
          />
        </div>
      </div>
      <p v-if="nameError" class="group-footer error-text" role="alert">Dai un nome al gruppo</p>

      <h2 class="group-header">Scambio dei regali</h2>
      <div class="group">
        <label class="group-row">
          <span class="row-label">Data</span>
          <input v-model="form.exchangeDate" class="row-input date" type="date" aria-label="Data dello scambio" />
        </label>
        <label class="group-row">
          <span class="row-label">Budget</span>
          <input
            v-model="form.budget"
            class="row-input right"
            type="text"
            inputmode="decimal"
            placeholder="Es. 30 €"
            aria-label="Budget"
            :aria-invalid="budgetInvalid"
          />
        </label>
        <label class="group-row">
          <span class="row-label">Luogo</span>
          <input
            v-model="form.location"
            class="row-input right"
            type="text"
            maxlength="120"
            placeholder="Es. A casa di Giulia"
            aria-label="Luogo"
          />
        </label>
      </div>
      <p v-if="budgetInvalid" class="group-footer error-text" role="alert">Il budget non è un importo valido.</p>

      <h2 class="group-header">Note</h2>
      <div class="group">
        <textarea
          v-model="form.notes"
          class="notes"
          rows="4"
          maxlength="1000"
          placeholder="Regole, idee, orario…"
          aria-label="Note"
        />
      </div>

      <p v-if="error" class="group-footer error-text" role="alert">{{ error }}</p>
      <p v-if="!isEdit" class="group-footer">
        Dopo averlo creato potrai invitare gli amici, o chiunque con un link, e fare l’estrazione.
      </p>
    </form>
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

.sheet-bar > :last-child {
  justify-self: end;
}

.sheet-title {
  font-size: 17px;
  font-weight: 600;
}

.not-found {
  padding: 48px 24px;
  text-align: center;
  color: var(--color-text-2);
}

.fields {
  padding: 16px calc(var(--gutter) + var(--safe-right)) calc(32px + var(--safe-bottom))
    calc(var(--gutter) + var(--safe-left));
}

.preview {
  width: 88px;
  height: 88px;
  margin: 8px auto 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 24px;
  background: var(--color-accent-soft);
  font-size: 52px;
  line-height: 1;
}

.emojis {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}

.emoji-btn {
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 12px;
  background: var(--color-surface);
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
  box-shadow: inset 0 0 0 0.5px var(--color-separator);
}

.emoji-btn.active {
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 2px var(--color-accent);
}

.group.invalid {
  box-shadow: var(--shadow-card), inset 0 0 0 1.5px var(--color-danger);
}

.row-label {
  flex: none !important;
  min-width: 72px;
}

.right {
  text-align: right;
}

.date {
  text-align: right;
  min-height: 44px;
}

.notes {
  display: block;
  width: 100%;
  min-height: 112px;
  padding: 12px 16px;
  border: 0;
  background: none;
  color: var(--color-text);
  font-size: var(--fs-body);
  resize: vertical;
  outline: none;
}
</style>
