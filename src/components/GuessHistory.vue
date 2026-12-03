<script setup lang="ts">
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
      <li
        v-for="(guess, index) in guesses"
        :key="index"
        class="flex max-w-full items-center rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 motion-safe:animate-reveal"
        :class="
          isWinning(index)
            ? 'bg-accent/12 text-accent ring-accent/40'
            : 'bg-danger/10 text-danger ring-danger/35'
        "
      >
        <span class="truncate">{{ guess }}</span>
        <span class="sr-only">{{ isWinning(index) ? '(correct)' : '(incorrect)' }}</span>
      </li>
    </ol>
  </section>
</template>
