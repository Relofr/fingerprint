import { relatednessKey } from '@/logic/puzzleRules'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { SCORE_CORRECT, SCORE_NONE, temperatureOf } from '@/constants/relatedness'
import { applyRatings, createInitialState, submitGuess } from '@/logic/game'
import {
  createRelatednessTable,
  decodeRatings,
  dictionaryWords,
  encodeRatings,
  hashWordList,
  ratingFromCode,
  scoreCode,
  scoreFromCode,
} from '@/logic/relatedness'
import type { GuessRater, Puzzle } from '@/types/game'

const words = dictionaryWords('fungus\nmoss\nAirplane\n\nmushroom\nmushrooms\nmoss\nrock\n')
const indexes = new Map(words.map((w, i) => [w, i]))
const dictionary = { size: words.length, hash: hashWordList(words) }

// fungus=0.85 (hot), moss=0.6 (warm), airplane=0.05 (cold), mushroom(s)=correct, rock=no data
const ratings = Uint8Array.from([scoreCode(0.85), scoreCode(0.6), scoreCode(0.05), SCORE_CORRECT, SCORE_CORRECT, SCORE_NONE])

const puzzle: Puzzle = {
  id: 50,
  answer: 'Mushroom',
  acceptedAnswers: ['mushrooms'],
  clues: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
}

describe('dictionaryWords / hashWordList', () => {
  it('numbers words by first occurrence, lowercased, skipping blanks', () => {
    expect(words).toEqual(['fungus', 'moss', 'airplane', 'mushroom', 'mushrooms', 'rock'])
  })

  it('changes the hash when the word list changes', () => {
    expect(hashWordList(['a', 'b'])).toBe(hashWordList(['a', 'b']))
    expect(hashWordList(['a', 'b'])).not.toBe(hashWordList(['b', 'a']))
    expect(hashWordList(['ab'])).not.toBe(hashWordList(['a', 'b']))
  })
})

describe('rating file format', () => {
  it('round-trips ratings for the matching dictionary', () => {
    const decoded = decodeRatings(encodeRatings(ratings, dictionary.hash), dictionary)
    expect(decoded && [...decoded]).toEqual([...ratings])
  })

  it('rejects files built for a different dictionary or malformed data', () => {
    const file = encodeRatings(ratings, dictionary.hash)
    expect(decodeRatings(file, { ...dictionary, hash: dictionary.hash + 1 })).toBeNull()
    expect(decodeRatings(file, { ...dictionary, size: dictionary.size + 1 })).toBeNull()
    expect(decodeRatings(file.subarray(0, 10), dictionary)).toBeNull()
    expect(decodeRatings(Uint8Array.from(file).fill(0, 0, 4), dictionary)).toBeNull()
  })

  it('decodes a gzip-compressed file through DecompressionStream', async () => {
    const compressed = gzipSync(encodeRatings(ratings, dictionary.hash))
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
    expect(decodeRatings(bytes, dictionary)).not.toBeNull()
  })

  it('stores normalized scores: 1 for correct answers, null for no data', () => {
    expect(scoreFromCode(scoreCode(0))).toBe(0)
    expect(scoreFromCode(scoreCode(0.5))).toBeCloseTo(0.5, 2)
    expect(scoreFromCode(scoreCode(0.999))).toBeLessThan(1)
    expect(scoreFromCode(SCORE_CORRECT)).toBe(1)
    expect(scoreFromCode(SCORE_NONE)).toBeNull()
  })

  it('maps scores to the four temperatures', () => {
    expect([0, 0.34, 0.35, 0.55, 0.75, 0.99].map(temperatureOf)).toEqual(['cold', 'cold', 'cool', 'warm', 'hot', 'hot'])
    expect(ratingFromCode(scoreCode(0.8))).toBe('hot')
    expect(ratingFromCode(SCORE_CORRECT)).toBe('correct')
    expect(ratingFromCode(SCORE_NONE)).toBeNull()
  })
})

describe('createRelatednessTable', () => {
  const table = createRelatednessTable(relatednessKey(puzzle.answer), ratings, indexes)

  it('rates known words', () => {
    expect(table.rate('fungus')).toBe('hot')
    expect(table.rate('moss')).toBe('warm')
    expect(table.rate('airplane')).toBe('cold')
    expect(table.rate('mushroom')).toBe('correct')
  })

  it('rates possessives as their base word', () => {
    expect(table.rate("fungus's")).toBe('hot')
    expect(table.rate('moss’s')).toBe('warm')
  })

  it('returns null, not cold, for words without data', () => {
    expect(table.rate('rock')).toBeNull()
    expect(table.rate('zyzzyva')).toBeNull()
    expect(table.rate('fungus moss')).toBeNull()
  })
})

describe('ratings in game state', () => {
  const rate: GuessRater = (guess) => createRelatednessTable(relatednessKey(puzzle.answer), ratings, indexes).rate(guess)

  it('stores a temperature with each incorrect guess and keeps clue reveals unchanged', () => {
    const start = createInitialState(puzzle.id)
    const first = submitGuess(start, puzzle, '  Moss ', undefined, rate)
    expect(first.outcome).toBe('incorrect')
    expect(first.state.ratings).toEqual(['warm'])
    expect(first.state.revealedClues).toBe(2)
    const second = submitGuess(first.state, puzzle, 'rock', undefined, rate)
    expect(second.state.ratings).toEqual(['warm', null])
    expect(second.state.revealedClues).toBe(3)
  })

  it("marks the winning guess 'correct', including accepted answers", () => {
    const won = submitGuess(createInitialState(puzzle.id), puzzle, 'MUSHROOMS', undefined, rate)
    expect(won.outcome).toBe('won')
    expect(won.state.ratings).toEqual(['correct'])
  })

  it('does not change ratings for ignored submissions', () => {
    const first = submitGuess(createInitialState(puzzle.id), puzzle, 'moss', undefined, rate).state
    const duplicate = submitGuess(first, puzzle, 'MOSS', undefined, rate)
    expect(duplicate.outcome).toBe('duplicate')
    expect(duplicate.state).toBe(first)
  })

  it('never lets a rater turn a wrong guess into correct', () => {
    const result = submitGuess(createInitialState(puzzle.id), puzzle, 'fungus', undefined, () => 'correct')
    expect(result.outcome).toBe('incorrect')
    expect(result.state.ratings).toEqual([null])
  })

  it('keeps ratings aligned through a loss', () => {
    let state = createInitialState(puzzle.id)
    for (const guess of ['moss', 'fungus', 'airplane', 'rock', 'stone', 'tree']) state = submitGuess(state, puzzle, guess, undefined, rate).state
    expect(state.status).toBe('lost')
    expect(state.ratings).toEqual(['warm', 'hot', 'cold', null, null, null])
  })

  it('fills in ratings once data loads, leaving known ratings and clues alone', () => {
    let state = createInitialState(puzzle.id)
    state = submitGuess(state, puzzle, 'moss').state
    state = submitGuess(state, puzzle, 'rock').state
    expect(state.ratings).toEqual([null, null])
    const filled = applyRatings(state, rate)
    expect(filled.ratings).toEqual(['warm', null])
    expect(filled.revealedClues).toBe(state.revealedClues)
    expect(applyRatings(filled, rate)).toBe(filled)
  })
})
