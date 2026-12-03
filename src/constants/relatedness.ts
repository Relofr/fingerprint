/**
 * Hot-and-cold guess feedback. Each incorrect guess gets a temperature showing how
 * close in meaning it is to the answer. Ratings are precomputed per puzzle by
 * `npm run relatedness` (see docs/relatedness.md) and stored as one byte per word
 * of the guess dictionary.
 */

/** Temperature levels, coldest first. Their order is the order of the byte codes. */
export const TEMPERATURES = ['freezing', 'cold', 'cool', 'warm', 'hot', 'burning'] as const

export type Temperature = (typeof TEMPERATURES)[number]

/**
 * What players see: the six scored levels shown as four. The scoring and stored data
 * keep all six; only the display merges them.
 */
export const CHIP_TEMPERATURES = ['cold', 'cool', 'warm', 'hot'] as const

export type ChipTemperature = (typeof CHIP_TEMPERATURES)[number]

const DISPLAY: Readonly<Record<Temperature, ChipTemperature>> = {
  freezing: 'cold',
  cold: 'cold',
  cool: 'cool',
  warm: 'warm',
  hot: 'hot',
  burning: 'hot',
}

/** Displayed level for a scored temperature (Freezing -> cold, Burning -> hot). */
export function chipTemperature(temperature: Temperature): ChipTemperature {
  return DISPLAY[temperature]
}

/** Meaning of each displayed level, for the How to play guide. */
export const CHIP_TEMPERATURE_DESCRIPTIONS: Readonly<Record<ChipTemperature, string>> = {
  cold: 'Unrelated',
  cool: 'Loosely related',
  warm: 'Related',
  hot: 'Closely related',
}

/** Share-text squares for each displayed level (emoji have no teal, so cool is purple). */
export const SHARE_SQUARES: Readonly<Record<ChipTemperature, string>> = {
  cold: '🟦',
  cool: '🟪',
  warm: '🟨',
  hot: '🟧',
}

/** Byte code for a word with no rating (unknown to the generator). */
export const RATING_NONE = 0
/** Byte code for TEMPERATURES[i] is i + 1 (1 = freezing ... 6 = burning). */
export const RATING_FIRST_TEMPERATURE = 1
/** Byte code for the answer and its accepted forms. */
export const RATING_CORRECT = 7

/**
 * Binary format of public/relatedness/<puzzleId>.bin (the whole file is gzip-compressed):
 *   bytes 0-3   magic "FPR1"
 *   byte  4     format version
 *   bytes 5-7   reserved (0)
 *   bytes 8-11  dictionary word count (uint32, little-endian)
 *   bytes 12-15 dictionary hash (uint32 FNV-1a, little-endian; see hashWordList)
 *   bytes 16-   one rating byte per dictionary word, in words.txt order
 */
export const RELATEDNESS_MAGIC = 'FPR1'
export const RELATEDNESS_FORMAT_VERSION = 1
export const RELATEDNESS_HEADER_BYTES = 16

/** Folder under public/ (and the site root) holding the per-puzzle rating files. */
export const RELATEDNESS_DIR = 'relatedness'
