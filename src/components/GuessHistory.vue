<script setup lang="ts">
import GuessChip from '@/components/GuessChip.vue'
import type { GameStatus } from '@/types/game'

const props = defineProps<{
  guesses: readonly string[]
  status: GameStatus
}>()

function isWinning(index: number): boolean {
  return props.status === 'won' && index === props.guesses.length - 1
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
        :tone="isWinning(index) ? 'correct' : 'neutral'"
        :sr-note="isWinning(index) ? '(correct)' : '(incorrect)'"
      />
    </ol>
  </section>
</template>
