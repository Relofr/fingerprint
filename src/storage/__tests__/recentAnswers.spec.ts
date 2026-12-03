import { describe, expect, it } from 'vitest'
import { RECENT_ANSWERS_LIMIT, STORAGE_KEYS } from '@/constants/storage'
import type { KeyValueStore } from '@/storage/keyValueStore'
import { loadRecentAnswers, rememberAnswer } from '@/storage/recentAnswers'

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

describe('recent answers', () => {
  it('remembers answers in lowercase, newest last, without duplicates', () => {
    const store = memoryStore()
    rememberAnswer('Anchor', store)
    rememberAnswer('Kettle', store)
    rememberAnswer('anchor', store)
    expect(loadRecentAnswers(store)).toEqual(['kettle', 'anchor'])
  })

  it(`keeps only the newest ${RECENT_ANSWERS_LIMIT}`, () => {
    const store = memoryStore()
    for (let i = 0; i < RECENT_ANSWERS_LIMIT + 5; i++) rememberAnswer(`word${i}`, store)
    const recent = loadRecentAnswers(store)
    expect(recent).toHaveLength(RECENT_ANSWERS_LIMIT)
    expect(recent.at(-1)).toBe(`word${RECENT_ANSWERS_LIMIT + 4}`)
  })

  it('reads missing, corrupt, or unavailable storage as empty', () => {
    const store = memoryStore()
    expect(loadRecentAnswers(store)).toEqual([])
    store.data.set(STORAGE_KEYS.recentAnswers, '{not json')
    expect(loadRecentAnswers(store)).toEqual([])
    expect(loadRecentAnswers(null)).toEqual([])
  })
})
