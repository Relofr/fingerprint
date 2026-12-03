<script setup lang="ts">
import type { ChipTemperature } from '@/constants/relatedness'

/** A chip's colour: a temperature, the winning guess, or neutral (no rating). */
export type ChipTone = ChipTemperature | 'correct' | 'neutral'

withDefaults(
  defineProps<{
    text: string
    tone: ChipTone
    /** Shown after the text in lowercase parentheses, e.g. "dog (warm)". */
    label?: string
    /** Screen-reader-only note appended to the chip, e.g. "(correct)". */
    srNote?: string
    as?: 'li' | 'span'
  }>(),
  { as: 'span' },
)

/**
 * Static class names so Tailwind generates them. Text uses the theme-tuned -ink
 * shade; the background is the tone at 12.5% and the border (ring) at 25%.
 */
const TONE_CLASSES: Readonly<Record<ChipTone, string>> = {
  cold: 'bg-cold/[12.5%] text-cold-ink ring-cold/25',
  cool: 'bg-cool/[12.5%] text-cool-ink ring-cool/25',
  warm: 'bg-warm/[12.5%] text-warm-ink ring-warm/25',
  hot: 'bg-hot/[12.5%] text-hot-ink ring-hot/25',
  correct: 'bg-correct/[12.5%] text-correct-ink ring-correct/25',
  neutral: 'bg-well text-muted ring-line',
}
</script>

<template>
  <component
    :is="as"
    class="inline-flex max-w-full items-center rounded-full px-3.5 py-1.5 text-sm ring-1"
    :class="TONE_CLASSES[tone]"
  >
    <!-- One inline run, so the space before "(warm)" is real text (read aloud, copied). -->
    <span class="truncate"
      ><span class="font-medium">{{ text }}</span
      ><template v-if="label">{{ ' ' }}<span class="font-normal">({{ label }})</span></template></span
    >
    <span v-if="srNote" class="sr-only">{{ srNote }}</span>
  </component>
</template>
