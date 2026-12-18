// Transizioni di pagina: niente animazione dell'app dopo lo swipe indietro di iOS
// (o i tasti del browser), che generano un popstate e hanno già la loro animazione;
// la transizione resta quando si torna indietro con un pulsante dell'app.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createApp, defineComponent, h, nextTick, Transition } from 'vue'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import { installNavigationSource, markAppNavigation, transitionProps } from '@/router/navigationSource'
import { useGoBack } from '@/composables/useGoBack'

const page = (name) => defineComponent({ name, render: () => h('div', { class: `page page-${name}` }, name) })

let router, app, root, popTarget, goBack

// Stesso markup di App.vue: RouterView + Transition con transitionProps(meta)
const Shell = defineComponent({
  setup() {
    goBack = useGoBack()
    return () =>
      h(RouterView, null, {
        default: ({ Component, route }) =>
          h(Transition, transitionProps(route.meta), { default: () => (Component ? h(Component, { key: route.path }) : null) }),
      })
  },
})

const navigated = () =>
  new Promise((resolve) => {
    const off = router.afterEach((to) => {
      off()
      resolve(to)
    })
  })

/** Swipe di iOS / tasto indietro: il browser genera popstate, il router torna indietro. */
async function nativeBack() {
  const done = navigated()
  popTarget.dispatchEvent(new Event('popstate'))
  router.back()
  const to = await done
  await nextTick()
  return to
}

/** Pulsante dell'app: useGoBack → markAppNavigation + router.back() → popstate. */
async function appBack() {
  window.history.replaceState({ back: '/precedente' }, '')
  const done = navigated()
  goBack('/amici')
  popTarget.dispatchEvent(new Event('popstate'))
  const to = await done
  await nextTick()
  return to
}

const pages = () => [...root.querySelectorAll('.page')].map((el) => el.textContent)

beforeEach(async () => {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page('home') },
      { path: '/amici', component: page('amici') },
      { path: '/amici/regali', component: page('regali') },
      { path: '/amici/:friendId', component: page('amico') },
      { path: '/desiderio/:id', component: page('dettaglio') },
      { path: '/nuovo', component: page('form'), meta: { modal: true } },
    ],
  })
  popTarget = new EventTarget()
  installNavigationSource(router, popTarget)
  root = document.createElement('div')
  document.body.appendChild(root)
  app = createApp(Shell).use(router)
  router.push('/amici')
  await router.isReady()
  app.mount(root)
  await nextTick()
})

afterEach(() => {
  app.unmount()
  root.remove()
  window.history.replaceState(null, '')
})

describe('swipe indietro di iOS / tasto indietro del browser', () => {
  it('dalla pagina di un amico: la pagina Amici compare subito, senza la pagina dell\'amico che scivola via', async () => {
    await router.push('/amici/f-giulia')
    await nextTick()
    const to = await nativeBack()
    expect(to.path).toBe('/amici')
    expect(to.meta.transition).toBe('none')
    expect(transitionProps(to.meta)).toEqual({ name: 'none', css: false })
    expect(pages()).toEqual(['amici']) // nessun fotogramma con la pagina vecchia
  })

  it('vale per tutte le pagine, anche per il form che si chiuderebbe scendendo', async () => {
    for (const path of ['/amici/regali', '/amici/f-luca', '/nuovo']) {
      await router.push(path)
      await nextTick()
      const to = await nativeBack()
      expect(to.meta.transition, path).toBe('none')
      expect(pages(), path).toEqual(['amici'])
    }
  })

  it('anche lo swipe in avanti (popstate) non anima', async () => {
    await router.push('/nuovo')
    await nativeBack()
    const done = navigated()
    popTarget.dispatchEvent(new Event('popstate'))
    router.forward()
    const to = await done
    expect(to.path).toBe('/nuovo')
    expect(to.meta.transition).toBe('none')
  })
})

describe('pulsanti dell\'app', () => {
  it('"Annulla" del form: la transizione resta (il form riscende)', async () => {
    await router.push('/nuovo')
    await nextTick()
    const to = await appBack()
    expect(to.path).toBe('/amici')
    expect(to.meta.transition).toBe('sheet-down')
    expect(transitionProps(to.meta)).toEqual({ name: 'sheet-down', css: true })
  })

  it('aprire il form da un pulsante lo fa salire dal basso', async () => {
    const done = navigated()
    router.push('/nuovo')
    expect((await done).meta.transition).toBe('sheet-up')
  })

  it('dopo un pulsante dell\'app, lo swipe successivo torna a non animare', async () => {
    await router.push('/nuovo')
    await appBack()
    await router.push('/nuovo')
    expect((await nativeBack()).meta.transition).toBe('none')
  })

  it('"‹ Amici" senza cronologia (app aperta su un amico): va ad Amici senza popstate', async () => {
    window.history.replaceState(null, '')
    await router.push('/amici/f-giulia')
    const done = navigated()
    goBack('/amici')
    expect((await done).path).toBe('/amici')
  })
})

describe('transitionProps', () => {
  it('senza transizione la pagina vecchia non resta nel DOM (css false)', () => {
    expect(transitionProps({})).toEqual({ name: 'none', css: false })
    expect(transitionProps({ transition: 'sheet-up' })).toEqual({ name: 'sheet-up', css: true })
  })

  it('markAppNavigation da solo non cambia nulla senza popstate', async () => {
    markAppNavigation()
    const done = navigated()
    router.push('/nuovo')
    expect((await done).meta.transition).toBe('sheet-up')
  })
})
