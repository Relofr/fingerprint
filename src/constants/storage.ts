/** Prefix applied to every LocalStorage key owned by the app. */
export const STORAGE_NAMESPACE = 'fingerprint'

/** Bump when the persisted daily shape changes incompatibly; older data is discarded. */
export const DAILY_STORAGE_VERSION = 1

export const STORAGE_KEYS = {
  daily: `${STORAGE_NAMESPACE}:daily`,
  /** Must match the key read by the inline theme script in index.html. */
  theme: `${STORAGE_NAMESPACE}:theme`,
} as const
