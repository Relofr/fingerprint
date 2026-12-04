import type { Temperature } from '../constants/relatedness.ts'

/** Exactly six ordered clues, from broad to specific. */
export type ClueTuple = readonly [string, string, string, string, string, string]

export interface Puzzle {
  /**
   * Permanent public puzzle number (a positive integer), shown in shared results
   * ("Pinpoint #12"). Never derived from the puzzle's position in the games file, and never
   * used to key temperature data (see relatednessKey).
   */
  readonly id: number
  /** The primary answer, shown on reveal. */
  readonly answer: string
  /** Additional normalized forms that also count as correct. */
  readonly acceptedAnswers: readonly string[]
  readonly clues: ClueTuple
  /** Topic the answer belongs to (e.g. "animals"), from the puzzle database. */
  readonly category?: string
}

export type GameStatus = 'playing' | 'won' | 'lost'

export interface GameState {
  puzzleId: number
  /** Guesses that consumed an attempt, in submission order (display form). */
  guesses: string[]
  /**
   * Feedback for each guess, aligned with `guesses`: a temperature for an incorrect
   * guess, 'correct' for the winning one, or null when no score is available.
   */
  ratings: GuessRating[]
  revealedClues: number
  status: GameStatus
}

/** Feedback attached to a guess: a temperature, 'correct', or null when no score exists. */
export type GuessRating = Temperature | 'correct' | null

/** Looks up the temperature of a normalized, incorrect guess (null when unknown). */
export type GuessRater = (normalizedGuess: string) => GuessRating

/**
 * What happened when a guess was submitted.
 * `empty`, `notSingleWord` (spaces, hyphens, digits, or other non-letters), `tooShort`,
 * `duplicate`, `invalid` (not a real word), and `finished` leave the state unchanged.
 */
export type GuessOutcome =
  | 'empty'
  | 'notSingleWord'
  | 'tooShort'
  | 'duplicate'
  | 'invalid'
  | 'finished'
  | 'incorrect'
  | 'won'
  | 'lost'

/** Returns true when a guess is made of real words. */
export type WordValidator = (guess: string) => boolean

export interface GuessResult {
  state: GameState
  outcome: GuessOutcome
}

/** Tries taken on a win (1 = first guess, 6 = sixth), or null when unsolved / in progress. */
export type Score = number | null
