<script setup>
import { computed, useSlots } from 'vue'
import { useScroll } from '@/composables/useScroll'

const props = defineProps({
  title: { type: String, required: true },
  // Home: logotipo al posto del titolo (slot "title" e "bar-title"), informazioni più discrete
  brand: { type: Boolean, default: false },
})

const slots = useSlots()
const hasBarButtons = computed(() => !!(slots.left || slots.right))

const { y } = useScroll()
// Il titolo grande è alto circa 44px: oltre, compare la barra compatta
const collapseAt = computed(() => (hasBarButtons.value ? 44 : 40))
const collapsed = computed(() => y.value > collapseAt.value)
const largeOpacity = computed(() => Math.max(0, 1 - y.value / (collapseAt.value + 8)))
</script>

<template>
  <header class="page-header" :class="{ 'with-buttons': hasBarButtons, brand: props.brand }">
    <!-- Barra compatta: trasparente in cima, sfocata quando si scrolla -->
    <div class="bar" :class="{ collapsed }">
      <div class="bar-inner">
        <div class="side"><slot name="left" /></div>
        <span class="bar-title" aria-hidden="true"><slot name="bar-title">{{ props.title }}</slot></span>
        <div class="side right"><slot name="right" /></div>
      </div>
    </div>

    <div class="large" :style="{ opacity: largeOpacity }">
      <h1><slot name="title">{{ props.title }}</slot></h1>
      <p v-if="slots.subtitle" class="subtitle"><slot name="subtitle" /></p>
      <div v-if="slots.meta" class="meta"><slot name="meta" /></div>
    </div>
  </header>
</template>

<style scoped>
.bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 40;
  padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
  pointer-events: none;
  transition: background-color 0.25s ease, box-shadow 0.25s ease;
}

.bar.collapsed {
  pointer-events: auto;
  background: var(--color-bar);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  box-shadow: inset 0 -0.5px 0 var(--color-separator);
}

.bar-inner {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  height: var(--header-h);
  padding: 0 12px;
}

.side {
  display: flex;
  align-items: center;
  pointer-events: auto;
}

.right {
  justify-content: flex-end;
}

.bar-title {
  font-size: 17px;
  font-weight: 600;
  opacity: 0;
  transform: translateY(4px);
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.collapsed .bar-title {
  opacity: 1;
  transform: none;
}

.large {
  padding: calc(var(--safe-top) + 16px) calc(var(--gutter) + var(--safe-right)) 16px
    calc(var(--gutter) + var(--safe-left));
}

.with-buttons .large {
  padding-top: calc(var(--safe-top) + var(--header-h));
}

h1 {
  font-size: var(--fs-large);
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: -0.02em;
}

.meta {
  margin-top: 4px;
}

.subtitle {
  margin-top: 4px;
  font-size: var(--fs-small);
  color: var(--color-text-2);
  font-variant-numeric: tabular-nums;
}

/* ---------- Home: logotipo ---------- */

/* Riepilogo e sincronizzazione sulla stessa riga, sotto il logotipo */
.brand .large {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 14px;
  row-gap: 4px;
}

.brand h1 {
  flex-basis: 100%;
  margin-bottom: 6px;
  line-height: 1.2;
}

.brand .subtitle,
.brand .meta {
  margin-top: 0;
}

.brand .bar-title {
  display: flex;
  align-items: center;
}
</style>
