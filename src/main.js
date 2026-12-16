import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { useWishes } from './composables/useWishes'
import { useAuth } from './composables/useAuth'
import { useSync } from './composables/useSync'
import './assets/main.css'

// Chiede al browser di non cancellare i dati salvati in caso di poco spazio
navigator.storage?.persist?.().catch(() => {})

useWishes().load()
useAuth().init()
// Sincronizza all'avvio, al ritorno online, quando l'app torna in primo piano e dopo ogni modifica
useSync().start()

createApp(App).use(router).mount('#app')
