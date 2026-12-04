/**
 * Hot-and-cold guess feedback. Each incorrect guess gets a temperature showing how close
 * in meaning it is to the answer. Relatedness scores (0-1) are precomputed per puzzle by
 * `npm run relatedness` (see scripts/relatedness/) and stored as one byte per word of the
 * guess dictionary; the game maps a score to one of four temperatures.
 */

/** Temperature levels, coldest first. */
export const TEMPERATURES = ['cold', 'cool', 'warm', 'hot'] as const

export type Temperature = (typeof TEMPERATURES)[number]

/**
 * Lowest relatedness score for each level above cold. Scores come from per-answer
 * calibration (scripts/relatedness/calibrate.ts): 0.35/0.55/0.75 are the points where a
 * guess clears that level's z-score and excess-similarity bars.
 */
export const TEMPERATURE_THRESHOLDS: Readonly<Record<Exclude<Temperature, 'cold'>, number>> = {
  cool: 0.35,
  warm: 0.55,
  hot: 0.75,
}

/** Temperature for a relatedness score (0-1). */
export function temperatureOf(score: number): Temperature {
  if (score >= TEMPERATURE_THRESHOLDS.hot) return 'hot'
  if (score >= TEMPERATURE_THRESHOLDS.warm) return 'warm'
  if (score >= TEMPERATURE_THRESHOLDS.cool) return 'cool'
  return 'cold'
}

/** Display name ("Hot"), shown after a guess: "Goose (Hot)". */
export const TEMPERATURE_LABELS: Readonly<Record<Temperature, string>> = {
  cold: 'Cold',
  cool: 'Cool',
  warm: 'Warm',
  hot: 'Hot',
}

/** Meaning of each level, for the How to play guide. */
export const TEMPERATURE_DESCRIPTIONS: Readonly<Record<Temperature, string>> = {
  cold: 'Unrelated',
  cool: 'Loosely related',
  warm: 'Related',
  hot: 'Closely related',
}

/** Share-text squares for each level. */
export const SHARE_SQUARES: Readonly<Record<Temperature, string>> = {
  cold: '🟦',
  cool: '🟪',
  warm: '🟨',
  hot: '🟥',
}

/** Byte code for a word with no score (unknown to the generator): shown without a temperature. */
export const SCORE_NONE = 0
/** Byte code for the answer and its accepted forms (score 1). */
export const SCORE_CORRECT = 255
/** Codes 1..254 hold a score in [0, 1): score = (code - 1) / SCORE_STEPS. */
export const SCORE_STEPS = 253

/**
 * Binary format of a relatedness file (the whole file is gzip-compressed):
 *   bytes 0-3   magic "PPR1"
 *   byte  4     format version
 *   bytes 5-7   reserved (0)
 *   bytes 8-11  dictionary word count (uint32, little-endian)
 *   bytes 12-15 dictionary hash (uint32 FNV-1a, little-endian; see hashWordList)
 *   bytes 16-   one score byte per dictionary word, in words.txt order
 */
export const RELATEDNESS_MAGIC = 'PPR1'
export const RELATEDNESS_FORMAT_VERSION = 2
export const RELATEDNESS_HEADER_BYTES = 16

/** Folder under public/ (and the site root) holding the per-puzzle relatedness files. */
export const RELATEDNESS_DIR = 'relatedness'
