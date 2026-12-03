import { describe, expect, it } from 'vitest'
import { DAILY_STORAGE_VERSION, STORAGE_KEYS } from '@/constants/storage'
import {
  loadDailyProgress,
  parseDailyProgress,
  saveDailyProgress,
  type DailyProgress,
} from '@/storage/dailyStorage'
import type { KeyValueStore } from '@/storage/keyValueStore'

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

const progress: DailyProgress = {
  date: '2026-12-02',
  game: { puzzleId: '05', guesses: ['car', 'boat'], revealedClues: 3, status: 'playing' },
}

describe('daily storage', () => {
  it('round-trips progress through the store', () => {
    const store = memoryStore()
    saveDailyProgress(progress, store)
    expect(store.data.has(STORAGE_KEYS.daily)).toBe(true)
    expect(loadDailyProgress(store)).toEqual(progress)
  })

  it('returns null when nothing is stored or storage is unavailable', () => {
    expect(loadDailyProgress(memoryStore())).toBeNull()
    expect(loadDailyProgress(null)).toBeNull()
  })

  it('rejects malformed JSON, wrong versions, bad dates, and invalid game shapes', () => {
    const v = DAILY_STORAGE_VERSION
    expect(parseDailyProgress('{not json')).toBeNull()
    expect(parseDailyProgress(JSON.stringify({ ...progress, version: 999 }))).toBeNull()
    expect(parseDailyProgress(JSON.stringify({ ...progress, version: v, date: 'today' }))).toBeNull()
    expect(
      parseDailyProgress(JSON.stringify({ ...progress, version: v, game: { ...progress.game, status: 'paused' } })),
    ).toBeNull()
    expect(
      parseDailyProgress(JSON.stringify({ ...progress, version: v, game: { ...progress.game, revealedClues: 12 } })),
    ).toBeNull()
  })
})
