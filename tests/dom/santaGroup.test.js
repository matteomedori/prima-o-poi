// Pagina di un gruppo Secret Santa: rivelazione (solo la prima volta), lista del
// destinatario in sola lettura, stato del regalo, azioni dell'organizzatore con
// conferma, uscita; e la tab bar con 5 tab.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, nextTick, ref, reactive, computed, h } from 'vue'

const ME = 'u-me'
const F = 'u-giulia'
const G = 'u-luca'
const GID = 'g-1'

const members = () => [
  { userId: ME, username: 'matteo', displayName: 'matteo', status: 'joined', isOrganizer: true, avatarPath: null },
  { userId: F, username: 'giulia', displayName: 'giulia', status: 'joined', isOrganizer: false, avatarPath: null },
  { userId: G, username: 'luca', displayName: 'luca', status: 'invited', isOrganizer: false, avatarPath: null },
]

const groupState = reactive({ data: null, loaded: true, loading: false, stale: false, error: '', missing: false, wishes: [], wishesLoaded: true })
const revealedFlag = ref(false)
const santa = {
  online: ref(true),
  NOTE_MAX: 500,
  groupState: vi.fn(() => groupState),
  loadGroup: vi.fn(async () => {}),
  avatarOf: () => null,
  isRevealed: () => revealedFlag.value,
  markRevealed: vi.fn(() => (revealedFlag.value = true)),
  setGift: vi.fn(async () => {}),
  setWishlistFilter: vi.fn(async () => {}),
  draw: vi.fn(async () => {}),
  resetDraw: vi.fn(async () => {}),
  inviteFriends: vi.fn(async () => 1),
  getInviteLink: vi.fn(async () => ({ url: 'https://app.example/santa/invito/abc' })),
  setExclusions: vi.fn(async () => {}),
  respond: vi.fn(async () => {}),
  leave: vi.fn(async () => {}),
  removeMember: vi.fn(async () => {}),
  archiveGroup: vi.fn(async () => {}),
  deleteGroup: vi.fn(async () => {}),
  badgeCount: ref(0),
}
const confirm = vi.fn(async () => true)
const ask = vi.fn(async () => null)
const replace = vi.fn()
const push = vi.fn()

vi.mock('@/composables/useSanta', () => ({ useSanta: () => santa }))
vi.mock('@/composables/useFriends', () => ({
  useFriends: () => ({
    friends: computed(() => [
      { friendId: F, displayName: 'giulia' },
      { friendId: 'u-dario', displayName: 'dario' },
    ]),
    incomingCount: ref(2),
  }),
}))
vi.mock('@/composables/useWishes', () => ({
  useWishes: () => ({
    wishes: ref([
      { id: 'm1', stato: 'desiderato', visibleToFriends: true, categoria: 'Libri' },
      { id: 'm2', stato: 'desiderato', visibleToFriends: true, categoria: 'Casa' },
      { id: 'm3', stato: 'desiderato', visibleToFriends: false, categoria: 'Segreti' },
      { id: 'm4', stato: 'comprato', visibleToFriends: true, categoria: 'Vecchi' },
    ]),
  }),
}))
vi.mock('@/composables/useAuth', () => ({ useAuth: () => ({ userId: ref(ME) }) }))
vi.mock('@/composables/useActionSheet', () => ({ useActionSheet: () => ({ ask, confirm }) }))
vi.mock('@/composables/useGoBack', () => ({ useGoBack: () => vi.fn() }))
vi.mock('vue-router', () => ({
  useRouter: () => ({ replace, push }),
  useRoute: () => reactive({ meta: { tab: 'santa' } }),
}))

const { default: SantaGroupView } = await import('@/views/SantaGroupView.vue')
const { default: TabBar } = await import('@/components/TabBar.vue')

const RouterLink = { props: ['to'], setup: (p, { slots, attrs }) => () => h('a', { href: p.to, ...attrs }, slots.default?.()) }

let app, host
function mount(component, props = {}) {
  host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp(component, props)
  app.component('RouterLink', RouterLink)
  app.mount(host)
  return nextTick()
}
const text = () => document.body.textContent.replace(/\s+/g, ' ')
const button = (label) => [...document.body.querySelectorAll('button')].find((b) => b.textContent.includes(label))
const flush = () => new Promise((r) => setTimeout(r, 0))

function setGroup({ status = 'open', isOrganizer = true, assignment = null, exclusions = [], myStatus = 'joined', myWishlistFilter = null } = {}) {
  groupState.data = {
    group: {
      id: GID, name: 'Natale amici', emoji: '🎄', budget: 30, exchangeDate: '2026-12-24', location: 'Da Giulia',
      notes: 'Niente calzini', status, drawnAt: status === 'open' ? null : '2026-12-01T10:00:00.000Z',
      isOrganizer, organizerName: 'matteo', myStatus, myWishlistFilter,
    },
    members: members(),
    exclusions,
    assignment,
  }
}

const ASSIGNMENT = { userId: F, username: 'giulia', displayName: 'giulia', avatarPath: null, wishlistFilter: null, giftStatus: 'todo', giftNote: '' }

beforeEach(() => {
  window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.clearAllMocks()
  revealedFlag.value = false
  groupState.wishes = []
  groupState.wishesLoaded = true
})

afterEach(() => {
  app?.unmount()
  host?.remove()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('informazioni e organizzatore, prima dell’estrazione', () => {
  it('data con conto alla rovescia, budget, luogo, note e partecipanti con lo stato', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 19, 15, 0))
    setGroup()
    await mount(SantaGroupView, { groupId: GID })
    expect(santa.loadGroup).toHaveBeenCalledWith(GID)
    expect(text()).toContain('giovedì 24 dicembre 2026')
    expect(text()).toContain('Mancano 5 giorni')
    expect(text()).toContain('Budget 30,00 €')
    expect(text()).toContain('Da Giulia')
    expect(text()).toContain('Niente calzini')
    expect(text()).toMatch(/matteo \(tu\).*Partecipa.*giulia.*Partecipa.*luca.*Invitato/)
  })

  it('con 2 partecipanti l’estrazione è disattivata e lo spiega', async () => {
    setGroup()
    await mount(SantaGroupView, { groupId: GID })
    expect(button('Avvia estrazione').disabled).toBe(true)
    expect(text()).toContain('Servono almeno 3 partecipanti (ora 2).')
  })

  it('"Avvia estrazione" chiede conferma e spiega che nessuno vede gli altri abbinamenti', async () => {
    setGroup()
    groupState.data.members[2].status = 'joined'
    await mount(SantaGroupView, { groupId: GID })
    button('Avvia estrazione').click()
    await flush()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Avviare l’estrazione?',
      message: expect.stringContaining('Nessuno, nemmeno tu, potrà vedere gli abbinamenti degli altri.'),
    }))
    expect(santa.draw).toHaveBeenCalledWith(GID)
  })

  it('"Invita amici": selezione multipla tra gli amici non ancora nel gruppo', async () => {
    setGroup()
    await mount(SantaGroupView, { groupId: GID })
    button('Invita amici').click()
    await flush()
    const boxes = [...document.body.querySelectorAll('input[type="checkbox"]')]
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Invita dario']) // giulia è già dentro
    boxes[0].click()
    await nextTick()
    button('Invita (1)').click()
    await flush()
    expect(santa.inviteFriends).toHaveBeenCalledWith(GID, ['u-dario'])
  })

  it('"Esclusioni": si aggiunge una coppia e si salva', async () => {
    setGroup()
    await mount(SantaGroupView, { groupId: GID })
    button('Esclusioni').click()
    await flush()
    const [a, b] = document.body.querySelectorAll('select')
    a.value = ME
    a.dispatchEvent(new Event('change'))
    b.value = F
    b.dispatchEvent(new Event('change'))
    await nextTick()
    button('Aggiungi').click()
    await nextTick()
    expect(text()).toContain('matteo ↔ giulia')
    button('Salva esclusioni').click()
    await flush()
    expect(santa.setExclusions).toHaveBeenCalledWith(GID, [[ME, F]])
  })
})

describe('dopo l’estrazione', () => {
  it('prima volta: il pacco si apre con un tocco e mostra a chi fare il regalo', async () => {
    vi.useFakeTimers()
    setGroup({ status: 'drawn', assignment: ASSIGNMENT })
    await mount(SantaGroupView, { groupId: GID })
    expect(text()).toContain('Fai il regalo a…')
    expect(text()).toContain('Tocca per scoprirlo')
    expect(document.body.querySelector('.person')).toBeNull() // il nome non c'è ancora
    document.body.querySelector('.gift').click()
    await nextTick()
    expect(text()).toContain('Apro…')
    vi.advanceTimersByTime(1000)
    await nextTick()
    expect(santa.markRevealed).toHaveBeenCalledWith(GID)
    expect(document.body.querySelector('.person h2').textContent).toBe('giulia')
  })

  it('le volte dopo si vede subito, con la lista in sola lettura e "Apri link"', async () => {
    revealedFlag.value = true
    setGroup({ status: 'drawn', assignment: ASSIGNMENT })
    groupState.wishes = [
      { id: 'w1', nome: 'Sciarpa', prezzo: 25, categoria: 'Vestiti', note: 'Blu', link: 'negozio.example/sciarpa', foto: null },
      { id: 'w2', nome: 'Libro', prezzo: null, categoria: '', note: '', link: '', foto: null },
    ]
    await mount(SantaGroupView, { groupId: GID })
    expect(document.body.querySelector('.gift')).toBeNull()
    expect(document.body.querySelector('.person h2').textContent).toBe('giulia')
    expect(text()).toContain('La lista di giulia')
    const links = [...document.body.querySelectorAll('a.open-link')]
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe('https://negozio.example/sciarpa')
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer')
    expect(text()).toContain('Prezzo non indicato')
    // nessun pulsante per modificare i desideri
    expect(button('Modifica')).toBeUndefined()
  })

  it('stato del regalo e nota privata', async () => {
    revealedFlag.value = true
    setGroup({ status: 'drawn', assignment: ASSIGNMENT })
    await mount(SantaGroupView, { groupId: GID })
    button('Comprato').click()
    await flush()
    expect(santa.setGift).toHaveBeenCalledWith(GID, { giftStatus: 'bought' })
    const note = document.body.querySelector('textarea')
    note.value = 'Taglia M'
    note.dispatchEvent(new Event('input'))
    note.dispatchEvent(new Event('blur'))
    await flush()
    expect(santa.setGift).toHaveBeenCalledWith(GID, { giftNote: 'Taglia M' })
    expect(text()).toContain('Solo tu vedi stato e nota.')
  })

  it('"Rifai estrazione": conferma forte, tutti riceveranno un nuovo abbinamento', async () => {
    revealedFlag.value = true
    setGroup({ status: 'drawn', assignment: ASSIGNMENT })
    await mount(SantaGroupView, { groupId: GID })
    expect(button('Avvia estrazione')).toBeUndefined()
    button('Rifai estrazione').click()
    await flush()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Rifare l’estrazione?',
      message: expect.stringContaining('Tutti riceveranno un nuovo abbinamento'),
    }))
    expect(confirm.mock.calls[0][0].destructive).not.toBe(false)
    expect(santa.draw).toHaveBeenCalledWith(GID)
  })

  it('invitare dopo l’estrazione: prima chiede di annullarla', async () => {
    revealedFlag.value = true
    confirm.mockResolvedValueOnce(false)
    setGroup({ status: 'drawn', assignment: ASSIGNMENT })
    await mount(SantaGroupView, { groupId: GID })
    button('Invita amici').click()
    await flush()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Annullare l’estrazione?' }))
    expect(santa.resetDraw).not.toHaveBeenCalled()
    expect(document.body.querySelector('input[type="checkbox"]')).toBeNull()
  })
})

describe('partecipante (non organizzatore)', () => {
  it('niente azioni da organizzatore; sceglie la sua lista ed esce con conferma', async () => {
    setGroup({ isOrganizer: false, myWishlistFilter: null })
    await mount(SantaGroupView, { groupId: GID })
    expect(button('Avvia estrazione')).toBeUndefined()
    expect(button('Invita amici')).toBeUndefined()
    expect(text()).toContain('Aspettiamo l’estrazione di matteo.')

    button('Cosa vede chi mi fa il regalo').click()
    await flush()
    // solo le categorie dei desideri visibili agli amici e da comprare
    const options = [...document.body.querySelectorAll('[role="radio"]')].map((b) => b.querySelector('.row-label').textContent)
    expect(options).toEqual(['Tutti i desideri', 'Casa', 'Libri'])
    button('Libri').click()
    await flush()
    expect(santa.setWishlistFilter).toHaveBeenCalledWith(GID, 'Libri')

    button('Esci dal gruppo').click()
    await flush()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Uscire dal gruppo?' }))
    expect(santa.leave).toHaveBeenCalledWith(GID)
    expect(replace).toHaveBeenCalledWith('/santa')
  })

  it('uscire dopo l’estrazione avvisa che verrà annullata', async () => {
    revealedFlag.value = true
    setGroup({ isOrganizer: false, status: 'drawn', assignment: ASSIGNMENT })
    confirm.mockResolvedValueOnce(false)
    await mount(SantaGroupView, { groupId: GID })
    button('Esci dal gruppo').click()
    await flush()
    expect(confirm.mock.calls[0][0].message).toContain('verrà annullata')
    expect(santa.leave).not.toHaveBeenCalled()
  })

  it('invitato: Partecipo / Rifiuta', async () => {
    setGroup({ isOrganizer: false, myStatus: 'invited' })
    await mount(SantaGroupView, { groupId: GID })
    button('Partecipo').click()
    await flush()
    expect(santa.respond).toHaveBeenCalledWith(GID, true)
  })

  it('non più nel gruppo: messaggio e ritorno ai gruppi', async () => {
    groupState.data = null
    groupState.missing = true
    await mount(SantaGroupView, { groupId: GID })
    expect(text()).toContain('Non sei in questo gruppo')
    groupState.missing = false
  })
})

describe('tab bar', () => {
  it('5 tab: Lista, Amici, Santa, Storico, Impostazioni; badge sulla tab Santa', async () => {
    santa.badgeCount.value = 2
    await mount(TabBar)
    const tabs = [...document.body.querySelectorAll('a.tab')]
    expect(tabs.map((t) => t.querySelector('.label').textContent)).toEqual(['Lista', 'Amici', 'Santa', 'Storico', 'Impostazioni'])
    expect(tabs.map((t) => t.getAttribute('href'))).toEqual(['/', '/amici', '/santa', '/storico', '/impostazioni'])
    expect(tabs[2].classList.contains('active')).toBe(true)
    expect(tabs[2].getAttribute('aria-label')).toBe('Santa, 2 novità')
    expect(tabs[2].querySelector('.badge').textContent.trim()).toBe('2')
    expect(tabs[1].getAttribute('aria-label')).toBe('Amici, 2 richieste')
    santa.badgeCount.value = 0
  })
})
