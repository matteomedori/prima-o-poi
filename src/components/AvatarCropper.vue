<script setup>
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { renderAvatar } from '@/utils/image'
import {
  MAX_ZOOM,
  minScale,
  clampState,
  zoomAt,
  panBy,
  cropRect,
  toSavedCrop,
  fromSavedCrop,
} from '@/utils/crop'

// Editor di ritaglio dell'avatar, a schermo intero (stile iOS):
// foto su sfondo scuro, maschera circolare, trascinamento con un dito, pinch con due,
// slider di zoom, rotellina del mouse e frecce della tastiera.
// Esporta un quadrato 512×512 JPEG: il cerchio è solo la guida visiva.
const props = defineProps({
  source: { type: Blob, required: true }, // foto già ridotta e nel verso giusto
  initialCrop: { type: Object, default: null }, // { zoom, cx, cy } per "Modifica ritaglio"
})
const emit = defineEmits(['cancel', 'done'])

const url = URL.createObjectURL(props.source)
const imgEl = ref(null)
const stage = ref(null)
const doneBtn = ref(null)

const imgW = ref(0)
const imgH = ref(0)
const circle = ref(0)
const view = ref({ scale: 1, x: 0, y: 0 })
const ready = ref(false)
const exporting = ref(false)
const errorMessage = ref('')

const minS = computed(() => (ready.value ? minScale(imgW.value, imgH.value, circle.value) : 1))
const zoom = computed(() => view.value.scale / minS.value) // 1 … MAX_ZOOM

const set = (next) => (view.value = next)
const dims = () => [imgW.value, imgH.value, circle.value]

/* ---------- Dimensioni: cerchio adattato allo spazio disponibile ---------- */

function measureCircle() {
  const rect = stage.value?.getBoundingClientRect()
  if (!rect) return 0
  return Math.max(160, Math.min(400, Math.min(rect.width, rect.height) - 48))
}

function layout() {
  if (!imgW.value) return
  const next = measureCircle()
  if (!next || next === circle.value) return
  // stesso ritaglio con il nuovo cerchio (es. telefono ruotato)
  const saved = circle.value ? toSavedCrop(view.value, imgW.value, imgH.value, circle.value) : props.initialCrop
  circle.value = next
  set(fromSavedCrop(saved, imgW.value, imgH.value, next))
}

function onImageLoad() {
  imgW.value = imgEl.value.naturalWidth
  imgH.value = imgEl.value.naturalHeight
  layout()
  ready.value = true
}

function onImageError() {
  errorMessage.value = 'Impossibile aprire questa foto.'
}

let resizeObserver = null
// Safari iOS: i gesti di zoom "nativi" ingrandirebbero la pagina invece della foto
const preventGesture = (e) => e.preventDefault()
const GESTURES = ['gesturestart', 'gesturechange', 'gestureend']
onMounted(async () => {
  for (const g of GESTURES) document.addEventListener(g, preventGesture, { passive: false })
  await nextTick()
  doneBtn.value?.focus({ preventScroll: true })
  resizeObserver = new ResizeObserver(layout)
  resizeObserver.observe(stage.value)
  window.addEventListener('keydown', onWindowKey)
})
onBeforeUnmount(() => {
  for (const g of GESTURES) document.removeEventListener(g, preventGesture)
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', onWindowKey)
  URL.revokeObjectURL(url)
})

/* ---------- Gesti: pointer events (un dito sposta, due dita zoomano) ---------- */

const pointers = new Map()
let gesture = null

function center() {
  const r = stage.value.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

function startGesture() {
  const pts = [...pointers.values()]
  gesture = { view: { ...view.value }, pts }
  if (pts.length >= 2) {
    const [a, b] = pts
    gesture.dist = Math.hypot(b.x - a.x, b.y - a.y) || 1
    gesture.mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
}

function onPointerDown(e) {
  if (!ready.value || exporting.value) return
  if (e.pointerType === 'mouse' && e.button !== 0) return
  stage.value.setPointerCapture?.(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  startGesture()
}

function onPointerMove(e) {
  if (!pointers.has(e.pointerId) || !gesture) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const pts = [...pointers.values()]
  if (pts.length === 1) {
    const start = gesture.pts[0]
    set(panBy(gesture.view, pts[0].x - start.x, pts[0].y - start.y, ...dims()))
  } else if (pts.length >= 2 && gesture.dist) {
    const [a, b] = pts
    const dist = Math.hypot(b.x - a.x, b.y - a.y)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const c = center()
    // zoom attorno al punto tra le dita all'inizio, poi spostamento con le dita
    const zoomed = zoomAt(
      gesture.view,
      gesture.view.scale * (dist / gesture.dist),
      gesture.mid.x - c.x,
      gesture.mid.y - c.y,
      ...dims(),
    )
    set(panBy(zoomed, mid.x - gesture.mid.x, mid.y - gesture.mid.y, ...dims()))
  }
}

function onPointerEnd(e) {
  if (!pointers.delete(e.pointerId)) return
  // il dito rimasto continua da dove si trova adesso
  if (pointers.size) startGesture()
  else gesture = null
}

/* ---------- Rotellina, slider, tastiera ---------- */

function onWheel(e) {
  if (!ready.value) return
  const c = center()
  // pinch sul trackpad arriva come rotellina con ctrlKey: più sensibile
  const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
  set(zoomAt(view.value, view.value.scale * factor, e.clientX - c.x, e.clientY - c.y, ...dims()))
}

function onSlider(e) {
  set(zoomAt(view.value, minS.value * Number(e.target.value), 0, 0, ...dims()))
}

const stepZoom = (k) => set(zoomAt(view.value, view.value.scale * k, 0, 0, ...dims()))

function onStageKey(e) {
  const step = e.shiftKey ? 40 : 10
  const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
  if (moves[e.key]) {
    e.preventDefault()
    set(panBy(view.value, ...moves[e.key], ...dims()))
  } else if (e.key === '+' || e.key === '=') {
    e.preventDefault()
    stepZoom(1.1)
  } else if (e.key === '-') {
    e.preventDefault()
    stepZoom(1 / 1.1)
  }
}

function onWindowKey(e) {
  if (e.key === 'Escape') emit('cancel')
}

/* ---------- Esportazione ---------- */

async function usePhoto() {
  if (!ready.value || exporting.value) return
  exporting.value = true
  errorMessage.value = ''
  try {
    const state = clampState(view.value, ...dims())
    const { blob, thumb } = await renderAvatar(imgEl.value, cropRect(state, ...dims()))
    emit('done', { blob, thumb, crop: toSavedCrop(state, ...dims()) })
  } catch {
    errorMessage.value = 'Non sono riuscito a preparare la foto. Riprova.'
    exporting.value = false
  }
}

const photoStyle = computed(() => ({
  width: `${imgW.value}px`,
  height: `${imgH.value}px`,
  marginLeft: `${-imgW.value / 2}px`,
  marginTop: `${-imgH.value / 2}px`,
  transform: `translate(${view.value.x}px, ${view.value.y}px) scale(${view.value.scale})`,
}))
const maskStyle = computed(() => ({ width: `${circle.value}px`, height: `${circle.value}px` }))
</script>

<template>
  <Teleport to="body">
    <div class="cropper" role="dialog" aria-modal="true" aria-labelledby="crop-title">
      <header class="crop-bar">
        <button type="button" class="crop-btn" :disabled="exporting" @click="emit('cancel')">Annulla</button>
        <h2 id="crop-title" class="crop-title">Sposta e ridimensiona</h2>
        <button
          ref="doneBtn"
          type="button"
          class="crop-btn strong"
          :disabled="!ready || exporting"
          @click="usePhoto"
        >
          {{ exporting ? 'Un momento…' : 'Usa foto' }}
        </button>
      </header>

      <div
        ref="stage"
        class="stage"
        tabindex="0"
        aria-label="Foto da ritagliare: trascina per spostarla, pizzica o usa lo slider per ingrandirla. Con la tastiera: frecce per spostare, + e − per lo zoom."
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerEnd"
        @pointercancel="onPointerEnd"
        @lostpointercapture="onPointerEnd"
        @wheel.prevent="onWheel"
        @keydown="onStageKey"
      >
        <img
          ref="imgEl"
          :src="url"
          alt=""
          class="photo"
          :class="{ ready }"
          :style="ready ? photoStyle : null"
          draggable="false"
          @load="onImageLoad"
          @error="onImageError"
        />
        <div v-if="ready" class="mask" :style="maskStyle" aria-hidden="true" />
      </div>

      <div class="controls">
        <p v-if="errorMessage" class="crop-error" role="alert">{{ errorMessage }}</p>
        <div class="zoom-row">
          <button type="button" class="zoom-btn" aria-label="Riduci" :disabled="!ready" @click="stepZoom(1 / 1.2)">
            <AppIcon name="minus" :size="20" />
          </button>
          <input
            class="zoom-slider"
            type="range"
            min="1"
            :max="MAX_ZOOM"
            step="0.01"
            :value="zoom"
            :disabled="!ready"
            aria-label="Zoom"
            :aria-valuetext="`${Math.round(zoom * 100)}%`"
            @input="onSlider"
          />
          <button type="button" class="zoom-btn" aria-label="Ingrandisci" :disabled="!ready" @click="stepZoom(1.2)">
            <AppIcon name="plus" :size="20" />
          </button>
        </div>
        <p class="hint">Trascina per spostare · pizzica per ingrandire</p>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cropper {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  flex-direction: column;
  background: #000;
  color: #fff;
  touch-action: none; /* niente scroll o zoom della pagina durante i gesti */
  overscroll-behavior: contain;
  user-select: none;
  -webkit-user-select: none;
}

/* Barra in alto: lontana dal badge di Netlify (in basso a destra) */
.crop-bar {
  position: relative;
  z-index: 2;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  min-height: calc(var(--header-h) + var(--safe-top) + 8px);
  padding: calc(var(--safe-top) + 4px) calc(12px + var(--safe-right)) 4px calc(12px + var(--safe-left));
  background: rgba(0, 0, 0, 0.55);
  -webkit-backdrop-filter: blur(20px);
  backdrop-filter: blur(20px);
}

.crop-bar > :first-child {
  justify-self: start;
}

.crop-bar > :last-child {
  justify-self: end;
}

.crop-title {
  font-size: 17px;
  font-weight: 600;
  text-align: center;
}

.crop-btn {
  min-height: 44px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  font-size: 16px;
  font-weight: 500;
  cursor: pointer;
}

.crop-btn.strong {
  background: #fff;
  color: #000;
  font-weight: 700;
}

.crop-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  cursor: grab;
  outline: none;
  touch-action: none;
}

.stage:active {
  cursor: grabbing;
}

.stage:focus-visible .mask {
  border-color: var(--color-accent);
}

.photo {
  position: absolute;
  left: 50%;
  top: 50%;
  max-width: none;
  transform-origin: center;
  will-change: transform;
  pointer-events: none;
  opacity: 0;
}

.photo.ready {
  opacity: 1;
}

/* Maschera circolare: fuori dal cerchio la foto è oscurata */
.mask {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  border: 2px solid rgba(255, 255, 255, 0.85);
  border-radius: 50%;
  box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.62);
  pointer-events: none;
}

.controls {
  position: relative;
  z-index: 2;
  padding: 12px calc(24px + var(--safe-right)) calc(16px + var(--safe-bottom)) calc(24px + var(--safe-left));
  background: rgba(0, 0, 0, 0.55);
}

.zoom-row {
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 420px;
  margin: 0 auto;
}

.zoom-btn {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.14);
  color: #fff;
  cursor: pointer;
}

.zoom-slider {
  flex: 1;
  min-width: 0;
  accent-color: #fff;
  touch-action: pan-x;
}

.hint {
  margin-top: 8px;
  text-align: center;
  font-size: var(--fs-small);
  color: rgba(255, 255, 255, 0.65);
}

.crop-error {
  margin-bottom: 8px;
  text-align: center;
  color: #ff8a80;
  font-size: 15px;
}
</style>
