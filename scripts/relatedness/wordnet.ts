// WordNet glosses used as embedding context, so a word's vector reflects what it means
// rather than how it is spelled. Reads the wordnet-db package directly (no network).
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const DICT = join(dirname(require.resolve('wordnet-db/package.json')), 'dict')

type Pos = 'noun' | 'verb' | 'adj' | 'adv'
const POS: Pos[] = ['noun', 'verb', 'adj', 'adv']

/** Suffix rules from WordNet's morphy: inflected form -> candidate base forms. */
const MORPHY: Record<Pos, [string, string][]> = {
  noun: [['s', ''], ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['ches', 'ch'], ['shes', 'sh'], ['men', 'man'], ['ies', 'y']],
  verb: [['s', ''], ['ies', 'y'], ['es', 'e'], ['es', ''], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', '']],
  adj: [['er', ''], ['est', ''], ['er', 'e'], ['est', 'e']],
  adv: [],
}

/**
 * Derivational endings tried when a word has no entry of its own and no inflection
 * rule matches ("springily" -> "springy", "joyousness" -> "joyous"), so derived forms
 * borrow their stem's meaning instead of falling back to spelling alone.
 */
const DERIVATIONS: [string, string][] = [
  ['ily', 'y'], ['ly', ''], ['iness', 'y'], ['ness', ''], ['like', ''], ['ish', ''],
  ['ier', 'y'], ['iest', 'y'], ['ers', ''], ['er', ''], ['ings', ''], ['ing', ''], ['ed', ''],
]

interface Sense {
  pos: Pos
  offset: number
  /** Tagged frequency of this sense in WordNet's semantic concordance (0 when untagged). */
  rank: number
}

export interface GlossIndex {
  /** Up to `limit` glosses for a word, most common sense first; base form used for inflections. */
  glosses(word: string, limit: number): string[]
}

export function loadGlossIndex(): GlossIndex {
  const index = new Map<string, Sense[]>()
  const data = new Map<Pos, Buffer>()
  for (const pos of POS) {
    data.set(pos, readFileSync(join(DICT, `data.${pos}`)))
    for (const line of readFileSync(join(DICT, `index.${pos}`), 'utf8').split('\n')) {
      if (line === '' || line.startsWith(' ')) continue
      const parts = line.trim().split(' ')
      const lemma = parts[0]!.replace(/_/g, ' ')
      const synsetCount = Number(parts[2])
      const pointerCount = Number(parts[3])
      const tagged = Number(parts[5 + pointerCount])
      const offsets = parts.slice(6 + pointerCount, 6 + pointerCount + synsetCount)
      const senses = index.get(lemma) ?? []
      // Senses are listed most frequent first; tagged senses get a frequency boost.
      offsets.forEach((o, i) => senses.push({ pos, offset: Number(o), rank: (i < tagged ? 100 : 0) + (synsetCount - i) / synsetCount }))
      index.set(lemma, senses)
    }
  }

  function glossAt(pos: Pos, offset: number): string {
    const buf = data.get(pos)!
    const end = buf.indexOf(10, offset)
    const line = buf.toString('latin1', offset, end)
    const gloss = line.slice(line.indexOf(' | ') + 3)
    // Drop quoted example sentences: keep the definition only.
    return gloss.split(/;\s*"/)[0]!.trim()
  }

  function sensesFor(word: string): Sense[] {
    const direct = index.get(word)
    if (direct) return direct
    for (const pos of POS) {
      for (const [suffix, replacement] of MORPHY[pos]) {
        if (!word.endsWith(suffix) || word.length - suffix.length < 2) continue
        const base = word.slice(0, -suffix.length) + replacement
        const senses = index.get(base)?.filter((s) => s.pos === pos)
        if (senses && senses.length > 0) return senses
      }
    }
    for (const [suffix, replacement] of DERIVATIONS) {
      if (!word.endsWith(suffix) || word.length - suffix.length < 3) continue
      const base = word.slice(0, -suffix.length) + replacement
      const senses = index.get(base)
      if (senses && senses.length > 0) return senses
    }
    return []
  }

  return {
    glosses(word, limit) {
      const senses = [...sensesFor(word)].sort((a, b) => b.rank - a.rank)
      const seen = new Set<string>()
      const out: string[] = []
      for (const s of senses) {
        const g = glossAt(s.pos, s.offset)
        if (seen.has(g)) continue
        seen.add(g)
        out.push(g)
        if (out.length >= limit) break
      }
      return out
    },
  }
}
