// Builds src/data/dictionary/words.txt from the SCOWL-based `wordlist-english` package.
// Run with `npm run words` after changing MAX_SIZE or upgrading the package.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** SCOWL size levels to include. 70 covers everyday vocabulary plus inflections. */
const MAX_SIZE = 70
const LEVELS = [10, 20, 35, 40, 50, 55, 60, 70].filter((level) => level <= MAX_SIZE)
const VARIANTS = ['english', 'american', 'british']
/** SCOWL lists every letter of the alphabet as a "word"; only these are real ones. */
const SINGLE_LETTER_WORDS = new Set(['a', 'i'])

const require = createRequire(import.meta.url)
const packageDir = dirname(require.resolve('wordlist-english/package.json'))
const words = new Set()

for (const variant of VARIANTS) {
  for (const level of LEVELS) {
    const list = JSON.parse(readFileSync(join(packageDir, `${variant}-words-${level}.json`), 'utf8'))
    for (const word of list) {
      const normalized = word.toLowerCase()
      if (!/^[a-z]+$/.test(normalized)) continue
      if (normalized.length === 1 && !SINGLE_LETTER_WORDS.has(normalized)) continue
      words.add(normalized)
    }
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'src/data/dictionary/words.txt')
writeFileSync(out, [...words].sort().join('\n') + '\n')
console.log(`Wrote ${words.size} words to ${out}`)
