/** Prefix applied to every LocalStorage key owned by the app. */
export const STORAGE_NAMESPACE = 'fingerprint'

/** How many recent answers to remember and ask the puzzle API to avoid. */
export const RECENT_ANSWERS_LIMIT = 30

export const STORAGE_KEYS = {
  /** Recent answers, so newly generated puzzles don't repeat them. */
  recentAnswers: `${STORAGE_NAMESPACE}:recent-answers`,
  /** Must match the key read by the inline theme script in index.html. */
  theme: `${STORAGE_NAMESPACE}:theme`,
  /** Set once the player has seen How to play, so it only opens by itself the first time. */
  instructionsSeen: `${STORAGE_NAMESPACE}:instructions-seen`,
} as const
