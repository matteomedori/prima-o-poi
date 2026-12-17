<script setup>
// Logotipo "Prima o poi": l'icona dell'app (clessidra bianca su quadrato corallo,
// come sulla schermata Home) e il nome in Fraunces, con la "o" centrale in corsivo corallo.
// Si ridimensiona con `size` (px del testo); l'icona segue il testo.
defineProps({
  size: { type: Number, default: 34 },
})
</script>

<template>
  <span class="app-logo" :style="{ fontSize: `${size}px` }">
    <svg class="mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <rect width="100" height="100" rx="22" fill="#ff6b5b" />
      <rect x="20.1" y="12.95" width="59.8" height="9.1" rx="3.9" fill="#fff" />
      <rect x="20.1" y="77.95" width="59.8" height="9.1" rx="3.9" fill="#fff" />
      <path d="M25.3 20.1L74.7 20.1L55.2 50L74.7 79.9L25.3 79.9L44.8 50Z" fill="#fff" />
      <path d="M33.75 25.3L66.25 25.3L50 45.84Z" fill="#ff6b5b" />
      <path d="M50 54.16L66.25 74.7L33.75 74.7Z" fill="#ff6b5b" />
      <path d="M42.2 40.9L57.8 40.9L50 50Z" fill="#fff" />
      <rect x="48.83" y="52.6" width="2.34" height="11.7" rx="1.17" fill="#fff" />
      <path d="M33.75 75.35L66.25 75.35L50 62.35Z" fill="#fff" />
    </svg>
    <span class="wordmark">Prima <em>o</em> poi</span>
  </span>
</template>

<style scoped>
.app-logo {
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  line-height: 1;
  white-space: nowrap;
  color: var(--color-text);
}

/* Alta quanto le lettere maiuscole e le ascendenti del nome */
.mark {
  flex: none;
  width: 0.92em;
  height: 0.92em;
  /* ombra leggera solo nel tema chiaro: stacca il quadrato dallo sfondo */
  filter: drop-shadow(0 0.04em 0.08em rgba(209, 68, 50, 0.25));
}

.wordmark {
  font-family: 'Fraunces Logo', 'Iowan Old Style', Georgia, 'Times New Roman', serif;
  font-weight: 600;
  letter-spacing: -0.025em;
  /* le discendenti di "p" non spostano l'icona */
  padding-bottom: 0.06em;
}

.wordmark em {
  font-style: italic;
  color: var(--color-accent);
  /* il corsivo pende a destra: un filo di spazio per non toccare la "p" */
  padding-right: 0.03em;
}

@media (prefers-color-scheme: dark) {
  .mark {
    filter: none;
  }
}
</style>
