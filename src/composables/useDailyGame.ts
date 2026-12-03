import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { copyText } from '@/composables/copyText'
import { ALLOW_SKIP_TO_NEXT_PUZZLE, DAILY_EPOCH, DAILY_SHUFFLE_SEED } from '@/constants/daily'
import { MIN_GUESS_LETTERS } from '@/constants/game'
import { loadDictionary } from '@/data/dictionary/loadDictionary'
import { PUZZLES } from '@/data/puzzles'
import { dayIndex, localDateKey, puzzleForDay, shiftDateKey } from '@/logic/daily'
import {
  buildShareText,
  calculateScore,
  createInitialState,
  formatScore,
  isDuplicateGuess,
  isFinished,
  isTooShort,
  needsWordCheck,
  remainingGuesses,
  submitGuess,
} from '@/logic/game'
import { loadDailyProgress, saveDailyProgress } from '@/storage/dailyStorage'
import type { GameState, GuessOutcome, Puzzle } from '@/types/game'

export type FeedbackTone = 'neutral' | 'error' | 'success'

export interface Feedback {
  message: string
  tone: FeedbackTone
}

export type CopyStatus = 'idle' | 'copied' | 'failed'

/** Pause before an online lookup while typing, so each keystroke doesn't hit the API. */
const DRAFT_LOOKUP_DELAY_MS = 350

/** How often a finished game checks whether the date has changed. */
const ROLLOVER_CHECK_MS = 30_000

function puzzleForDate(date: string): Puzzle {
  return puzzleForDay(PUZZLES, dayIndex(date, DAILY_EPOCH), DAILY_SHUFFLE_SEED)
}

/** Today's saved game if it matches today's puzzle, otherwise a fresh one. */
function restoreOrStart(date: string): GameState {
  const puzzle = puzzleForDate(date)
  const saved = loadDailyProgress()
  if (saved && saved.date === date && saved.game.puzzleId === puzzle.id) return saved.game
  return createInitialState(puzzle.id)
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
    case 'tooShort':
      return { message: `Guesses need at least ${MIN_GUESS_LETTERS} letters.`, tone: 'error' }
    case 'duplicate':
      return { message: `Already tried “${guess.trim()}”.`, tone: 'error' }
    case 'invalid':
      return { message: `“${guess.trim()}” isn't in the word list.`, tone: 'error' }
    case 'finished':
      return null
    case 'incorrect':
      return {
        message:
          game.revealedClues > before.revealedClues
            ? `Not “${guess.trim()}”. Clue ${game.revealedClues} unlocked.`
            : `Not “${guess.trim()}”.`,
        tone: 'neutral',
      }
    case 'won':
      return { message: `Correct! The answer is ${puzzle.answer}.`, tone: 'success' }
    case 'lost':
      return { message: `Out of guesses. The answer was ${puzzle.answer}.`, tone: 'neutral' }
  }
}

/**
 * UI-facing orchestration for the daily puzzle. Everyone gets the same puzzle on
 * the same local date; it rolls over at local midnight. Rules live in `logic/`.
 */
export function useDailyGame() {
  /**
   * Days skipped ahead with the testing-only "Next puzzle" button. Kept in memory,
   * so a reload returns to the real date.
   */
  let dayOffset = 0
  /** Today's date, shifted by any days skipped while testing. */
  function currentDate(): string {
    return shiftDateKey(localDateKey(new Date()), dayOffset)
  }

  /** Local date ("YYYY-MM-DD") of the puzzle being shown. */
  const date = ref(currentDate())
  const game = shallowRef<GameState>(restoreOrStart(date.value))
  const feedback = ref<Feedback | null>(null)
  const copyStatus = ref<CopyStatus>('idle')

  const puzzle = computed<Puzzle>(() => puzzleForDate(date.value))
  /** Public puzzle number (day count since launch), e.g. "007". Never the internal id. */
  const puzzleNumber = computed(() => String(dayIndex(date.value, DAILY_EPOCH) + 1).padStart(3, '0'))
  const finished = computed(() => isFinished(game.value))
  const guessesLeft = computed(() => remainingGuesses(game.value))
  const scoreLabel = computed(() => formatScore(calculateScore(game.value)))
  const shareText = computed(() => buildShareText(game.value, puzzleNumber.value))

  function persist(): void {
    saveDailyProgress({ date: date.value, game: game.value })
  }
  persist()

  // Start fetching the word list right away so it's ready by the first guess.
  const dictionary = loadDictionary()
  /** True while a guess is being checked against the dictionary (may hit the network). */
  const checking = ref(false)

  /** Submits a guess. Resolves to null if ignored (a check is running, or the day rolled over). */
  async function guess(raw: string): Promise<GuessOutcome | null> {
    if (checking.value) return null
    const before = game.value

    let isRealWord = true
    if (needsWordCheck(before, puzzle.value, raw)) {
      checking.value = true
      try {
        isRealWord = await (await dictionary).check(raw)
      } finally {
        checking.value = false
      }
      if (game.value !== before) return null
    }

    const result = submitGuess(before, puzzle.value, raw, () => isRealWord)
    if (result.state !== game.value) {
      game.value = result.state
      persist()
    }
    feedback.value = describeOutcome(result.outcome, raw, before, result.state, puzzle.value)
    return result.outcome
  }

  /** True when the text currently typed would be accepted as a guess. */
  const draftValid = ref(false)
  let draftVersion = 0
  let draftTimer: ReturnType<typeof setTimeout> | undefined

  /** Re-checks the typed text. Local words resolve instantly; others after a short pause. */
  function checkDraft(raw: string): void {
    const version = ++draftVersion
    clearTimeout(draftTimer)
    draftValid.value = false
    const state = game.value
    if (state.status !== 'playing' || isTooShort(raw) || isDuplicateGuess(state, raw)) return

    void dictionary.then(({ isKnownLocally, check }) => {
      if (version !== draftVersion) return
      if (isKnownLocally(raw)) {
        draftValid.value = true
        return
      }
      draftTimer = setTimeout(async () => {
        const valid = await check(raw)
        if (version === draftVersion) draftValid.value = valid
      }, DRAFT_LOOKUP_DELAY_MS)
    })
  }

  async function copyResult(): Promise<void> {
    copyStatus.value = 'idle'
    copyStatus.value = (await copyText(shareText.value)) ? 'copied' : 'failed'
  }

  // --- Day changes ------------------------------------------------------------

  /** Increments when a different day's puzzle is loaded, so the view can react (e.g. focus). */
  const dayChanges = ref(0)

  function loadDate(next: string): void {
    date.value = next
    game.value = restoreOrStart(next)
    feedback.value = null
    copyStatus.value = 'idle'
    checkDraft('')
    persist()
    dayChanges.value++
  }

  /**
   * Moves to the new day's puzzle after local midnight. A game still in progress
   * from the previous day is left alone until it's finished.
   */
  function rollOverIfNewDay(): void {
    const today = currentDate()
    if (today !== date.value && isFinished(game.value)) loadDate(today)
  }

  /** TESTING AID (see ALLOW_SKIP_TO_NEXT_PUZZLE): jump to the next day's puzzle. */
  const canSkipToNext = ALLOW_SKIP_TO_NEXT_PUZZLE
  function nextPuzzle(): void {
    if (!canSkipToNext) return
    dayOffset++
    loadDate(currentDate())
  }

  let timer: ReturnType<typeof setInterval> | undefined
  // A finished game periodically checks for midnight; one in progress doesn't need to.
  watch(
    finished,
    (isDone) => {
      clearInterval(timer)
      timer = undefined
      if (isDone) timer = setInterval(rollOverIfNewDay, ROLLOVER_CHECK_MS)
    },
    { immediate: true },
  )

  // Catch a date change after the tab was in the background or the device slept.
  function onVisible(): void {
    if (document.visibilityState === 'visible') rollOverIfNewDay()
  }
  document.addEventListener('visibilitychange', onVisible)

  onScopeDispose(() => {
    clearTimeout(draftTimer)
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisible)
  })

  return {
    game,
    puzzle,
    puzzleNumber,
    finished,
    guessesLeft,
    scoreLabel,
    shareText,
    feedback,
    copyStatus,
    checking,
    draftValid,
    dayChanges,
    canSkipToNext,
    checkDraft,
    guess,
    nextPuzzle,
    copyResult,
  }
}
