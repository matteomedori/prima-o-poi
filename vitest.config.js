import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

// Configurazione separata da vite.config.js: ai test non serve il plugin PWA.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    include: ['tests/**/*.test.js'],
  },
})
