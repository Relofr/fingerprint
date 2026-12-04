import { computed, onScopeDispose, ref, watchEffect } from 'vue'
import { track } from '@/analytics/analytics'
import { loadThemePreference, saveThemePreference, type Theme } from '@/storage/themeStorage'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/**
 * Light/dark theme. Follows the system setting until the player picks one with
 * toggle(); that choice is saved and wins from then on. The active theme is
 * applied as <html data-theme>, which the colour tokens in main.css key off.
 */
export function useTheme() {
  const media = window.matchMedia(DARK_QUERY)
  const systemTheme = ref<Theme>(media.matches ? 'dark' : 'light')
  const preference = ref<Theme | null>(loadThemePreference())
  const theme = computed<Theme>(() => preference.value ?? systemTheme.value)

  function onSystemChange(event: MediaQueryListEvent): void {
    systemTheme.value = event.matches ? 'dark' : 'light'
  }
  media.addEventListener('change', onSystemChange)
  onScopeDispose(() => media.removeEventListener('change', onSystemChange))

  watchEffect(() => {
    document.documentElement.dataset.theme = theme.value
  })

  function toggle(): void {
    preference.value = theme.value === 'dark' ? 'light' : 'dark'
    saveThemePreference(preference.value)
    track('theme_change', { theme: preference.value })
  }

  return { theme, toggle }
}
