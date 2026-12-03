<script setup lang="ts">
import ClueCard from './ClueCard.vue'
import type { ClueTuple } from '@/types/game'

defineProps<{
  clues: ClueTuple
  revealedCount: number
}>()
</script>

<template>
  <section aria-labelledby="clues-heading">
    <h2 id="clues-heading" class="sr-only">Clues</h2>
    <ol class="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <ClueCard
        v-for="(clue, index) in clues"
        :key="index"
        :number="index + 1"
        :text="clue"
        :revealed="index < revealedCount"
      />
    </ol>
  </section>
</template>
