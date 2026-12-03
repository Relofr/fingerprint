import { dictionaryWords, hashWordList } from '@/logic/relatedness'

/** The guess dictionary: each word with its stable index (its line in words.txt). */
export interface Dictionary {
  /** Word -> index. Also serves as the set of valid words. */
  readonly indexes: ReadonlyMap<string, number>
  readonly size: number
  /** Identifies this exact word list; relatedness files built for another list are ignored. */
  readonly hash: number
}

const EMPTY: Dictionary = { indexes: new Map(), size: 0, hash: hashWordList([]) }

let pending: Promise<Dictionary> | null = null

/**
 * Lazily loads the bundled guess dictionary (src/data/dictionary/words.txt, built by
 * `npm run puzzles -- dictionary`): WordNet lemmas, SCOWL word forms, and every
 * puzzle answer. Loaded as a separate chunk so the first screen isn't delayed.
 * If loading fails, resolves to an empty dictionary: the puzzle's own answers still count.
 */
export function loadDictionary(): Promise<Dictionary> {
  pending ??= import('./words.txt?raw')
    .then(({ default: text }): Dictionary => {
      const words = dictionaryWords(text)
      return { indexes: new Map(words.map((word, index) => [word, index])), size: words.length, hash: hashWordList(words) }
    })
    .catch(() => EMPTY)
  return pending
}
