<script setup>
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import TabBar from '@/components/TabBar.vue'
import ActionSheet from '@/components/ActionSheet.vue'
import { useActionSheet } from '@/composables/useActionSheet'

const route = useRoute()
const showTabBar = computed(() => !route.meta.hideTabBar)

// Se si cambia pagina (es. swipe indietro) con un action sheet aperto, lo chiude
const { choose } = useActionSheet()
watch(() => route.fullPath, () => choose(null))
</script>

<template>
  <div class="app-shell" :class="{ 'has-tabbar': showTabBar }">
    <RouterView v-slot="{ Component, route: r }">
      <Transition :name="r.meta.transition || 'none'">
        <component :is="Component" :key="r.path" />
      </Transition>
    </RouterView>
    <TabBar v-if="showTabBar" />
    <ActionSheet />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100dvh;
  padding-bottom: var(--safe-bottom);
}

.app-shell.has-tabbar {
  padding-bottom: calc(var(--tabbar-h) + var(--safe-bottom));
}
</style>
