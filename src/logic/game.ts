import {
  INITIAL_REVEALED_CLUES,
  MAX_GUESSES,
  MAX_SCORE,
  MIN_GUESS_LETTERS,
  TOTAL_CLUES,
  UNSOLVED_SCORE_LABEL,
} from '@/constants/game'
import type { GameState, GuessResult, Puzzle, Score, WordValidator } from '@/types/game'

/** Collapses internal whitespace and trims, preserving case for display. */
export function cleanGuess(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

/** Canonical form used for all comparisons: trimmed, single-spaced, lowercase. */
export function normalizeGuess(raw: string): string {
  return cleanGuess(raw).toLowerCase()
}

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

/** Letters in a guess, ignoring spaces, hyphens, and punctuation. */
export function letterCount(raw: string): number {
  return (normalizeGuess(raw).match(/[a-z]/g) ?? []).length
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
 * Spoiler-free result summary suitable for copying. `label` identifies the
 * puzzle publicly (the daily number), never the internal puzzle id.
 */
export function buildShareText(state: GameState, label: string): string {
  const score = formatScore(calculateScore(state))
  const squares = Array.from({ length: MAX_GUESSES }, (_, index) => {
    if (index >= state.guesses.length) return '⬜'
    const isWinningGuess = state.status === 'won' && index === state.guesses.length - 1
    return isWinningGuess ? '🟩' : '🟥'
  }).join('')
  return `Fingerprint #${label} ${score}\n${squares}`
}

/** Returns human-readable problems with a puzzle's data; empty when valid. */
export function validatePuzzle(puzzle: Puzzle): string[] {
  const problems: string[] = []
  const answer = normalizeGuess(puzzle.answer)

  if (puzzle.id.trim() === '') problems.push('missing id')
  if (answer === '') problems.push('missing answer')
  if (puzzle.clues.length !== TOTAL_CLUES) problems.push(`expected ${TOTAL_CLUES} clues`)
  if (puzzle.acceptedAnswers.length === 0) problems.push('needs at least one accepted answer')

  for (const accepted of puzzle.acceptedAnswers) {
    if (accepted !== normalizeGuess(accepted)) {
      problems.push(`accepted answer "${accepted}" is not normalized`)
    }
  }

  const forbidden = [answer, ...puzzle.acceptedAnswers.map(normalizeGuess)]
  puzzle.clues.forEach((clue, index) => {
    if (clue.trim() === '') problems.push(`clue ${index + 1} is empty`)
    const words = ` ${normalizeGuess(clue).replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ')} `
    for (const form of forbidden) {
      if (form !== '' && words.includes(` ${form} `)) {
        problems.push(`clue ${index + 1} contains the answer "${form}"`)
      }
    }
  })

  return problems
}
