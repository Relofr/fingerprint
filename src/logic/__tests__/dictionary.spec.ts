import { describe, expect, it } from 'vitest'
import wordListText from '@/data/dictionary/words.txt?raw'
import { PUZZLES } from '@/data/puzzles'
import { createWordChecker, createWordValidator, parseWordList } from '@/logic/dictionary'
import type { Puzzle } from '@/types/game'

const puzzle: Puzzle = {
  id: 't',
  answer: 'Moon',
  acceptedAnswers: ['luna'],
  clues: ['1', '2', '3', '4', '5', '6'],
}

describe('createWordValidator', () => {
  const isValid = createWordValidator(parseWordList('push\nbike\npooh\ncar\n'), [puzzle])

  it('accepts known words case-insensitively with surrounding whitespace', () => {
    expect(isValid('  CAR ')).toBe(true)
  })

  it('rejects unknown words and empty input', () => {
    expect(isValid('qwzx')).toBe(false)
    expect(isValid('   ')).toBe(false)
  })

  it('accepts multi-word and hyphenated guesses when every part is known', () => {
    expect(isValid('push bike')).toBe(true)
    expect(isValid('push-bike')).toBe(true)
    expect(isValid('push qwzx')).toBe(false)
  })

  it('accepts possessives of known words', () => {
    expect(isValid("pooh's")).toBe(true)
    expect(isValid('pooh’s')).toBe(true)
  })

  it('always accepts puzzle answers and accepted forms', () => {
    expect(isValid('Moon')).toBe(true)
    expect(isValid('luna')).toBe(true)
  })
})

describe('createWordChecker', () => {
  const local = createWordValidator(parseWordList('push\nbike\ncar\n'), [puzzle])

  function fakeLookup(answers: Record<string, boolean | null>) {
    const calls: string[] = []
    const lookup = async (word: string) => {
      calls.push(word)
      const answer = answers[word]
      return answer === undefined ? false : answer
    }
    return { lookup, calls }
  }

  it('accepts locally known guesses without going online', async () => {
    const { lookup, calls } = fakeLookup({})
    expect(await createWordChecker(local, lookup)('Car')).toBe(true)
    expect(await createWordChecker(local, lookup)('luna')).toBe(true)
    expect(calls).toEqual([])
  })

  it('looks up unknown words online and uses the answer', async () => {
    const { lookup, calls } = fakeLookup({ kerfuffle: true, blorpt: false })
    const check = createWordChecker(local, lookup)
    expect(await check('kerfuffle')).toBe(true)
    expect(await check('blorpt')).toBe(false)
    expect(calls).toEqual(['kerfuffle', 'blorpt'])
  })

  it('only looks up the unknown parts of multi-word guesses', async () => {
    const { lookup, calls } = fakeLookup({ kerfuffle: true })
    expect(await createWordChecker(local, lookup)('push kerfuffle')).toBe(true)
    expect(calls).toEqual(['kerfuffle'])
  })

  it('gives the benefit of the doubt when the lookup is unavailable', async () => {
    const { lookup } = fakeLookup({ kerfuffle: null })
    expect(await createWordChecker(local, lookup)('kerfuffle')).toBe(true)
  })

  it('rejects short or non-alphabetic unknown words without going online', async () => {
    const { lookup, calls } = fakeLookup({ aa: true })
    const check = createWordChecker(local, lookup)
    expect(await check('aa')).toBe(false)
    expect(await check('z*')).toBe(false)
    expect(await check('   ')).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('bundled word list', () => {
  const isValid = createWordValidator(parseWordList(wordListText), PUZZLES)

  it.each(['zebra', 'xylophone', 'cars', 'running', 'colour', 'color', 'chameleon'])(
    'accepts the real word "%s"',
    (word) => expect(isValid(word)).toBe(true),
  )

  it.each(['asdf', 'qwzx', 'aa', 'zzzz', 'xkcdq'])('rejects the non-word "%s"', (word) => {
    expect(isValid(word)).toBe(false)
  })

  it('accepts every puzzle answer and accepted form', () => {
    for (const p of PUZZLES) {
      expect(isValid(p.answer)).toBe(true)
      for (const accepted of p.acceptedAnswers) expect(isValid(accepted)).toBe(true)
    }
  })
})
