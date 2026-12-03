import { normalizeGuess } from '@/logic/game'
import type { Puzzle, WordValidator } from '@/types/game'

export type { WordValidator }

/** Parses a newline-separated word list into a lowercase set. */
export function parseWordList(text: string): Set<string> {
  const words = new Set<string>()
  for (const line of text.split('\n')) {
    const word = line.trim().toLowerCase()
    if (word !== '') words.add(word)
  }
  return words
}

function isKnownToken(token: string, words: ReadonlySet<string>): boolean {
  if (words.has(token)) return true
  // Possessives ("pooh's") and curly apostrophes: check the base word.
  const plain = token.replace(/[’']/g, "'")
  if (plain.endsWith("'s") && words.has(plain.slice(0, -2))) return true
  return words.has(plain.replace(/'/g, ''))
}

function splitTokens(normalized: string): string[] {
  return normalized.split(/[\s-]+/).filter((token) => token !== '')
}

/**
 * Looks up one word in an external dictionary. Resolves true (known word),
 * false (not a word), or null (lookup unavailable, e.g. offline).
 */
export type WordLookup = (word: string) => Promise<boolean | null>

/**
 * Words shorter than this are only accepted from the local list: online sources
 * also define abbreviations ("aa" → "AA"), which would let junk through.
 */
export const MIN_ONLINE_LOOKUP_LENGTH = 3

/** Async check of whether a guess is made of real words. */
export type WordChecker = (guess: string) => Promise<boolean>

/**
 * Combines the bundled word list with an online lookup. The local list is checked
 * first (instant, offline); only words it doesn't know are looked up online.
 * If a lookup can't be completed, the word is given the benefit of the doubt so
 * an outage never blocks play.
 */
export function createWordChecker(local: WordValidator, lookup: WordLookup): WordChecker {
  return async (guess) => {
    if (local(guess)) return true
    const tokens = splitTokens(normalizeGuess(guess))
    if (tokens.length === 0) return false

    const unknown = tokens
      .filter((token) => !local(token))
      .map((token) => token.replace(/[’']s$/, ''))
    if (unknown.some((word) => !/^[a-z]+$/.test(word) || word.length < MIN_ONLINE_LOOKUP_LENGTH)) {
      return false
    }

    const results = await Promise.all(unknown.map((word) => lookup(word)))
    return results.every((known) => known !== false)
  }
}

/**
 * Builds a validator over a word set. Multi-word guesses ("push bike") are valid
 * when every space- or hyphen-separated part is a known word. Every puzzle answer
 * and accepted form is always valid, even if the word list lacks it.
 */
export function createWordValidator(
  words: ReadonlySet<string>,
  puzzles: readonly Puzzle[] = [],
): WordValidator {
  const always = new Set<string>()
  for (const puzzle of puzzles) {
    always.add(normalizeGuess(puzzle.answer))
    for (const accepted of puzzle.acceptedAnswers) always.add(normalizeGuess(accepted))
  }

  return (guess) => {
    const normalized = normalizeGuess(guess)
    if (normalized === '') return false
    if (always.has(normalized)) return true
    const tokens = splitTokens(normalized)
    return tokens.length > 0 && tokens.every((token) => isKnownToken(token, words))
  }
}
