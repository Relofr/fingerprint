import { normalizeGuess } from '@/logic/game'
import type { Puzzle, WordValidator } from '@/types/game'

export type { WordValidator }

/** Anything that can say whether a word is known: a Set, or the dictionary's index Map. */
export interface WordLookup {
  has(word: string): boolean
}

/** Parses a newline-separated word list into a lowercase set. */
export function parseWordList(text: string): Set<string> {
  const words = new Set<string>()
  for (const line of text.split('\n')) {
    const word = line.trim().toLowerCase()
    if (word !== '') words.add(word)
  }
  return words
}

function isKnownToken(token: string, words: WordLookup): boolean {
  if (words.has(token)) return true
  // Possessives ("pooh's") and curly apostrophes: check the base word.
  const plain = token.replace(/[’']/g, "'")
  if (plain.endsWith("'s") && words.has(plain.slice(0, -2))) return true
  return words.has(plain.replace(/'/g, ''))
}

/**
 * Builds a validator over the bundled dictionary. Multi-word guesses ("push bike")
 * are valid when every space- or hyphen-separated part is a known word. The
 * puzzle's answer and accepted forms are always valid, even if the list lacks them.
 */
export function createWordValidator(
  words: WordLookup,
  puzzle?: Pick<Puzzle, 'answer' | 'acceptedAnswers'>,
): WordValidator {
  const always = new Set(puzzle ? [puzzle.answer, ...puzzle.acceptedAnswers].map(normalizeGuess) : [])
  return (guess) => {
    const normalized = normalizeGuess(guess)
    if (normalized === '') return false
    if (always.has(normalized)) return true
    const tokens = normalized.split(/[\s-]+/).filter((token) => token !== '')
    return tokens.length > 0 && tokens.every((token) => isKnownToken(token, words))
  }
}
