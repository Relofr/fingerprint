<script setup lang="ts">
import GuessChip, { type ChipTone } from '@/components/GuessChip.vue'
import { TEMPERATURE_LABELS } from '@/constants/relatedness'
import { titleCase } from '@/logic/puzzleRules'
import type { GameStatus, GuessRating } from '@/types/game'

const props = defineProps<{
  guesses: readonly string[]
  /** Aligned with `guesses`; missing or null entries show no temperature. */
  ratings: readonly GuessRating[]
  status: GameStatus
}>()

function isWinning(index: number): boolean {
  return props.status === 'won' && index === props.guesses.length - 1
}

function toneOf(index: number): ChipTone {
  if (isWinning(index)) return 'correct'
  const rating = props.ratings[index] ?? null
  return rating === null || rating === 'correct' ? 'neutral' : rating
}

/** "Hot" for a rated incorrect guess; nothing for the winning or an unrated guess. */
function labelOf(index: number): string | undefined {
  const tone = toneOf(index)
  return tone === 'correct' || tone === 'neutral' ? undefined : TEMPERATURE_LABELS[tone]
}
</script>

<template>
  <section aria-labelledby="history-heading">
    <h2 id="history-heading" class="sr-only">Previous guesses</h2>
    <ol class="flex flex-wrap gap-2">
      <GuessChip
        v-for="(guess, index) in guesses"
        :key="index"
        as="li"
        class="motion-safe:animate-reveal"
        :text="titleCase(guess)"
        :tone="toneOf(index)"
        :label="labelOf(index)"
        :sr-note="isWinning(index) ? '(correct)' : '(incorrect)'"
      />
    </ol>
  </section>
</template>
