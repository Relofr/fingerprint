import { DAILY_LAUNCH_DATE } from '@/constants/game'
import type { GameState, Puzzle } from '@/types/game'

// Daily scheduling: pure functions of an instant in time. Every calculation uses UTC
// calendar days, so the local timezone, daylight saving changes, and the player's history
// never affect which puzzle is the daily one.

const DAY_MS = 86_400_000

/** A UTC calendar date as "YYYY-MM-DD". */
export type DateKey = string

/** Whole UTC days since 1970-01-01 for an instant. */
export function utcDayIndex(instant: Date): number {
  return Math.floor(instant.getTime() / DAY_MS)
}

/** The UTC calendar date of an instant, as "YYYY-MM-DD". */
export function utcDateKey(instant: Date): DateKey {
  return new Date(utcDayIndex(instant) * DAY_MS).toISOString().slice(0, 10)
}

/** The UTC day index of a "YYYY-MM-DD" key, or null when it isn't a real date. */
export function dayIndexOfKey(key: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null
  const time = Date.parse(`${key}T00:00:00Z`)
  if (Number.isNaN(time)) return null
  const index = time / DAY_MS
  // Rejects dates that roll over ("2027-02-30"), which Date.parse may accept.
  return utcDateKey(new Date(time)) === key ? index : null
}

/** The UTC date before `key`. */
export function previousDateKey(key: DateKey): DateKey {
  const index = dayIndexOfKey(key)
  if (index === null) throw new Error(`Invalid date key: ${key}`)
  return utcDateKey(new Date((index - 1) * DAY_MS))
}

/** Milliseconds from `instant` until the next UTC midnight (always > 0). */
export function msUntilNextUtcDay(instant: Date): number {
  return (utcDayIndex(instant) + 1) * DAY_MS - instant.getTime()
}

/**
 * The daily number for a UTC date: 1 on the launch date, then +1 per UTC day
 * (dailyNumber = daysSinceLaunch + 1). Null before launch.
 */
export function dailyNumberFor(date: DateKey, launch: DateKey = DAILY_LAUNCH_DATE): number | null {
  const day = dayIndexOfKey(date)
  const start = dayIndexOfKey(launch)
  if (day === null || start === null) return null
  const daysSinceLaunch = day - start
  return daysSinceLaunch < 0 ? null : daysSinceLaunch + 1
}

/**
 * Puzzle id for a daily number: the number itself while the pool lasts, then the schedule
 * starts again from id 1 (number maxId + 1 is puzzle 1), so it never runs out.
 */
export function dailyPuzzleId(dailyNumber: number, maxId: number): number {
  return ((dailyNumber - 1) % maxId) + 1
}

export type DailySchedule =
  | { readonly ok: true; readonly date: DateKey; readonly number: number; readonly puzzle: Puzzle }
  /** Before launch, or (only with gaps in the ids) no puzzle carries the scheduled id. */
  | { readonly ok: false; readonly date: DateKey; readonly reason: 'beforeLaunch' | 'missing' }

/**
 * The daily puzzle for a UTC date, found by numeric id (never by position in the file).
 * Deterministic: the same date always gives the same puzzle.
 */
export function scheduleDaily(
  puzzles: readonly Puzzle[],
  date: DateKey,
  launch: DateKey = DAILY_LAUNCH_DATE,
): DailySchedule {
  const number = dailyNumberFor(date, launch)
  if (number === null) return { ok: false, date, reason: 'beforeLaunch' }
  const maxId = puzzles.reduce((max, p) => Math.max(max, p.id), 0)
  const id = maxId > 0 ? dailyPuzzleId(number, maxId) : 0
  const puzzle = puzzles.find((p) => p.id === id)
  return puzzle ? { ok: true, date, number, puzzle } : { ok: false, date, reason: 'missing' }
}

/** A daily game that has started but not finished: it is kept through a day change. */
export function isActiveGame(state: Pick<GameState, 'status' | 'guesses'>): boolean {
  return state.status === 'playing' && state.guesses.length > 0
}

/**
 * Which date's daily game to show: today's, unless yesterday's game is still in progress
 * and today's hasn't been started, so a puzzle begun before midnight UTC can be finished.
 */
export function dailyDateToShow(
  games: Readonly<Record<DateKey, Pick<GameState, 'status' | 'guesses'>>>,
  today: DateKey,
): DateKey {
  if (games[today]) return today
  const yesterday = previousDateKey(today)
  const previous = games[yesterday]
  return previous && isActiveGame(previous) ? yesterday : today
}
