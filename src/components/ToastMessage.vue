<script setup lang="ts">
defineProps<{
  /** Message to show; null hides the toast. */
  message: string | null
  /** Changes on every new toast so a repeated message re-animates. */
  toastKey: number
}>()
</script>

<template>
  <!-- Visual only: the page's live region already announces the same message. -->
  <div
    aria-hidden="true"
    class="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4 sm:top-6"
  >
    <Transition
      enter-active-class="transition duration-200 ease-out motion-reduce:transition-none"
      enter-from-class="-translate-y-2 opacity-0"
      leave-active-class="transition duration-300 ease-in motion-reduce:transition-none"
      leave-to-class="opacity-0"
      mode="out-in"
    >
      <p
        v-if="message"
        :key="toastKey"
        class="flex max-w-sm items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-surface shadow-lg shadow-black/20"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.25"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-4 shrink-0 text-danger"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5v5M12 16.5h.01" />
        </svg>
        {{ message }}
      </p>
    </Transition>
  </div>
</template>
