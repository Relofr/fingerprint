<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import ClueList from '@/components/ClueList.vue'
import PinpointIcon from '@/components/PinpointIcon.vue'
import GuessForm from '@/components/GuessForm.vue'
import GuessHistory from '@/components/GuessHistory.vue'
import HowToPlay from '@/components/HowToPlay.vue'
import ResultPanel from '@/components/ResultPanel.vue'
import SettingsDialog, { type Settings } from '@/components/SettingsDialog.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import ToastMessage from '@/components/ToastMessage.vue'
import { track } from '@/analytics/analytics'
import { useGame } from '@/composables/useGame'
import { useTheme } from '@/composables/useTheme'
import { PUZZLE_CATEGORY_IDS } from '@/constants/categories'
import { MAX_GUESSES, TOTAL_CLUES } from '@/constants/game'
import { hasSeenInstructions, markInstructionsSeen } from '@/storage/instructionsStorage'

const {
  mode,
  setMode,
  loadState,
  loadError,
  unavailableReason,
  game,
  puzzle,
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
} = useGame()
const { theme, toggle: toggleTheme } = useTheme()

const form = useTemplateRef<InstanceType<typeof GuessForm>>('form')
const result = useTemplateRef<InstanceType<typeof ResultPanel>>('result')
const howToPlay = useTemplateRef<InstanceType<typeof HowToPlay>>('howToPlay')
const settingsDialog = useTemplateRef<InstanceType<typeof SettingsDialog>>('settingsDialog')

/** Third-party notices shipped in public/licenses/ (copied into every build). */
const creditsUrl = `${import.meta.env.BASE_URL}licenses/`

/** Endless with narrowed categories: the settings button carries a dot, and its label says why. */
const categoriesNarrowed = computed(() => mode.value === 'endless' && categories.value !== null)
const settingsLabel = computed(() =>
  categoriesNarrowed.value
    ? `Settings (${categories.value?.length} of ${PUZZLE_CATEGORY_IDS.length} categories selected)`
    : 'Settings',
)

/** Top-left chip: the mode and the puzzle number (daily number, or the Endless puzzle's id). */
const chip = computed(() => {
  const name = mode.value === 'daily' ? 'Daily' : 'Endless'
  const number = mode.value === 'daily' ? (daily.value?.number ?? null) : (puzzle.value?.id ?? null)
  return { name, number }
})

/** The results panel's follow-up button: none for today's daily (it can't be replayed). */
const nextLabel = computed(() =>
  nextAction.value === 'next' ? 'Next Puzzle' : nextAction.value === 'today' ? "Today's Puzzle" : null,
)

/** An Endless puzzle with guesses stays when categories change; they apply from the next one. */
const keepsCurrentPuzzle = computed(
  () => mode.value === 'endless' && !finished.value && (game.value?.guesses.length ?? 0) > 0,
)

function openSettings(): void {
  settingsDialog.value?.open(mode.value, categories.value)
}

/**
 * Applies the dialog's choices. The mode goes first: switching starts loading, so saving the
 * categories then can't also swap the puzzle being left, and a new Endless puzzle is picked
 * with the new categories.
 */
function applySettings(settings: Settings): void {
  setMode(settings.mode)
  setCategories(settings.categories)
}

function openHowToPlay(trigger: 'first_visit' | 'button' = 'button'): void {
  markInstructionsSeen()
  howToPlay.value?.open()
  track('tutorial_begin', { trigger })
}

/** After closing How to play with nowhere to return focus (it opened by itself): go to the game. */
function onHowToPlayClosed(restoredFocus: boolean): void {
  if (restoredFocus) return
  if (finished.value) result.value?.focus()
  else form.value?.focus()
}

// First visit only: explain the game. Seen once, it only opens from the ? button.
onMounted(() => {
  if (!hasSeenInstructions()) openHowToPlay('first_visit')
})

const guessesUsed = computed(() => game.value?.guesses.length ?? 0)

/** How long an error toast stays on screen. */
const TOAST_DURATION_MS = 2200

const toastMessage = ref<string | null>(null)
const toastKey = ref(0)
let toastTimer: ReturnType<typeof setTimeout> | undefined

function showToast(message: string): void {
  toastMessage.value = message
  toastKey.value++
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toastMessage.value = null), TOAST_DURATION_MS)
}

// Errors appear as toasts; other feedback is announced to screen readers only.
watch(feedback, (next) => {
  if (next?.tone === 'error') showToast(next.message)
})
watch(copyStatus, (status) => {
  if (status === 'failed') showToast("Couldn't copy. Select the result text to copy it.")
})

onBeforeUnmount(() => clearTimeout(toastTimer))

async function onGuess(value: string): Promise<void> {
  const outcome = await guess(value)
  if (outcome === null) return
  if (outcome === 'won' || outcome === 'lost') {
    await nextTick()
    result.value?.focus()
    return
  }
  form.value?.settle(outcome === 'incorrect')
}

// A puzzle is ready (page load, Next puzzle, mode switch): focus the guess input.
watch(puzzleChanges, async () => {
  await nextTick()
  form.value?.focus()
})
</script>

<template>
  <div class="px-3 py-4 sm:flex sm:min-h-dvh sm:items-center sm:px-6 sm:py-10">
    <main
      class="relative mx-auto flex w-full max-w-2xl flex-col rounded-2xl border border-line bg-surface"
    >
      <!-- Same height as the buttons on the right, so the chip lines up with them. -->
      <div class="absolute top-2 left-2 flex h-9 items-center px-1 sm:top-3 sm:left-3">
        <p
          class="flex items-center gap-1.5 rounded-full bg-ink/[6%] px-2 py-0.5 text-[0.6875rem] text-muted tabular-nums"
        >
          <span aria-hidden="true">{{ chip.name }}</span>
          <template v-if="chip.number !== null">
            <span aria-hidden="true">·</span>
            <span aria-hidden="true">No. {{ chip.number }}</span>
          </template>
          <span class="sr-only">
            {{ chip.name }} puzzle{{ chip.number !== null ? ` number ${chip.number}` : '' }}
          </span>
        </p>
      </div>

      <div class="absolute top-2 right-2 flex items-center gap-1 sm:top-3 sm:right-3">
        <button
          type="button"
          aria-label="How to Play"
          title="How to Play"
          aria-haspopup="dialog"
          class="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-button hover:text-ink motion-reduce:transition-none"
          @click="openHowToPlay()"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-5"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01" />
          </svg>
        </button>
        <!-- Settings: game mode and (for Endless) categories. -->
        <button
          type="button"
          :aria-label="settingsLabel"
          title="Settings"
          aria-haspopup="dialog"
          class="relative grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-button hover:text-ink motion-reduce:transition-none"
          @click="openSettings"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-5"
          >
            <path
              d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
            />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <!-- Marks narrowed Endless categories (the label says how many are selected). -->
          <span
            v-if="categoriesNarrowed"
            aria-hidden="true"
            class="absolute top-1.5 right-1.5 size-2 rounded-full bg-clue ring-2 ring-surface"
          />
        </button>
        <ThemeToggle :theme="theme" @toggle="toggleTheme" />
      </div>

      <div class="flex flex-col gap-5 px-3 py-5 min-[360px]:px-4 sm:px-6 sm:py-6">
        <!-- Extra top space on mobile so the title clears the mode chip above it. -->
        <header class="flex flex-col items-center pt-7 text-center sm:pt-3">
          <h1 class="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
            <PinpointIcon class="size-9 text-ink/85" />
            <span class="font-display">pinpoint</span>
          </h1>
        </header>

        <!-- Generating a puzzle: placeholder cards in the same layout as the clue grid. -->
        <section v-if="loadState === 'loading'" aria-labelledby="loading-heading" class="flex flex-col gap-4">
          <h2 id="loading-heading" role="status" class="text-center text-sm text-muted">
            Picking a word…
          </h2>
          <ol class="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-hidden="true">
            <li
              v-for="n in TOTAL_CLUES"
              :key="n"
              class="min-h-12 rounded-lg bg-well motion-safe:animate-pulse"
            />
          </ol>
        </section>

        <!-- Couldn't load the puzzle database (e.g. offline before it was cached). -->
        <section
          v-else-if="loadState === 'error'"
          role="alert"
          class="flex flex-col items-center gap-4 rounded-xl border border-line bg-well px-4 py-8 text-center"
        >
          <p class="font-semibold">Couldn't load a puzzle</p>
          <p class="max-w-sm text-sm text-muted">{{ loadError?.message }}</p>
          <button
            type="button"
            class="rounded-full bg-accent px-6 py-3 font-semibold text-accent-ink transition hover:brightness-110 motion-reduce:transition-none"
            @click="retry"
          >
            Try Again
          </button>
        </section>

        <!-- Daily has no puzzle for today: before launch, or a gap in the puzzle ids. -->
        <section
          v-else-if="loadState === 'unavailable'"
          class="flex flex-col items-center gap-4 rounded-xl border border-line bg-well px-4 py-8 text-center"
        >
          <p class="font-semibold">
            {{ unavailableReason === 'beforeLaunch' ? 'The first daily puzzle is almost here' : "Today's puzzle isn't ready" }}
          </p>
          <p class="max-w-sm text-sm text-muted">Play Endless in the meantime</p>
          <button
            type="button"
            class="rounded-full bg-accent px-6 py-3 font-semibold text-accent-ink transition hover:brightness-110 motion-reduce:transition-none"
            @click="setMode('endless')"
          >
            Play Endless
          </button>
        </section>

        <template v-else-if="puzzle && game">
          <template v-if="!finished">
            <ClueList :clues="puzzle.clues" :revealed-count="game.revealedClues" />

            <!-- One dot per guess: green when used, light grey while still available. -->
            <p class="flex h-5 items-center justify-center gap-1.5">
              <span class="sr-only">{{ guessesUsed }} of {{ MAX_GUESSES }} guesses used</span>
              <span
                v-for="n in MAX_GUESSES"
                :key="n"
                aria-hidden="true"
                class="size-2.5 rounded-full transition-colors motion-reduce:transition-none"
                :class="n <= guessesUsed ? 'bg-clue' : 'bg-ink/20'"
              />
            </p>

            <GuessHistory v-if="guessesUsed > 0" :guesses="game.guesses" :ratings="game.ratings" :status="game.status" />

            <section aria-label="Make a guess" class="flex flex-col gap-2">
              <GuessForm
                ref="form"
                :disabled="finished"
                :guesses-left="guessesLeft"
                :ready="draftValid"
                @draft="checkDraft"
                @submit="onGuess"
                @reject="onGuess"
              />
            </section>
          </template>

          <ResultPanel
            v-else
            ref="result"
            :status="game.status"
            :answer="puzzle.answer"
            :score-label="scoreLabel"
            :share-text="shareText"
            :copy-status="copyStatus"
            :next-label="nextLabel"
            @copy="copyResult"
            @next="nextPuzzle"
          />
        </template>
      </div>

      <ToastMessage :message="toastMessage" :toast-key="toastKey" />

      <!-- Screen-reader announcements; absolutely positioned, so it takes no layout space. -->
      <p role="status" aria-live="polite" class="sr-only">
        {{ feedback?.message ?? '' }}
        <template v-if="feedback && !finished">
          {{ guessesLeft }} {{ guessesLeft === 1 ? 'guess' : 'guesses' }} left.
        </template>
      </p>
    </main>

    <HowToPlay ref="howToPlay" @close="onHowToPlayClosed" />
    <SettingsDialog
      ref="settingsDialog"
      :counts="categoryCounts"
      :keeps-current="keepsCurrentPuzzle"
      @apply="applySettings"
    />
  </div>
</template>
