<script setup lang="ts">
import GuessChip, { type ChipTone } from '@/components/GuessChip.vue'
import { chipTemperature } from '@/constants/relatedness'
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
  return rating === null || rating === 'correct' ? 'neutral' : chipTemperature(rating)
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
        :text="guess"
        :tone="toneOf(index)"
        :label="toneOf(index) === 'correct' || toneOf(index) === 'neutral' ? undefined : toneOf(index)"
        :sr-note="isWinning(index) ? '(correct)' : toneOf(index) === 'neutral' ? '(incorrect)' : undefined"
      />
    </ol>
  </section>
</template>
