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
  /** Pasted text was rejected (several words); the parent explains why without using a guess. */
  reject: [text: string]
}>()

const value = ref('')
const shaking = ref(false)
const input = useTemplateRef<HTMLInputElement>('input')

/** Guesses are single words of English letters: anything else is kept out of the field. */
const NON_LETTERS = /[^a-z]/gi
/** Letters separated by spaces, hyphens, or other non-letters: more than one word. */
const SEVERAL_WORDS = /[a-z][^a-z]+[a-z]/i

watch(value, (text) => {
  // Last line of defence (drag and drop, autocorrect, IME): strip anything but A-Z.
  const clean = text.replace(NON_LETTERS, '')
  if (clean !== text) {
    value.value = clean
    return
  }
  emit('draft', text)
})

/** Typed characters other than A-Z are never inserted. */
function onBeforeInput(event: InputEvent): void {
  if (event.isComposing || event.data === null) return
  if (event.inputType.startsWith('insert') && event.inputType !== 'insertFromPaste' && /[^a-z]/i.test(event.data)) {
    event.preventDefault()
  }
}

/** A pasted phrase is rejected (never joined into one word); stray punctuation is dropped. */
function onPaste(event: ClipboardEvent): void {
  const text = (event.clipboardData?.getData('text') ?? '').trim()
  event.preventDefault()
  if (SEVERAL_WORDS.test(text)) {
    emit('reject', text)
    return
  }
  const el = input.value
  const start = el?.selectionStart ?? value.value.length
  const end = el?.selectionEnd ?? value.value.length
  value.value = (value.value.slice(0, start) + text.replace(NON_LETTERS, '') + value.value.slice(end)).slice(0, 40)
}

/**
 * Enter and the button submit only an acceptable guess (the button is disabled otherwise).
 * Enter on an unacceptable one still goes to the game, which explains the problem without
 * using an attempt.
 */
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
      inputmode="text"
      pattern="[A-Za-z]*"
      maxlength="40"
      placeholder="Guess a word"
      :disabled="disabled"
      :class="{ 'motion-safe:animate-shake': shaking }"
      class="min-w-0 flex-1 rounded-full bg-button px-5 py-3 text-base font-medium text-ink placeholder:font-normal placeholder:text-muted outline-none transition-colors focus:bg-button-hover disabled:opacity-60 motion-reduce:transition-none"
      @animationend="shaking = false"
      @beforeinput="onBeforeInput"
      @paste="onPaste"
      @keydown.enter.prevent="onSubmit"
    />
    <button
      type="submit"
      :disabled="disabled || !ready"
      :aria-label="busy ? 'Checking Word' : 'Submit Guess'"
      :aria-busy="busy"
      title="Submit Guess"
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
