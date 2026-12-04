import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { RELATEDNESS_DIR } from '@/constants/relatedness'
import wordListText from '@/data/dictionary/words.txt?raw'
import records from '@/data/games.json'
import { relatednessKey } from '@/logic/puzzleRules'
import { createRelatednessTable, decodeRatings, dictionaryWords, hashWordList } from '@/logic/relatedness'

const DIR = join(process.cwd(), 'public', RELATEDNESS_DIR)
const words = dictionaryWords(wordListText)
const indexes = new Map(words.map((w, i) => [w, i]))
const dictionary = { size: words.length, hash: hashWordList(words) }
const allPuzzles = (records as { id: number; answer: string; acceptedAnswers: string[] }[]).map((p) => ({ ...p, key: relatednessKey(p.answer) }))
const files = readdirSync(DIR).filter((f) => f.endsWith('.bin')).sort()
/** Games with a temperature file. Newer games may have none yet (no temperatures shown until it is generated). */
const puzzles = allPuzzles.filter((p) => files.includes(`${p.key}.bin`))

/** Temperature files are keyed by the normalized answer, not the numeric puzzle id. */
function table(key: string) {
  const ratings = decodeRatings(gunzipSync(readFileSync(join(DIR, `${key}.bin`))), dictionary)
  if (!ratings) throw new Error(`${key}.bin does not match the dictionary`)
  return createRelatednessTable(key, ratings, indexes)
}

describe('relatedness files (public/relatedness, at most one per game in src/data/games.json)', () => {
  it('belong only to puzzle answers (keyed by answer, not id)', () => {
    const keys = new Set(allPuzzles.map((p) => `${p.key}.bin`))
    expect(files.filter((f) => !keys.has(f))).toEqual([])
    expect(puzzles.length).toBeGreaterThan(0)
    expect(relatednessKey(' Cat ')).toBe('cat')
  })

  it('match the current dictionary and rate every answer form in it as correct', () => {
    for (const p of puzzles) {
      const t = table(p.key)
      for (const form of [p.answer.toLowerCase(), ...p.acceptedAnswers]) {
        if (indexes.has(form)) expect(t.rate(form), `${p.key} ${form}`).toBe('correct')
      }
    }
  })

  it('rates unrelated abstract words cold for every concrete answer', () => {
    for (const p of puzzles) {
      expect(table(p.key).rate('democracy'), p.key).toBe('cold')
      expect(table(p.key).rate('bureaucracy'), p.key).toBe('cold')
    }
  })
})
