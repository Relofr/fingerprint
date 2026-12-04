<script setup lang="ts">
import { computed } from 'vue'
import TemperatureChip from '@/components/TemperatureChip.vue'
import TemperatureDots from '@/components/TemperatureDots.vue'
import { rankGuesses } from '@/logic/game'
import { titleCase } from '@/logic/puzzleRules'
import type { GameStatus, GuessRating } from '@/types/game'

const props = defineProps<{
  guesses: readonly string[]
  /** Aligned with `guesses`; missing or null entries show no temperature. */
  ratings: readonly GuessRating[]
  status: GameStatus
}>()

/** Hottest first (rankGuesses); the winning guess on top. */
const rows = computed(() => rankGuesses({ guesses: [...props.guesses], ratings: [...props.ratings], status: props.status }))
</script>

<template>
  <section aria-labelledby="history-heading">
    <h2 id="history-heading" class="sr-only">Previous guesses, hottest first</h2>
    <ol class="flex flex-col gap-2">
      <li
        v-for="row in rows"
        :key="row.guess"
        class="flex items-center justify-between gap-3 rounded-lg px-4 py-2.5 motion-safe:animate-reveal"
        :class="row.winning ? 'bg-correct/[12.5%] text-correct-ink' : 'bg-well'"
      >
        <span class="min-w-0 truncate font-medium">{{ titleCase(row.guess) }}</span>

        <span v-if="row.winning" class="flex shrink-0 items-center gap-1.5 text-sm font-medium">
          Correct
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-4"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </span>
        <span v-else-if="row.rating !== null && row.rating !== 'correct'" class="flex shrink-0 items-center gap-3">
          <TemperatureChip :temperature="row.rating" />
          <TemperatureDots :temperature="row.rating" />
        </span>
        <span v-else class="sr-only">(no temperature)</span>
      </li>
    </ol>
  </section>
</template>
