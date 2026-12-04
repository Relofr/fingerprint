import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { track } from '@/analytics/analytics'
import { copyText } from '@/composables/copyText'
import { MIN_GUESS_LETTERS } from '@/constants/game'
import { TEMPERATURE_LABELS } from '@/constants/relatedness'
import { loadDictionary, type Dictionary } from '@/data/dictionary/dictionary'
import { fetchPuzzle, PuzzleLoadError } from '@/data/puzzleDatabase'
import { loadRelatedness } from '@/data/relatedness'
import { createWordValidator } from '@/logic/dictionary'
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
  submitGuess,
} from '@/logic/game'
import { loadRecentAnswers, rememberAnswer } from '@/storage/recentAnswers'
import type { RelatednessTable } from '@/logic/relatedness'
import type { GameState, GuessOutcome, GuessRater, GuessRating, Puzzle, WordValidator } from '@/types/game'

export type FeedbackTone = 'neutral' | 'error' | 'success'

export interface Feedback {
  message: string
  tone: FeedbackTone
}

export type CopyStatus = 'idle' | 'copied' | 'failed'

export type LoadState = 'loading' | 'ready' | 'error'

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

/**
 * UI-facing orchestration. Each page load (and each "Next puzzle") picks a random
 * puzzle from the bundled database, avoiding recent answers. Guesses are checked
 * against the bundled dictionary; nothing is fetched from external services.
 * Rules live in `logic/`.
 */
export function useGame() {
  const loadState = ref<LoadState>('loading')
  const loadError = shallowRef<PuzzleLoadError | null>(null)
  const puzzle = shallowRef<Puzzle | null>(null)
  const game = shallowRef<GameState | null>(null)
  const feedback = ref<Feedback | null>(null)
  const copyStatus = ref<CopyStatus>('idle')
  /** True when the text currently typed would be accepted as a guess. */
  const draftValid = ref(false)
  /** Increments whenever a new puzzle becomes playable, so the view can focus the input. */
  const puzzleChanges = ref(0)

  /** Real-word check for the current puzzle (bundled dictionary plus its answers). */
  let isRealWord: WordValidator | null = null
  /** Temperature lookup for the current puzzle; set once its scores file loads. */
  let relatedness: RelatednessTable | null = null
  const rate: GuessRater = (normalized) => relatedness?.rate(normalized) ?? null
  let loadVersion = 0

  const finished = computed(() => (game.value ? isFinished(game.value) : false))
  const guessesLeft = computed(() => (game.value ? remainingGuesses(game.value) : 0))
  const scoreLabel = computed(() => (game.value ? formatScore(calculateScore(game.value)) : ''))
  const shareText = computed(() => (game.value ? buildShareText(game.value, puzzle.value?.id) : ''))

  /** Loads a new puzzle. Results of superseded loads are ignored. */
  async function loadPuzzle(): Promise<void> {
    const version = ++loadVersion
    loadState.value = 'loading'
    loadError.value = null
    feedback.value = null
    copyStatus.value = 'idle'
    puzzle.value = null
    game.value = null
    isRealWord = null
    relatedness = null
    checkDraft('')

    try {
      const [next, dictionary] = await Promise.all([fetchPuzzle(loadRecentAnswers()), loadDictionary()])
      if (version !== loadVersion) return
      // Remember it now, so even an abandoned puzzle isn't served again soon.
      rememberAnswer(next.answer)
      isRealWord = createWordValidator(dictionary.indexes, next)
      void loadTemperatures(relatednessKey(next.answer), dictionary, version)
      puzzle.value = next
      game.value = createInitialState(next.id)
      loadState.value = 'ready'
      puzzleChanges.value++
      track('level_start', { level_name: `No. ${next.id}`, puzzle_id: next.id, answer: next.answer })
    } catch (error) {
      if (version !== loadVersion) return
      loadError.value =
        error instanceof PuzzleLoadError ? error : new PuzzleLoadError("Couldn't load a puzzle.", 'unavailable')
      loadState.value = 'error'
      track('puzzle_load_error', { reason: loadError.value.code })
    }
  }

  /**
   * Fetches the puzzle's relatedness scores in the background; play starts without
   * waiting. Guesses made before they arrive are rated once they do.
   */
  async function loadTemperatures(answerKey: string, dictionary: Dictionary, version: number): Promise<void> {
    const table = await loadRelatedness(answerKey, dictionary)
    if (version !== loadVersion || !table) return
    relatedness = table
    if (game.value) game.value = applyRatings(game.value, rate)
  }

  /** Submits a guess. Resolves to null if ignored (no puzzle loaded). */
  async function guess(raw: string): Promise<GuessOutcome | null> {
    const currentPuzzle = puzzle.value
    const before = game.value
    const validator = isRealWord
    if (!currentPuzzle || !before || !validator) return null

    const realWord = needsWordCheck(before, currentPuzzle, raw) ? validator(raw) : true
    const result = submitGuess(before, currentPuzzle, raw, () => realWord, rate)
    if (result.state !== before) game.value = result.state
    feedback.value = describeOutcome(result.outcome, raw, before, result.state, currentPuzzle)
    trackGuess(currentPuzzle, result.state, result.outcome, raw)
    return result.outcome
  }

  /** Accepted guesses, rejected ones (with the reason), and the end of a game. */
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

  /** "Next puzzle" after finishing (or "Try again" after a load error). */
  function nextPuzzle(): Promise<void> {
    track('next_puzzle', { from_puzzle_id: puzzle.value?.id ?? 0, from_status: game.value?.status ?? loadState.value })
    return loadPuzzle()
  }

  onScopeDispose(() => {
    loadVersion++
  })

  void loadPuzzle()

  return {
    loadState,
    loadError,
    puzzle,
    game,
    finished,
    guessesLeft,
    scoreLabel,
    shareText,
    feedback,
    copyStatus,
    draftValid,
    puzzleChanges,
    checkDraft,
    guess,
    nextPuzzle,
    copyResult,
  }
}
