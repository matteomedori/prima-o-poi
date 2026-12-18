import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

// Configurazione separata da vite.config.js: ai test non serve il plugin PWA.
const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) }

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        // App: composable eseguiti in Node con un browser e un Supabase finti
        resolve: { alias },
        test: {
          name: 'app',
          environment: 'node',
          setupFiles: ['./tests/setup.js'],
          include: ['tests/*.test.js'],
        },
      },
      {
        // Pagina: codice e componenti che lavorano sul DOM (badge di Netlify, editor di ritaglio), con happy-dom
        plugins: [vue()],
        resolve: { alias },
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: ['tests/dom/*.test.js'],
        },
      },
      {
        // Netlify Functions (anteprima dei link): estrazione, SSRF, autenticazione
        test: {
          name: 'functions',
          environment: 'node',
          include: ['tests/functions/*.test.js'],
          testTimeout: 15_000,
        },
      },
      {
        // Database: le migrazioni SQL su un Postgres in memoria (PGlite)
        test: {
          name: 'sql',
          environment: 'node',
          include: ['tests/sql/*.test.js'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
})
