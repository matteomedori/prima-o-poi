<script setup>
import { useRoute } from 'vue-router'
import AppIcon from './AppIcon.vue'
import { useFriends } from '@/composables/useFriends'
import { useSanta } from '@/composables/useSanta'

const route = useRoute()
const { incomingCount } = useFriends()
const { badgeCount: santaCount } = useSanta()

const tabs = [
  { key: 'lista', to: '/', label: 'Lista', icon: 'heart' },
  { key: 'amici', to: '/amici', label: 'Amici', icon: 'users' },
  { key: 'santa', to: '/santa', label: 'Santa', icon: 'santa' },
  { key: 'storico', to: '/storico', label: 'Storico', icon: 'bag' },
  { key: 'impostazioni', to: '/impostazioni', label: 'Impostazioni', icon: 'settings' },
]

// Amici: richieste in arrivo. Santa: inviti ai gruppi ed estrazioni non ancora viste.
const badge = (key) => (key === 'amici' ? incomingCount.value : key === 'santa' ? santaCount.value : 0) || 0
const badgeLabel = (tab) => {
  const n = badge(tab.key)
  if (!n) return undefined
  return tab.key === 'santa' ? `${tab.label}, ${n} novità` : `${tab.label}, ${n} richieste`
}
</script>

<template>
  <nav class="tabbar" aria-label="Navigazione principale">
    <RouterLink
      v-for="tab in tabs"
      :key="tab.key"
      :to="tab.to"
      class="tab"
      :class="{ active: route.meta.tab === tab.key }"
      :aria-current="route.meta.tab === tab.key ? 'page' : undefined"
      :aria-label="badgeLabel(tab)"
    >
      <span class="icon">
        <AppIcon :name="tab.icon" :size="26" :stroke-width="1.6" />
        <span v-if="badge(tab.key)" class="badge" aria-hidden="true">
          {{ badge(tab.key) > 9 ? '9+' : badge(tab.key) }}
        </span>
      </span>
      <span class="label">{{ tab.label }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  display: flex;
  height: calc(var(--tabbar-h) + var(--safe-bottom));
  padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
  background: var(--color-bar);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  box-shadow: inset 0 0.5px 0 var(--color-separator);
}

.tab {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 44px;
  color: var(--color-text-3);
  text-decoration: none;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.01em;
  transition: color 0.2s ease;
}

/* 5 tab anche su iPhone stretti (320 punti): l'etichetta non va mai a capo */
.label {
  max-width: 100%;
  padding: 0 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab.active {
  color: var(--color-accent);
}

.icon {
  position: relative;
  display: flex;
}

/* Badge rosso con il numero di richieste in arrivo */
.badge {
  position: absolute;
  top: -4px;
  left: 16px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-pill);
  background: var(--color-danger);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 0 0 2px var(--color-bg);
}
</style>
