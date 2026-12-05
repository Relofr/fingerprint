import { DEFAULT_GAME_MODE } from '@/constants/game'
import { TEMPERATURES } from '@/constants/relatedness'
import { GAME_STORAGE_VERSION, STORAGE_KEYS } from '@/constants/storage'
import { dayIndexOfKey, type DateKey } from '@/logic/daily'
import { browserStore, type KeyValueStore } from '@/storage/keyValueStore'
import type { GameMode, GameState, GameStatus, GuessRating } from '@/types/game'

// Saved progress for both modes, in separate keys so neither can disturb the other:
//
//   pinpoint:mode     "daily" | "endless"
//   pinpoint:daily    { version, games: { "2026-12-05": SavedDailyGame, ... } }
//   pinpoint:endless  { version, current: SavedGame | null, played: [puzzle ids] }
//
// Daily games are kept per UTC date (a full record for future results, statistics, and
// streaks). Saved games are only progress: the game is rebuilt from its guesses by
// restoreGame (logic/game.ts), so a stale or edited entry can't put the rules out of step.
// Anything invalid, or from another version, reads as absent.

/** One game's saved progress. Attempts, completed, and solved are derived, for later reporting. */
export interface SavedGame {
  puzzleId: number
  guesses: string[]
  ratings: GuessRating[]
  revealedClues: number
  attempts: number
  status: GameStatus
  completed: boolean
  solved: boolean
  /** ISO timestamps. */
  startedAt: string
  completedAt: string | null
}

export interface SavedDailyGame extends SavedGame {
  /** The UTC date this game was the daily puzzle for. */
  date: DateKey
  /** Its daily number ("Daily No. 5"), kept with the result for sharing and records. */
  dailyNumber: number
}

export interface DailyRecord {
  version: typeof GAME_STORAGE_VERSION
  games: Record<DateKey, SavedDailyGame>
}

export interface EndlessRecord {
  version: typeof GAME_STORAGE_VERSION
  /** The Endless game in progress or just finished (restored even when incomplete). */
  current: SavedGame | null
  /** Endless puzzle ids already served, oldest first: the repetition history. */
  played: number[]
}

const STATUSES: readonly GameStatus[] = ['playing', 'won', 'lost']
const RATINGS: readonly GuessRating[] = [...TEMPERATURES, 'correct', null]

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isPositiveInteger = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0
const isTimestamp = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))

/** Saved form of a game state. */
export function toSavedGame(state: GameState, startedAt: string, completedAt: string | null): SavedGame {
  return {
    puzzleId: state.puzzleId,
    guesses: [...state.guesses],
    ratings: [...state.ratings],
    revealedClues: state.revealedClues,
    attempts: state.guesses.length,
    status: state.status,
    completed: state.status !== 'playing',
    solved: state.status === 'won',
    startedAt,
    completedAt,
  }
}

/** Reads a saved game, or null when it's malformed. Derived fields are recomputed. */
export function parseSavedGame(value: unknown): SavedGame | null {
  if (!isObject(value)) return null
  const { puzzleId, guesses, ratings, revealedClues, status, startedAt, completedAt } = value
  if (!isPositiveInteger(puzzleId)) return null
  if (!Array.isArray(guesses) || !guesses.every((g) => typeof g === 'string')) return null
  if (!Array.isArray(ratings) || ratings.length !== guesses.length) return null
  if (!ratings.every((r) => RATINGS.includes(r as GuessRating))) return null
  if (!STATUSES.includes(status as GameStatus)) return null
  if (!isTimestamp(startedAt)) return null
  if (completedAt !== null && completedAt !== undefined && !isTimestamp(completedAt)) return null
  const state: GameState = {
    puzzleId,
    guesses: guesses as string[],
    ratings: ratings as GuessRating[],
    revealedClues: Number.isInteger(revealedClues) ? (revealedClues as number) : 1,
    status: status as GameStatus,
  }
  return toSavedGame(state, startedAt, completedAt ?? null)
}

function parseSavedDailyGame(value: unknown, date: DateKey): SavedDailyGame | null {
  const game = parseSavedGame(value)
  if (!game || !isObject(value) || value.date !== date || !isPositiveInteger(value.dailyNumber)) return null
  return { ...game, date, dailyNumber: value.dailyNumber }
}

function readJson(store: KeyValueStore | null, key: string): unknown {
  try {
    const raw = store?.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJson(store: KeyValueStore | null, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or unavailable: progress lasts until the page closes.
  }
}

const emptyDaily = (): DailyRecord => ({ version: GAME_STORAGE_VERSION, games: {} })
const emptyEndless = (): EndlessRecord => ({ version: GAME_STORAGE_VERSION, current: null, played: [] })

/** Every saved daily game by UTC date; invalid entries are skipped. */
export function loadDailyRecord(store: KeyValueStore | null = browserStore()): DailyRecord {
  const data = readJson(store, STORAGE_KEYS.daily)
  if (!isObject(data) || data.version !== GAME_STORAGE_VERSION || !isObject(data.games)) return emptyDaily()
  const games: Record<DateKey, SavedDailyGame> = {}
  for (const [date, value] of Object.entries(data.games)) {
    if (dayIndexOfKey(date) === null) continue
    const game = parseSavedDailyGame(value, date)
    if (game) games[date] = game
  }
  return { version: GAME_STORAGE_VERSION, games }
}

/** Saves one daily game under its date, keeping every other date. */
export function saveDailyGame(game: SavedDailyGame, store: KeyValueStore | null = browserStore()): void {
  const record = loadDailyRecord(store)
  record.games[game.date] = game
  writeJson(store, STORAGE_KEYS.daily, record)
}

/** The saved Endless state; invalid parts read as absent. Clears the retired recent-answers key. */
export function loadEndlessRecord(store: KeyValueStore | null = browserStore()): EndlessRecord {
  try {
    store?.removeItem(STORAGE_KEYS.legacyRecentAnswers)
  } catch {
    // Nothing to clean up without storage.
  }
  const data = readJson(store, STORAGE_KEYS.endless)
  if (!isObject(data) || data.version !== GAME_STORAGE_VERSION) return emptyEndless()
  const played = Array.isArray(data.played) ? [...new Set(data.played.filter(isPositiveInteger))] : []
  return { version: GAME_STORAGE_VERSION, current: parseSavedGame(data.current), played }
}

export function saveEndlessRecord(record: Omit<EndlessRecord, 'version'>, store: KeyValueStore | null = browserStore()): void {
  writeJson(store, STORAGE_KEYS.endless, { version: GAME_STORAGE_VERSION, current: record.current, played: record.played })
}

/** The player's last mode; Daily for new players and for anything unrecognized. */
export function loadGameMode(store: KeyValueStore | null = browserStore()): GameMode {
  try {
    const value = store?.getItem(STORAGE_KEYS.mode)
    return value === 'daily' || value === 'endless' ? value : DEFAULT_GAME_MODE
  } catch {
    return DEFAULT_GAME_MODE
  }
}

export function saveGameMode(mode: GameMode, store: KeyValueStore | null = browserStore()): void {
  try {
    store?.setItem(STORAGE_KEYS.mode, mode)
  } catch {
    // Unavailable storage: the mode lasts until the page closes.
  }
}
