import { describe, expect, it } from 'vitest'
import { parseGames, pickPuzzle } from '@/data/puzzleDatabase'
import type { Puzzle } from '@/types/game'

describe('parseGames', () => {
  it('returns no puzzles for an empty or non-array file', () => {
    expect(parseGames('')).toEqual([])
    expect(parseGames('  \n')).toEqual([])
    expect(parseGames('{}')).toEqual([])
  })

  it('keeps valid records and skips malformed ones', () => {
    const good = {
      id: 12,
      answer: 'Anchor',
      acceptedAnswers: ['anchors'],
      clues: ['Heavy', 'Keeps you grounded', 'Made of iron', 'On a chain', 'Sailor tattoo', 'Dropped at sea'],
    }
    const text = JSON.stringify([good, { ...good, id: 13, clues: ['one'] }, null, 'nope'])
    expect(parseGames(text).map((p) => p.id)).toEqual([12])
  })

  it('displays every answer in title case', () => {
    const clues = ['Cold', 'Scoop', 'Cone', 'Melts fast', 'Summer treat', 'Frozen dessert']
    const [puzzle] = parseGames(JSON.stringify([{ id: 1, answer: 'ice cream', acceptedAnswers: ['icecream'], clues }]))
    expect(puzzle?.answer).toBe('Ice Cream')
  })

  it('requires a positive integer id and keeps only the first puzzle for a repeated id', () => {
    const base = {
      answer: 'Anchor',
      acceptedAnswers: ['anchors'],
      clues: ['Heavy', 'Keeps you grounded', 'Made of iron', 'On a chain', 'Sailor tattoo', 'Dropped at sea'],
    }
    const puzzles = parseGames(
      JSON.stringify([
        { ...base, id: 12 },
        { ...base, id: 'anchor' },
        { ...base, id: 0 },
        { ...base, id: 1.5 },
        { ...base, id: 12, answer: 'Kettle' },
        { ...base, id: 3 },
      ]),
    )
    expect(puzzles.map((p) => p.id)).toEqual([12, 3])
  })

  it('reads the production games file: unique numeric ids, every puzzle valid', async () => {
    const { default: records } = await import('@/data/games.json')
    const puzzles = parseGames(JSON.stringify(records))
    expect(puzzles).toHaveLength(records.length)
    expect(new Set(puzzles.map((p) => p.id)).size).toBe(puzzles.length)
    expect(puzzles.every((p) => Number.isInteger(p.id) && p.id > 0)).toBe(true)
  })
})

describe('pickPuzzle', () => {
  const sample = [
    { id: 1, answer: 'Anchor', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { id: 2, answer: 'Kettle', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { id: 3, answer: 'Lantern', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
  ] as unknown as Puzzle[]

  it('picks randomly among puzzles that were not played recently', () => {
    expect(pickPuzzle(sample, ['anchor', 'KETTLE'], () => 0)?.answer).toBe('Lantern')
    const picks = new Set(Array.from({ length: 30 }, (_, i) => pickPuzzle(sample, [], () => i / 30)?.answer))
    expect(picks.size).toBe(3)
  })

  it('falls back to any puzzle once everything was played recently', () => {
    expect(pickPuzzle(sample, ['anchor', 'kettle', 'lantern'], () => 0)?.answer).toBe('Anchor')
    expect(pickPuzzle([], [], () => 0)).toBeNull()
  })
})
