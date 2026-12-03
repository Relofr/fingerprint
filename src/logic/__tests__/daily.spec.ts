import { describe, expect, it } from 'vitest'
import { PUZZLES } from '@/data/puzzles'
import { dayIndex, localDateKey, puzzleForDay, seededShuffle, shiftDateKey } from '@/logic/daily'

const SEED = 12345

describe('dates', () => {
  it('formats local dates as YYYY-MM-DD', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })

  it('counts calendar days from the epoch and clamps earlier dates to 0', () => {
    expect(dayIndex('2026-12-02', '2026-12-02')).toBe(0)
    expect(dayIndex('2026-12-03', '2026-12-02')).toBe(1)
    expect(dayIndex('2027-12-02', '2026-12-02')).toBe(365)
    expect(dayIndex('2026-11-30', '2026-12-02')).toBe(0)
  })

  it('shifts date keys across month and year boundaries', () => {
    expect(shiftDateKey('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDateKey('2026-03-01', -1)).toBe('2026-02-28')
    expect(shiftDateKey('2026-12-02', 0)).toBe('2026-12-02')
  })
})

describe('daily puzzle order', () => {
  it('is deterministic for the same day and seed', () => {
    expect(puzzleForDay(PUZZLES, 7, SEED).id).toBe(puzzleForDay(PUZZLES, 7, SEED).id)
  })

  it('does not depend on the order puzzles are listed in', () => {
    const reversed = [...PUZZLES].reverse()
    for (let day = 0; day < 30; day++) {
      expect(puzzleForDay(reversed, day, SEED).id).toBe(puzzleForDay(PUZZLES, day, SEED).id)
    }
  })

  it('plays every puzzle exactly once per cycle', () => {
    const n = PUZZLES.length
    for (const cycle of [0, 1, 2]) {
      const ids = Array.from({ length: n }, (_, i) => puzzleForDay(PUZZLES, cycle * n + i, SEED).id)
      expect(new Set(ids).size).toBe(n)
    }
  })

  it('is shuffled, and each cycle uses a different order', () => {
    const n = PUZZLES.length
    const cycle0 = Array.from({ length: n }, (_, i) => puzzleForDay(PUZZLES, i, SEED).id)
    const cycle1 = Array.from({ length: n }, (_, i) => puzzleForDay(PUZZLES, n + i, SEED).id)
    const sorted = PUZZLES.map((p) => p.id).sort()
    expect(cycle0).not.toEqual(sorted)
    expect(cycle1).not.toEqual(cycle0)
  })

  it('shuffles without losing or duplicating items', () => {
    const items = Array.from({ length: 50 }, (_, i) => i)
    expect([...seededShuffle(items, 99)].sort((a, b) => a - b)).toEqual(items)
  })
})
