<script setup lang="ts">
import { TEMPERATURE_LABELS, type Temperature } from '@/constants/relatedness'

defineProps<{ temperature: Temperature }>()

/**
 * A tint of the temperature colour with text in a theme-tuned shade of it (4.5:1 or more;
 * see main.css). Static class names so Tailwind generates them.
 */
const CHIP: Readonly<Record<Temperature, string>> = {
  cold: 'bg-temp-cold-tint text-temp-cold-ink',
  cool: 'bg-temp-cool-tint text-temp-cool-ink',
  warm: 'bg-temp-warm-tint text-temp-warm-ink',
  hot: 'bg-temp-hot-tint text-temp-hot-ink',
}
</script>

<template>
  <span class="rounded-full px-2.5 py-0.5 text-xs font-semibold" :class="CHIP[temperature]">
    {{ TEMPERATURE_LABELS[temperature] }}
  </span>
</template>
