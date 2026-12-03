import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { RATING_CORRECT, RATING_NONE } from '@/constants/relatedness'
import { applyRatings, createInitialState, submitGuess } from '@/logic/game'
import {
  createRelatednessTable,
  decodeRatings,
  dictionaryWords,
  encodeRatings,
  hashWordList,
  ratingFromCode,
  temperatureCode,
} from '@/logic/relatedness'
import type { GuessRater, Puzzle } from '@/types/game'

const words = dictionaryWords('fungus\nmoss\nAirplane\n\nmushroom\nmushrooms\nmoss\nrock\n')
const indexes = new Map(words.map((w, i) => [w, i]))
const dictionary = { size: words.length, hash: hashWordList(words) }

// fungus=hot, moss=warm, airplane=freezing, mushroom(s)=correct, rock=no data
const ratings = Uint8Array.from([
  temperatureCode('hot'),
  temperatureCode('warm'),
  temperatureCode('freezing'),
  RATING_CORRECT,
  RATING_CORRECT,
  RATING_NONE,
])

const puzzle: Puzzle = {
  id: '0050',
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

  it('maps codes to ratings', () => {
    expect(ratingFromCode(temperatureCode('freezing'))).toBe('freezing')
    expect(ratingFromCode(temperatureCode('burning'))).toBe('burning')
    expect(ratingFromCode(RATING_CORRECT)).toBe('correct')
    expect(ratingFromCode(RATING_NONE)).toBeNull()
    expect(ratingFromCode(42)).toBeNull()
  })
})

describe('createRelatednessTable', () => {
  const table = createRelatednessTable(puzzle.id, ratings, indexes)

  it('rates known words', () => {
    expect(table.rate('fungus')).toBe('hot')
    expect(table.rate('moss')).toBe('warm')
    expect(table.rate('airplane')).toBe('freezing')
    expect(table.rate('mushroom')).toBe('correct')
  })

  it('rates possessives as their base word', () => {
    expect(table.rate("fungus's")).toBe('hot')
    expect(table.rate('moss’s')).toBe('warm')
  })

  it('returns null, not freezing, for words without data', () => {
    expect(table.rate('rock')).toBeNull()
    expect(table.rate('zyzzyva')).toBeNull()
    expect(table.rate('fungus moss')).toBeNull()
  })
})

describe('ratings in game state', () => {
  const rate: GuessRater = (guess) => createRelatednessTable(puzzle.id, ratings, indexes).rate(guess)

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
    expect(state.ratings).toEqual(['warm', 'hot', 'freezing', null, null, null])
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
