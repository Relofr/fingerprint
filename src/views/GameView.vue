<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import ClueList from '@/components/ClueList.vue'
import FingerprintIcon from '@/components/FingerprintIcon.vue'
import GuessForm from '@/components/GuessForm.vue'
import GuessHistory from '@/components/GuessHistory.vue'
import ResultPanel from '@/components/ResultPanel.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import ToastMessage from '@/components/ToastMessage.vue'
import { useDailyGame } from '@/composables/useDailyGame'
import { useTheme } from '@/composables/useTheme'
import { MAX_GUESSES } from '@/constants/game'

const {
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
} = useDailyGame()
const { theme, toggle: toggleTheme } = useTheme()

const form = useTemplateRef<InstanceType<typeof GuessForm>>('form')
const result = useTemplateRef<InstanceType<typeof ResultPanel>>('result')

const guessesUsed = computed(() => game.value.guesses.length)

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

// Errors appear as toasts; other feedback stays as text under the input.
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

// A different day's puzzle loaded (midnight, or Next puzzle): focus the guess input.
watch(dayChanges, async () => {
  await nextTick()
  form.value?.focus()
})

onMounted(() => {
  if (finished.value) result.value?.focus()
  else form.value?.focus()
})
</script>

<template>
  <div class="px-3 py-4 sm:flex sm:min-h-dvh sm:items-center sm:px-6 sm:py-10">
    <main
      class="relative mx-auto flex w-full max-w-2xl flex-col rounded-2xl border border-line bg-surface"
    >
      <div class="absolute top-2 right-2 flex items-center gap-1 sm:top-3 sm:right-3">
        <p class="text-sm text-muted tabular-nums">
          <span class="sr-only">Puzzle</span> No. {{ puzzleNumber }}
        </p>
        <ThemeToggle :theme="theme" @toggle="toggleTheme" />
      </div>

      <div class="flex flex-col gap-5 px-3 py-5 min-[360px]:px-4 sm:px-6 sm:py-6">
        <header class="flex flex-col items-center gap-1.5 pt-3 text-center">
          <h1 class="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
            <FingerprintIcon class="size-9 text-muted" />
            <span class="font-display">fingerprint</span>
          </h1>
          <p v-if="!finished" class="text-sm text-muted tabular-nums">
            {{ guessesUsed }} of {{ MAX_GUESSES }} guesses used
          </p>
        </header>

        <template v-if="!finished">
          <ClueList
            :clues="puzzle.clues"
            :revealed-count="game.revealedClues"
          />

          <GuessHistory
            v-if="guessesUsed > 0"
            :guesses="game.guesses"
            :status="game.status"
          />

          <section aria-label="Make a guess" class="flex flex-col gap-2">
            <GuessForm
              ref="form"
              :disabled="finished"
              :guesses-left="guessesLeft"
              :busy="checking"
              :ready="draftValid"
              @draft="checkDraft"
              @submit="onGuess"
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
          :can-skip-to-next="canSkipToNext"
          @copy="copyResult"
          @next="nextPuzzle"
        />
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
  </div>
</template>
