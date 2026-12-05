import {
  INITIAL_REVEALED_CLUES,
  MAX_GUESSES,
  MAX_SCORE,
  MIN_GUESS_LETTERS,
  TOTAL_CLUES,
  UNSOLVED_SCORE_LABEL,
} from '@/constants/game'
import { SHARE_SQUARES, TEMPERATURES } from '@/constants/relatedness'
import { cleanGuess, isSingleWord, letterCount, normalizeGuess } from '@/logic/puzzleRules'
import type { GameMode, GameState, GuessRater, GuessRating, GuessResult, Puzzle, Score, WordValidator } from '@/types/game'

// Text helpers and puzzle validation live in puzzleRules.ts (importable by Node scripts).
export {
  cleanGuess,
  isSingleWord,
  letterCount,
  normalizeGuess,
  relatednessKey,
  titleCase,
  validatePreviewPuzzle,
  validatePuzzle,
  type PuzzleContent,
} from '@/logic/puzzleRules'

export function createInitialState(puzzleId: number): GameState {
  return {
    puzzleId,
    guesses: [],
    ratings: [],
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
    isSingleWord(raw) &&
    !isTooShort(raw) &&
    !isDuplicateGuess(state, raw) &&
    !isCorrectGuess(puzzle, raw)
  )
}

/** Temperature for an incorrect guess. A rater can't turn a wrong guess into 'correct'. */
function rateIncorrect(rate: GuessRater, guess: string): GuessRating {
  const rating = rate(normalizeGuess(guess))
  return rating === 'correct' ? null : rating
}

/**
 * Applies a guess and returns the next state. Never mutates the input.
 * Empty, non-single-word, duplicate, unrecognized-word, and post-game submissions return
 * the same state object and do not consume an attempt or look up a temperature. A correct answer is always
 * accepted, even if `isValidWord` would reject it. `rate` supplies the
 * temperature shown with an incorrect guess; it never affects the outcome.
 */
export function submitGuess(
  state: GameState,
  puzzle: Puzzle,
  raw: string,
  isValidWord: WordValidator = () => true,
  rate: GuessRater = () => null,
): GuessResult {
  if (state.status !== 'playing') return { state, outcome: 'finished' }

  const display = cleanGuess(raw)
  if (display === '') return { state, outcome: 'empty' }
  if (!isSingleWord(display)) return { state, outcome: 'notSingleWord' }
  if (isTooShort(display)) return { state, outcome: 'tooShort' }
  if (isDuplicateGuess(state, display)) return { state, outcome: 'duplicate' }

  const guesses = [...state.guesses, display]

  if (isCorrectGuess(puzzle, display)) {
    return {
      state: { ...state, guesses, ratings: [...state.ratings, 'correct'], status: 'won', revealedClues: TOTAL_CLUES },
      outcome: 'won',
    }
  }

  if (!isValidWord(display)) return { state, outcome: 'invalid' }

  const ratings = [...state.ratings, rateIncorrect(rate, display)]

  if (guesses.length >= MAX_GUESSES) {
    return {
      state: { ...state, guesses, ratings, status: 'lost', revealedClues: TOTAL_CLUES },
      outcome: 'lost',
    }
  }

  return {
    state: {
      ...state,
      guesses,
      ratings,
      revealedClues: Math.min(TOTAL_CLUES, state.revealedClues + 1),
    },
    outcome: 'incorrect',
  }
}

/**
 * Fills in temperatures for guesses made before the puzzle's scores finished
 * loading. Returns the same state when nothing changes. Clues and status are untouched.
 */
export function applyRatings(state: GameState, rate: GuessRater): GameState {
  let changed = false
  const ratings = state.guesses.map((guess, index) => {
    const current = state.ratings[index] ?? null
    if (current !== null) return current
    const next = rateIncorrect(rate, guess)
    if (next !== null) changed = true
    return next
  })
  return changed ? { ...state, ratings } : state
}

/** One previous guess in display order (see rankGuesses). */
export interface RankedGuess {
  guess: string
  /** Position in the order the guesses were made. */
  index: number
  rating: GuessRating
  winning: boolean
}

/**
 * Previous guesses for display, hottest first: the winning guess, then hot to cold, then
 * guesses without a temperature. Within a temperature the newest guess comes first.
 */
export function rankGuesses(state: Pick<GameState, 'guesses' | 'ratings' | 'status'>): RankedGuess[] {
  const last = state.guesses.length - 1
  const heat = (g: RankedGuess) => (g.winning ? TEMPERATURES.length : g.rating === null || g.rating === 'correct' ? -1 : TEMPERATURES.indexOf(g.rating))
  return state.guesses
    .map((guess, index) => ({ guess, index, rating: state.ratings[index] ?? null, winning: state.status === 'won' && index === last }))
    .sort((a, b) => heat(b) - heat(a) || b.index - a.index)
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

/** What a shared result names: the mode and its number (Daily No., or the Endless puzzle id). */
export interface ShareHeading {
  mode: GameMode
  /** Daily: the daily number. Endless: the actual puzzle id. */
  number: number
}

/**
 * Spoiler-free result summary suitable for copying. Each guess is a square coloured
 * by its temperature (🟦 cold, 🟪 cool, 🟨 warm, 🟥 hot), 🟩 for the winning guess,
 * ⬛ for an incorrect guess without a score, and ⬜ for unused guesses. Starts with the
 * app name, the mode, and its number ("Pinpoint Daily #12 3/6", "Pinpoint Endless #747 2/6").
 */
export function buildShareText(state: GameState, heading?: ShareHeading): string {
  const score = formatScore(calculateScore(state))
  const squares = Array.from({ length: MAX_GUESSES }, (_, index) => {
    if (index >= state.guesses.length) return '⬜'
    const isWinningGuess = state.status === 'won' && index === state.guesses.length - 1
    if (isWinningGuess) return '🟩'
    const rating = state.ratings[index] ?? null
    return rating === null || rating === 'correct' ? '⬛' : SHARE_SQUARES[rating]
  }).join('')
  const title = heading ? `Pinpoint ${heading.mode === 'daily' ? 'Daily' : 'Endless'} #${heading.number}` : 'Pinpoint'
  return `${title} ${score}\n${squares}`
}

/** A saved game's progress, as stored (see storage/gameStorage.ts). */
export interface SavedProgress {
  puzzleId: number
  guesses: readonly string[]
  ratings: readonly GuessRating[]
  status: GameState['status']
}

/**
 * Rebuilds a game from saved progress by replaying its guesses through the rules, so clues,
 * attempts, and status always agree with the guesses. Saved temperatures are kept (missing
 * ones are filled in when the puzzle's scores load). Null when the progress doesn't fit the
 * puzzle: a different id, a guess the rules would not accept, or a mismatched status.
 */
export function restoreGame(saved: SavedProgress, puzzle: Puzzle): GameState | null {
  if (saved.puzzleId !== puzzle.id || saved.guesses.length > MAX_GUESSES) return null
  let state = createInitialState(puzzle.id)
  for (const guess of saved.guesses) {
    // Dictionary changes must not invalidate a guess that was accepted when it was made.
    const { state: next, outcome } = submitGuess(state, puzzle, guess, () => true)
    if (outcome !== 'incorrect' && outcome !== 'won' && outcome !== 'lost') return null
    state = next
  }
  if (state.status !== saved.status) return null
  const ratings = state.ratings.map((rating, index) => {
    if (rating === 'correct') return rating
    const stored = saved.ratings[index] ?? null
    return stored === 'correct' ? null : stored
  })
  return { ...state, ratings }
}
