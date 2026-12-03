import { describe, expect, it } from 'vitest'
import { createDatamuseLookup } from '@/data/dictionary/datamuse'

/** Fake fetch that records URLs and replies with the given body (or throws). */
function fakeFetch(reply: (url: string) => unknown | Error, status = 200) {
  const urls: string[] = []
  const fetchFn: typeof fetch = async (input) => {
    const url = String(input)
    urls.push(url)
    const body = reply(url)
    if (body instanceof Error) throw body
    return new Response(JSON.stringify(body), { status })
  }
  return { fetchFn, urls }
}

describe('createDatamuseLookup', () => {
  it('accepts an exact match that has a definition', async () => {
    const { fetchFn, urls } = fakeFetch(() => [{ word: 'kerfuffle', defs: ['n\ta commotion'] }])
    expect(await createDatamuseLookup(fetchFn)('Kerfuffle')).toBe(true)
    expect(urls[0]).toBe('https://api.datamuse.com/words?sp=kerfuffle&md=d&max=1')
  })

  it('rejects near matches, empty results, and matches without definitions', async () => {
    expect(await createDatamuseLookup(fakeFetch(() => [{ word: 'blort', defs: ['x'] }]).fetchFn)('blorpt')).toBe(false)
    expect(await createDatamuseLookup(fakeFetch(() => []).fetchFn)('qwzx')).toBe(false)
    expect(await createDatamuseLookup(fakeFetch(() => [{ word: 'zzzz' }]).fetchFn)('zzzz')).toBe(false)
  })

  it('never sends wildcard or non-letter input', async () => {
    const { fetchFn, urls } = fakeFetch(() => [{ word: 'anything', defs: ['x'] }])
    const lookup = createDatamuseLookup(fetchFn)
    expect(await lookup('ca*')).toBe(false)
    expect(await lookup('c?t')).toBe(false)
    expect(urls).toEqual([])
  })

  it('returns null when the request fails or the response is unusable', async () => {
    expect(await createDatamuseLookup(fakeFetch(() => new TypeError('offline')).fetchFn)('word')).toBeNull()
    expect(await createDatamuseLookup(fakeFetch(() => [], 503).fetchFn)('word')).toBeNull()
    expect(await createDatamuseLookup(fakeFetch(() => ({ not: 'an array' })).fetchFn)('word')).toBeNull()
  })

  it('caches definitive answers but retries after failures', async () => {
    let fail = true
    const { fetchFn, urls } = fakeFetch(() => (fail ? new TypeError('offline') : [{ word: 'zebra', defs: ['x'] }]))
    const lookup = createDatamuseLookup(fetchFn)
    expect(await lookup('zebra')).toBeNull()
    fail = false
    expect(await lookup('zebra')).toBe(true)
    expect(await lookup('zebra')).toBe(true)
    expect(urls).toHaveLength(2)
  })

  it('times out slow requests', async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    expect(await createDatamuseLookup(hanging, 20)('zebra')).toBeNull()
  })
})
