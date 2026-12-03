import { STORAGE_KEYS } from '@/constants/storage'
import { browserStore, type KeyValueStore } from '@/storage/keyValueStore'

export type Theme = 'light' | 'dark'

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark'
}

/** The theme the player explicitly chose, or null to follow the system setting. */
export function loadThemePreference(store: KeyValueStore | null = browserStore()): Theme | null {
  try {
    const value = store?.getItem(STORAGE_KEYS.theme) ?? null
    return isTheme(value) ? value : null
  } catch {
    return null
  }
}

export function saveThemePreference(theme: Theme, store: KeyValueStore | null = browserStore()): void {
  try {
    store?.setItem(STORAGE_KEYS.theme, theme)
  } catch {
    // Storage unavailable: the choice lasts for this visit only.
  }
}
