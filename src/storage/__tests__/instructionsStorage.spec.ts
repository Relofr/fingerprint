import { describe, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/constants/storage'
import { hasSeenInstructions, markInstructionsSeen } from '@/storage/instructionsStorage'
import type { KeyValueStore } from '@/storage/keyValueStore'

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

describe('instructions storage', () => {
  it('is unseen for a first-time player and remembered once marked', () => {
    const store = memoryStore()
    expect(hasSeenInstructions(store)).toBe(false)
    markInstructionsSeen(store)
    expect(store.data.get(STORAGE_KEYS.instructionsSeen)).toBe('1')
    expect(hasSeenInstructions(store)).toBe(true)
  })

  it('treats unavailable or failing storage as seen, so it never reopens every visit', () => {
    expect(hasSeenInstructions(null)).toBe(true)
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {},
    }
    expect(hasSeenInstructions(broken)).toBe(true)
    expect(() => markInstructionsSeen(broken)).not.toThrow()
  })
})
