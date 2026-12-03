import type { Puzzle } from '@/types/game'

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** "YYYY-MM-DD" for the given moment in the player's local time zone. */
export function localDateKey(now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function dateKeyToUtcMs(key: string): number {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/**
 * Zero-based day index of a local date relative to the epoch date.
 * Dates before the epoch clamp to 0. Uses calendar dates, so DST is irrelevant.
 */
export function dayIndex(dateKey: string, epochKey: string): number {
  const days = Math.round((dateKeyToUtcMs(dateKey) - dateKeyToUtcMs(epochKey)) / MS_PER_DAY)
  return Math.max(0, days)
}

/** The date key `days` days after `key` (negative goes back). */
export function shiftDateKey(key: string, days: number): string {
  const [y = 0, m = 1, d = 1] = key.split('-').map(Number)
  return localDateKey(new Date(y, m - 1, d + days))
}

/** Small deterministic PRNG (mulberry32) returning floats in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Fisher–Yates shuffle with a seeded PRNG; returns a new array. */
export function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const result = [...items]
  const random = seededRandom(seed)
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const a = result[i]
    const b = result[j]
    if (a === undefined || b === undefined) continue
    result[i] = b
    result[j] = a
  }
  return result
}

/**
 * The puzzle for a given day. Puzzles are played in a shuffled order; each pass
 * through the full set ("cycle") uses a different shuffle, so the sequence never
 * repeats in the same order. Every puzzle appears exactly once per cycle.
 */
export function puzzleForDay(puzzles: readonly Puzzle[], day: number, seed: number): Puzzle {
  if (puzzles.length === 0) throw new Error('No puzzles available')
  // Sort by id first so the result doesn't depend on the order puzzles are listed in.
  const ordered = [...puzzles].sort((a, b) => a.id.localeCompare(b.id))
  const cycle = Math.floor(day / ordered.length)
  const position = day % ordered.length
  const shuffled = seededShuffle(ordered, (seed + Math.imul(cycle, 0x9e3779b9)) >>> 0)
  const puzzle = shuffled[position]
  if (!puzzle) throw new Error('No puzzle for day ' + day)
  return puzzle
}
