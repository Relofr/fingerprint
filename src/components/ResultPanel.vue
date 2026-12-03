<script setup lang="ts">
import { useTemplateRef } from 'vue'
import type { CopyStatus } from '@/composables/useDailyGame'
import type { GameStatus } from '@/types/game'

defineProps<{
  status: GameStatus
  answer: string
  scoreLabel: string
  shareText: string
  copyStatus: CopyStatus
  /** Show the testing-only "Next puzzle" button. */
  canSkipToNext: boolean
}>()

const emit = defineEmits<{
  copy: []
  next: []
}>()

const heading = useTemplateRef<HTMLHeadingElement>('heading')

defineExpose({ focus: () => heading.value?.focus() })
</script>

<template>
  <section
    aria-labelledby="result-heading"
    class="flex flex-col items-center gap-4 rounded-xl border border-line bg-well px-4 py-6 text-center motion-safe:animate-reveal"
  >
    <p
      class="text-xs font-medium tracking-[0.14em] uppercase"
      :class="status === 'won' ? 'text-accent' : 'text-danger'"
    >
      {{ status === 'won' ? 'Solved' : 'Out of guesses' }}
    </p>
    <h2
      id="result-heading"
      ref="heading"
      tabindex="-1"
      class="text-3xl font-bold tracking-tight focus-visible:outline-none sm:text-4xl"
    >
      <span class="sr-only">The answer is </span>{{ answer }}
    </h2>
    <p class="flex items-baseline gap-2 text-muted">
      <span class="text-sm">Score</span>
      <span
        class="text-2xl font-bold tabular-nums"
        :class="status === 'won' ? 'text-accent' : 'text-danger'"
      >
        {{ scoreLabel }}
      </span>
    </p>

    <pre
      class="w-full max-w-xs rounded-lg border border-line bg-surface px-3 py-2.5 font-sans text-sm whitespace-pre-wrap select-all"
      aria-label="Result to share"
    >{{ shareText }}</pre>

    <div class="flex w-full max-w-sm flex-col gap-2 sm:flex-row">
      <button
        type="button"
        class="w-full rounded-full px-5 py-3 font-semibold transition motion-reduce:transition-none sm:flex-1"
        :class="
          canSkipToNext
            ? 'bg-button hover:bg-button-hover'
            : 'bg-accent text-accent-ink hover:brightness-110'
        "
        @click="emit('copy')"
      >
        {{ copyStatus === 'copied' ? 'Copied ✓' : 'Copy result' }}
      </button>
      <!-- TESTING AID: see ALLOW_SKIP_TO_NEXT_PUZZLE in constants/daily.ts. -->
      <button
        v-if="canSkipToNext"
        type="button"
        class="w-full rounded-full bg-accent px-5 py-3 font-semibold text-accent-ink transition hover:brightness-110 motion-reduce:transition-none sm:flex-1"
        @click="emit('next')"
      >
        Next puzzle →
      </button>
    </div>
    <!-- Screen-reader announcement only: the button shows "Copied ✓", and failures appear as a toast. -->
    <p role="status" class="sr-only">
      <template v-if="copyStatus === 'copied'">Result copied to clipboard.</template>
      <template v-else-if="copyStatus === 'failed'">
        Couldn't copy. Select the result text to copy it.
      </template>
    </p>
  </section>
</template>
