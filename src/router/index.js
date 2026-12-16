import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '@/views/HomeView.vue'
import { useAuth } from '@/composables/useAuth'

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

// Serve un account: senza utente collegato si va alla schermata di benvenuto
router.beforeEach(async (to) => {
  const { user, init } = useAuth()
  await init()
  if (!user.value && !to.meta.public) return { name: 'welcome' }
  if (user.value && to.name === 'welcome') return { name: 'home' }
})

// Il form (modal) entra dal basso sopra la pagina e ci riscende quando si chiude
router.afterEach((to, from) => {
  to.meta.transition = to.meta.modal ? 'sheet-up' : from.meta.modal ? 'sheet-down' : 'none'
})

export default router
