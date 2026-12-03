import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { chipTemperature, RELATEDNESS_DIR } from '@/constants/relatedness'
import wordListText from '@/data/dictionary/words.txt?raw'
import records from '@/data/puzzles.json'
import { createRelatednessTable, decodeRatings, dictionaryWords, hashWordList } from '@/logic/relatedness'

const DIR = join(process.cwd(), 'public', RELATEDNESS_DIR)
const words = dictionaryWords(wordListText)
const indexes = new Map(words.map((w, i) => [w, i]))
const dictionary = { size: words.length, hash: hashWordList(words) }
const puzzles = records as { id: string; answer: string; acceptedAnswers: string[] }[]

function table(id: string) {
  const ratings = decodeRatings(gunzipSync(readFileSync(join(DIR, `${id}.bin`))), dictionary)
  if (!ratings) throw new Error(`${id}.bin does not match the dictionary`)
  return createRelatednessTable(id, ratings, indexes)
}

describe('relatedness files (public/relatedness)', () => {
  it('exist for every puzzle and nothing else', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.bin')).sort()
    expect(files).toEqual(puzzles.map((p) => `${p.id}.bin`).sort())
  })

  it('match the current dictionary and rate every answer form in it as correct', () => {
    for (const p of puzzles) {
      const t = table(p.id)
      for (const form of [p.answer.toLowerCase(), ...p.acceptedAnswers]) {
        if (indexes.has(form)) expect(t.rate(form), `${p.id} ${form}`).toBe('correct')
      }
    }
  })

  it('rates the mushroom examples sensibly', () => {
    const id = puzzles.find((p) => p.answer === 'Mushroom')!.id
    const shown = (word: string) => {
      const rating = table(id).rate(word)
      return rating === null || rating === 'correct' ? rating : chipTemperature(rating)
    }
    expect(shown('airplane')).toBe('cold')
    expect(shown('computer')).toBe('cold')
    expect(shown('fungus')).toBe('hot')
    expect(shown('toadstool')).toBe('hot')
    expect(shown('tree')).toBe('cool')
  })
})
