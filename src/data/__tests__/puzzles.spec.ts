import { describe, expect, it } from 'vitest'
import { TOTAL_CLUES } from '@/constants/game'
import { PUZZLES } from '@/data/puzzles'
import { validatePuzzle } from '@/logic/game'

describe('puzzle data', () => {
  it('has 20-30 puzzles', () => {
    expect(PUZZLES.length).toBeGreaterThanOrEqual(20)
    expect(PUZZLES.length).toBeLessThanOrEqual(30)
  })

  it('has unique ids', () => {
    expect(new Set(PUZZLES.map((p) => p.id)).size).toBe(PUZZLES.length)
  })

  it.each(PUZZLES.map((p) => [p.answer, p] as const))('%s is valid', (_, puzzle) => {
    expect(puzzle.clues).toHaveLength(TOTAL_CLUES)
    expect(puzzle.acceptedAnswers.length).toBeGreaterThan(0)
    expect(validatePuzzle(puzzle)).toEqual([])
  })
})
