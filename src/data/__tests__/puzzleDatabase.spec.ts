import { describe, expect, it } from 'vitest'
import { MAX_CLUE_LENGTH, TOTAL_CLUES } from '@/constants/game'
import wordListText from '@/data/dictionary/words.txt?raw'
import records from '@/data/puzzles.json'
import { pickPuzzle, toPuzzle } from '@/data/puzzleDatabase'
import { createWordValidator, parseWordList } from '@/logic/dictionary'
import { normalizeGuess, validatePuzzle } from '@/logic/game'
import type { Puzzle } from '@/types/game'

const puzzles = (records as unknown[]).map(toPuzzle)

describe('puzzle database (src/data/puzzles.json)', () => {
  it(`is non-empty, with ${TOTAL_CLUES} clues per puzzle and every record valid`, () => {
    expect(records.length).toBeGreaterThan(0)
    expect(puzzles.filter((p) => p === null)).toHaveLength(0)
    expect(puzzles.reduce((n, p) => n + (p?.clues.length ?? 0), 0)).toBe(records.length * TOTAL_CLUES)
  })

  it('has unique ids and unique answers', () => {
    const valid = puzzles.filter((p): p is Puzzle => p !== null)
    expect(new Set(valid.map((p) => p.id)).size).toBe(valid.length)
    expect(new Set(valid.map((p) => normalizeGuess(p.answer))).size).toBe(valid.length)
  })

  it('passes the game rules for every puzzle (length, no answer forms, six clues)', () => {
    const problems = (records as { answer: string; acceptedAnswers: string[]; clues: string[] }[]).flatMap((r) =>
      validatePuzzle(r).map((problem) => `${r.answer}: ${problem}`),
    )
    expect(problems).toEqual([])
  })

  it('has six distinct clues per puzzle, each within the length limit', () => {
    for (const p of puzzles) {
      if (!p) continue
      expect(new Set(p.clues.map(normalizeGuess)).size, p.answer).toBe(TOTAL_CLUES)
      for (const clue of p.clues) expect(clue.length, `${p.answer}: ${clue}`).toBeLessThanOrEqual(MAX_CLUE_LENGTH)
    }
  })

  it('spreads answers across many categories', () => {
    const categories = new Set(puzzles.map((p) => p?.category))
    expect(categories.size).toBeGreaterThanOrEqual(12)
  })

  it('accepts every answer and accepted form as a valid guess', () => {
    const isValid = createWordValidator(parseWordList(wordListText))
    const missing = puzzles.flatMap((p) => (p ? [p.answer, ...p.acceptedAnswers] : [])).filter((w) => !isValid(w))
    expect(missing).toEqual([])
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
