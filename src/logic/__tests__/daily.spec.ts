import { describe, expect, it } from 'vitest'
import { DAILY_LAUNCH_DATE } from '@/constants/game'
import {
  dailyDateToShow,
  dailyNumberFor,
  dailyPuzzleId,
  dayIndexOfKey,
  isActiveGame,
  msUntilNextUtcDay,
  previousDateKey,
  scheduleDaily,
  utcDateKey,
} from '@/logic/daily'
import type { Puzzle } from '@/types/game'

const puzzles = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1, answer: `answer${i + 1}` })) as unknown as Puzzle[]
/** Daily number for an instant (any timezone notation). */
const numberAt = (iso: string) => dailyNumberFor(utcDateKey(new Date(iso)))
const idAt = (iso: string) => {
  const schedule = scheduleDaily(puzzles, utcDateKey(new Date(iso)))
  return schedule.ok ? schedule.puzzle.id : schedule.reason
}

describe('daily schedule', () => {
  it('launches on December 5, 2026 at 00:00 UTC with puzzle 1', () => {
    expect(DAILY_LAUNCH_DATE).toBe('2026-12-05')
    expect(numberAt('2026-12-05T00:00:00Z')).toBe(1)
    expect(idAt('2026-12-05T00:00:00Z')).toBe(1)
    expect(idAt('2026-12-05T23:59:59.999Z')).toBe(1)
  })

  it('advances one puzzle per UTC day, sequentially', () => {
    const ids = Array.from({ length: 10 }, (_, day) => idAt(new Date(Date.UTC(2026, 11, 5 + day, 12)).toISOString()))
    expect(ids).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  })

  it('changes exactly at the UTC date boundary', () => {
    expect(numberAt('2026-12-06T23:59:59.999Z')).toBe(2)
    expect(numberAt('2026-12-07T00:00:00.000Z')).toBe(3)
  })

  it('gives every timezone the same puzzle at the same instant', () => {
    // 2026-12-06T05:30Z, written in three timezones: all Daily No. 2.
    expect(numberAt('2026-12-05T21:30:00-08:00')).toBe(2) // Still Dec 5 in Los Angeles.
    expect(numberAt('2026-12-06T05:30:00Z')).toBe(2)
    expect(numberAt('2026-12-06T14:30:00+09:00')).toBe(2) // Already afternoon in Tokyo.
    // Late evening Dec 5 in New York is Dec 6 UTC; early morning Dec 6 in Tokyo is Dec 5 UTC.
    expect(numberAt('2026-12-05T20:00:00-05:00')).toBe(2)
    expect(numberAt('2026-12-06T08:00:00+09:00')).toBe(1)
  })

  it('is unaffected by daylight saving changes', () => {
    // US clocks spring forward on 2027-03-14 and fall back on 2027-11-07; UTC days don't move.
    expect(numberAt('2027-03-14T01:59:00-08:00')).toBe(numberAt('2027-03-14T03:01:00-07:00'))
    expect(numberAt('2027-03-15T00:00:00Z')! - numberAt('2027-03-14T00:00:00Z')!).toBe(1)
    expect(numberAt('2027-11-07T01:30:00-07:00')).toBe(numberAt('2027-11-07T01:30:00-08:00'))
    // Europe springs forward on 2027-03-28: still one number per UTC day around it.
    expect(numberAt('2027-03-29T00:00:00Z')! - numberAt('2027-03-27T00:00:00Z')!).toBe(2)
  })

  it('crosses month and year boundaries', () => {
    expect(numberAt('2026-12-31T12:00:00Z')).toBe(27)
    expect(numberAt('2027-01-01T00:00:00Z')).toBe(28)
    expect(numberAt('2027-01-31T12:00:00Z')).toBe(58)
    expect(numberAt('2027-02-01T12:00:00Z')).toBe(59)
  })

  it('counts February 29 in leap years', () => {
    const feb28 = numberAt('2028-02-28T12:00:00Z')!
    expect(numberAt('2028-02-29T12:00:00Z')).toBe(feb28 + 1)
    expect(numberAt('2028-03-01T12:00:00Z')).toBe(feb28 + 2)
    expect(numberAt('2027-03-01T12:00:00Z')! - numberAt('2027-02-28T12:00:00Z')!).toBe(1)
    expect(dayIndexOfKey('2027-02-29')).toBeNull()
    expect(dayIndexOfKey('2028-02-29')).not.toBeNull()
  })

  it('has no puzzle before launch', () => {
    expect(numberAt('2026-12-04T23:59:59.999Z')).toBeNull()
    expect(idAt('2026-12-04T23:59:59.999Z')).toBe('beforeLaunch')
    expect(idAt('2020-01-01T00:00:00Z')).toBe('beforeLaunch')
  })

  it('starts the pool again from id 1 once every puzzle has had its day', () => {
    expect(idAt('2029-08-30T12:00:00Z')).toBe(1000) // Day 1000.
    expect(numberAt('2029-08-31T12:00:00Z')).toBe(1001)
    expect(idAt('2029-08-31T12:00:00Z')).toBe(1)
    expect(dailyPuzzleId(2001, 1000)).toBe(1)
    expect(dailyPuzzleId(1500, 1000)).toBe(500)
  })

  it('selects by numeric id, not position, and reports a missing id', () => {
    const shuffled = [puzzles[2]!, puzzles[0]!, puzzles[1]!] // ids 3, 1, 2 in that order
    const schedule = scheduleDaily(shuffled, '2026-12-06')
    expect(schedule.ok && schedule.puzzle.id).toBe(2)
    const gap = [puzzles[0]!, puzzles[2]!] // ids 1 and 3
    expect(scheduleDaily(gap, '2026-12-06')).toEqual({ ok: false, date: '2026-12-06', reason: 'missing' })
    expect(scheduleDaily([], '2026-12-06')).toMatchObject({ ok: false, reason: 'missing' })
  })

  it('is deterministic whatever the player has played', () => {
    expect(scheduleDaily(puzzles, '2027-06-01')).toEqual(scheduleDaily(puzzles, '2027-06-01'))
  })
})

describe('date helpers', () => {
  it('formats and parses UTC date keys', () => {
    expect(utcDateKey(new Date('2026-12-05T23:59:59-08:00'))).toBe('2026-12-06')
    expect(previousDateKey('2027-01-01')).toBe('2026-12-31')
    expect(previousDateKey('2028-03-01')).toBe('2028-02-29')
    expect(dayIndexOfKey('2026-13-01')).toBeNull()
    expect(dayIndexOfKey('nope')).toBeNull()
  })

  it('measures the time to the next UTC midnight', () => {
    expect(msUntilNextUtcDay(new Date('2026-12-05T23:59:59Z'))).toBe(1000)
    expect(msUntilNextUtcDay(new Date('2026-12-05T00:00:00Z'))).toBe(86_400_000)
  })
})

describe('dailyDateToShow', () => {
  const playing = (n: number) => ({ status: 'playing' as const, guesses: Array.from({ length: n }, (_, i) => `g${i}`) })

  it("shows today's game when it exists or nothing from yesterday is in progress", () => {
    expect(dailyDateToShow({}, '2026-12-07')).toBe('2026-12-07')
    expect(dailyDateToShow({ '2026-12-07': playing(0), '2026-12-06': playing(2) }, '2026-12-07')).toBe('2026-12-07')
    expect(dailyDateToShow({ '2026-12-06': { status: 'won', guesses: ['a'] } }, '2026-12-07')).toBe('2026-12-07')
    expect(dailyDateToShow({ '2026-12-06': playing(0) }, '2026-12-07')).toBe('2026-12-07')
  })

  it("keeps yesterday's game in progress so it can be finished", () => {
    expect(dailyDateToShow({ '2026-12-06': playing(2) }, '2026-12-07')).toBe('2026-12-06')
    // Only yesterday: an older unfinished game gives way to today's.
    expect(dailyDateToShow({ '2026-12-05': playing(2) }, '2026-12-07')).toBe('2026-12-07')
    expect(isActiveGame(playing(1))).toBe(true)
    expect(isActiveGame(playing(0))).toBe(false)
  })
})
