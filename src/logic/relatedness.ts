// Plain relative imports with .ts extensions (no "@/" alias), so the generator in
// scripts/relatedness can share the hash and format code with the game.
import {
  RATING_CORRECT,
  RATING_FIRST_TEMPERATURE,
  RELATEDNESS_FORMAT_VERSION,
  RELATEDNESS_HEADER_BYTES,
  RELATEDNESS_MAGIC,
  TEMPERATURES,
  type Temperature,
} from '../constants/relatedness.ts'
import type { GuessRating } from '../types/game.ts'

export type { GuessRating }

/**
 * Words of the guess dictionary in index order: trimmed, lowercased, first occurrence
 * kept. A word's index is its position here. Shared by the game and the generator so
 * both number words identically.
 */
export function dictionaryWords(text: string): string[] {
  const seen = new Set<string>()
  const words: string[] = []
  for (const line of text.split('\n')) {
    const word = line.trim().toLowerCase()
    if (word === '' || seen.has(word)) continue
    seen.add(word)
    words.push(word)
  }
  return words
}

/**
 * 32-bit FNV-1a hash of a word list (words joined by "\n"). Rating files record the
 * hash of the dictionary they were built against, so a changed dictionary (which
 * shifts word indexes) can never produce wrong ratings: the stale files are ignored.
 */
export function hashWordList(words: Iterable<string>): number {
  let hash = 0x811c9dc5
  let first = true
  for (const word of words) {
    if (!first) hash = Math.imul(hash ^ 10, 0x01000193)
    first = false
    for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 0x01000193)
  }
  return hash >>> 0
}

/** Encodes a rating file's contents (before gzip). */
export function encodeRatings(ratings: Uint8Array, dictionaryHash: number): Uint8Array {
  const out = new Uint8Array(RELATEDNESS_HEADER_BYTES + ratings.length)
  for (let i = 0; i < 4; i++) out[i] = RELATEDNESS_MAGIC.charCodeAt(i)
  out[4] = RELATEDNESS_FORMAT_VERSION
  const view = new DataView(out.buffer)
  view.setUint32(8, ratings.length, true)
  view.setUint32(12, dictionaryHash, true)
  out.set(ratings, RELATEDNESS_HEADER_BYTES)
  return out
}

/**
 * Reads a rating file's contents (after gunzip). Returns the per-word rating bytes,
 * or null if the file is malformed or was built for a different dictionary.
 */
export function decodeRatings(bytes: Uint8Array, dictionary: { size: number; hash: number }): Uint8Array | null {
  if (bytes.length < RELATEDNESS_HEADER_BYTES) return null
  for (let i = 0; i < 4; i++) if (bytes[i] !== RELATEDNESS_MAGIC.charCodeAt(i)) return null
  if (bytes[4] !== RELATEDNESS_FORMAT_VERSION) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(8, true)
  if (count !== dictionary.size || view.getUint32(12, true) !== dictionary.hash) return null
  if (bytes.length !== RELATEDNESS_HEADER_BYTES + count) return null
  return bytes.subarray(RELATEDNESS_HEADER_BYTES)
}

/** Converts a stored byte to a rating; null for "no rating" and unknown codes. */
export function ratingFromCode(code: number | undefined): GuessRating {
  if (code === RATING_CORRECT) return 'correct'
  if (code === undefined) return null
  return TEMPERATURES[code - RATING_FIRST_TEMPERATURE] ?? null
}

/** Byte code for a temperature. */
export function temperatureCode(temperature: Temperature): number {
  return TEMPERATURES.indexOf(temperature) + RATING_FIRST_TEMPERATURE
}

/** A puzzle's ratings, ready to look up guesses. */
export interface RelatednessTable {
  readonly puzzleId: string
  /** Rating of a normalized guess; null when it has none (unknown or multi-word guess). */
  rate(normalizedGuess: string): GuessRating
}

/** Builds a lookup over a puzzle's rating bytes and the dictionary's word indexes. */
export function createRelatednessTable(
  puzzleId: string,
  ratings: Uint8Array,
  indexes: ReadonlyMap<string, number>,
): RelatednessTable {
  const codeOf = (word: string): number | undefined => {
    const index = indexes.get(word)
    return index === undefined ? undefined : ratings[index]
  }
  return {
    puzzleId,
    rate(guess) {
      const direct = ratingFromCode(codeOf(guess))
      if (direct !== null) return direct
      // Possessives ("fungus's") and curly apostrophes rate as their base word.
      const plain = guess.replace(/[’']/g, "'")
      if (plain.endsWith("'s")) return ratingFromCode(codeOf(plain.slice(0, -2)))
      return null
    },
  }
}
