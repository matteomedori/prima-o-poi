import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { useWishes } from './composables/useWishes'
import './assets/main.css'

// Chiede al browser di non cancellare i dati salvati in caso di poco spazio
navigator.storage?.persist?.().catch(() => {})

useWishes().load()

createApp(App).use(router).mount('#app')
