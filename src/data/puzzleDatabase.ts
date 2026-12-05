import { isPuzzleCategory, PUZZLE_CATEGORY_IDS, type PuzzleCategory } from '@/constants/categories'
import { TOTAL_CLUES } from '@/constants/game'
import { titleCase, validatePuzzle } from '@/logic/game'
import type { ClueTuple, Puzzle } from '@/types/game'

export type PuzzleLoadErrorCode = 'unavailable'

export class PuzzleLoadError extends Error {
  constructor(
    message: string,
    readonly code: PuzzleLoadErrorCode,
  ) {
    super(message)
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function toClueTuple(clues: readonly string[]): ClueTuple | null {
  if (clues.length !== TOTAL_CLUES) return null
  const [a, b, c, d, e, f] = clues
  if (a === undefined || b === undefined || c === undefined || d === undefined || e === undefined || f === undefined) {
    return null
  }
  return [a, b, c, d, e, f]
}

/** Converts one database record to a Puzzle, or null if it's malformed or breaks the rules. */
export function toPuzzle(record: unknown): Puzzle | null {
  if (typeof record !== 'object' || record === null) return null
  const { id, answer, acceptedAnswers, clues, category } = record as Record<string, unknown>
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0 || typeof answer !== 'string') return null
  if (!isStringArray(acceptedAnswers) || !isStringArray(clues)) return null
  const tuple = toClueTuple(clues)
  if (!tuple) return null
  // A present but unknown category makes the record invalid; it is never silently dropped.
  if (category !== undefined && !isPuzzleCategory(category)) return null
  const puzzle: Puzzle = {
    id,
    // Answers are always displayed in title case, whatever the file contains.
    answer: titleCase(answer),
    acceptedAnswers,
    clues: tuple,
    ...(category !== undefined ? { category } : {}),
  }
  return validatePuzzle(puzzle).length === 0 ? puzzle : null
}

let pending: Promise<readonly Puzzle[]> | null = null

/** Parses the games file. An empty or non-array file yields no puzzles. */
export function parseGames(text: string): Puzzle[] {
  if (text.trim() === '') return []
  const records: unknown = JSON.parse(text)
  if (!Array.isArray(records)) return []
  // Ids are permanent public numbers: a repeated id keeps only its first puzzle.
  const ids = new Set<number>()
  return records.map(toPuzzle).filter((p): p is Puzzle => {
    if (p === null || ids.has(p.id)) return false
    ids.add(p.id)
    return true
  })
}

/**
 * Lazily loads the bundled games file (src/data/games.json). Each record needs a
 * positive integer `id`, `answer`, `acceptedAnswers`, six `clues`, and (in production) a
 * `category` id; malformed records are skipped. No network calls: it ships with the app.
 */
export function loadPuzzles(): Promise<readonly Puzzle[]> {
  pending ??= import('./games.json?raw')
    .then(({ default: text }) => parseGames(text))
    .catch((error: unknown) => {
      pending = null // allow a retry
      throw error
    })
  return pending
}

/**
 * Picks a random puzzle whose id isn't excluded. If every puzzle is excluded, any puzzle
 * may be picked (null only for an empty list).
 */
export function pickPuzzle(
  puzzles: readonly Puzzle[],
  excludeIds: Iterable<number>,
  random: () => number = Math.random,
): Puzzle | null {
  const excluded = new Set(excludeIds)
  const fresh = puzzles.filter((p) => !excluded.has(p.id))
  const pool = fresh.length > 0 ? fresh : puzzles
  return pool[Math.floor(random() * pool.length)] ?? null
}

/**
 * Puzzles in the chosen categories; null means every category. If the choice matches no
 * puzzle at all, every puzzle is returned rather than none.
 */
export function puzzlesInCategories(
  puzzles: readonly Puzzle[],
  categories: readonly PuzzleCategory[] | null,
): readonly Puzzle[] {
  if (categories === null) return puzzles
  const chosen = new Set<string>(categories)
  const matching = puzzles.filter((p) => p.category !== undefined && chosen.has(p.category))
  return matching.length > 0 ? matching : puzzles
}

/** Number of puzzles in each category (puzzles without a category are not counted). */
export function countByCategory(puzzles: readonly Puzzle[]): Record<PuzzleCategory, number> {
  const counts = Object.fromEntries(PUZZLE_CATEGORY_IDS.map((id) => [id, 0])) as Record<PuzzleCategory, number>
  for (const p of puzzles) if (p.category !== undefined) counts[p.category]++
  return counts
}

/**
 * Loads the puzzle database for play: a PuzzleLoadError when it can't be loaded or holds
 * no puzzles. Selection is up to each mode (logic/daily.ts, logic/endless.ts).
 */
export async function requirePuzzles(): Promise<readonly Puzzle[]> {
  let puzzles: readonly Puzzle[]
  try {
    puzzles = await loadPuzzles()
  } catch {
    throw new PuzzleLoadError("Couldn't load the puzzles. Check your connection and try again.", 'unavailable')
  }
  if (puzzles.length === 0) {
    throw new PuzzleLoadError('No puzzles available yet. Add games to src/data/games.json.', 'unavailable')
  }
  return puzzles
}
