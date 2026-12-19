import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { useWishes } from './composables/useWishes'
import { useAuth } from './composables/useAuth'
import { useSync } from './composables/useSync'
import { useFriends } from './composables/useFriends'
import { useAvatar } from './composables/useAvatar'
import { useReservations } from './composables/useReservations'
import { useSanta } from './composables/useSanta'
import { listenForInstallPrompt } from './lib/platform'
import { watchNetlifyBadge } from './lib/netlifyBadge'
import './assets/main.css'

// Android/desktop: l'evento d'installazione arriva presto, va preso subito
listenForInstallPrompt()
// Badge di Netlify in basso a destra: l'interfaccia gli lascia spazio (senza toccarlo)
watchNetlifyBadge()

// Chiede al browser di non cancellare i dati salvati in caso di poco spazio
navigator.storage?.persist?.().catch(() => {})

useWishes().load()
useAuth().init()
// Sincronizza all'avvio, al ritorno online, quando l'app torna in primo piano e dopo ogni modifica
useSync().start()
// Amici e richieste (per il badge nella tab bar); le liste degli amici si caricano a richiesta
useFriends().start()
// La mia immagine del profilo (salvata sul telefono, caricata con la sincronizzazione)
useAvatar().start()
// Regali prenotati per gli amici (mai mostrati al proprietario del desiderio)
useReservations().start()
// Secret Santa: i miei gruppi (per il badge della tab), il mio abbinamento in cache per l'uso offline
useSanta().start()

createApp(App).use(router).mount('#app')
