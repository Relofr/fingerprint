import { describe, expect, it } from 'vitest'
import { PUZZLE_CATEGORY_IDS, isPuzzleCategory } from '@/constants/categories'
import { countByCategory, parseGames, pickPuzzle, puzzlesInCategories } from '@/data/puzzleDatabase'
import { createInitialState, isCorrectGuess, submitGuess, validatePuzzle } from '@/logic/game'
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

  it('wins with every accepted answer in the production games file, whatever its case or spacing', async () => {
    const { default: records } = await import('@/data/games.json')
    const puzzles = parseGames(JSON.stringify(records))
    const notAWord = () => false // accepted answers win even when the dictionary lacks them
    for (const puzzle of puzzles) {
      expect(puzzle.acceptedAnswers.length, `${puzzle.id}`).toBeGreaterThan(0)
      for (const form of puzzle.acceptedAnswers) {
        expect(isCorrectGuess(puzzle, form.toUpperCase()), `${puzzle.id} ${form}`).toBe(true)
        const { outcome } = submitGuess(createInitialState(puzzle.id), puzzle, `  ${form} `, notAWord)
        expect(outcome, `${puzzle.id} ${form}`).toBe('won')
      }
    }
  })

  it('keeps a known category and rejects a record with an unknown one', () => {
    const base = {
      answer: 'Anchor',
      acceptedAnswers: ['anchors'],
      clues: ['Heavy', 'Keeps you grounded', 'Made of iron', 'On a chain', 'Sailor tattoo', 'Dropped at sea'],
    }
    const puzzles = parseGames(
      JSON.stringify([
        { ...base, id: 1, category: 'transportation' },
        { ...base, id: 2, category: 'boats' },
        { ...base, id: 3, category: 7 },
        { ...base, id: 4 },
      ]),
    )
    expect(puzzles.map((p) => [p.id, p.category])).toEqual([
      [1, 'transportation'],
      [4, undefined],
    ])
    expect(validatePuzzle({ ...base, category: 'boats' })).toContain('unknown category "boats"')
    expect(isPuzzleCategory('toString')).toBe(false)
  })

  it('gives every production puzzle exactly one known category, all categories used', async () => {
    const { default: records } = await import('@/data/games.json')
    const puzzles = parseGames(JSON.stringify(records))
    expect(puzzles).toHaveLength(1000)
    expect(puzzles.filter((p) => p.category === undefined).map((p) => p.id)).toEqual([])
    const counts = new Map<string, number>()
    for (const p of puzzles) counts.set(p.category ?? '', (counts.get(p.category ?? '') ?? 0) + 1)
    expect([...counts.keys()].sort()).toEqual([...PUZZLE_CATEGORY_IDS].sort())
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(puzzles.length)
  })

  it('gives every production puzzle a distinct primary answer', async () => {
    const { default: records } = await import('@/data/games.json')
    const answers = records.map((r) => r.answer.toLowerCase())
    expect(answers.filter((a, i) => answers.indexOf(a) !== i)).toEqual([])
  })
})

describe('puzzlesInCategories', () => {
  const sample = [
    { id: 1, answer: 'Anchor', category: 'transportation' },
    { id: 2, answer: 'Kettle', category: 'home' },
    { id: 3, answer: 'Otter', category: 'animals' },
    { id: 4, answer: 'Lantern' },
  ] as unknown as Puzzle[]

  it('keeps only puzzles in the chosen categories; null means every puzzle', () => {
    expect(puzzlesInCategories(sample, ['home', 'animals']).map((p) => p.id)).toEqual([2, 3])
    expect(puzzlesInCategories(sample, null)).toBe(sample)
  })

  it('falls back to every puzzle when the choice matches none', () => {
    expect(puzzlesInCategories(sample, ['materials'])).toBe(sample)
  })

  it('counts puzzles per category, with zero for unused categories', () => {
    const counts = countByCategory(sample)
    expect(counts.home).toBe(1)
    expect(counts.materials).toBe(0)
    expect(Object.keys(counts)).toEqual(PUZZLE_CATEGORY_IDS)
  })
})

describe('pickPuzzle', () => {
  const sample = [
    { id: 1, answer: 'Anchor', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { id: 2, answer: 'Kettle', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
    { id: 3, answer: 'Lantern', acceptedAnswers: [], clues: ['a', 'b', 'c', 'd', 'e', 'f'] },
  ] as unknown as Puzzle[]

  it('picks randomly among puzzles whose ids are not excluded', () => {
    expect(pickPuzzle(sample, [1, 2], () => 0)?.answer).toBe('Lantern')
    expect(pickPuzzle(sample, new Set([3]), () => 0.99)?.answer).toBe('Kettle')
    const picks = new Set(Array.from({ length: 30 }, (_, i) => pickPuzzle(sample, [], () => i / 30)?.answer))
    expect(picks.size).toBe(3)
  })

  it('falls back to any puzzle once every id is excluded', () => {
    expect(pickPuzzle(sample, [1, 2, 3], () => 0)?.answer).toBe('Anchor')
    expect(pickPuzzle([], [], () => 0)).toBeNull()
  })
})
