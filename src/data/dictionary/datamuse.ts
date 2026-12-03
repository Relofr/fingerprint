import type { WordLookup } from '@/logic/dictionary'

/*
 * Word lookups via the Datamuse API (https://www.datamuse.com/api/).
 * Free, no key required, CORS-enabled.
 *
 * A lookup resolves to:
 * - true:  Datamuse knows the exact word and has a dictionary definition for it
 * - false: no exact match, or only a match without a definition (e.g. "zzzz")
 * - null:  the lookup could not be completed (offline, timeout, bad response)
 */

const ENDPOINT = 'https://api.datamuse.com/words'
const DEFAULT_TIMEOUT_MS = 4000

interface DatamuseEntry {
  word: string
  defs?: string[]
}

function isDatamuseEntry(value: unknown): value is DatamuseEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.word === 'string' &&
    (entry.defs === undefined ||
      (Array.isArray(entry.defs) && entry.defs.every((def) => typeof def === 'string')))
  )
}

export function createDatamuseLookup(
  fetchFn: typeof fetch = (...args) => fetch(...args),
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): WordLookup {
  // Only definitive answers are cached; failures are retried on the next guess.
  const cache = new Map<string, boolean>()

  return async (rawWord) => {
    const word = rawWord.trim().toLowerCase()
    const cached = cache.get(word)
    if (cached !== undefined) return cached

    // `sp` treats ? and * as wildcards, so only plain words are sent.
    if (!/^[a-z]+$/.test(word)) return false

    const url = `${ENDPOINT}?sp=${encodeURIComponent(word)}&md=d&max=1`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchFn(url, { signal: controller.signal })
      if (!response.ok) return null
      const data: unknown = await response.json()
      if (!Array.isArray(data)) return null
      // Datamuse returns near matches (e.g. "blorpt" → "blort"), so require an exact one.
      const known = data.some(
        (entry) =>
          isDatamuseEntry(entry) &&
          entry.word.toLowerCase() === word &&
          (entry.defs?.length ?? 0) > 0,
      )
      cache.set(word, known)
      return known
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }
}
