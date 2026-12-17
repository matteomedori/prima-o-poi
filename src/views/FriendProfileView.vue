<script setup>
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import PageHeader from '@/components/PageHeader.vue'
import AppIcon from '@/components/AppIcon.vue'
import EmptyState from '@/components/EmptyState.vue'
import WishCard from '@/components/WishCard.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import PullToRefresh from '@/components/PullToRefresh.vue'
import { useFriends } from '@/composables/useFriends'
import { useReservations } from '@/composables/useReservations'
import { useActionSheet } from '@/composables/useActionSheet'
import { useGoBack } from '@/composables/useGoBack'

const props = defineProps({
  friendId: { type: String, required: true },
})

const router = useRouter()
const goBack = useGoBack()
const { ask, confirm } = useActionSheet()
const {
  friendById,
  friendList,
  loadFriendWishes,
  refresh,
  removeFriendship,
  listLoading,
  listUpdatedAt,
  online,
  avatarOf,
} = useFriends()
const { friendReservations, loadForFriend } = useReservations()
friendReservations(props.friendId) // dalla cache, prima del primo disegno

// Regali prenotati nella sua lista (lui non lo vede mai): 'mine' | 'other' | null
// (letto ogni volta da friendReservations: dopo un caricamento l'oggetto viene sostituito)
const reservationOf = (wishId) => {
  const r = friendReservations(props.friendId)[wishId]
  return r ? (r.mine ? 'mine' : 'other') : null
}

// Stato della lista (dalla cache, se c'è): creato qui, non dentro un computed
const list = friendList(props.friendId)
const friend = computed(() => friendById(props.friendId))
const name = computed(() => friend.value?.displayName ?? '')
const count = computed(() => (list.loaded ? list.wishes.length : (friend.value?.wishCount ?? null)))

// Non è (più) un amico: lo si sa solo dopo aver caricato l'elenco
const notFriend = computed(() => !friend.value && !!listUpdatedAt.value && !listLoading.value)

async function reload() {
  await Promise.all([refresh(), loadFriendWishes(props.friendId), loadForFriend(props.friendId)])
}
onMounted(reload)

async function openMenu() {
  const choice = await ask({
    title: name.value,
    actions: [{ label: 'Rimuovi amico', value: 'remove', destructive: true }],
  })
  if (choice !== 'remove') return
  const ok = await confirm({
    title: `Rimuovere ${name.value} dagli amici?`,
    message: 'Non vedrete più le vostre liste dei desideri. Potrete tornare amici con una nuova richiesta.',
    confirmLabel: 'Rimuovi amico',
  })
  if (!ok) return
  try {
    await removeFriendship(friend.value.id)
    router.replace('/amici')
  } catch (e) {
    await ask({ title: 'Non è stato possibile rimuoverlo', message: e.message, actions: [], cancelLabel: 'OK' })
  }
}
</script>

<template>
  <div class="view friend-profile">
    <PullToRefresh :refresh="reload" />

    <PageHeader :title="name || 'Amico'">
      <template #left>
        <button type="button" class="bar-btn back" @click="goBack('/amici')">
          <AppIcon name="back" :size="24" :stroke-width="2.4" />
          Amici
        </button>
      </template>
      <template #right>
        <button
          v-if="friend"
          type="button"
          class="icon-btn"
          aria-label="Altre azioni"
          @click="openMenu"
        >
          <AppIcon name="more" :size="22" :stroke-width="3" />
        </button>
      </template>
      <template v-if="friend" #subtitle>
        @{{ friend.username }}
        <template v-if="count != null">
          · {{ count }} {{ count === 1 ? 'desiderio' : 'desideri' }}
        </template>
      </template>
    </PageHeader>

    <div class="content">
      <div v-if="friend" class="avatar-row">
        <UserAvatar :name="name" :blob="avatarOf(friendId)" :size="56" />
        <p>Lista di {{ name }}, in sola lettura.</p>
      </div>

      <p v-if="list.stale && !online" class="notice-bar" role="status">
        <span class="dot" aria-hidden="true" />
        Offline, dati non aggiornati
      </p>
      <p v-else-if="list.error" class="notice-bar error" role="alert">
        <span class="dot" aria-hidden="true" />
        {{ list.error }}
      </p>

      <EmptyState
        v-if="notFriend"
        illustration="friends"
        title="Non siete amici"
        text="Questa lista non è visibile. Puoi inviare una richiesta di amicizia da “Aggiungi amico”."
      >
        <RouterLink to="/amici" class="btn btn-tinted btn-small">Torna agli amici</RouterLink>
      </EmptyState>

      <template v-else>
        <ul v-if="list.wishes.length" class="wish-grid">
          <li v-for="(wish, i) in list.wishes" :key="wish.id">
            <WishCard
              :wish="wish"
              :index="i"
              :to="`/amici/${friendId}/desiderio/${wish.id}`"
              :reservation="reservationOf(wish.id)"
            />
          </li>
        </ul>

        <p v-else-if="list.loading || !list.loaded" class="loading">
          {{ online ? 'Caricamento…' : 'Sei offline: la lista sarà visibile quando torni online.' }}
        </p>

        <EmptyState
          v-else
          illustration="lock"
          title="Nessun desiderio da vedere"
          :text="`${name || 'Il tuo amico'} non ha ancora desideri visibili agli amici.`"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.back {
  gap: 2px;
  margin-left: -8px;
}

.avatar-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  color: var(--color-text-2);
  font-size: var(--fs-small);
}

.loading {
  padding: 48px 0;
  text-align: center;
  color: var(--color-text-2);
}

.wish-grid {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

@media (min-width: 640px) {
  .wish-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
