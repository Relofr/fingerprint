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
      id: 'anchor',
      answer: 'Anchor',
      acceptedAnswers: ['anchors'],
      clues: ['Heavy', 'Keeps you grounded', 'Made of iron', 'On a chain', 'Sailor tattoo', 'Dropped at sea'],
    }
    const text = JSON.stringify([good, { ...good, id: 'short', clues: ['one'] }, null, 'nope'])
    expect(parseGames(text).map((p) => p.id)).toEqual(['anchor'])
  })

  it('displays every answer in title case', () => {
    const clues = ['Cold', 'Scoop', 'Cone', 'Melts fast', 'Summer treat', 'Frozen dessert']
    const [puzzle] = parseGames(JSON.stringify([{ id: 'x', answer: 'ice cream', acceptedAnswers: ['icecream'], clues }]))
    expect(puzzle?.answer).toBe('Ice Cream')
  })

  it('reads an optional positive whole puzzle number and ignores invalid ones', () => {
    const base = {
      answer: 'Anchor',
      acceptedAnswers: ['anchors'],
      clues: ['Heavy', 'Keeps you grounded', 'Made of iron', 'On a chain', 'Sailor tattoo', 'Dropped at sea'],
    }
    const puzzles = parseGames(
      JSON.stringify([
        { ...base, id: 'a', number: 12 },
        { ...base, id: 'b' },
        { ...base, id: 'c', number: 0 },
        { ...base, id: 'd', number: '7' },
      ]),
    )
    expect(puzzles.map((p) => p.number)).toEqual([12, undefined, undefined, undefined])
  })
})

describe('pickPuzzle', () => {
  const sample = [
    { id: '1', answer: 'Anchor', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { id: '2', answer: 'Kettle', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { id: '3', answer: 'Lantern', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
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
