import { describe, expect, it } from 'vitest'
import { PUZZLE_CATEGORY_IDS } from '@/constants/categories'
import { STORAGE_KEYS } from '@/constants/storage'
import { loadCategories, normalizeCategories, saveCategories } from '@/storage/categoryStorage'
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

describe('category storage', () => {
  it('means every category until the player narrows it', () => {
    expect(loadCategories(memoryStore())).toBeNull()
    expect(loadCategories(null)).toBeNull()
  })

  it('saves a narrowed selection in canonical order and reads it back', () => {
    const store = memoryStore()
    expect(saveCategories(['food-drink', 'animals', 'animals'], store)).toEqual(['animals', 'food-drink'])
    expect(loadCategories(store)).toEqual(['animals', 'food-drink'])
  })

  it('clears the key for every category or none, so new categories are included later', () => {
    const store = memoryStore()
    saveCategories(['animals'], store)
    expect(saveCategories([...PUZZLE_CATEGORY_IDS], store)).toBeNull()
    expect(store.data.has(STORAGE_KEYS.categories)).toBe(false)
    saveCategories(['animals'], store)
    expect(saveCategories([], store)).toBeNull()
    expect(store.data.has(STORAGE_KEYS.categories)).toBe(false)
  })

  it('ignores unknown ids and invalid data', () => {
    const store = memoryStore()
    store.setItem(STORAGE_KEYS.categories, JSON.stringify(['animals', 'boats', 7]))
    expect(loadCategories(store)).toEqual(['animals'])
    store.setItem(STORAGE_KEYS.categories, JSON.stringify(['boats']))
    expect(loadCategories(store)).toBeNull()
    store.setItem(STORAGE_KEYS.categories, '{not json')
    expect(loadCategories(store)).toBeNull()
    expect(normalizeCategories(['toString'])).toBeNull()
  })
})
