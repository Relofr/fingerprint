import { parseWordList } from '@/logic/dictionary'

let pending: Promise<ReadonlySet<string>> | null = null

/**
 * Lazily loads the bundled guess dictionary (src/data/dictionary/words.txt):
 * WordNet lemmas and SCOWL word forms. Loaded as a separate chunk so the first
 * screen isn't delayed. If loading fails, resolves to an empty set: the
 * puzzle's own answers still count.
 */
export function loadDictionary(): Promise<ReadonlySet<string>> {
  pending ??= import('./words.txt?raw')
    .then(({ default: text }) => parseWordList(text))
    .catch(() => new Set<string>())
  return pending
}
