/**
 * Analytics through Google Tag Manager or Google Analytics 4, chosen at build time
 * (e.g. in .env.production):
 *   VITE_GTM_ID=GTM-XXXXXXX            -> loads the Tag Manager container; events are pushed
 *                                         to the dataLayer as { event, ...params } for GTM
 *                                         triggers (GA4 itself is configured inside GTM).
 *   VITE_GA_MEASUREMENT_ID=G-XXXXXXXXXX -> loads gtag.js directly; page views are automatic.
 * With neither set (dev servers, tests) nothing loads and track() does nothing.
 */

/** Event parameter values GA accepts. */
export type AnalyticsParams = Record<string, string | number | boolean>

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: (...args: unknown[]) => void
  }
}

const GTM_ID = import.meta.env.VITE_GTM_ID?.trim() ?? ''
const MEASUREMENT_ID = import.meta.env.VITE_GA_MEASUREMENT_ID?.trim() ?? ''

let mode: 'off' | 'gtm' | 'gtag' = 'off'

function loadScript(src: string): void {
  const script = document.createElement('script')
  script.async = true
  script.src = src
  document.head.appendChild(script)
}

/** Loads Tag Manager or gtag.js. Safe to call more than once. */
export function initAnalytics(): void {
  if (mode !== 'off' || typeof window === 'undefined') return
  window.dataLayer = window.dataLayer ?? []

  if (GTM_ID !== '') {
    mode = 'gtm'
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' })
    loadScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`)
    return
  }

  if (MEASUREMENT_ID !== '') {
    mode = 'gtag'
    // gtag.js expects the arguments object itself, not an array.
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments)
    }
    window.gtag('js', new Date())
    window.gtag('config', MEASUREMENT_ID)
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`)
  }
}

/** Sends an event; does nothing when analytics is off. Never throws. */
export function track(event: string, params: AnalyticsParams = {}): void {
  try {
    if (mode === 'gtm') window.dataLayer?.push({ event, ...params })
    else if (mode === 'gtag') window.gtag?.('event', event, params)
  } catch {
    // Analytics must never break the game.
  }
}
