import { TOTAL_CLUES } from '@/constants/game'
import { normalizeGuess, validatePuzzle } from '@/logic/game'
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
  if (typeof id !== 'string' || typeof answer !== 'string') return null
  if (!isStringArray(acceptedAnswers) || !isStringArray(clues)) return null
  const tuple = toClueTuple(clues)
  if (!tuple) return null
  const puzzle: Puzzle = {
    id,
    answer,
    acceptedAnswers,
    clues: tuple,
    ...(typeof category === 'string' ? { category } : {}),
  }
  return validatePuzzle(puzzle).length === 0 ? puzzle : null
}

let pending: Promise<readonly Puzzle[]> | null = null

/**
 * Lazily loads the bundled puzzle database (src/data/puzzles.json, built by
 * `npm run puzzles -- build`). No network calls: it ships with the app.
 */
export function loadPuzzles(): Promise<readonly Puzzle[]> {
  pending ??= import('./puzzles.json')
    .then(({ default: records }) => (records as unknown[]).map(toPuzzle).filter((p): p is Puzzle => p !== null))
    .catch((error: unknown) => {
      pending = null // allow a retry
      throw error
    })
  return pending
}

/**
 * Picks a random puzzle, avoiding recent answers. If every puzzle was played
 * recently, any puzzle may be picked.
 */
export function pickPuzzle(
  puzzles: readonly Puzzle[],
  exclude: readonly string[],
  random: () => number = Math.random,
): Puzzle | null {
  const recent = new Set(exclude.map(normalizeGuess))
  const fresh = puzzles.filter((p) => !recent.has(normalizeGuess(p.answer)))
  const pool = fresh.length > 0 ? fresh : puzzles
  return pool[Math.floor(random() * pool.length)] ?? null
}

/** Loads the database and picks a puzzle that isn't one of `exclude`. */
export async function fetchPuzzle(exclude: readonly string[]): Promise<Puzzle> {
  let puzzles: readonly Puzzle[]
  try {
    puzzles = await loadPuzzles()
  } catch {
    throw new PuzzleLoadError("Couldn't load the puzzles. Check your connection and try again.", 'unavailable')
  }
  const puzzle = pickPuzzle(puzzles, exclude)
  if (!puzzle) {
    throw new PuzzleLoadError(
      'The puzzle database is empty. Generate puzzles and run "npm run puzzles -- build" (see docs/puzzles.md).',
      'unavailable',
    )
  }
  return puzzle
}
