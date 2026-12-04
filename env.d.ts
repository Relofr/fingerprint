/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Google Tag Manager container ID ("GTM-XXXXXXX"); takes precedence over the GA4 ID. */
  readonly VITE_GTM_ID?: string
  /** Google Analytics 4 measurement ID ("G-XXXXXXXXXX"), used when no GTM ID is set. */
  readonly VITE_GA_MEASUREMENT_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
