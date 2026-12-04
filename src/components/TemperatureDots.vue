<script setup lang="ts">
import { computed } from 'vue'
import { TEMPERATURES, type Temperature } from '@/constants/relatedness'

const props = defineProps<{ temperature: Temperature }>()

/** One filled dot for cold up to four for hot. */
const filled = computed(() => TEMPERATURES.indexOf(props.temperature) + 1)

/** Static class names so Tailwind generates them. */
const FILL: Readonly<Record<Temperature, string>> = {
  cold: 'bg-temp-cold',
  cool: 'bg-temp-cool',
  warm: 'bg-temp-warm',
  hot: 'bg-temp-hot',
}
</script>

<template>
  <!-- Decorative: the temperature name is always shown next to the dots. -->
  <span aria-hidden="true" class="inline-flex items-center gap-1">
    <span
      v-for="n in TEMPERATURES.length"
      :key="n"
      class="size-2 rounded-full"
      :class="n <= filled ? FILL[temperature] : 'bg-ink/25'"
    />
  </span>
</template>
