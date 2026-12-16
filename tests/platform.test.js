// Rilevamento della piattaforma per le istruzioni d'installazione.
import { describe, it, expect } from 'vitest'
import {
  detectPlatform,
  isStandalone,
  listenForInstallPrompt,
  canPromptInstall,
  promptInstall,
  appInstalled,
} from '@/lib/platform'

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/141.0 Mobile/15E148 Safari/605.1.15',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 390.0.0.0 (iPhone15,2)',
  ipadDesktopMode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36',
}

describe('detectPlatform', () => {
  it('riconosce Safari su iPhone e iPad (anche in modalità desktop)', () => {
    expect(detectPlatform({ userAgent: UA.iphoneSafari })).toBe('ios-safari')
    expect(detectPlatform({ userAgent: UA.ipadDesktopMode, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(
      'ios-safari',
    )
  })

  it('su iPhone distingue gli altri browser e i browser interni delle app', () => {
    for (const ua of [UA.iphoneChrome, UA.iphoneFirefox, UA.iphoneInstagram]) {
      expect(detectPlatform({ userAgent: ua })).toBe('ios-other')
    }
  })

  it('Android e computer', () => {
    expect(detectPlatform({ userAgent: UA.android })).toBe('android')
    expect(detectPlatform({ userAgent: UA.mac, platform: 'MacIntel', maxTouchPoints: 0 })).toBe('desktop')
    expect(detectPlatform({ userAgent: UA.windows, platform: 'Win32' })).toBe('desktop')
    expect(detectPlatform({})).toBe('desktop')
  })
})

describe('isStandalone', () => {
  const win = (standalone, displayMode) => ({
    navigator: { standalone },
    matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' && displayMode }),
  })

  it('iOS: navigator.standalone; altrove: display-mode standalone', () => {
    expect(isStandalone(win(true, false))).toBe(true)
    expect(isStandalone(win(undefined, true))).toBe(true)
    expect(isStandalone(win(false, false))).toBe(false)
    expect(isStandalone({ navigator: {} })).toBe(false)
  })
})

describe('installazione con beforeinstallprompt', () => {
  it('tiene da parte l’evento e lo usa una volta sola', async () => {
    const target = new EventTarget()
    listenForInstallPrompt(target)
    expect(canPromptInstall.value).toBe(false)
    expect(await promptInstall()).toBe('unavailable')

    let prevented = false
    let prompted = 0
    const event = Object.assign(new Event('beforeinstallprompt'), {
      preventDefault: () => (prevented = true),
      prompt: async () => prompted++,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    })
    target.dispatchEvent(event)
    expect(prevented).toBe(true)
    expect(canPromptInstall.value).toBe(true)

    expect(await promptInstall()).toBe('accepted')
    expect(prompted).toBe(1)
    expect(appInstalled.value).toBe(true)
    expect(canPromptInstall.value).toBe(false)
  })
})
