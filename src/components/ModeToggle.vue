<script setup lang="ts">
import type { GameMode } from '@/types/game'

defineProps<{
  mode: GameMode
}>()

const emit = defineEmits<{
  change: [mode: GameMode]
}>()

const options: readonly { value: GameMode; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'endless', label: 'Endless' },
]
</script>

<template>
  <!--
    Segmented control built from native radio buttons: one Tab stop, arrow keys switch
    modes, and screen readers announce "Game mode, radio group, Daily, checked, 1 of 2".
    The selected segment is raised (surface fill, shadow) and bolder, not just recolored.
  -->
  <fieldset class="grid grid-cols-2 rounded-full bg-well p-1">
    <legend class="sr-only">Game mode</legend>
    <label
      v-for="option in options"
      :key="option.value"
      class="cursor-pointer rounded-full px-4 py-1.5 text-center text-sm transition-colors select-none motion-reduce:transition-none has-checked:bg-surface has-checked:font-semibold has-checked:text-ink has-checked:shadow-sm dark:has-checked:bg-button has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink"
      :class="option.value === mode ? '' : 'font-medium text-muted hover:text-ink'"
    >
      <input
        type="radio"
        name="game-mode"
        class="sr-only"
        :value="option.value"
        :checked="option.value === mode"
        @change="emit('change', option.value)"
      />
      {{ option.label }}
    </label>
  </fieldset>
</template>
