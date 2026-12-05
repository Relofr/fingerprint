/** Prefix applied to every LocalStorage key owned by the app. */
export const STORAGE_NAMESPACE = 'pinpoint'

/** Version of the saved game data (daily and endless keys); other versions are ignored. */
export const GAME_STORAGE_VERSION = 1

export const STORAGE_KEYS = {
  /** Must match the key read by the inline theme script in index.html. */
  theme: `${STORAGE_NAMESPACE}:theme`,
  /** Set once the player has seen How to play, so it only opens by itself the first time. */
  instructionsSeen: `${STORAGE_NAMESPACE}:instructions-seen`,
  /** Category ids Endless puzzles are picked from; absent means every category. */
  categories: `${STORAGE_NAMESPACE}:categories`,
  /** The last game mode the player chose ("daily" or "endless"). */
  mode: `${STORAGE_NAMESPACE}:mode`,
  /** Daily games by UTC date: the record of every daily played (see storage/gameStorage.ts). */
  daily: `${STORAGE_NAMESPACE}:daily`,
  /** The current Endless game and the ids already played (see storage/gameStorage.ts). */
  endless: `${STORAGE_NAMESPACE}:endless`,
  /** Retired: recent answers from before game modes. Removed when found. */
  legacyRecentAnswers: `${STORAGE_NAMESPACE}:recent-answers`,
} as const
