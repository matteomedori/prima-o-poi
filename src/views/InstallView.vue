<script setup>
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import InstallGuide from '@/components/InstallGuide.vue'
import { useAuth } from '@/composables/useAuth'
import { isStandalone } from '@/lib/platform'

// Pagina pubblica con le istruzioni per installare l'app.
// È il link che si copia da Chrome & co. su iPhone per riaprirlo in Safari.
const router = useRouter()
const { user } = useAuth()

onMounted(() => {
  if (isStandalone()) router.replace('/') // già nell'app installata
})
</script>

<template>
  <div class="view install">
    <img src="/favicon.svg" alt="" class="logo" width="72" height="72" />
    <h1>Installa Prima o poi</h1>
    <p class="lead">Aggiungila alla schermata Home: si apre come un’app e funziona anche offline.</p>
    <InstallGuide continue-to="/" :email="user?.email ?? ''" />
  </div>
</template>

<style scoped>
.install {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  max-width: 480px;
  min-height: 100dvh;
  margin: 0 auto;
  padding: calc(var(--safe-top) + 40px) calc(24px + var(--safe-right)) calc(40px + var(--safe-bottom))
    calc(24px + var(--safe-left));
  text-align: center;
}

.logo {
  border-radius: 18px;
  margin-bottom: 8px;
}

h1 {
  font-size: var(--fs-title);
  font-weight: 700;
}

.lead {
  max-width: 320px;
  margin-bottom: 16px;
  color: var(--color-text-2);
}
</style>
