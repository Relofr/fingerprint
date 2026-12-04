<script setup lang="ts">
import type { Temperature } from '@/constants/relatedness'

/** A chip's colour: the winning guess, a guess's temperature, or neutral. */
export type ChipTone = 'correct' | 'neutral' | Temperature

withDefaults(
  defineProps<{
    text: string
    tone: ChipTone
    /** Shown after the text in parentheses, e.g. "Goose (Hot)". */
    label?: string
    /** Screen-reader-only note appended to the chip, e.g. "(correct)". */
    srNote?: string
    as?: 'li' | 'span'
  }>(),
  { as: 'span' },
)

/**
 * Static class names so Tailwind generates them. Correct: the tone at 12.5% with its
 * theme-tuned -ink text. Temperatures: solid colour (the ring matches, so size is unchanged).
 */
const TONE_CLASSES: Readonly<Record<ChipTone, string>> = {
  correct: 'bg-correct/[12.5%] text-correct-ink ring-correct/25',
  neutral: 'bg-well text-muted ring-line',
  cold: 'bg-temp-cold text-temp-on-light ring-temp-cold',
  cool: 'bg-temp-cool text-temp-on-light ring-temp-cool',
  warm: 'bg-temp-warm text-temp-on-warm ring-temp-warm',
  hot: 'bg-temp-hot text-temp-on-light ring-temp-hot',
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
