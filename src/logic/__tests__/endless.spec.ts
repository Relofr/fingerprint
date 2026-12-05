import { describe, expect, it } from 'vitest'
import { pickEndlessPuzzle, type EndlessPick } from '@/logic/endless'
import type { Puzzle } from '@/types/game'

const categories = ['animals', 'nature', 'home'] as const
const puzzles = Array.from({ length: 9 }, (_, i) => ({
  id: i + 1,
  answer: `answer${i + 1}`,
  category: categories[i % 3],
})) as unknown as Puzzle[]

/** Plays Endless `count` times with a seeded random source; returns the ids served. */
function playMany(count: number, options: { dailyId?: number; seed?: number } = {}): number[] {
  let seed = options.seed ?? 7
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  let played: number[] = []
  let currentId: number | null = null
  const served: number[] = []
  for (let i = 0; i < count; i++) {
    const pick: EndlessPick = pickEndlessPuzzle(puzzles, { played, dailyId: options.dailyId ?? null, currentId, random })!
    served.push(pick.puzzle.id)
    played = pick.played
    currentId = pick.puzzle.id
  }
  return served
}

describe('pickEndlessPuzzle', () => {
  it('picks at random', () => {
    const firsts = new Set(Array.from({ length: 40 }, (_, i) => pickEndlessPuzzle(puzzles, { played: [], random: () => i / 40 })!.puzzle.id))
    expect(firsts.size).toBe(9)
  })

  it('never repeats a puzzle until the whole pool has been played', () => {
    const served = playMany(9)
    expect(new Set(served).size).toBe(9)
  })

  it("never serves today's daily puzzle", () => {
    const served = playMany(40, { dailyId: 4 })
    expect(served).not.toContain(4)
    expect(new Set(served.slice(0, 8)).size).toBe(8) // The other 8 before any repeat.
  })

  it('records each pick, and selects another puzzle after one is finished', () => {
    const first = pickEndlessPuzzle(puzzles, { played: [2, 5], random: () => 0 })!
    expect(first.puzzle.id).toBe(1)
    expect(first.played).toEqual([2, 5, 1])
    const second = pickEndlessPuzzle(puzzles, { played: first.played, currentId: 1, random: () => 0 })!
    expect(second.puzzle.id).toBe(3)
    expect(second.historyReset).toBe(false)
  })

  it('starts the history over once the pool is exhausted, without repeating the last puzzle', () => {
    const all = puzzles.map((p) => p.id)
    const pick = pickEndlessPuzzle(puzzles, { played: all, currentId: 1, random: () => 0 })!
    expect(pick.historyReset).toBe(true)
    expect(pick.puzzle.id).toBe(2)
    expect(pick.played).toEqual([2])
    // Over many rounds: every block of 9 is a full permutation, with no back-to-back repeats.
    const served = playMany(45)
    for (let i = 0; i < 45; i += 9) expect(new Set(served.slice(i, i + 9)).size).toBe(9)
    served.forEach((id, i) => expect(id).not.toBe(served[i - 1]))
  })

  it('can filter by category, resetting only that pool when it runs out', () => {
    const pick = pickEndlessPuzzle(puzzles, { played: [1, 4, 7, 2], categories: ['animals'], currentId: 7, random: () => 0 })!
    expect(pick.historyReset).toBe(true)
    expect(pick.puzzle.id).toBe(1)
    expect(pick.played).toEqual([2, 1]) // Other categories keep their history.
  })

  it('still serves something when the daily puzzle is the only match', () => {
    const single = [puzzles[0]!]
    expect(pickEndlessPuzzle(single, { played: [], dailyId: 1 })?.puzzle.id).toBe(1)
    expect(pickEndlessPuzzle([], { played: [] })).toBeNull()
  })
})
