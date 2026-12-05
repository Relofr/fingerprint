import type { GameMode } from '../types/game.ts'

/** Total clues in every puzzle. */
export const TOTAL_CLUES = 6

/** Longest allowed clue (characters), so clues stay on one line on most screens. */
export const MAX_CLUE_LENGTH = 30

/** Clues visible when play begins. */
export const INITIAL_REVEALED_CLUES = 1

/** Minimum letters in a guess (spaces and hyphens not counted). Shortest answers are 3. */
export const MIN_GUESS_LETTERS = 3

/** Maximum number of attempts per puzzle. */
export const MAX_GUESSES = 6

/**
 * Score denominator used in displays such as "2/6". A win scores the number of
 * tries it took (1st guess: 1/6 ... 6th guess: 6/6), so lower is better.
 */
export const MAX_SCORE = MAX_GUESSES

/** Displayed in place of a number when the puzzle is not solved. */
export const UNSOLVED_SCORE_LABEL = 'X'

/**
 * First daily puzzle: 00:00 UTC on this date is Daily No. 1, and the number goes up by one
 * every UTC calendar day, so every player gets the same puzzle wherever they are.
 */
export const DAILY_LAUNCH_DATE = '2026-12-05'

/** Game mode for new players. */
export const DEFAULT_GAME_MODE: GameMode = 'daily'
