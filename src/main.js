import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { useWishes } from './composables/useWishes'
import { useAuth } from './composables/useAuth'
import { useSync } from './composables/useSync'
import { useFriends } from './composables/useFriends'
import { listenForInstallPrompt } from './lib/platform'
import './assets/main.css'

// Android/desktop: l'evento d'installazione arriva presto, va preso subito
listenForInstallPrompt()

// Chiede al browser di non cancellare i dati salvati in caso di poco spazio
navigator.storage?.persist?.().catch(() => {})

useWishes().load()
useAuth().init()
// Sincronizza all'avvio, al ritorno online, quando l'app torna in primo piano e dopo ogni modifica
useSync().start()
// Amici e richieste (per il badge nella tab bar); le liste degli amici si caricano a richiesta
useFriends().start()

createApp(App).use(router).mount('#app')
