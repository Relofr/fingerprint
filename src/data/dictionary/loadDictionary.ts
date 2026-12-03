import { createDatamuseLookup } from '@/data/dictionary/datamuse'
import { PUZZLES } from '@/data/puzzles'
import {
  createWordChecker,
  createWordValidator,
  parseWordList,
  type WordChecker,
  type WordValidator,
} from '@/logic/dictionary'

export interface Dictionary {
  /** Full check: bundled list, then Datamuse for unknown words (may hit the network). */
  check: WordChecker
  /** Instant, offline check against the bundled list and puzzle answers only. */
  isKnownLocally: WordValidator
}

let pending: Promise<Dictionary> | null = null

/**
 * Lazily loads the bundled word list (a separate chunk, ~330 KB gzipped) and
 * combines it with online Datamuse lookups for words the list doesn't know.
 * If the list fails to load, every word is checked online instead.
 */
export function loadDictionary(): Promise<Dictionary> {
  pending ??= import('./words.txt?raw')
    .then(({ default: text }): WordValidator => createWordValidator(parseWordList(text), PUZZLES))
    .catch((): WordValidator => createWordValidator(new Set(), PUZZLES))
    .then((isKnownLocally) => ({
      isKnownLocally,
      check: createWordChecker(isKnownLocally, createDatamuseLookup()),
    }))
  return pending
}
