<script setup>
import { ref, computed, onBeforeUnmount } from 'vue'
import UserAvatar from './UserAvatar.vue'

// "Fai il regalo a… 🎁": la prima volta il nome è dentro un pacco regalo da aprire
// con un tocco; dopo (revealed) si vede subito.
const props = defineProps({
  name: { type: String, required: true },
  username: { type: String, default: '' },
  avatar: { type: Blob, default: null },
  revealed: { type: Boolean, default: false },
})
const emit = defineEmits(['revealed'])

const OPEN_MS = 900
const phase = ref(props.revealed ? 'shown' : 'closed') // closed | opening | shown
const shown = computed(() => phase.value === 'shown')
let timer = null

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function open() {
  if (phase.value !== 'closed') return
  phase.value = 'opening'
  navigator.vibrate?.(20)
  timer = setTimeout(
    () => {
      phase.value = 'shown'
      emit('revealed')
    },
    reducedMotion() ? 0 : OPEN_MS,
  )
}

onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <section class="reveal" :class="phase" aria-live="polite">
    <p class="kicker">Fai il regalo a… <span aria-hidden="true">🎁</span></p>

    <button
      v-if="!shown"
      type="button"
      class="gift"
      :disabled="phase !== 'closed'"
      aria-label="Apri il pacco e scopri a chi fai il regalo"
      @click="open"
    >
      <span class="box" aria-hidden="true">
        <span class="lid"><span class="bow" /></span>
        <span class="body" />
        <span class="ribbon" />
      </span>
      <span class="hint">{{ phase === 'opening' ? 'Apro…' : 'Tocca per scoprirlo' }}</span>
    </button>

    <div v-else class="person">
      <UserAvatar :name="name" :blob="avatar" :size="96" />
      <h2 class="name">{{ name }}</h2>
      <p v-if="username" class="handle">@{{ username }}</p>
      <p class="secret">È un segreto: solo tu sai di averlo pescato.</p>
    </div>
  </section>
</template>

<style scoped>
.reveal {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 20px 16px 24px;
  border-radius: var(--radius-card);
  background:
    radial-gradient(circle at 20% 0%, color-mix(in srgb, var(--color-accent) 22%, transparent), transparent 60%),
    var(--color-surface);
  box-shadow: var(--shadow-card);
  text-align: center;
}

.kicker {
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text-2);
}

/* ---------- Il pacco ---------- */

.gift {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding: 16px 32px 4px;
  border: 0;
  background: none;
  color: var(--color-text);
  cursor: pointer;
}

.box {
  position: relative;
  display: block;
  width: 132px;
  height: 120px;
}

.body {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 0;
  height: 82px;
  border-radius: 10px;
  background: linear-gradient(160deg, var(--color-accent), var(--color-accent-strong));
  box-shadow: 0 10px 24px color-mix(in srgb, var(--color-accent-strong) 35%, transparent);
}

.ribbon {
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 18px;
  height: 82px;
  margin-left: -9px;
  background: var(--color-amber);
}

.lid {
  position: absolute;
  left: 0;
  right: 0;
  top: 10px;
  height: 30px;
  border-radius: 8px;
  background: linear-gradient(160deg, var(--color-accent), var(--color-accent-strong));
  box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.08);
  transform-origin: 20% 100%;
  transition: transform 0.7s var(--ease-out), opacity 0.7s ease;
}

/* nastro del coperchio */
.lid::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 0;
  bottom: 0;
  width: 18px;
  margin-left: -9px;
  background: var(--color-amber);
}

.bow {
  position: absolute;
  left: 50%;
  top: -22px;
  width: 44px;
  height: 24px;
  margin-left: -22px;
}

.bow::before,
.bow::after {
  content: '';
  position: absolute;
  top: 0;
  width: 22px;
  height: 22px;
  border: 6px solid var(--color-amber);
  border-radius: 50% 50% 0 50%;
}

.bow::before {
  left: 0;
  transform: rotate(-15deg);
}

.bow::after {
  right: 0;
  border-radius: 50% 50% 50% 0;
  transform: rotate(15deg);
}

.closed .box {
  animation: wiggle 2.8s ease-in-out 1s infinite;
}

.opening .lid {
  transform: translate(-18px, -70px) rotate(-28deg);
  opacity: 0;
}

.opening .box {
  animation: pop 0.9s var(--ease-out) forwards;
}

.hint {
  font-size: var(--fs-small);
  font-weight: 600;
  color: var(--color-accent-strong);
}

/* ---------- La persona ---------- */

.person {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding-top: 8px;
  animation: appear 0.5s var(--ease-out) both;
}

.name {
  margin-top: 10px;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

.handle {
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

.secret {
  margin-top: 6px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
}

@keyframes wiggle {
  0%,
  86%,
  100% {
    transform: rotate(0);
  }
  89% {
    transform: rotate(-5deg);
  }
  93% {
    transform: rotate(5deg);
  }
  96% {
    transform: rotate(-2deg);
  }
}

@keyframes pop {
  0% {
    transform: scale(1);
  }
  40% {
    transform: scale(1.08);
  }
  100% {
    transform: scale(0.6);
    opacity: 0;
  }
}

@keyframes appear {
  from {
    opacity: 0;
    transform: scale(0.85);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
