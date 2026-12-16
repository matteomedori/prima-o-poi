import { shallowRef, ref, computed } from 'vue'

/**
 * Su quale piattaforma gira la pagina, per le istruzioni d'installazione:
 * - 'ios-safari': iPhone/iPad in Safari (si installa da Condividi)
 * - 'ios-other':  iPhone/iPad in un altro browser o nel browser interno di un'app
 *                 (da lì non si installa come app web: serve Safari)
 * - 'android':    Android (Chrome e simili)
 * - 'desktop':    tutto il resto
 */
export function detectPlatform(nav = globalThis.navigator) {
  const ua = nav?.userAgent ?? ''
  // iPadOS si presenta come un Mac: lo si riconosce dal touch
  const ios = /iPhone|iPad|iPod/.test(ua) || (nav?.platform === 'MacIntel' && nav?.maxTouchPoints > 1)
  if (ios) {
    const otherBrowser =
      /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|Brave|GSA\/|FBAN|FBAV|Instagram|Snapchat|LinkedInApp|Twitter|TikTok|musical_ly|Line\//.test(
        ua,
      )
    return otherBrowser ? 'ios-other' : 'ios-safari'
  }
  if (/Android/i.test(ua)) return 'android'
  return 'desktop'
}

/** L'app è aperta come PWA installata (dalla schermata Home) e non in una scheda del browser. */
export function isStandalone(win = globalThis.window) {
  if (!win) return false
  if (win.navigator?.standalone === true) return true // iOS
  return !!win.matchMedia?.('(display-mode: standalone)')?.matches
}

/* ---------- Installazione su Android/desktop (beforeinstallprompt) ---------- */

// Chrome manda l'evento una sola volta, presto: lo si intercetta all'avvio
// (vedi main.js) e lo si usa quando l'utente tocca "Installa app".
const deferredPrompt = shallowRef(null)
export const appInstalled = ref(false)
export const canPromptInstall = computed(() => !!deferredPrompt.value)

let listening = false
export function listenForInstallPrompt(win = globalThis.window) {
  if (listening || !win?.addEventListener) return
  listening = true
  win.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault() // niente banner automatico: il pulsante è nella pagina
    deferredPrompt.value = e
  })
  win.addEventListener('appinstalled', () => {
    deferredPrompt.value = null
    appInstalled.value = true
  })
}

/** Mostra la finestra d'installazione del browser. Restituisce 'accepted', 'dismissed' o 'unavailable'. */
export async function promptInstall() {
  const event = deferredPrompt.value
  if (!event) return 'unavailable'
  deferredPrompt.value = null // si può usare una volta sola
  await event.prompt()
  const { outcome } = await event.userChoice
  if (outcome === 'accepted') appInstalled.value = true
  return outcome
}
