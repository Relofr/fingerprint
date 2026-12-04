<script setup lang="ts">
import { ref, watch } from 'vue'
import { clueTitleCase } from '@/logic/puzzleRules'

const props = defineProps<{
  number: number
  text: string
  revealed: boolean
}>()

/**
 * True while the dark "locked" cover is dropping away after this clue unlocks.
 * Only set on a locked → revealed change, so clues already revealed when the
 * page loads don't animate.
 */
const dropping = ref(false)

watch(
  () => props.revealed,
  (revealed, wasRevealed) => {
    if (revealed && !wasRevealed) dropping.value = true
  },
)
</script>

<template>
  <li
    class="relative flex min-h-12 items-center justify-center overflow-hidden rounded-lg px-4 py-3 text-center"
    :class="revealed ? 'bg-clue font-medium text-clue-ink' : 'bg-well'"
  >
    <span v-if="revealed" class="leading-snug text-balance">
      <span class="sr-only">Clue {{ number }}: </span>{{ clueTitleCase(text) }}
    </span>
    <template v-else>
      <span class="sr-only">Clue {{ number }}: locked</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="size-4 text-muted"
      >
        <rect width="16" height="11" x="4" y="11" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
    </template>

    <!--
      The locked cover, falling top-to-bottom out of the card to uncover the clue.
      Hidden outright with reduced motion (where the animation, and so
      animationend, never runs).
    -->
    <span
      v-if="dropping"
      aria-hidden="true"
      class="absolute inset-0 grid place-items-center bg-well text-muted motion-safe:animate-drop motion-reduce:hidden"
      @animationend="dropping = false"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="size-4"
      >
        <rect width="16" height="11" x="4" y="11" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
    </span>
  </li>
</template>
