<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import ClueList from '@/components/ClueList.vue'
import PinpointIcon from '@/components/PinpointIcon.vue'
import GuessForm from '@/components/GuessForm.vue'
import GuessHistory from '@/components/GuessHistory.vue'
import HowToPlay from '@/components/HowToPlay.vue'
import ResultPanel from '@/components/ResultPanel.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import ToastMessage from '@/components/ToastMessage.vue'
import { useGame } from '@/composables/useGame'
import { useTheme } from '@/composables/useTheme'
import { MAX_GUESSES, TOTAL_CLUES } from '@/constants/game'
import { hasSeenInstructions, markInstructionsSeen } from '@/storage/instructionsStorage'

const {
  loadState,
  loadError,
  game,
  puzzle,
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
} = useGame()
const { theme, toggle: toggleTheme } = useTheme()

const form = useTemplateRef<InstanceType<typeof GuessForm>>('form')
const result = useTemplateRef<InstanceType<typeof ResultPanel>>('result')
const howToPlay = useTemplateRef<InstanceType<typeof HowToPlay>>('howToPlay')

/** Third-party notices shipped in public/licenses/ (copied into every build). */
const creditsUrl = `${import.meta.env.BASE_URL}licenses/`

function openHowToPlay(): void {
  markInstructionsSeen()
  howToPlay.value?.open()
}

/** After closing How to play with nowhere to return focus (it opened by itself): go to the game. */
function onHowToPlayClosed(restoredFocus: boolean): void {
  if (restoredFocus) return
  if (finished.value) result.value?.focus()
  else form.value?.focus()
}

// First visit only: explain the game. Seen once, it only opens from the ? button.
onMounted(() => {
  if (!hasSeenInstructions()) openHowToPlay()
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

// A new puzzle is ready (page load or Next puzzle): focus the guess input.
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
      <div class="absolute top-2 left-2 flex items-center gap-1 sm:top-3 sm:left-3">
        <button
          type="button"
          aria-label="How to play"
          title="How to play"
          aria-haspopup="dialog"
          class="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-button hover:text-ink motion-reduce:transition-none"
          @click="openHowToPlay"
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
        <span v-if="puzzle" class="text-xs leading-none text-muted tabular-nums">
          <span aria-hidden="true">No. {{ puzzle.id }}</span>
          <span class="sr-only">Puzzle {{ puzzle.id }}</span>
        </span>
      </div>

      <div class="absolute top-2 right-2 sm:top-3 sm:right-3">
        <ThemeToggle :theme="theme" @toggle="toggleTheme" />
      </div>

      <div class="flex flex-col gap-5 px-3 py-5 min-[360px]:px-4 sm:px-6 sm:py-6">
        <header class="flex flex-col items-center gap-1.5 pt-3 text-center">
          <h1 class="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
            <PinpointIcon class="size-9 text-ink/85" />
            <span class="font-display">pinpoint</span>
          </h1>
          <p v-if="loadState === 'ready' && !finished" class="text-sm text-muted tabular-nums">
            {{ guessesUsed }} of {{ MAX_GUESSES }} guesses
          </p>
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
            @click="nextPuzzle"
          >
            Try again
          </button>
        </section>

        <template v-else-if="puzzle && game">
          <template v-if="!finished">
            <ClueList :clues="puzzle.clues" :revealed-count="game.revealedClues" />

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
  </div>
</template>
