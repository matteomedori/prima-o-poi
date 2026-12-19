import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'
import { useAuth } from '@/composables/useAuth'
import { installNavigationSource } from './navigationSource'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'home', component: HomeView, meta: { tab: 'lista' } },
    {
      path: '/nuovo',
      name: 'new',
      component: () => import('@/views/WishFormView.vue'),
      meta: { tab: 'lista', hideTabBar: true, modal: true },
    },
    {
      path: '/desiderio/:id',
      name: 'detail',
      component: () => import('@/views/WishDetailView.vue'),
      props: true,
      meta: { tab: 'lista' },
    },
    {
      path: '/desiderio/:id/modifica',
      name: 'edit',
      component: () => import('@/views/WishFormView.vue'),
      props: true,
      meta: { tab: 'lista', hideTabBar: true, modal: true },
    },
    {
      path: '/amici',
      name: 'friends',
      component: () => import('@/views/FriendsView.vue'),
      meta: { tab: 'amici' },
    },
    {
      path: '/amici/aggiungi',
      name: 'add-friend',
      component: () => import('@/views/AddFriendView.vue'),
      meta: { tab: 'amici', hideTabBar: true, modal: true },
    },
    {
      // I regali che ho prenotato per gli amici (prima di /amici/:friendId)
      path: '/amici/regali',
      name: 'gifts',
      component: () => import('@/views/GiftsView.vue'),
      meta: { tab: 'amici' },
    },
    {
      path: '/amici/:friendId',
      name: 'friend',
      component: () => import('@/views/FriendProfileView.vue'),
      props: true,
      meta: { tab: 'amici' },
    },
    {
      path: '/amici/:friendId/desiderio/:id',
      name: 'friend-wish',
      component: () => import('@/views/WishDetailView.vue'),
      props: true,
      meta: { tab: 'amici' },
    },
    {
      // Link d'invito: pubblico per mostrare l'anteprima prima dell'accesso;
      // l'accettazione richiede l'accesso (la pagina manda alla schermata di benvenuto)
      path: '/invito/:code',
      name: 'invite',
      component: () => import('@/views/InviteView.vue'),
      props: true,
      meta: { public: true, hideTabBar: true },
    },
    {
      // Istruzioni per installare l'app (link da aprire in Safari)
      path: '/installa',
      name: 'install',
      component: () => import('@/views/InstallView.vue'),
      meta: { public: true, hideTabBar: true },
    },
    // Secret Santa
    {
      path: '/santa',
      name: 'santa',
      component: () => import('@/views/SantaView.vue'),
      meta: { tab: 'santa' },
    },
    {
      path: '/santa/nuovo',
      name: 'santa-new',
      component: () => import('@/views/SantaGroupFormView.vue'),
      meta: { tab: 'santa', hideTabBar: true, modal: true },
    },
    {
      // Link d'invito a un gruppo: pubblico per l'anteprima (prima di /santa/:groupId)
      path: '/santa/invito/:code',
      name: 'santa-invite',
      component: () => import('@/views/SantaInviteView.vue'),
      props: true,
      meta: { public: true, hideTabBar: true },
    },
    {
      path: '/santa/:groupId',
      name: 'santa-group',
      component: () => import('@/views/SantaGroupView.vue'),
      props: true,
      meta: { tab: 'santa' },
    },
    {
      path: '/santa/:groupId/modifica',
      name: 'santa-edit',
      component: () => import('@/views/SantaGroupFormView.vue'),
      props: true,
      meta: { tab: 'santa', hideTabBar: true, modal: true },
    },
    {
      path: '/storico',
      name: 'history',
      component: () => import('@/views/HistoryView.vue'),
      meta: { tab: 'storico' },
    },
    {
      path: '/impostazioni',
      name: 'settings',
      component: () => import('@/views/SettingsView.vue'),
      meta: { tab: 'impostazioni' },
    },
    {
      path: '/benvenuto',
      name: 'welcome',
      component: () => import('@/views/WelcomeView.vue'),
      meta: { public: true, hideTabBar: true },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior(to, from, savedPosition) {
    return savedPosition ?? { top: 0 }
  },
})

/** Solo percorsi interni all'app (niente "//altro-sito"). */
export function safeRedirect(value) {
  return typeof value === 'string' && /^\/(?!\/)/.test(value) ? value : null
}

// Serve un account: senza utente collegato si va alla schermata di benvenuto,
// ricordando dove si voleva andare (es. un link d'invito)
router.beforeEach(async (to) => {
  const { user, init } = useAuth()
  await init()
  if (!user.value && !to.meta.public) {
    return to.fullPath === '/' ? { name: 'welcome' } : { name: 'welcome', query: { redirect: to.fullPath } }
  }
  if (user.value && to.name === 'welcome') return safeRedirect(to.query.redirect) ?? { name: 'home' }
})

// Il form (modal) entra dal basso sopra la pagina e ci riscende quando si chiude;
// niente transizione dopo lo swipe di iOS o il tasto indietro del browser
installNavigationSource(router)

export default router
