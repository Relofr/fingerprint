import type { PuzzleCategory } from '@/constants/categories'
import { pickPuzzle, puzzlesInCategories } from '@/data/puzzleDatabase'
import type { Puzzle } from '@/types/game'

// Endless selection: random puzzles without repeats until the pool is used up. Kept apart
// from the daily schedule so either mode can get its own puzzle pool later.

export interface EndlessPickOptions {
  /** Ids already played in Endless, oldest first (the repetition history). */
  readonly played: readonly number[]
  /** The current daily puzzle's id: never served in Endless. */
  readonly dailyId?: number | null
  /** The puzzle just finished, so a history reset never serves it twice in a row. */
  readonly currentId?: number | null
  /** Category filter (null: every category). */
  readonly categories?: readonly PuzzleCategory[] | null
  readonly random?: () => number
}

export interface EndlessPick {
  readonly puzzle: Puzzle
  /** The history to save: the old one plus this puzzle (reset first if the pool ran out). */
  readonly played: number[]
  /** True when every puzzle in the pool had been played, so its history started over. */
  readonly historyReset: boolean
}

/**
 * Picks the next Endless puzzle: random among puzzles in the pool (the chosen categories,
 * minus today's daily puzzle) that haven't been played. Once the whole pool has been
 * played, its history is cleared and selection starts over; ids outside the pool keep
 * their history. Null only when there are no puzzles at all.
 */
export function pickEndlessPuzzle(puzzles: readonly Puzzle[], options: EndlessPickOptions): EndlessPick | null {
  const { played, dailyId = null, currentId = null, categories = null, random = Math.random } = options
  const inCategories = puzzlesInCategories(puzzles, categories)
  const withoutDaily = inCategories.filter((p) => p.id !== dailyId)
  const pool = withoutDaily.length > 0 ? withoutDaily : inCategories
  const poolIds = new Set(pool.map((p) => p.id))
  const playedSet = new Set(played)
  const historyReset = pool.every((p) => playedSet.has(p.id))
  const history = historyReset ? played.filter((id) => !poolIds.has(id)) : [...played]
  const exclude = historyReset ? (currentId === null ? [] : [currentId]) : played
  const puzzle = pickPuzzle(pool, exclude, random)
  if (!puzzle) return null
  return { puzzle, played: [...history.filter((id) => id !== puzzle.id), puzzle.id], historyReset }
}
