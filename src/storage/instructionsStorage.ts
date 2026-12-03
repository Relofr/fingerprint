import { STORAGE_KEYS } from '@/constants/storage'
import { browserStore, type KeyValueStore } from '@/storage/keyValueStore'

/** True once the player has seen the How to play instructions. */
export function hasSeenInstructions(store: KeyValueStore | null = browserStore()): boolean {
  try {
    // Without storage we can't remember, so don't show it on every visit either.
    return store ? store.getItem(STORAGE_KEYS.instructionsSeen) === '1' : true
  } catch {
    return true
  }
}

export function markInstructionsSeen(store: KeyValueStore | null = browserStore()): void {
  try {
    store?.setItem(STORAGE_KEYS.instructionsSeen, '1')
  } catch {
    // Storage unavailable: nothing to remember.
  }
}
