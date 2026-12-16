<script setup>
defineProps({
  illustration: { type: String, default: 'gift' }, // gift | search | bag | friends | lock
  title: { type: String, required: true },
  text: { type: String, default: '' },
})
</script>

<template>
  <div class="empty-state">
    <svg class="art" viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="52" class="halo" />

      <!-- Regalo -->
      <g v-if="illustration === 'gift'" class="stroke">
        <rect x="34" y="52" width="52" height="38" rx="6" class="fill" />
        <rect x="30" y="40" width="60" height="14" rx="5" class="fill" />
        <path d="M60 40v50" />
        <path d="M60 40c-6-12-20-14-20-5c0 5 10 5 20 5z" />
        <path d="M60 40c6-12 20-14 20-5c0 5-10 5-20 5z" />
      </g>

      <!-- Lente -->
      <g v-else-if="illustration === 'search'" class="stroke">
        <circle cx="54" cy="54" r="20" class="fill" />
        <path d="M69 69l14 14" />
        <path d="M47 50c2-4 6-6 10-6" class="soft" />
      </g>

      <!-- Due persone -->
      <g v-else-if="illustration === 'friends'" class="stroke">
        <circle cx="72" cy="48" r="11" class="fill" />
        <path d="M54 88v-4a18 18 0 0 1 36 0v4z" class="fill" />
        <circle cx="48" cy="52" r="12" class="fill" />
        <path d="M28 90v-4a20 20 0 0 1 40 0v4z" class="fill" />
      </g>

      <!-- Lucchetto -->
      <g v-else-if="illustration === 'lock'" class="stroke">
        <rect x="38" y="54" width="44" height="34" rx="7" class="fill" />
        <path d="M47 54V45a13 13 0 0 1 26 0v9" />
        <path d="M60 67v8" />
      </g>

      <!-- Borsa -->
      <g v-else class="stroke">
        <path d="M36 48h48l-4 40a5 5 0 0 1-5 4.5H45a5 5 0 0 1-5-4.5z" class="fill" />
        <path d="M49 54V44a11 11 0 0 1 22 0v10" />
      </g>

      <!-- Stelline -->
      <path class="spark s1" d="M96 26l2.5 6 6 2.5-6 2.5-2.5 6-2.5-6-6-2.5 6-2.5z" />
      <path class="spark s2" d="M22 78l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z" />
      <circle class="spark s3" cx="98" cy="84" r="3" />
    </svg>

    <h2>{{ title }}</h2>
    <p v-if="text">{{ text }}</p>
    <div v-if="$slots.default" class="action"><slot /></div>
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 32px 24px 48px;
  text-align: center;
  animation: rise 0.5s var(--ease-out) both;
}

.art {
  width: 132px;
  height: 132px;
  margin-bottom: 16px;
}

.halo {
  fill: var(--color-accent-soft);
}

.stroke {
  fill: none;
  stroke: var(--color-accent);
  stroke-width: 3.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.fill {
  fill: var(--color-surface);
}

.soft {
  opacity: 0.5;
}

.spark {
  fill: var(--color-amber);
  transform-box: fill-box;
  transform-origin: center;
  animation: twinkle 2.4s ease-in-out infinite;
}

.s2 {
  animation-delay: 0.8s;
  fill: var(--color-accent);
}

.s3 {
  animation-delay: 1.6s;
}

h2 {
  font-size: var(--fs-title);
  font-weight: 600;
}

p {
  max-width: 280px;
  margin-top: 8px;
  color: var(--color-text-2);
}

.action {
  margin-top: 24px;
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
}

@keyframes twinkle {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.4;
    transform: scale(0.7);
  }
}
</style>
