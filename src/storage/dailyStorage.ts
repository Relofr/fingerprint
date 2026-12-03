import { MAX_GUESSES, TOTAL_CLUES } from '@/constants/game'
import { DAILY_STORAGE_VERSION, STORAGE_KEYS } from '@/constants/storage'
import { browserStore, type KeyValueStore } from '@/storage/keyValueStore'
import type { GameState, GameStatus } from '@/types/game'

export interface DailyProgress {
  /** Local date ("YYYY-MM-DD") the game belongs to. */
  date: string
  game: GameState
}

interface PersistedDaily extends DailyProgress {
  version: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

const STATUSES: readonly GameStatus[] = ['playing', 'won', 'lost']

function isGameStatus(value: unknown): value is GameStatus {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value)
}

function isGameState(value: unknown): value is GameState {
  if (!isRecord(value)) return false
  const { puzzleId, guesses, revealedClues, status } = value
  return (
    typeof puzzleId === 'string' &&
    isStringArray(guesses) &&
    guesses.length <= MAX_GUESSES &&
    typeof revealedClues === 'number' &&
    Number.isInteger(revealedClues) &&
    revealedClues >= 0 &&
    revealedClues <= TOTAL_CLUES &&
    isGameStatus(status)
  )
}

function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

/** Parses stored JSON, returning null for anything malformed or from another version. */
export function parseDailyProgress(raw: string | null): DailyProgress | null {
  if (raw === null) return null
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(data) || data.version !== DAILY_STORAGE_VERSION) return null
  if (!isDateKey(data.date) || !isGameState(data.game)) return null
  return {
    date: data.date,
    game: {
      puzzleId: data.game.puzzleId,
      guesses: [...data.game.guesses],
      revealedClues: data.game.revealedClues,
      status: data.game.status,
    },
  }
}

export function loadDailyProgress(store: KeyValueStore | null = browserStore()): DailyProgress | null {
  if (!store) return null
  try {
    return parseDailyProgress(store.getItem(STORAGE_KEYS.daily))
  } catch {
    return null
  }
}

export function saveDailyProgress(
  progress: DailyProgress,
  store: KeyValueStore | null = browserStore(),
): void {
  if (!store) return
  const payload: PersistedDaily = { version: DAILY_STORAGE_VERSION, ...progress }
  try {
    store.setItem(STORAGE_KEYS.daily, JSON.stringify(payload))
  } catch {
    // Quota exceeded or storage unavailable: progress simply isn't persisted.
  }
}
