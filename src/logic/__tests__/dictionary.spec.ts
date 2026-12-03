import { describe, expect, it } from 'vitest'
import wordListText from '@/data/dictionary/words.txt?raw'
import { createWordValidator, parseWordList } from '@/logic/dictionary'

const puzzle = { answer: 'Bicycle', acceptedAnswers: ['bike', 'push bike'] }

describe('createWordValidator', () => {
  const isValid = createWordValidator(parseWordList('push\nbike\npooh\ncar\nfire\ntruck\n'), puzzle)

  it('accepts known words case-insensitively with surrounding whitespace', () => {
    expect(isValid('  CAR ')).toBe(true)
  })

  it('rejects unknown words and empty input', () => {
    expect(isValid('qwzx')).toBe(false)
    expect(isValid('   ')).toBe(false)
  })

  it('accepts multi-word and hyphenated guesses when every part is known', () => {
    expect(isValid('fire truck')).toBe(true)
    expect(isValid('fire-truck')).toBe(true)
    expect(isValid('fire qwzx')).toBe(false)
  })

  it('accepts possessives of known words', () => {
    expect(isValid("pooh's")).toBe(true)
    expect(isValid('pooh’s')).toBe(true)
  })

  it("always accepts the puzzle's answer and accepted forms", () => {
    expect(isValid('Bicycle')).toBe(true)
    expect(isValid('push  bike')).toBe(true)
  })
})

describe('bundled guess dictionary', () => {
  const words = parseWordList(wordListText)
  const isValid = createWordValidator(words)

  it('is much larger than the puzzle database', () => {
    expect(words.size).toBeGreaterThan(100_000)
  })

  it.each(['zebra', 'xylophone', 'cars', 'running', 'colour', 'color', 'chameleon', 'jealousy', 'kerfuffle'])(
    'accepts the real word "%s"',
    (word) => expect(isValid(word)).toBe(true),
  )

  it.each(['asdf', 'qwzx', 'zzzz', 'xkcdq', 'b'])('rejects the non-word "%s"', (word) => {
    expect(isValid(word)).toBe(false)
  })
})
