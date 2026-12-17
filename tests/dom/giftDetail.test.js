// Dettaglio di un desiderio: "Lo prendo io" sui desideri degli amici
// (libero, prenotato da me, prenotato da un altro) e nulla sui miei.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, nextTick, ref, reactive, h } from 'vue'

const F = 'f-giulia'
const G = 'f-luca'
const WISH = 'w-1'

const wish = { id: WISH, nome: 'Lampada', prezzo: 40, link: '', categoria: '', priorita: 'media', note: '', stato: 'desiderato', dataAggiunta: '2026-02-01', foto: null }
const friendsById = {
  [F]: { friendId: F, displayName: 'giulia' },
  [G]: { friendId: G, displayName: 'luca' },
}

const state = ref({ kind: 'free' })
const gifts = {
  supported: ref(true),
  NOTE_MAX: 500,
  reservationState: vi.fn(() => state.value),
  loadForFriend: vi.fn(),
  loadMine: vi.fn(),
  reserve: vi.fn(async () => {}),
  setPurchased: vi.fn(async () => {}),
  saveNote: vi.fn(async (id, note) => note.trim()),
  cancel: vi.fn(async () => {}),
}
const useReservations = vi.fn(() => gifts)
const confirm = vi.fn(async () => true)

vi.mock('@/composables/useReservations', () => ({ useReservations: (...a) => useReservations(...a) }))
vi.mock('@/composables/useWishes', () => ({
  STATES: { WANTED: 'desiderato', BOUGHT: 'comprato' },
  useWishes: () => ({ loaded: ref(true), getWish: () => wish, deleteWish: vi.fn(), markBought: vi.fn(), restoreWish: vi.fn() }),
}))
vi.mock('@/composables/useFriends', () => ({
  useFriends: () => ({
    friendList: () => reactive({ loaded: true, loading: false, wishes: [wish] }),
    loadFriendWishes: vi.fn(),
    friendById: (id) => friendsById[id] ?? null,
    avatarOf: () => null,
    online: ref(true),
  }),
}))
vi.mock('@/composables/useGoBack', () => ({ useGoBack: () => vi.fn() }))
vi.mock('@/composables/useActionSheet', () => ({ useActionSheet: () => ({ confirm }) }))
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ showToast: vi.fn() }) }))

const { default: WishDetailView } = await import('@/views/WishDetailView.vue')
const { default: WishCard } = await import('@/components/WishCard.vue')

const RouterLink = { props: ['to'], setup: (p, { slots }) => () => h('a', { href: p.to }, slots.default?.()) }

let app, host
function mount(component, props) {
  host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp(component, props)
  app.component('RouterLink', RouterLink)
  app.mount(host)
  return nextTick()
}
const text = () => host.textContent.replace(/\s+/g, ' ')
const button = (label) => [...host.querySelectorAll('button')].find((b) => b.textContent.includes(label))
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.clearAllMocks()
  state.value = { kind: 'free' }
})

afterEach(() => {
  app?.unmount()
  host?.remove()
})

describe('desiderio di un amico', () => {
  it('libero: "Lo prendo io 🎁", con conferma che spiega chi lo vedrà', async () => {
    await mount(WishDetailView, { id: WISH, friendId: F })
    expect(gifts.loadForFriend).toHaveBeenCalledWith(F)
    button('Lo prendo io').click()
    await flush()
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Gli altri amici di giulia vedranno che è prenotato. giulia non lo saprà.',
        destructive: false,
      }),
    )
    expect(gifts.reserve).toHaveBeenCalledWith(F, WISH)
  })

  it('libero, ma annullo la conferma: non prenota', async () => {
    confirm.mockResolvedValueOnce(false)
    await mount(WishDetailView, { id: WISH, friendId: F })
    button('Lo prendo io').click()
    await flush()
    expect(gifts.reserve).not.toHaveBeenCalled()
  })

  it('prenotato da me: badge, comprato, annulla e nota privata', async () => {
    state.value = { kind: 'mine', status: 'reserved', reservation: { wishId: WISH, note: 'blu' } }
    await mount(WishDetailView, { id: WISH, friendId: F })
    expect(text()).toContain('Lo prendi tu')
    expect(button('Lo prendo io')).toBeUndefined()

    button('Segna come comprato').click()
    await flush()
    expect(gifts.setPurchased).toHaveBeenCalledWith(WISH, true)

    const note = host.querySelector('textarea')
    expect(note.value).toBe('blu')
    note.value = ' blu, taglia M '
    note.dispatchEvent(new Event('input'))
    note.dispatchEvent(new Event('blur'))
    await flush()
    expect(gifts.saveNote).toHaveBeenCalledWith(WISH, ' blu, taglia M ')
    expect(text()).toContain('Solo tu vedi questa nota.')

    button('Annulla prenotazione').click()
    await flush()
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Annullare la prenotazione?' }))
    expect(gifts.cancel).toHaveBeenCalledWith(WISH)
  })

  it('comprato da me: si può rimettere "da comprare"', async () => {
    state.value = { kind: 'mine', status: 'purchased', reservation: { wishId: WISH, note: '' } }
    await mount(WishDetailView, { id: WISH, friendId: F })
    expect(text()).toContain('comprato')
    button('Non ancora comprato').click()
    await flush()
    expect(gifts.setPurchased).toHaveBeenCalledWith(WISH, false)
  })

  it('prenotato da un altro amico (anche mio amico): nome, nessuna azione', async () => {
    state.value = { kind: 'other', status: 'reserved', reservedBy: G }
    await mount(WishDetailView, { id: WISH, friendId: F })
    expect(text()).toContain('Già prenotato da luca')
    expect(button('Lo prendo io')).toBeUndefined()
    expect(button('Annulla prenotazione')).toBeUndefined()
    expect(host.querySelector('textarea')).toBeNull()
  })

  it('prenotato da chi non conosco: "da un altro amico"', async () => {
    state.value = { kind: 'other', status: 'reserved', reservedBy: null }
    await mount(WishDetailView, { id: WISH, friendId: F })
    expect(text()).toContain('Già prenotato da un altro amico')
  })
})

describe('mio desiderio', () => {
  it('nessuna traccia delle prenotazioni, e non vengono nemmeno caricate', async () => {
    state.value = { kind: 'other', status: 'reserved', reservedBy: G } // anche se ci fossero
    await mount(WishDetailView, { id: WISH })
    expect(useReservations).not.toHaveBeenCalled()
    expect(text()).not.toMatch(/prenot|Lo prendo|Lo prendi|🎁/i)
    expect(host.querySelector('.gift')).toBeNull()
  })
})

describe('card nella griglia', () => {
  it('badge 🎁 solo se prenotata, diverso se la prendo io', async () => {
    await mount({ render: () => [
      h(WishCard, { wish, to: '/a' }),
      h(WishCard, { wish, to: '/b', reservation: 'other' }),
      h(WishCard, { wish, to: '/c', reservation: 'mine' }),
    ] })
    const cards = host.querySelectorAll('.wish-card')
    expect(cards[0].querySelector('.gift-badge')).toBeNull()
    expect(cards[1].querySelector('.gift-badge').textContent).toContain('Già prenotato')
    expect(cards[2].querySelector('.gift-badge.mine').textContent).toContain('Lo prendi tu')
  })
})
