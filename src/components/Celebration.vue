<script setup>
// Spunta animata + coriandoli leggeri, solo CSS.
const COLORS = ['var(--color-accent)', 'var(--color-amber)', '#7cc6fe', '#9be37c', '#f7a8d8']

const pieces = Array.from({ length: 22 }, (_, i) => {
  const angle = (i / 22) * Math.PI * 2 + Math.random() * 0.4
  const dist = 110 + Math.random() * 90
  return {
    '--x': `${Math.cos(angle) * dist}px`,
    '--y': `${Math.sin(angle) * dist - 40}px`,
    '--r': `${Math.round(Math.random() * 540 - 270)}deg`,
    '--d': `${Math.round(Math.random() * 120)}ms`,
    '--c': COLORS[i % COLORS.length],
    '--w': `${6 + Math.round(Math.random() * 4)}px`,
  }
})

defineProps({
  label: { type: String, default: 'Comprato!' },
})
</script>

<template>
  <div class="celebration" role="status" aria-live="polite">
    <div class="burst" aria-hidden="true">
      <span v-for="(style, i) in pieces" :key="i" class="piece" :style="style" />
    </div>
    <div class="badge">
      <svg viewBox="0 0 52 52" aria-hidden="true">
        <circle cx="26" cy="26" r="24" class="circle" />
        <path d="M15 27l7 7 15-16" class="tick" />
      </svg>
    </div>
    <p class="label">{{ label }}</p>
  </div>
</template>

<style scoped>
.celebration {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  background: color-mix(in srgb, var(--color-bg) 55%, transparent);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  animation: fade-in 0.2s ease both;
}

.badge {
  width: 96px;
  height: 96px;
  animation: pop 0.5s var(--ease-out) both;
}

svg {
  width: 100%;
  height: 100%;
}

.circle {
  fill: var(--color-accent-strong);
}

.tick {
  fill: none;
  stroke: var(--color-on-accent-strong);
  stroke-width: 4.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 36;
  stroke-dashoffset: 36;
  animation: draw 0.4s 0.25s ease-out forwards;
}

.label {
  font-size: var(--fs-title);
  font-weight: 600;
  animation: fade-in 0.3s 0.3s ease both;
}

.burst {
  position: absolute;
  top: 50%;
  left: 50%;
}

.piece {
  position: absolute;
  width: var(--w);
  height: calc(var(--w) * 1.6);
  border-radius: 2px;
  background: var(--c);
  opacity: 0;
  animation: fly 1s var(--d) cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
}

@keyframes pop {
  0% {
    transform: scale(0.3);
    opacity: 0;
  }
  60% {
    transform: scale(1.08);
    opacity: 1;
  }
  100% {
    transform: scale(1);
  }
}

@keyframes draw {
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes fly {
  0% {
    opacity: 1;
    transform: translate(0, 0) rotate(0);
  }
  80% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate(var(--x), calc(var(--y) + 60px)) rotate(var(--r));
  }
}

/* Con movimento ridotto: niente coriandoli, la spunta appare già disegnata */
@media (prefers-reduced-motion: reduce) {
  .burst {
    display: none;
  }
  .tick {
    stroke-dashoffset: 0;
  }
}
</style>
