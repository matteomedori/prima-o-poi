<script setup>
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import TabBar from '@/components/TabBar.vue'
import ActionSheet from '@/components/ActionSheet.vue'
import AppToast from '@/components/AppToast.vue'
import { useActionSheet } from '@/composables/useActionSheet'
import { useAuth } from '@/composables/useAuth'
import { useSync } from '@/composables/useSync'
import { useWishes } from '@/composables/useWishes'
import { transitionProps } from '@/router/navigationSource'

const route = useRoute()
const router = useRouter()
const showTabBar = computed(() => !route.meta.hideTabBar)

// Se si cambia pagina (es. swipe indietro) con un action sheet aperto, lo chiude
const { ask, choose } = useActionSheet()
watch(() => route.fullPath, () => choose(null))

// Uscita (pulsante Esci o sessione revocata): torna alla schermata di benvenuto
const { userId } = useAuth()
watch(userId, (id) => {
  if (!id && !route.meta.public) router.replace({ name: 'welcome' })
})

/* ---------- Migrazione dei desideri creati prima dell'account ---------- */

const { loaded } = useWishes()
const { localOnlyCount, migrateLocal, isMigrationDeclined, declineMigration } = useSync()
const askedFor = new Set()

watch(
  [userId, loaded, localOnlyCount, () => route.meta.public],
  async ([uid, isLoaded, count, isPublic]) => {
    if (!uid || !isLoaded || !count || isPublic) return
    if (askedFor.has(uid) || isMigrationDeclined(uid)) return
    askedFor.add(uid)
    await new Promise((r) => setTimeout(r, 600)) // dopo l'animazione di ingresso
    const choice = await ask({
      title: `Hai ${count} ${count === 1 ? 'desiderio' : 'desideri'} su questo telefono`,
      message:
        'Vuoi salvarli nel tuo account? Così restano al sicuro e li ritrovi sugli altri dispositivi.',
      actions: [{ label: 'Salva nel mio account', value: 'save' }],
      cancelLabel: 'Non ora',
    })
    if (choice === 'save') {
      const result = await migrateLocal()
      if (!result.ok) {
        // I dati restano sul telefono: si potrà riprovare da Impostazioni
        await ask({
          title: 'Caricamento non riuscito',
          message: `${result.message} I desideri restano su questo telefono: puoi riprovare da Impostazioni.`,
          actions: [],
          cancelLabel: 'OK',
        })
      }
    } else {
      declineMigration(uid) // non lo richiede più: resta il pulsante in Impostazioni
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="app-shell" :class="{ 'has-tabbar': showTabBar }">
    <RouterView v-slot="{ Component, route: r }">
      <!-- senza transizione (es. dopo lo swipe di iOS) la pagina cambia subito, senza fotogrammi intermedi -->
      <Transition v-bind="transitionProps(r.meta)">
        <component :is="Component" :key="r.path" />
      </Transition>
    </RouterView>
    <TabBar v-if="showTabBar" />
    <ActionSheet />
    <AppToast />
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
