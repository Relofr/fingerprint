<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import ModeToggle from '@/components/ModeToggle.vue'
import { PUZZLE_CATEGORIES, PUZZLE_CATEGORY_IDS, type PuzzleCategory } from '@/constants/categories'
import type { GameMode } from '@/types/game'

export interface Settings {
  mode: GameMode
  /** Never empty: every category means "All". */
  categories: PuzzleCategory[]
}

const props = defineProps<{
  /** Puzzles per category; null while the games file is still loading (totals are hidden). */
  counts: Readonly<Record<PuzzleCategory, number>> | null
  /** True while an Endless puzzle with guesses is in progress: it stays, and categories apply next time. */
  keepsCurrent: boolean
}>()

const emit = defineEmits<{
  /** The chosen settings, sent when the dialog closes (every way of closing). */
  apply: [settings: Settings]
  /** Closed; `restoredFocus` is false when there was no element to return focus to. */
  close: [restoredFocus: boolean]
}>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')

/** The mode being edited; like the categories, it applies when the dialog closes. */
const draftMode = ref<GameMode>('daily')
/** The mode on screen when the dialog opened. */
const openedMode = ref<GameMode>('daily')

/**
 * The category selection being edited, applied when the dialog closes. Never empty: every
 * category ("All") is the starting point, and removing the last one returns to it.
 */
const draft = ref<PuzzleCategory[]>([...PUZZLE_CATEGORY_IDS])

const everything = computed(() => draft.value.length === PUZZLE_CATEGORY_IDS.length)
/** A category chip is selected only in a narrowed choice; "All" stands for every one of them. */
const isSelected = (id: PuzzleCategory) => !everything.value && draft.value.includes(id)

const chosenTotal = computed(() =>
  props.counts ? draft.value.reduce((sum, id) => sum + (props.counts?.[id] ?? 0), 0) : null,
)

/** Puzzles in the chosen categories ("238 puzzles"); empty while counts load. */
const summary = computed(() => {
  const n = chosenTotal.value
  return n === null ? '' : `${n.toLocaleString('en-US')} ${n === 1 ? 'puzzle' : 'puzzles'}`
})

/** Staying in Endless with a puzzle under way: new categories wait for the next puzzle. */
const appliesNext = computed(
  () => props.keepsCurrent && openedMode.value === 'endless' && draftMode.value === 'endless',
)

let returnFocus: HTMLElement | null = null

/**
 * Opens as a modal <dialog> with the current mode and categories (null: every category).
 * The page behind becomes inert, Tab stays inside, and Escape closes it (native behaviour).
 */
function open(mode: GameMode, selection: readonly PuzzleCategory[] | null): void {
  const el = dialog.value
  if (!el || el.open) return
  draftMode.value = mode
  openedMode.value = mode
  draft.value = selection === null || selection.length === 0 ? [...PUZZLE_CATEGORY_IDS] : [...selection]
  const active = document.activeElement
  returnFocus = active instanceof HTMLElement && active !== document.body ? active : null
  el.showModal()
}

function close(): void {
  dialog.value?.close()
}

function chooseAll(): void {
  draft.value = [...PUZZLE_CATEGORY_IDS]
}

/**
 * From "All", a chip narrows the choice to just that category; after that, chips add or
 * remove themselves. Removing the last one goes back to "All".
 */
function toggle(id: PuzzleCategory): void {
  if (everything.value) {
    draft.value = [id]
    return
  }
  const next = draft.value.includes(id) ? draft.value.filter((c) => c !== id) : [...draft.value, id]
  draft.value = next.length === 0 ? [...PUZZLE_CATEGORY_IDS] : next
}

/** Runs for every way of closing (Done, close icon, Escape, backdrop). */
function onClose(): void {
  emit('apply', { mode: draftMode.value, categories: [...draft.value] })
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

/**
 * Text-only chips in one neutral style. Selected chips invert to solid ink, a light/dark
 * contrast change (not a hue) that reads without color vision; aria-pressed carries it too.
 */
const chipClass =
  'cursor-pointer rounded-full px-3.5 py-2 text-sm font-medium transition-colors motion-reduce:transition-none'
const chipState = (selected: boolean) =>
  selected ? 'bg-ink text-surface' : 'bg-well text-ink hover:bg-button'
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="settings-heading"
    class="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-line bg-surface p-0 text-ink backdrop:bg-black/50"
    @close="onClose"
    @click="onClick"
  >
    <div class="relative flex flex-col gap-5 px-5 pt-5 pb-5 sm:px-6">
      <button
        type="button"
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

      <h2 id="settings-heading" class="pr-8 text-xl font-bold tracking-tight">Settings</h2>

      <section aria-labelledby="mode-heading" class="flex flex-col gap-2.5">
        <h3 id="mode-heading" class="text-sm font-semibold">Game mode</h3>
        <ModeToggle :mode="draftMode" @change="draftMode = $event" />
      </section>

      <section aria-labelledby="categories-heading" aria-describedby="categories-note" class="flex flex-col gap-2.5">
        <div class="flex items-baseline gap-2">
          <h3 id="categories-heading" class="text-sm font-semibold">Categories</h3>
          <p id="categories-note" class="text-xs text-muted">(Endless mode)</p>
        </div>
        <ul class="flex flex-wrap gap-2">
          <li>
            <button type="button" :aria-pressed="everything" :class="[chipClass, chipState(everything)]" @click="chooseAll">
              All
            </button>
          </li>
          <li v-for="id in PUZZLE_CATEGORY_IDS" :key="id">
            <button type="button" :aria-pressed="isSelected(id)" :class="[chipClass, chipState(isSelected(id))]" @click="toggle(id)">
              {{ PUZZLE_CATEGORIES[id] }}
            </button>
          </li>
        </ul>
      </section>

      <div class="flex items-center justify-between gap-4 border-t border-line pt-4">
        <div class="min-w-0 text-sm">
          <p aria-live="polite" class="font-medium">{{ summary }}</p>
          <p v-if="appliesNext" class="text-muted">Categories apply from your next puzzle</p>
        </div>
        <button
          type="button"
          class="shrink-0 rounded-full bg-accent px-6 py-2.5 font-semibold text-accent-ink transition hover:brightness-110 motion-reduce:transition-none"
          @click="close"
        >
          Done
        </button>
      </div>
    </div>
  </dialog>
</template>
