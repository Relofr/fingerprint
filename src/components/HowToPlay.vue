<script setup lang="ts">
import { useTemplateRef } from 'vue'
import TemperatureChip from '@/components/TemperatureChip.vue'
import TemperatureDots from '@/components/TemperatureDots.vue'
import { TEMPERATURE_DESCRIPTIONS, TEMPERATURES } from '@/constants/relatedness'

const emit = defineEmits<{
  /** Closed; `restoredFocus` is false when there was no element to return focus to. */
  close: [restoredFocus: boolean]
}>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')

let returnFocus: HTMLElement | null = null

/**
 * Opens as a modal <dialog>: the page behind becomes inert, Tab stays inside, and
 * Escape closes it (native behaviour). Game state is untouched.
 */
function open(): void {
  const el = dialog.value
  if (!el || el.open) return
  const active = document.activeElement
  returnFocus = active instanceof HTMLElement && active !== document.body ? active : null
  el.showModal()
}

function close(): void {
  dialog.value?.close()
}

/** Runs for every way of closing (close icon, Escape, backdrop). */
function onClose(): void {
  const target = returnFocus
  returnFocus = null
  if (target?.isConnected) target.focus()
  emit('close', !!target?.isConnected)
}

/** A click on the backdrop lands on the <dialog> itself; clicks on the content don't. */
function onClick(event: MouseEvent): void {
  if (event.target === dialog.value) close()
}

defineExpose({ open })
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="how-to-play-heading"
    class="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-line bg-surface p-0 text-ink backdrop:bg-black/50"
    @close="onClose"
    @click="onClick"
  >
    <div class="relative flex flex-col gap-4 px-5 pt-5 pb-5 sm:px-6">
      <button
        type="button"
        autofocus
        aria-label="Close"
        title="Close"
        class="absolute top-2 right-2 grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-button hover:text-ink motion-reduce:transition-none"
        @click="close"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          class="size-5"
        >
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>

      <h2 id="how-to-play-heading" class="pr-8 text-xl font-bold tracking-tight">How to Play</h2>

      <div class="flex flex-col gap-2 text-sm text-muted">
        <p>Guess the hidden word using the clues provided</p>
        <p>
          Each incorrect guess reveals a more specific clue and shows how closely your guess relates
          to the answer
        </p>
      </div>

      <section aria-labelledby="temperature-guide-heading" class="mt-3 flex flex-col gap-2.5">
        <h3 id="temperature-guide-heading" class="text-sm font-semibold">Temperature Guide</h3>
        <!-- Chip then dots, as on guess rows; a subgrid keeps the dots in one column. -->
        <dl class="grid grid-cols-[auto_auto_1fr] items-center gap-x-3 gap-y-2">
          <template v-for="temperature in [...TEMPERATURES].reverse()" :key="temperature">
            <dt class="col-span-2 grid grid-cols-subgrid items-center">
              <TemperatureChip :temperature="temperature" class="justify-self-start" />
              <TemperatureDots :temperature="temperature" />
            </dt>
            <dd class="text-sm text-muted">{{ TEMPERATURE_DESCRIPTIONS[temperature] }}</dd>
          </template>
        </dl>
      </section>

    </div>
  </dialog>
</template>
