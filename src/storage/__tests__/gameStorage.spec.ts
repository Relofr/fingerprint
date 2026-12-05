import { describe, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/constants/storage'
import { createInitialState } from '@/logic/game'
import {
  loadDailyRecord,
  loadEndlessRecord,
  loadGameMode,
  parseSavedGame,
  saveDailyGame,
  saveEndlessRecord,
  saveGameMode,
  toSavedGame,
} from '@/storage/gameStorage'
import type { KeyValueStore } from '@/storage/keyValueStore'
import type { GameState } from '@/types/game'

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

const started = '2026-12-05T10:00:00.000Z'
const lost: GameState = {
  puzzleId: 3,
  guesses: ['ant', 'bee', 'cat', 'dog', 'elk', 'fox'],
  ratings: ['cold', 'warm', null, 'hot', 'cool', 'cold'],
  revealedClues: 6,
  status: 'lost',
}

describe('game storage', () => {
  it('saves each daily game under its UTC date with derived attempt, completion, and solved fields', () => {
    const store = memoryStore()
    saveDailyGame({ ...toSavedGame(lost, started, '2026-12-05T10:05:00.000Z'), date: '2026-12-05', dailyNumber: 1 }, store)
    saveDailyGame({ ...toSavedGame(createInitialState(2), started, null), date: '2026-12-06', dailyNumber: 2 }, store)
    const { games } = loadDailyRecord(store)
    expect(Object.keys(games)).toEqual(['2026-12-05', '2026-12-06'])
    expect(games['2026-12-05']).toMatchObject({ puzzleId: 3, attempts: 6, completed: true, solved: false, dailyNumber: 1 })
    expect(games['2026-12-06']).toMatchObject({ attempts: 0, completed: false, solved: false, completedAt: null })
  })

  it('keeps the Endless game and its played history apart from Daily', () => {
    const store = memoryStore()
    saveEndlessRecord({ current: toSavedGame(lost, started, null), played: [5, 3] }, store)
    expect(loadEndlessRecord(store)).toMatchObject({ current: { puzzleId: 3, status: 'lost' }, played: [5, 3] })
    expect(loadDailyRecord(store).games).toEqual({})
  })

  it('reads missing, corrupt, outdated, or tampered data as absent', () => {
    const store = memoryStore()
    expect(loadDailyRecord(store).games).toEqual({})
    expect(loadEndlessRecord(store)).toMatchObject({ current: null, played: [] })
    store.setItem(STORAGE_KEYS.daily, '{oops')
    expect(loadDailyRecord(store).games).toEqual({})
    store.setItem(STORAGE_KEYS.daily, JSON.stringify({ version: 0, games: {} }))
    expect(loadDailyRecord(store).games).toEqual({})
    const good = { ...toSavedGame(lost, started, null), date: '2026-12-05', dailyNumber: 1 }
    store.setItem(
      STORAGE_KEYS.daily,
      JSON.stringify({
        version: 1,
        games: {
          '2026-12-05': good,
          '2026-12-06': { ...good, date: '2026-12-07' }, // Date doesn't match its key.
          '2026-12-08': { ...good, date: '2026-12-08', ratings: ['lukewarm'] },
          '2026-12-09': { ...good, date: '2026-12-09', status: 'paused' },
          'not-a-date': good,
        },
      }),
    )
    expect(Object.keys(loadDailyRecord(store).games)).toEqual(['2026-12-05'])
    store.setItem(STORAGE_KEYS.endless, JSON.stringify({ version: 1, current: { puzzleId: -1 }, played: [1, 'x', 1, 2.5, 4] }))
    expect(loadEndlessRecord(store)).toMatchObject({ current: null, played: [1, 4] })
    expect(parseSavedGame({ ...toSavedGame(lost, started, null), startedAt: 'yesterday' })).toBeNull()
  })

  it('recomputes derived fields instead of trusting them', () => {
    const saved = parseSavedGame({ ...toSavedGame(lost, started, null), attempts: 1, solved: true })
    expect(saved).toMatchObject({ attempts: 6, solved: false, completed: true })
  })

  it('remembers the mode, defaulting to Daily', () => {
    const store = memoryStore()
    expect(loadGameMode(store)).toBe('daily')
    saveGameMode('endless', store)
    expect(loadGameMode(store)).toBe('endless')
    store.setItem(STORAGE_KEYS.mode, 'weekly')
    expect(loadGameMode(store)).toBe('daily')
    expect(loadGameMode(null)).toBe('daily')
  })

  it('clears the retired recent-answers key', () => {
    const store = memoryStore()
    store.setItem(STORAGE_KEYS.legacyRecentAnswers, '["anchor"]')
    loadEndlessRecord(store)
    expect(store.data.has(STORAGE_KEYS.legacyRecentAnswers)).toBe(false)
  })
})
