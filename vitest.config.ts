import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    // Game logic tests, plus ConceptNet pipeline regression tests (pure helpers in scripts/conceptnet/lib).
    include: ['src/**/__tests__/*.spec.ts', 'scripts/**/__tests__/*.spec.ts'],
  },
})
