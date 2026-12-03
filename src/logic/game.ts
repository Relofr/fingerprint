import {
  INITIAL_REVEALED_CLUES,
  MAX_GUESSES,
  MAX_SCORE,
  MIN_GUESS_LETTERS,
  TOTAL_CLUES,
  UNSOLVED_SCORE_LABEL,
} from '@/constants/game'
import { cleanGuess, letterCount, normalizeGuess } from '@/logic/puzzleRules'
import type { GameState, GuessResult, Puzzle, Score, WordValidator } from '@/types/game'

// Text helpers and puzzle validation live in puzzleRules.ts (importable by Node scripts).
export { cleanGuess, letterCount, normalizeGuess, validatePuzzle, type PuzzleContent } from '@/logic/puzzleRules'

export function createInitialState(puzzleId: string): GameState {
  return {
    puzzleId,
    guesses: [],
    revealedClues: INITIAL_REVEALED_CLUES,
    status: 'playing',
  }
}

export function isCorrectGuess(puzzle: Puzzle, raw: string): boolean {
  const guess = normalizeGuess(raw)
  if (guess === '') return false
  if (guess === normalizeGuess(puzzle.answer)) return true
  return puzzle.acceptedAnswers.some((accepted) => normalizeGuess(accepted) === guess)
}

export function isTooShort(raw: string): boolean {
  return letterCount(raw) < MIN_GUESS_LETTERS
}

export function isDuplicateGuess(state: GameState, raw: string): boolean {
  const guess = normalizeGuess(raw)
  return state.guesses.some((previous) => normalizeGuess(previous) === guess)
}

/**
 * True when `submitGuess` would consult the word validator: the game is in play
 * and the guess is nonempty, new, and not the answer. Lets callers skip a
 * (possibly network-backed) word check for guesses that don't need one.
 */
export function needsWordCheck(state: GameState, puzzle: Puzzle, raw: string): boolean {
  return (
    state.status === 'playing' &&
    cleanGuess(raw) !== '' &&
    !isTooShort(raw) &&
    !isDuplicateGuess(state, raw) &&
    !isCorrectGuess(puzzle, raw)
  )
}

/**
 * Applies a guess and returns the next state. Never mutates the input.
 * Empty, duplicate, unrecognized-word, and post-game submissions return the
 * same state object and do not consume an attempt. A correct answer is always
 * accepted, even if `isValidWord` would reject it.
 */
export function submitGuess(
  state: GameState,
  puzzle: Puzzle,
  raw: string,
  isValidWord: WordValidator = () => true,
): GuessResult {
  if (state.status !== 'playing') return { state, outcome: 'finished' }

  const display = cleanGuess(raw)
  if (display === '') return { state, outcome: 'empty' }
  if (isTooShort(display)) return { state, outcome: 'tooShort' }
  if (isDuplicateGuess(state, display)) return { state, outcome: 'duplicate' }

  const guesses = [...state.guesses, display]

  if (isCorrectGuess(puzzle, display)) {
    return {
      state: { ...state, guesses, status: 'won', revealedClues: TOTAL_CLUES },
      outcome: 'won',
    }
  }

  if (!isValidWord(display)) return { state, outcome: 'invalid' }

  if (guesses.length >= MAX_GUESSES) {
    return {
      state: { ...state, guesses, status: 'lost', revealedClues: TOTAL_CLUES },
      outcome: 'lost',
    }
  }

  return {
    state: {
      ...state,
      guesses,
      revealedClues: Math.min(TOTAL_CLUES, state.revealedClues + 1),
    },
    outcome: 'incorrect',
  }
}

export function remainingGuesses(state: GameState): number {
  return Math.max(0, MAX_GUESSES - state.guesses.length)
}

export function isFinished(state: GameState): boolean {
  return state.status !== 'playing'
}

/** Score for a won game; null if lost or still playing. */
export function calculateScore(state: GameState): Score {
  if (state.status !== 'won') return null
  return state.guesses.length
}

/** "4/6" for a win, "X/6" otherwise. */
export function formatScore(score: Score): string {
  return `${score ?? UNSOLVED_SCORE_LABEL}/${MAX_SCORE}`
}

/**
 * Spoiler-free result summary suitable for copying: ⬛ for an incorrect guess,
 * 🟩 for the winning guess, and ⬜ for unused guesses.
 */
export function buildShareText(state: GameState): string {
  const score = formatScore(calculateScore(state))
  const squares = Array.from({ length: MAX_GUESSES }, (_, index) => {
    if (index >= state.guesses.length) return '⬜'
    const isWinningGuess = state.status === 'won' && index === state.guesses.length - 1
    return isWinningGuess ? '🟩' : '⬛'
  }).join('')
  return `Fingerprint ${score}\n${squares}`
}
