<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useFriends } from '@/composables/useFriends'

// Si arriva qui dal link d'invito (/invito/CODICE), già collegati:
// chi non ha fatto l'accesso passa prima dalla schermata di benvenuto,
// che poi riporta qui (vedi il router).
const props = defineProps({
  code: { type: String, required: true },
})

const router = useRouter()
const { acceptInvite } = useFriends()

const state = ref('working') // working | error
const errorMessage = ref('')

async function accept() {
  state.value = 'working'
  errorMessage.value = ''
  try {
    const friend = await acceptInvite(props.code)
    router.replace(`/amici/${friend.friendId}`)
  } catch (e) {
    state.value = 'error'
    errorMessage.value = e.message
  }
}

onMounted(accept)
</script>

<template>
  <div class="view invite">
    <img src="/favicon.svg" alt="" class="logo" width="72" height="72" />
    <template v-if="state === 'working'">
      <h1>Accetto l’invito…</h1>
      <p>Tra un attimo vedrai la lista dei desideri del tuo amico.</p>
    </template>
    <template v-else>
      <h1>Invito non accettato</h1>
      <p class="error">{{ errorMessage }}</p>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-block" @click="accept">Riprova</button>
        <RouterLink to="/amici" class="btn btn-tinted btn-block">Vai agli amici</RouterLink>
      </div>
    </template>
  </div>
</template>

<style scoped>
.invite {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: calc(var(--safe-top) + 48px) calc(32px + var(--safe-right)) calc(48px + var(--safe-bottom))
    calc(32px + var(--safe-left));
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

p {
  max-width: 300px;
  color: var(--color-text-2);
}

.error {
  color: var(--color-text);
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 320px;
  margin-top: 16px;
}
</style>
