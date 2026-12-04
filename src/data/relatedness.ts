import { RELATEDNESS_DIR } from '@/constants/relatedness'
import type { Dictionary } from '@/data/dictionary/dictionary'
import { createRelatednessTable, decodeRatings, type RelatednessTable } from '@/logic/relatedness'

/** Recently loaded tables kept in memory (a replayed or retried puzzle needs no refetch). */
const CACHE_LIMIT = 4
const cache = new Map<string, Promise<RelatednessTable | null>>()

async function gunzip(response: Response): Promise<Uint8Array> {
  if (!response.body) throw new Error('empty response')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function fetchTable(key: string, dictionary: Dictionary): Promise<RelatednessTable | null> {
  const response = await fetch(`${import.meta.env.BASE_URL}${RELATEDNESS_DIR}/${encodeURIComponent(key)}.bin`)
  if (!response.ok) return null
  const ratings = decodeRatings(await gunzip(response), dictionary)
  return ratings ? createRelatednessTable(key, ratings, dictionary.indexes) : null
}

/**
 * Loads one puzzle's precomputed temperature ratings (public/relatedness/<key>.bin,
 * ~30 KB gzipped), keyed by the normalized answer (relatednessKey), not the puzzle id. Only the current puzzle's file is fetched. Resolves to null when
 * the file is missing, stale (built for another dictionary), or fails to load: the
 * game then simply shows guesses without a temperature.
 */
export function loadRelatedness(answerKey: string, dictionary: Dictionary): Promise<RelatednessTable | null> {
  const key = `${answerKey}:${dictionary.hash}`
  let table = cache.get(key)
  if (!table) {
    table = fetchTable(answerKey, dictionary).catch(() => null)
    cache.set(key, table)
    // Forget failures so a later attempt can retry.
    void table.then((result) => {
      if (result === null) cache.delete(key)
    })
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  }
  return table
}
