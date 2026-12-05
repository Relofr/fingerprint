import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, type EffectScope } from 'vue'
import { track } from '@/analytics/analytics'
import { STORAGE_KEYS } from '@/constants/storage'
import { useGame } from '@/composables/useGame'
import { loadDailyRecord, loadEndlessRecord } from '@/storage/gameStorage'
import type { KeyValueStore } from '@/storage/keyValueStore'
import type { Puzzle } from '@/types/game'

// Integration tests for the composable that runs both modes: real rules, scheduling,
// selection, and storage; stubbed puzzle file, dictionary, temperatures, and analytics.

const PUZZLES: Puzzle[] = ['apple', 'tiger', 'river', 'chair', 'piano', 'cloud'].map((answer, i) => ({
  id: i + 1,
  answer: answer[0]!.toUpperCase() + answer.slice(1),
  acceptedAnswers: [answer],
  clues: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
  category: i % 2 === 0 ? 'nature' : 'animals',
}))
const WORDS = ['ant', 'bee', 'cat', 'dog', 'elk', 'fox', 'owl']

vi.mock('@/analytics/analytics', () => ({ track: vi.fn() }))
vi.mock('@/composables/copyText', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('@/data/dictionary/dictionary', () => ({
  loadDictionary: vi.fn(async () => ({ indexes: new Map(WORDS.map((w, i) => [w, i])), size: WORDS.length, hash: 1 })),
}))
// Every incorrect guess rates "warm" once the (instant) temperature file arrives.
vi.mock('@/data/relatedness', () => ({
  loadRelatedness: vi.fn(async (answerKey: string) => ({ answerKey, rate: () => 'warm' })),
}))
vi.mock('@/data/puzzleDatabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/puzzleDatabase')>()),
  requirePuzzles: vi.fn(async () => PUZZLES),
}))

const tracked = vi.mocked(track)
const events = (name: string) => tracked.mock.calls.filter(([event]) => event === name).map(([, params]) => params)

let storage: Map<string, string>
let clock: Date
let scopes: EffectScope[] = []

beforeEach(() => {
  storage = new Map()
  const localStorage: KeyValueStore = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => void storage.set(key, value),
    removeItem: (key) => void storage.delete(key),
  }
  vi.stubGlobal('window', { localStorage, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  clock = new Date('2026-12-05T12:00:00Z') // Launch day: Daily No. 1.
  tracked.mockClear()
})

afterEach(() => {
  scopes.forEach((scope) => scope.stop())
  scopes = []
  vi.unstubAllGlobals()
})

/** Opens the app (a page load); `random: () => 0` makes Endless pick the first eligible puzzle. */
async function openApp() {
  const scope = effectScope()
  scopes.push(scope)
  const game = scope.run(() => useGame({ now: () => clock, random: () => 0 }))!
  await ready(game)
  return game
}

/** Closes the app (as on a reload), stopping its timers and listeners. */
function closeApp(): void {
  scopes.pop()?.stop()
}

async function ready(game: ReturnType<typeof useGame>) {
  await vi.waitFor(() => expect(['ready', 'unavailable', 'error']).toContain(game.loadState.value))
  await Promise.resolve() // Let the temperature file "arrive".
}

async function switchTo(game: ReturnType<typeof useGame>, mode: 'daily' | 'endless') {
  game.setMode(mode)
  await ready(game)
}

describe('Daily mode', () => {
  it('is the default, and shows the puzzle scheduled for the UTC date', async () => {
    const game = await openApp()
    expect(game.mode.value).toBe('daily')
    expect(game.daily.value).toEqual({ date: '2026-12-05', number: 1 })
    expect(game.puzzle.value?.id).toBe(1)
    closeApp()
    clock = new Date('2026-12-07T23:59:00-08:00') // Dec 8 UTC: Daily No. 4.
    const later = await openApp()
    expect(later.puzzle.value?.id).toBe(4)
  })

  it('stays completed for its date: no replay, no follow-up action, even after a reload', async () => {
    let game = await openApp()
    await game.guess('ant')
    expect(await game.guess('apple')).toBe('won')
    expect(game.nextAction.value).toBeNull()
    await game.nextPuzzle()
    expect(game.puzzle.value?.id).toBe(1)
    expect(await game.guess('bee')).toBe('finished')
    closeApp()
    game = await openApp()
    expect(game.game.value).toMatchObject({ status: 'won', guesses: ['ant', 'apple'] })
    expect(game.nextAction.value).toBeNull()
    expect(game.shareText.value.split('\n')[0]).toBe('Pinpoint Daily #1 2/6')
  })

  it('shows a friendly state before launch', async () => {
    clock = new Date('2026-12-04T23:00:00Z')
    const game = await openApp()
    expect(game.loadState.value).toBe('unavailable')
    expect(game.unavailableReason.value).toBe('beforeLaunch')
    clock = new Date('2026-12-05T00:00:05Z')
    game.checkForNewDay()
    await ready(game)
    expect(game.puzzle.value?.id).toBe(1)
  })
})

describe('Endless mode', () => {
  it("serves random puzzles without repeats, never today's daily, with Next Puzzle after each", async () => {
    clock = new Date('2026-12-06T12:00:00Z') // Daily is puzzle 2.
    const game = await openApp()
    await switchTo(game, 'endless')
    const served: number[] = []
    for (let round = 0; round < 5; round++) {
      served.push(game.puzzle.value!.id)
      expect(game.nextAction.value).toBeNull()
      await game.guess(game.puzzle.value!.answer)
      expect(game.nextAction.value).toBe('next')
      expect(game.shareText.value.split('\n')[0]).toBe(`Pinpoint Endless #${game.puzzle.value!.id} 1/6`)
      await game.nextPuzzle()
      await ready(game)
    }
    expect(served).not.toContain(2)
    expect(new Set(served).size).toBe(5) // All five non-daily puzzles, none twice.
    // The sixth pick found the pool used up: the history started over with just that puzzle.
    expect(loadEndlessRecord().played).toEqual([game.puzzle.value!.id])
    expect(game.puzzle.value!.id).not.toBe(served.at(-1))
  })

  it('restores the current puzzle even when incomplete', async () => {
    let game = await openApp()
    await switchTo(game, 'endless')
    const id = game.puzzle.value!.id
    await game.guess('cat')
    closeApp()
    game = await openApp()
    expect(game.mode.value).toBe('endless')
    expect(game.puzzle.value?.id).toBe(id)
    expect(game.game.value).toMatchObject({ guesses: ['cat'], ratings: ['warm'], revealedClues: 2 })
  })
})

describe('independent saved progress', () => {
  it('keeps each mode\'s game when switching during incomplete games', async () => {
    const game = await openApp()
    await game.guess('ant')
    await switchTo(game, 'endless')
    const endlessId = game.puzzle.value!.id
    expect(endlessId).not.toBe(1)
    expect(game.game.value?.guesses).toEqual([])
    await game.guess('bee')
    await switchTo(game, 'daily')
    expect(game.puzzle.value?.id).toBe(1)
    expect(game.game.value?.guesses).toEqual(['ant'])
    await switchTo(game, 'endless')
    expect(game.puzzle.value?.id).toBe(endlessId)
    expect(game.game.value?.guesses).toEqual(['bee'])
  })

  it('keeps each mode\'s game when switching during completed games', async () => {
    const game = await openApp()
    await game.guess('apple')
    await switchTo(game, 'endless')
    for (const word of ['ant', 'bee', 'cat', 'dog', 'elk', 'fox']) await game.guess(word)
    expect(game.game.value?.status).toBe('lost')
    await switchTo(game, 'daily')
    expect(game.game.value?.status).toBe('won')
    await switchTo(game, 'endless')
    expect(game.game.value?.status).toBe('lost')
    expect(game.nextAction.value).toBe('next')
    expect(loadDailyRecord().games['2026-12-05']).toMatchObject({ status: 'won', solved: true, attempts: 1 })
  })

  it('restores both modes after a reload, and remembers the last mode', async () => {
    let game = await openApp()
    await game.guess('ant')
    await switchTo(game, 'endless')
    await game.guess('owl')
    closeApp()
    game = await openApp()
    expect(game.mode.value).toBe('endless')
    expect(game.game.value?.guesses).toEqual(['owl'])
    await switchTo(game, 'daily')
    expect(game.game.value).toMatchObject({ guesses: ['ant'], ratings: ['warm'], revealedClues: 2, status: 'playing' })
  })

  it('starts fresh games when saved data is invalid or outdated', async () => {
    storage.set(STORAGE_KEYS.daily, '{not json')
    storage.set(STORAGE_KEYS.endless, JSON.stringify({ version: 99, current: {}, played: 'x' }))
    storage.set(STORAGE_KEYS.mode, 'sideways')
    let game = await openApp()
    expect(game.mode.value).toBe('daily')
    expect(game.game.value?.guesses).toEqual([])
    closeApp()
    // A saved daily game for the wrong puzzle (e.g. the schedule changed) is replaced.
    const record = loadDailyRecord()
    record.games['2026-12-05'] = { ...record.games['2026-12-05']!, puzzleId: 5, guesses: ['ant'], ratings: [null], attempts: 1 }
    storage.set(STORAGE_KEYS.daily, JSON.stringify(record))
    game = await openApp()
    expect(game.puzzle.value?.id).toBe(1)
    expect(game.game.value?.guesses).toEqual([])
  })
})

describe('daily rollover', () => {
  it('lets an active puzzle be finished, keeping its own date and number, then offers today\'s', async () => {
    const game = await openApp()
    await game.guess('ant')
    clock = new Date('2026-12-06T00:00:30Z')
    game.checkForNewDay()
    await ready(game)
    expect(game.puzzle.value?.id).toBe(1)
    expect(game.game.value?.guesses).toEqual(['ant'])
    await game.guess('apple')
    expect(events('level_end').at(-1)).toMatchObject({ puzzle_id: 1, answer: 'Apple', success: true })
    expect(game.shareText.value.split('\n')[0]).toBe('Pinpoint Daily #1 2/6')
    expect(loadDailyRecord().games['2026-12-05']).toMatchObject({ status: 'won', dailyNumber: 1 })
    expect(game.nextAction.value).toBe('today')
    await game.nextPuzzle()
    await ready(game)
    expect(game.daily.value).toEqual({ date: '2026-12-06', number: 2 })
    expect(game.puzzle.value?.id).toBe(2)
  })

  it("swaps an untouched daily puzzle for the new day's at once", async () => {
    const game = await openApp()
    clock = new Date('2026-12-06T00:00:30Z')
    game.checkForNewDay()
    await ready(game)
    expect(game.puzzle.value?.id).toBe(2)
  })

  it("resumes yesterday's puzzle in progress after a reload", async () => {
    let game = await openApp()
    await game.guess('ant')
    closeApp()
    clock = new Date('2026-12-06T08:00:00Z')
    game = await openApp()
    expect(game.daily.value).toEqual({ date: '2026-12-05', number: 1 })
    expect(game.game.value?.guesses).toEqual(['ant'])
  })
})

describe('analytics and sharing', () => {
  it("sends each event with the puzzle actually being played and its answer", async () => {
    const game = await openApp()
    await game.guess('ant')
    await switchTo(game, 'endless')
    const endless = game.puzzle.value!
    await game.guess('bee')
    expect(events('level_start')).toEqual([
      { level_name: 'No. 1', puzzle_id: 1, answer: 'Apple' },
      { level_name: `No. ${endless.id}`, puzzle_id: endless.id, answer: endless.answer },
    ])
    expect(events('guess')).toEqual([
      { puzzle_id: 1, answer: 'Apple', word: 'ant', guess_number: 1, result: 'incorrect', temperature: 'warm' },
      { puzzle_id: endless.id, answer: endless.answer, word: 'bee', guess_number: 1, result: 'incorrect', temperature: 'warm' },
    ])
  })

  it('never resends starts, guesses, or completions when restoring, refreshing, or switching modes', async () => {
    let game = await openApp()
    await game.guess('apple')
    await switchTo(game, 'endless')
    await game.guess('ant')
    tracked.mockClear()
    await switchTo(game, 'daily')
    await switchTo(game, 'endless')
    closeApp()
    game = await openApp()
    await switchTo(game, 'daily')
    expect(events('level_start')).toEqual([])
    expect(events('guess')).toEqual([])
    expect(events('level_end')).toEqual([])
  })

  it('sends level_end exactly once per completed game', async () => {
    const game = await openApp()
    for (const word of ['ant', 'bee', 'cat', 'dog', 'elk', 'fox', 'owl']) await game.guess(word)
    expect(events('level_end')).toEqual([
      { level_name: 'No. 1', puzzle_id: 1, answer: 'Apple', success: false, guesses: 6, score: 'X/6' },
    ])
  })

  it('copies the right result for each mode', async () => {
    const game = await openApp()
    await game.guess('apple')
    await game.copyResult()
    expect(game.shareText.value).toBe('Pinpoint Daily #1 1/6\n🟩⬜⬜⬜⬜⬜')
    await switchTo(game, 'endless')
    await game.guess('ant')
    await game.guess(game.puzzle.value!.answer)
    expect(game.shareText.value).toBe(`Pinpoint Endless #${game.puzzle.value!.id} 2/6\n🟨🟩⬜⬜⬜⬜`)
    expect(events('share').map((p) => p?.item_id)).toEqual(['1'])
  })
})

describe('categories', () => {
  it('narrow Endless only; Daily stays the same for everyone', async () => {
    const game = await openApp()
    game.setCategories(['animals'])
    await ready(game)
    expect(game.puzzle.value?.id).toBe(1) // Daily puzzle 1 is "nature": unchanged.
    await switchTo(game, 'endless')
    expect(game.puzzle.value?.category).toBe('animals')
  })

  // Settings apply mode first, then categories (as GameView's applySettings does).
  it('replaces an untouched saved Endless puzzle outside new categories when switching to Endless', async () => {
    const game = await openApp()
    await switchTo(game, 'endless')
    expect(game.puzzle.value).toMatchObject({ id: 2, category: 'animals' })
    await switchTo(game, 'daily')
    game.setMode('endless')
    game.setCategories(['nature'])
    await ready(game)
    expect(game.puzzle.value).toMatchObject({ id: 3, category: 'nature' }) // Not 1: today's daily.
    expect(loadEndlessRecord().played).toEqual([2, 3])
    expect(events('level_start').map((p) => p?.puzzle_id)).toEqual([1, 2, 3])
  })

  it('keeps an Endless puzzle in progress, and leaves it alone when switching to Daily', async () => {
    const game = await openApp()
    await switchTo(game, 'endless')
    await game.guess('ant')
    game.setMode('daily')
    game.setCategories(['nature'])
    await ready(game)
    expect(game.puzzle.value?.id).toBe(1)
    expect(loadEndlessRecord().current).toMatchObject({ puzzleId: 2, guesses: ['ant'] })
    await switchTo(game, 'endless')
    expect(game.game.value).toMatchObject({ puzzleId: 2, guesses: ['ant'] })
    expect(events('level_start')).toHaveLength(2)
  })
})
