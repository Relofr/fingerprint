<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'

const props = defineProps<{
  disabled: boolean
  guessesLeft: number
  /** A guess is being checked; show progress and ignore new submissions. */
  busy?: boolean
  /** The typed text would be accepted as a guess; highlights the submit button. */
  ready?: boolean
}>()

const emit = defineEmits<{
  submit: [guess: string]
  /** The typed text changed (including being cleared). */
  draft: [text: string]
}>()

const value = ref('')
const shaking = ref(false)
const input = useTemplateRef<HTMLInputElement>('input')

watch(value, (text) => emit('draft', text))

function onSubmit(): void {
  if (props.disabled || props.busy) return
  emit('submit', value.value)
}

/** Called by the parent after a guess is handled. */
function settle(accepted: boolean): void {
  if (accepted) {
    value.value = ''
  } else {
    shaking.value = false
    requestAnimationFrame(() => (shaking.value = true))
  }
  input.value?.focus()
}

function focus(): void {
  input.value?.focus()
}

defineExpose({ settle, focus })
</script>

<template>
  <form class="flex gap-2" novalidate @submit.prevent="onSubmit">
    <label for="guess-input" class="sr-only">
      Your guess ({{ guessesLeft }} {{ guessesLeft === 1 ? 'guess' : 'guesses' }} left)
    </label>
    <input
      id="guess-input"
      ref="input"
      v-model="value"
      type="text"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      enterkeyhint="send"
      maxlength="40"
      placeholder="Enter a word"
      :disabled="disabled"
      :class="{ 'motion-safe:animate-shake': shaking }"
      class="min-w-0 flex-1 rounded-full border border-field bg-transparent px-5 py-3 text-base text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink/25 disabled:opacity-60"
      @animationend="shaking = false"
    />
    <button
      type="submit"
      :disabled="disabled"
      :aria-label="busy ? 'Checking word' : 'Submit guess'"
      :aria-busy="busy"
      title="Submit guess"
      class="grid size-12 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-60 motion-reduce:transition-none"
      :class="ready ? 'bg-accent text-accent-ink hover:brightness-110' : 'bg-button text-ink hover:bg-button-hover'"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.25"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="size-5"
        :class="{ 'motion-safe:animate-spin': busy }"
      >
        <path v-if="busy" d="M12 3a9 9 0 1 0 9 9" />
        <path v-else d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </button>
  </form>
</template>
