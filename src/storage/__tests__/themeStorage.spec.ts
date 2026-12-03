import { describe, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/constants/storage'
import type { KeyValueStore } from '@/storage/keyValueStore'
import { loadThemePreference, saveThemePreference } from '@/storage/themeStorage'

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

describe('theme storage', () => {
  it('round-trips a saved theme', () => {
    const store = memoryStore()
    saveThemePreference('dark', store)
    expect(store.data.get(STORAGE_KEYS.theme)).toBe('dark')
    expect(loadThemePreference(store)).toBe('dark')
  })

  it('returns null with no saved choice, invalid data, or no storage', () => {
    const store = memoryStore()
    expect(loadThemePreference(store)).toBeNull()
    store.data.set(STORAGE_KEYS.theme, 'sepia')
    expect(loadThemePreference(store)).toBeNull()
    expect(loadThemePreference(null)).toBeNull()
  })

  it('uses the same key as the inline script in index.html', () => {
    expect(STORAGE_KEYS.theme).toBe('fingerprint:theme')
  })
})
