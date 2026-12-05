<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import type { CopyStatus } from '@/composables/useGame'
import type { GameStatus } from '@/types/game'

const props = defineProps<{
  status: GameStatus
  answer: string
  scoreLabel: string
  shareText: string
  copyStatus: CopyStatus
  /** Label of the follow-up action ("Next Puzzle"); null hides it (today's daily puzzle). */
  nextLabel: string | null
}>()

const emit = defineEmits<{
  copy: []
  next: []
}>()

const heading = useTemplateRef<HTMLHeadingElement>('heading')

defineExpose({ focus: () => heading.value?.focus() })

/** Elements that handle Enter themselves (Enter on "Copy result" still copies). */
const INTERACTIVE = 'button, a[href], input, textarea, select, [contenteditable="true"]'

/**
 * Enter takes the follow-up action (if any) while the result is shown. Ignored when focus is on a
 * control or inside an open dialog, with modifier keys, and for auto-repeat (holding the
 * Enter that submitted the final guess must not skip the result).
 */
function onKeydown(event: KeyboardEvent): void {
  if (!props.nextLabel || event.key !== 'Enter' || event.repeat || event.isComposing) return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest(INTERACTIVE) || target?.closest('dialog[open]')) return
  event.preventDefault()
  emit('next')
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <section
    aria-labelledby="result-heading"
    class="flex flex-col items-center gap-4 rounded-xl border border-line bg-well px-4 py-6 text-center motion-safe:animate-reveal"
  >
    <p
      class="text-xs font-medium tracking-[0.14em] uppercase"
      :class="status === 'won' ? 'text-accent' : 'text-danger'"
    >
      {{ status === 'won' ? 'Solved' : 'Out of guesses' }}
    </p>
    <h2
      id="result-heading"
      ref="heading"
      tabindex="-1"
      class="text-3xl font-bold tracking-tight focus-visible:outline-none sm:text-4xl"
    >
      <span class="sr-only">The answer is </span>{{ answer }}
    </h2>
    <p class="flex items-baseline gap-2 text-muted">
      <span class="text-sm">Score</span>
      <span
        class="text-2xl font-bold tabular-nums"
        :class="status === 'won' ? 'text-accent' : 'text-danger'"
      >
        {{ scoreLabel }}
      </span>
    </p>

    <pre
      class="w-full max-w-xs rounded-lg border border-line bg-surface px-3 py-2.5 font-sans text-sm whitespace-pre-wrap select-all"
      aria-label="Result to share"
    >{{ shareText }}</pre>

    <div class="flex w-full max-w-sm flex-col gap-2 sm:flex-row">
      <button
        type="button"
        class="w-full rounded-full bg-button px-5 py-3 font-semibold transition hover:bg-button-hover motion-reduce:transition-none sm:flex-1"
        @click="emit('copy')"
      >
        {{ copyStatus === 'copied' ? 'Copied ✓' : 'Copy Result' }}
      </button>
      <button
        v-if="nextLabel"
        type="button"
        class="w-full rounded-full bg-accent px-5 py-3 font-semibold text-accent-ink transition hover:brightness-110 motion-reduce:transition-none sm:flex-1"
        aria-keyshortcuts="Enter"
        :title="`${nextLabel} (Enter)`"
        @click="emit('next')"
      >
        {{ nextLabel }} →
      </button>
    </div>
    <!-- Screen-reader announcement only: the button shows "Copied ✓", and failures appear as a toast. -->
    <p role="status" class="sr-only">
      <template v-if="copyStatus === 'copied'">Result copied to clipboard.</template>
      <template v-else-if="copyStatus === 'failed'">
        Couldn't copy. Select the result text to copy it.
      </template>
    </p>
  </section>
</template>
