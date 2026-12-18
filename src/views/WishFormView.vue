<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import WishPhoto from '@/components/WishPhoto.vue'
import CategoryChips from '@/components/CategoryChips.vue'
import { useWishes, PRIORITIES } from '@/composables/useWishes'
import { useGoBack } from '@/composables/useGoBack'
import { useActionSheet } from '@/composables/useActionSheet'
import { useLinkPreview, previewUrl } from '@/composables/useLinkPreview'
import { PRIORITY_LABELS, parsePrice, extractUrl } from '@/utils/format'
import { resizeImage } from '@/utils/image'

const props = defineProps({
  id: { type: String, default: null },
})

const { loaded, categories, getWish, addWish, updateWish } = useWishes()
const goBack = useGoBack()

const isEdit = computed(() => !!props.id)
const backTarget = computed(() => (isEdit.value ? `/desiderio/${props.id}` : '/'))

const form = reactive({
  nome: '',
  link: '',
  prezzo: '',
  categoria: '',
  priorita: 'media',
  note: '',
  foto: null,
  visibleToFriends: true,
})
const errors = reactive({ prezzo: '' })
const notFound = ref(false)
const saving = ref(false)
const saveError = ref('')

// Senza nome il pulsante Salva sembra disattivato ma resta toccabile:
// toccandolo si evidenzia il campo nome con un messaggio.
const hasName = computed(() => !!form.nome.trim())
const blocked = computed(() => saving.value || photoBusy.value || notFound.value)
const canSave = computed(() => hasName.value && !blocked.value)

/* ---------- Nome ---------- */

const nameInput = ref(null)
const nameError = ref(false)
const nameShake = ref(false)
watch(hasName, (ok) => ok && (nameError.value = false))

async function flagMissingName() {
  nameError.value = true
  nameShake.value = false
  await nextTick()
  nameShake.value = true // riparte l'animazione anche se già evidenziato
  nameInput.value?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  nameInput.value?.focus({ preventScroll: true })
}

// Nuovo desiderio: cursore subito sul nome, ma solo con mouse e tastiera fisica.
// Su iPhone aprirebbe la tastiera e coprirebbe la foto.
const isDesktop = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
onMounted(() => {
  if (!isEdit.value && isDesktop()) nameInput.value?.focus({ preventScroll: true })
})

// In modifica, riempie il form appena i dati sono caricati
watch(
  loaded,
  (ok) => {
    if (!ok || !props.id) return
    const wish = getWish(props.id)
    if (!wish) {
      notFound.value = true
      return
    }
    Object.assign(form, {
      nome: wish.nome,
      link: wish.link,
      prezzo: wish.prezzo == null ? '' : String(wish.prezzo).replace('.', ','),
      categoria: wish.categoria,
      priorita: wish.priorita,
      note: wish.note,
      foto: wish.foto,
      visibleToFriends: wish.visibleToFriends !== false,
    })
  },
  { immediate: true },
)

/* ---------- Link ---------- */

const linkInput = ref(null)
const pasteHint = ref('')

async function pasteLink() {
  pasteHint.value = ''
  try {
    // Disponibile solo in HTTPS; su iOS compare il pulsante "Incolla" da confermare
    if (!navigator.clipboard?.readText) throw new Error('unsupported')
    const text = await navigator.clipboard.readText()
    if (!text.trim()) {
      pasteHint.value = 'Gli appunti sono vuoti.'
      return
    }
    form.link = extractUrl(text)
    if (!isEdit.value) linkPreview.runNow()
  } catch {
    pasteHint.value = 'Non riesco a leggere gli appunti: tieni premuto nel campo e scegli "Incolla".'
    linkInput.value?.focus()
  }
}

// Se viene incollato un testo con un link dentro, tiene solo il link
const cleanLink = () => (form.link = extractUrl(form.link))

/* ---------- Anteprima dal link: nome, foto e prezzo ---------- */

const { confirm } = useActionSheet()
const linkPreview = useLinkPreview(form)
const preview = linkPreview.state
const hasPreviewableLink = computed(() => !!previewUrl(form.link))

// Nuovo desiderio: compila da solo i campi vuoti. In modifica solo con il pulsante.
watch(
  () => form.link,
  () => {
    if (!isEdit.value) linkPreview.onLinkInput()
  },
)
onBeforeUnmount(linkPreview.cancel)

const FIELD_NAMES = { nome: 'nome', prezzo: 'prezzo', foto: 'foto' }
const listItems = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} e ${items.at(-1)}` : (items[0] ?? '')

function refreshFromLink() {
  linkPreview.refreshFromLink((changes, site) =>
    confirm({
      title: 'Aggiornare con i dettagli del link?',
      message: `Verranno sostituiti ${listItems(changes.map((c) => FIELD_NAMES[c]))} con quelli trovati su ${site}. Potrai annullare prima di salvare.`,
      confirmLabel: 'Aggiorna',
      destructive: false,
    }),
  )
}

/* ---------- Foto ---------- */

const photoBusy = ref(false)
const photoError = ref('')

async function onPhotoChange(event) {
  const file = event.target.files?.[0]
  event.target.value = '' // permette di riselezionare lo stesso file
  if (!file) return
  photoBusy.value = true
  photoError.value = ''
  try {
    form.foto = await resizeImage(file, { maxSize: 1024, quality: 0.8 })
  } catch {
    photoError.value = 'Impossibile leggere questa immagine.'
  } finally {
    photoBusy.value = false
  }
}

/* ---------- Salvataggio ---------- */

async function save() {
  if (blocked.value) return
  if (!hasName.value) {
    flagMissingName()
    return
  }
  const prezzo = parsePrice(form.prezzo)
  errors.prezzo = form.prezzo.trim() && prezzo == null ? 'Inserisci un prezzo valido, es. 29,90.' : ''
  if (errors.prezzo) return

  saving.value = true
  saveError.value = ''
  try {
    const data = { ...form, link: extractUrl(form.link), prezzo }
    if (isEdit.value) await updateWish(props.id, data)
    else await addWish(data)
    goBack(backTarget.value)
  } catch (e) {
    saveError.value = `Salvataggio non riuscito: ${e.message}`
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="form-sheet">
    <header class="sheet-bar">
      <button type="button" class="bar-btn" @click="goBack(backTarget)">Annulla</button>
      <span class="sheet-title">{{ isEdit ? 'Modifica' : 'Nuovo desiderio' }}</span>
      <button
        type="submit"
        form="wish-form"
        class="bar-btn strong"
        :class="{ 'looks-disabled': !hasName }"
        :disabled="blocked"
        :aria-disabled="!canSave"
      >
        {{ saving ? 'Salvo…' : 'Salva' }}
      </button>
    </header>

    <div v-if="notFound" class="not-found">Desiderio non trovato.</div>

    <form v-else id="wish-form" novalidate @submit.prevent="save">
      <!-- Foto a tutta larghezza: tocca per cambiarla -->
      <div class="photo-area">
        <label class="photo-picker" :class="{ busy: photoBusy }">
          <WishPhoto v-if="form.foto" :blob="form.foto" :name="form.nome" class="photo" />
          <!-- Senza foto: sfondo neutro, niente gradiente -->
          <span v-else class="photo photo-empty">
            <AppIcon name="camera" :size="36" :stroke-width="1.5" />
            <span>{{ photoBusy ? 'Elaborazione…' : 'Tocca per aggiungere una foto' }}</span>
          </span>
          <span v-if="form.foto" class="photo-pill">
            <AppIcon name="camera" :size="18" :stroke-width="1.8" />
            {{ photoBusy ? 'Elaborazione…' : 'Cambia foto' }}
          </span>
          <input
            type="file"
            accept="image/*"
            class="visually-hidden"
            :disabled="photoBusy"
            @change="onPhotoChange"
          />
        </label>
        <button
          v-if="form.foto && !photoBusy"
          type="button"
          class="remove-photo"
          aria-label="Rimuovi foto"
          @click="form.foto = null"
        >
          <AppIcon name="close" :size="16" :stroke-width="2.5" />
        </button>
      </div>

      <div class="fields">
        <p v-if="photoError" class="error-text pad">{{ photoError }}</p>

        <h2 id="name-label" class="group-header first">Nome <span aria-hidden="true">*</span></h2>
        <div class="group name-group" :class="{ invalid: nameError, shake: nameShake }" @animationend="nameShake = false">
          <input
            ref="nameInput"
            v-model="form.nome"
            class="row-input name-input"
            type="text"
            placeholder="Es. Cuffie wireless"
            aria-labelledby="name-label"
            aria-required="true"
            :aria-invalid="nameError"
            :aria-describedby="nameError ? 'name-error' : undefined"
            autocomplete="off"
            enterkeyhint="next"
          />
        </div>
        <p v-if="nameError" id="name-error" class="group-footer error-text" role="alert">
          Dai un nome al desiderio
        </p>

        <h2 class="group-header">Link e prezzo</h2>

        <div class="group">
          <div class="group-row">
            <input
              ref="linkInput"
              v-model="form.link"
              class="row-input"
              type="url"
              inputmode="url"
              placeholder="Link"
              aria-label="Link"
              autocomplete="off"
              autocapitalize="off"
              @blur="cleanLink"
            />
            <button type="button" class="bar-btn paste" @click="pasteLink">Incolla link</button>
          </div>
          <!-- Anteprima dal link: stato della ricerca, "Annulla" e aggiornamento esplicito -->
          <div v-if="preview.status === 'loading'" class="group-row preview-row" role="status">
            <span class="spinner" aria-hidden="true" />
            <span class="preview-text">Cerco i dettagli…</span>
          </div>
          <div v-else-if="preview.status === 'done'" class="group-row preview-row done" role="status">
            <AppIcon name="check" :size="16" :stroke-width="2.6" class="preview-icon" />
            <span class="preview-text">Dettagli presi da {{ preview.siteName }}</span>
            <button type="button" class="bar-btn undo" @click="linkPreview.undo()">Annulla</button>
          </div>
          <div v-else-if="preview.status === 'error'" class="group-row preview-row muted" role="status">
            <span class="preview-text">{{ preview.message }}</span>
          </div>
          <button
            v-if="isEdit && hasPreviewableLink && preview.status !== 'loading'"
            type="button"
            class="group-row preview-row refresh"
            @click="refreshFromLink"
          >
            <AppIcon name="download" :size="17" class="preview-icon" />
            <span class="preview-text">Aggiorna dai dettagli del link</span>
          </button>
          <label class="group-row">
            <span class="row-label">Prezzo</span>
            <input
              v-model="form.prezzo"
              class="row-input price-input"
              type="text"
              inputmode="decimal"
              placeholder="0,00"
              autocomplete="off"
            />
            <span class="suffix">€</span>
          </label>
        </div>
        <p v-if="pasteHint" class="group-footer">{{ pasteHint }}</p>
        <p v-if="errors.prezzo" class="group-footer error-text">{{ errors.prezzo }}</p>

        <h2 class="group-header">Categoria</h2>
        <div class="group">
          <div class="group-row">
            <input
              v-model="form.categoria"
              class="row-input"
              type="text"
              list="categorie"
              placeholder="Es. Casa, Libri, Viaggi"
              aria-label="Categoria"
              autocomplete="off"
            />
            <datalist id="categorie">
              <option v-for="c in categories" :key="c" :value="c" />
            </datalist>
          </div>
        </div>
        <div v-if="categories.length" class="category-chips">
          <CategoryChips v-model="form.categoria" :categories="categories" :show-all="false" />
        </div>

        <h2 class="group-header" id="priority-label">Priorità</h2>
        <div class="segmented priority" role="radiogroup" aria-labelledby="priority-label">
          <button
            v-for="p in PRIORITIES"
            :key="p"
            type="button"
            role="radio"
            :aria-checked="form.priorita === p"
            :class="[p, { active: form.priorita === p }]"
            @click="form.priorita = p"
          >
            <span class="dot" aria-hidden="true" />
            {{ PRIORITY_LABELS[p] }}
          </button>
        </div>

        <h2 class="group-header">Note</h2>
        <div class="group">
          <textarea
            v-model="form.note"
            class="notes"
            rows="4"
            placeholder="Taglia, colore, idee…"
            aria-label="Note"
          />
        </div>

        <h2 class="group-header">Amici</h2>
        <div class="group">
          <label class="group-row">
            <span class="row-label">Visibile agli amici</span>
            <input v-model="form.visibleToFriends" type="checkbox" role="switch" class="switch" />
          </label>
        </div>
        <p class="group-footer">
          {{
            form.visibleToFriends
              ? 'I tuoi amici lo vedono nella tua lista, ma non possono modificarlo.'
              : 'Solo tu puoi vedere questo desiderio.'
          }}
        </p>

        <p v-if="saveError" class="error-text pad">{{ saveError }}</p>

        <button
          type="submit"
          class="btn btn-primary btn-block save"
          :class="{ 'looks-disabled': !hasName }"
          :disabled="blocked"
          :aria-disabled="!canSave"
        >
          {{ saving ? 'Salvataggio…' : isEdit ? 'Salva modifiche' : 'Aggiungi alla lista' }}
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
/* ---------- Anteprima dal link ---------- */

.preview-row {
  min-height: 44px;
  gap: 10px;
  font-size: 15px;
  color: var(--color-text-2);
}

.preview-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.preview-row.done {
  color: var(--color-text);
}

.preview-row.done .preview-icon {
  color: var(--color-success);
}

.preview-row.refresh {
  color: var(--color-accent);
  font-weight: 500;
}

.undo {
  flex: none;
}

.spinner {
  flex: none;
  width: 16px;
  height: 16px;
  border: 2px solid var(--color-separator);
  border-top-color: var(--color-accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation-duration: 2.4s;
  }
}

/* Foglio a schermo intero sopra la pagina corrente (vedi transizione sheet-up) */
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

/* ---------- Foto ---------- */

.photo-area {
  position: relative;
}

.photo-picker {
  position: relative;
  display: block;
  cursor: pointer;
}

.photo {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  max-height: 45dvh;
}

.photo-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: var(--color-surface);
  color: var(--color-text-2);
  font-size: 15px;
  font-weight: 500;
  box-shadow: inset 0 -0.5px 0 var(--color-separator);
  transition: background-color 0.15s ease;
}

.photo-picker:active .photo-empty {
  background: var(--color-fill);
}

.photo-pill {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--radius-pill);
  background: rgba(0, 0, 0, 0.38);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  color: #fff;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  transition: transform 0.15s ease;
}

.photo-picker:active .photo-pill {
  transform: translateX(-50%) scale(0.96);
}

.photo-picker.busy .photo {
  opacity: 0.6;
}

.remove-photo {
  position: absolute;
  top: 12px;
  right: calc(12px + var(--safe-right));
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.38);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  color: #fff;
  cursor: pointer;
}

/* ---------- Campi ---------- */

.fields {
  padding: 8px calc(var(--gutter) + var(--safe-right)) calc(32px + var(--safe-bottom))
    calc(var(--gutter) + var(--safe-left));
}

.pad {
  padding: 8px 4px 0;
}

/* Nome: un campo vero, nella sua card, con bordo evidente quando è attivo */
.group-header.first {
  margin-top: 16px;
}

.name-group {
  transition: box-shadow 0.15s ease;
}

.name-group:focus-within {
  box-shadow:
    0 0 0 2px var(--color-accent),
    var(--shadow-card);
}

.name-group.invalid {
  box-shadow:
    0 0 0 2px var(--color-danger),
    var(--shadow-card);
}

.name-group.shake {
  animation: shake 0.36s ease;
}

@keyframes shake {
  20%,
  60% {
    transform: translateX(-6px);
  }
  40%,
  80% {
    transform: translateX(6px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .name-group.shake {
    animation: none;
  }
}

.name-input {
  width: 100%;
  min-height: 52px;
  padding: 0 16px;
  font-size: 18px;
  font-weight: 600;
  caret-color: var(--color-accent);
}

/* Salva senza nome: sembra disattivato, ma il tocco evidenzia il campo */
.looks-disabled {
  opacity: 0.4;
}

.bar-btn.looks-disabled {
  opacity: 1;
  color: var(--color-text-3);
}

.paste {
  font-size: 15px;
  font-weight: 600;
}

.price-input {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.suffix {
  color: var(--color-text-2);
}

.category-chips {
  margin-top: 12px;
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

/* Priorità: segmented control col colore della priorità */
.priority .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--p);
}

.priority .alta {
  --p: var(--color-accent-strong);
  --on-p: var(--color-on-accent-strong);
}
.priority .media {
  --p: var(--color-amber);
  --on-p: #3a2600;
}
.priority .bassa {
  --p: var(--color-gray);
  --on-p: #1c1c1e;
}

.priority button.active {
  background: var(--p);
  color: var(--on-p);
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
}

.priority button.active .dot {
  background: currentColor;
  opacity: 0.7;
}

.save {
  margin-top: 32px;
}
</style>
