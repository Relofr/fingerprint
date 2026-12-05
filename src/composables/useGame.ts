import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { track } from '@/analytics/analytics'
import { copyText } from '@/composables/copyText'
import { PUZZLE_CATEGORY_IDS, type PuzzleCategory } from '@/constants/categories'
import { MIN_GUESS_LETTERS } from '@/constants/game'
import { TEMPERATURE_LABELS } from '@/constants/relatedness'
import { loadDictionary, type Dictionary } from '@/data/dictionary/dictionary'
import { countByCategory, PuzzleLoadError, requirePuzzles } from '@/data/puzzleDatabase'
import { loadRelatedness } from '@/data/relatedness'
import { dailyDateToShow, msUntilNextUtcDay, scheduleDaily, utcDateKey, type DateKey } from '@/logic/daily'
import { createWordValidator } from '@/logic/dictionary'
import { pickEndlessPuzzle } from '@/logic/endless'
import {
  applyRatings,
  buildShareText,
  calculateScore,
  createInitialState,
  formatScore,
  isDuplicateGuess,
  isFinished,
  isSingleWord,
  isTooShort,
  needsWordCheck,
  normalizeGuess,
  relatednessKey,
  remainingGuesses,
  restoreGame,
  submitGuess,
} from '@/logic/game'
import type { RelatednessTable } from '@/logic/relatedness'
import { loadCategories, saveCategories } from '@/storage/categoryStorage'
import {
  loadDailyRecord,
  loadEndlessRecord,
  loadGameMode,
  saveDailyGame,
  saveEndlessRecord,
  saveGameMode,
  toSavedGame,
} from '@/storage/gameStorage'
import type { GameMode, GameState, GuessOutcome, GuessRater, GuessRating, Puzzle, WordValidator } from '@/types/game'

export type FeedbackTone = 'neutral' | 'error' | 'success'

export interface Feedback {
  message: string
  tone: FeedbackTone
}

export type CopyStatus = 'idle' | 'copied' | 'failed'

/** `unavailable`: Daily has no puzzle for today (before launch, or a gap in the puzzle ids). */
export type LoadState = 'loading' | 'ready' | 'error' | 'unavailable'

/** Why Daily has no puzzle today. */
export type UnavailableReason = 'beforeLaunch' | 'missing'

/** The date and number of the daily game on screen. */
export interface DailyInfo {
  date: DateKey
  number: number
}

/** The action offered after a finished game: another Endless puzzle, today's daily, or none. */
export type NextAction = 'next' | 'today' | null

export interface UseGameOptions {
  /** Clock (tests); defaults to the real time. */
  now?: () => Date
  /** Random source for Endless picks (tests). */
  random?: () => number
}

/** " (Warm)" for announcements; empty when the guess has no temperature. */
function describeRating(rating: GuessRating): string {
  return rating === null || rating === 'correct' ? '' : ` (${TEMPERATURE_LABELS[rating]})`
}

function describeOutcome(
  outcome: GuessOutcome,
  guess: string,
  before: GameState,
  game: GameState,
  puzzle: Puzzle,
): Feedback | null {
  switch (outcome) {
    case 'empty':
      return { message: 'Type a guess first.', tone: 'error' }
    case 'notSingleWord':
      return { message: 'Enter a single word', tone: 'error' }
    case 'tooShort':
      return { message: `Guesses need at least ${MIN_GUESS_LETTERS} letters.`, tone: 'error' }
    case 'duplicate':
      return { message: `Already tried “${guess.trim()}”.`, tone: 'error' }
    case 'invalid':
      return { message: `“${guess.trim()}” isn't in the word list.`, tone: 'error' }
    case 'finished':
      return null
    case 'incorrect': {
      const temperature = describeRating(game.ratings.at(-1) ?? null)
      return {
        message:
          game.revealedClues > before.revealedClues
            ? `Not “${guess.trim()}”${temperature}. Clue ${game.revealedClues} unlocked.`
            : `Not “${guess.trim()}”${temperature}.`,
        tone: 'neutral',
      }
    }
    case 'won':
      return { message: `Correct! The answer is ${puzzle.answer}.`, tone: 'success' }
    case 'lost':
      return { message: `Out of guesses. The answer was ${puzzle.answer}.`, tone: 'neutral' }
  }
}

/** A game ready to play: restored from saved progress, or newly created (and saved). */
interface Session {
  puzzle: Puzzle
  state: GameState
  daily: DailyInfo | null
  startedAt: string
  completedAt: string | null
  restored: boolean
}

/**
 * UI-facing orchestration for both modes. Daily shows the puzzle scheduled for the current
 * UTC date (logic/daily.ts); Endless serves random puzzles without repeats
 * (logic/endless.ts). Each mode's game is saved separately after every change and restored
 * on reload or when switching back, so neither mode disturbs the other. Restoring never
 * resends analytics: events fire only for new games and new guesses. Rules live in `logic/`.
 */
export function useGame(options: UseGameOptions = {}) {
  const now = options.now ?? (() => new Date())
  const random = options.random ?? Math.random

  const mode = ref<GameMode>(loadGameMode())
  /** The current UTC date, rechecked on focus and at midnight UTC. */
  const today = ref<DateKey>(utcDateKey(now()))
  const loadState = ref<LoadState>('loading')
  const loadError = shallowRef<PuzzleLoadError | null>(null)
  const unavailableReason = ref<UnavailableReason | null>(null)
  const puzzle = shallowRef<Puzzle | null>(null)
  const game = shallowRef<GameState | null>(null)
  /** Set for a daily game, null for Endless. */
  const daily = shallowRef<DailyInfo | null>(null)
  const feedback = ref<Feedback | null>(null)
  const copyStatus = ref<CopyStatus>('idle')
  /** True when the text currently typed would be accepted as a guess. */
  const draftValid = ref(false)
  /** Increments whenever a puzzle becomes playable, so the view can focus the input. */
  const puzzleChanges = ref(0)
  /** Categories Endless puzzles come from (saved); null means every category. */
  const categories = shallowRef<PuzzleCategory[] | null>(loadCategories())
  /** Puzzles per category in the games file; null until it has loaded. */
  const categoryCounts = shallowRef<Record<PuzzleCategory, number> | null>(null)

  /** When the game on screen started and finished (saved with it). */
  let startedAt = ''
  let completedAt: string | null = null
  /** Real-word check for the current puzzle (bundled dictionary plus its answers). */
  let isRealWord: WordValidator | null = null
  /** Temperature lookup for the current puzzle; set once its scores file loads. */
  let relatedness: RelatednessTable | null = null
  const rate: GuessRater = (normalized) => relatedness?.rate(normalized) ?? null
  let loadVersion = 0

  const finished = computed(() => (game.value ? isFinished(game.value) : false))
  const guessesLeft = computed(() => (game.value ? remainingGuesses(game.value) : 0))
  const scoreLabel = computed(() => (game.value ? formatScore(calculateScore(game.value)) : ''))
  const shareText = computed(() => {
    if (!game.value || !puzzle.value) return ''
    // Daily results carry the daily number; Endless results the actual puzzle id.
    return buildShareText(
      game.value,
      daily.value ? { mode: 'daily', number: daily.value.number } : { mode: 'endless', number: puzzle.value.id },
    )
  })
  /** A finished game's follow-up: Endless continues; a past day's daily leads to today's; today's daily has none. */
  const nextAction = computed<NextAction>(() => {
    if (!finished.value || loadState.value !== 'ready') return null
    if (daily.value === null) return 'next'
    return daily.value.date === today.value ? null : 'today'
  })

  function puzzleById(puzzles: readonly Puzzle[], id: number): Puzzle | null {
    return puzzles.find((p) => p.id === id) ?? null
  }

  /**
   * Today's daily game, or yesterday's if it's still in progress (dailyDateToShow). A saved
   * game is restored when it matches the date's scheduled puzzle; otherwise a new game is
   * saved for that date.
   */
  function openDaily(puzzles: readonly Puzzle[]): Session | UnavailableReason {
    const record = loadDailyRecord()
    const candidates = [...new Set([dailyDateToShow(record.games, today.value), today.value])]
    for (const date of candidates) {
      const schedule = scheduleDaily(puzzles, date)
      if (!schedule.ok) {
        if (date === today.value) return schedule.reason
        continue
      }
      const info = { date, number: schedule.number }
      const saved = record.games[date]
      const restored = saved ? restoreGame(saved, schedule.puzzle) : null
      if (saved && restored) {
        return { puzzle: schedule.puzzle, state: restored, daily: info, startedAt: saved.startedAt, completedAt: saved.completedAt, restored: true }
      }
      if (date !== today.value) continue // An unusable in-progress game from yesterday: go to today's.
      const state = createInitialState(schedule.puzzle.id)
      const started = now().toISOString()
      saveDailyGame({ ...toSavedGame(state, started, null), date, dailyNumber: schedule.number })
      return { puzzle: schedule.puzzle, state, daily: info, startedAt: started, completedAt: null, restored: false }
    }
    return 'missing'
  }

  /** True when categories are narrowed and the puzzle isn't in any of them. */
  function outsideCategories(candidate: Puzzle | null): boolean {
    const chosen = categories.value
    return chosen !== null && (candidate?.category === undefined || !chosen.includes(candidate.category))
  }

  /**
   * The saved Endless game (even unfinished), or with `advance` (or nothing saved) a new random
   * one. An untouched saved puzzle outside the chosen categories is replaced too.
   */
  function openEndless(puzzles: readonly Puzzle[], advance: boolean): Session {
    const record = loadEndlessRecord()
    if (!advance && record.current) {
      const saved = record.current
      const current = puzzleById(puzzles, saved.puzzleId)
      const restored = current ? restoreGame(saved, current) : null
      const untouched = restored !== null && restored.status === 'playing' && restored.guesses.length === 0
      if (current && restored && !(untouched && outsideCategories(current))) {
        return { puzzle: current, state: restored, daily: null, startedAt: saved.startedAt, completedAt: saved.completedAt, restored: true }
      }
    }
    const todays = scheduleDaily(puzzles, today.value)
    const pick = pickEndlessPuzzle(puzzles, {
      played: record.played,
      dailyId: todays.ok ? todays.puzzle.id : null,
      currentId: record.current?.puzzleId ?? null,
      categories: categories.value,
      random,
    })
    if (!pick) throw new PuzzleLoadError('No puzzles available yet.', 'unavailable')
    const state = createInitialState(pick.puzzle.id)
    const started = now().toISOString()
    saveEndlessRecord({ current: toSavedGame(state, started, null), played: pick.played })
    return { puzzle: pick.puzzle, state, daily: null, startedAt: started, completedAt: null, restored: false }
  }

  /** Shows a mode's game. Results of superseded loads are ignored. */
  async function openMode(target: GameMode, advance = false): Promise<void> {
    const version = ++loadVersion
    loadState.value = 'loading'
    loadError.value = null
    unavailableReason.value = null
    feedback.value = null
    copyStatus.value = 'idle'
    puzzle.value = null
    game.value = null
    daily.value = null
    isRealWord = null
    relatedness = null
    checkDraft('')

    try {
      const [puzzles, dictionary] = await Promise.all([requirePuzzles(), loadDictionary()])
      if (version !== loadVersion) return
      categoryCounts.value ??= countByCategory(puzzles)
      today.value = utcDateKey(now())
      const session = target === 'daily' ? openDaily(puzzles) : openEndless(puzzles, advance)
      if (typeof session === 'string') {
        unavailableReason.value = session
        loadState.value = 'unavailable'
        return
      }
      startedAt = session.startedAt
      completedAt = session.completedAt
      isRealWord = createWordValidator(dictionary.indexes, session.puzzle)
      void loadTemperatures(relatednessKey(session.puzzle.answer), dictionary, version)
      puzzle.value = session.puzzle
      game.value = session.state
      daily.value = session.daily
      loadState.value = 'ready'
      puzzleChanges.value++
      // Only a new game starts a level: restoring (reload, mode switch) sends nothing.
      if (!session.restored) {
        track('level_start', { level_name: `No. ${session.puzzle.id}`, puzzle_id: session.puzzle.id, answer: session.puzzle.answer })
      }
    } catch (error) {
      if (version !== loadVersion) return
      loadError.value =
        error instanceof PuzzleLoadError ? error : new PuzzleLoadError("Couldn't load a puzzle.", 'unavailable')
      loadState.value = 'error'
      track('puzzle_load_error', { reason: loadError.value.code })
    }
  }

  /** Saves the game on screen to its mode's record. */
  function persist(): void {
    const state = game.value
    if (!state || !puzzle.value || loadState.value !== 'ready') return
    if (completedAt === null && state.status !== 'playing') completedAt = now().toISOString()
    const saved = toSavedGame(state, startedAt, completedAt)
    if (daily.value) saveDailyGame({ ...saved, date: daily.value.date, dailyNumber: daily.value.number })
    else saveEndlessRecord({ current: saved, played: loadEndlessRecord().played })
  }

  /**
   * Fetches the puzzle's relatedness scores in the background; play starts without
   * waiting. Guesses made (or restored) before they arrive are rated once they do.
   */
  async function loadTemperatures(answerKey: string, dictionary: Dictionary, version: number): Promise<void> {
    const table = await loadRelatedness(answerKey, dictionary)
    if (version !== loadVersion || !table) return
    relatedness = table
    if (!game.value) return
    const rated = applyRatings(game.value, rate)
    if (rated === game.value) return
    game.value = rated
    persist()
  }

  /** Submits a guess. Resolves to null if ignored (no puzzle loaded). */
  async function guess(raw: string): Promise<GuessOutcome | null> {
    const currentPuzzle = puzzle.value
    const before = game.value
    const validator = isRealWord
    if (!currentPuzzle || !before || !validator) return null

    const realWord = needsWordCheck(before, currentPuzzle, raw) ? validator(raw) : true
    const result = submitGuess(before, currentPuzzle, raw, () => realWord, rate)
    if (result.state !== before) {
      game.value = result.state
      persist()
    }
    feedback.value = describeOutcome(result.outcome, raw, before, result.state, currentPuzzle)
    trackGuess(currentPuzzle, result.state, result.outcome, raw)
    return result.outcome
  }

  /**
   * Accepted guesses, rejected ones (with the reason), and the end of a game. Called only
   * for a guess just submitted, so a game's level_end is sent exactly once, when it ends.
   */
  function trackGuess(current: Puzzle, state: GameState, outcome: GuessOutcome, raw: string): void {
    const word = normalizeGuess(raw)
    if (outcome === 'finished') return
    if (outcome !== 'incorrect' && outcome !== 'won' && outcome !== 'lost') {
      track('guess_rejected', { puzzle_id: current.id, reason: outcome, word })
      return
    }
    const rating = state.ratings.at(-1) ?? null
    track('guess', {
      puzzle_id: current.id,
      answer: current.answer,
      word,
      guess_number: state.guesses.length,
      result: outcome === 'won' ? 'correct' : 'incorrect',
      temperature: rating ?? 'none',
    })
    if (outcome === 'won' || outcome === 'lost') {
      track('level_end', {
        level_name: `No. ${current.id}`,
        puzzle_id: current.id,
        answer: current.answer,
        success: outcome === 'won',
        guesses: state.guesses.length,
        score: formatScore(calculateScore(state)),
      })
    }
  }

  /** Re-checks the typed text (instant: the dictionary is local). */
  function checkDraft(raw: string): void {
    const state = game.value
    const validator = isRealWord
    draftValid.value =
      !!state &&
      !!validator &&
      state.status === 'playing' &&
      isSingleWord(raw) &&
      !isTooShort(raw) &&
      !isDuplicateGuess(state, raw) &&
      validator(raw)
  }

  async function copyResult(): Promise<void> {
    copyStatus.value = 'idle'
    copyStatus.value = (await copyText(shareText.value)) ? 'copied' : 'failed'
    track('share', {
      method: 'clipboard',
      content_type: 'result',
      item_id: String(puzzle.value?.id ?? ''),
      success: copyStatus.value === 'copied',
    })
  }

  /** The action after a finished game: a new Endless puzzle, or today's daily after a past day's. */
  function nextPuzzle(): Promise<void> {
    const action = nextAction.value
    if (action === null) return Promise.resolve() // Today's completed daily can't be replayed.
    track('next_puzzle', { from_puzzle_id: puzzle.value?.id ?? 0, from_status: game.value?.status ?? loadState.value })
    return action === 'next' ? openMode('endless', true) : openMode('daily')
  }

  /** "Try again" after a load error. */
  function retry(): Promise<void> {
    return openMode(mode.value)
  }

  /** Switches mode; each mode's game is restored exactly as it was left. */
  function setMode(target: GameMode): void {
    if (target === mode.value) return
    mode.value = target
    saveGameMode(target)
    void openMode(target)
  }

  /**
   * Picks up a new UTC day. An untouched daily puzzle is swapped for the new one at once;
   * one with guesses is finished first (its result keeps its own date and number, and
   * offers today's puzzle afterwards). Endless only uses the date for its next pick.
   */
  function checkForNewDay(): void {
    const date = utcDateKey(now())
    if (date === today.value) return
    today.value = date
    if (mode.value !== 'daily') return
    if (loadState.value === 'unavailable' || loadState.value === 'error') {
      void openMode('daily')
      return
    }
    const state = game.value
    if (loadState.value === 'ready' && state && state.status === 'playing' && state.guesses.length === 0) {
      void openMode('daily')
    }
  }

  /**
   * Saves the category choice for Endless; it applies from the next Endless puzzle. An
   * Endless puzzle outside the new choice is swapped straight away if no guess has been made
   * on it yet (nothing is lost). Daily is the same for everyone and ignores categories.
   */
  function setCategories(selection: readonly PuzzleCategory[]): void {
    const next = saveCategories(selection)
    const before = categories.value
    if (JSON.stringify(next) === JSON.stringify(before)) return
    categories.value = next
    track('categories_change', {
      categories: next === null ? 'all' : next.join(','),
      category_count: next?.length ?? PUZZLE_CATEGORY_IDS.length,
    })
    if (daily.value !== null || loadState.value !== 'ready') return
    const state = game.value
    const untouched = state !== null && state.status === 'playing' && state.guesses.length === 0
    if (untouched && outsideCategories(puzzle.value)) void openMode('endless', true)
  }

  // Day changes: a timer at the next UTC midnight, plus a check whenever the app regains
  // focus (timers are throttled or paused in background tabs and sleeping devices).
  let dayTimer: ReturnType<typeof setTimeout> | undefined
  function scheduleDayCheck(): void {
    clearTimeout(dayTimer)
    dayTimer = setTimeout(() => {
      checkForNewDay()
      scheduleDayCheck()
    }, msUntilNextUtcDay(now()) + 1000)
  }
  const onVisible = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') checkForNewDay()
  }
  if (typeof window !== 'undefined') window.addEventListener('focus', onVisible)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  scheduleDayCheck()

  onScopeDispose(() => {
    loadVersion++
    clearTimeout(dayTimer)
    if (typeof window !== 'undefined') window.removeEventListener('focus', onVisible)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
  })

  void openMode(mode.value)

  return {
    mode,
    setMode,
    loadState,
    loadError,
    unavailableReason,
    puzzle,
    game,
    daily,
    finished,
    guessesLeft,
    scoreLabel,
    shareText,
    nextAction,
    feedback,
    copyStatus,
    draftValid,
    puzzleChanges,
    categories,
    categoryCounts,
    setCategories,
    checkDraft,
    guess,
    nextPuzzle,
    retry,
    copyResult,
    checkForNewDay,
  }
}
