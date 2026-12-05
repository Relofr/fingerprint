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

  // Semantic sanity checks on real files. Each answer gets one clearly related word (a part,
  // product, habitat, or close kind, never an accepted form) and one clearly unrelated word.
  // Pairs are fixed expectations, not tuned to the files: if a rebuild breaks one, the scoring
  // regressed. (A blanket "abstract words are cold for every answer" rule is not a fair test:
  // "democracy" is genuinely near Country, Office, or Courthouse.)
  const pairs: readonly (readonly [answer: string, related: string, unrelated: string])[] = [
    ['bee', 'hive', 'tractor'],
    ['horse', 'saddle', 'stapler'],
    ['piano', 'keyboard', 'spinach'],
    ['kettle', 'teapot', 'giraffe'],
    ['shark', 'fin', 'violin'],
    ['lion', 'mane', 'teaspoon'],
    ['penguin', 'antarctica', 'typewriter'],
    ['volcano', 'lava', 'lettuce'],
    ['violin', 'bow', 'asphalt'],
    ['bicycle', 'pedal', 'oyster'],
    ['oven', 'bake', 'glacier'],
    ['camel', 'desert', 'stapler'],
    ['library', 'librarian', 'mosquito'],
    ['coffee', 'espresso', 'skeleton'],
    ['spider', 'tarantula', 'saxophone'],
    ['tree', 'oak', 'microwave'],
    ['car', 'sedan', 'pancake'],
    ['umbrella', 'rain', 'walrus'],
    ['candle', 'wick', 'kangaroo'],
    ['cow', 'milk', 'telescope'],
    ['rocket', 'launch', 'pillowcase'],
    ['hammer', 'nail', 'flamingo'],
  ]

  it('rates clearly related words warm or hot and clearly unrelated words cold', () => {
    for (const [answer, related, unrelated] of pairs) {
      const p = allPuzzles.find((q) => q.key === answer)
      expect(p, answer).toBeDefined()
      expect(p?.acceptedAnswers, answer).not.toContain(related)
      const t = table(answer)
      expect(['warm', 'hot'], `${answer} -> ${related}`).toContain(t.rate(related))
      expect(t.rate(unrelated), `${answer} -> ${unrelated}`).toBe('cold')
    }
  })
})
