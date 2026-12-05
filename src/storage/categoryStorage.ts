import { isPuzzleCategory, PUZZLE_CATEGORY_IDS, type PuzzleCategory } from '@/constants/categories'
import { STORAGE_KEYS } from '@/constants/storage'
import { browserStore, type KeyValueStore } from '@/storage/keyValueStore'

/**
 * Normalizes a selection: known ids only, no repeats, in canonical order. Null means every
 * category, which is also what an empty or complete selection becomes (so a category added
 * later is included for players who never narrowed their choice).
 */
export function normalizeCategories(selection: readonly unknown[]): PuzzleCategory[] | null {
  const chosen = new Set(selection.filter(isPuzzleCategory))
  const ordered = PUZZLE_CATEGORY_IDS.filter((id) => chosen.has(id))
  return ordered.length === 0 || ordered.length === PUZZLE_CATEGORY_IDS.length ? null : ordered
}

/** The saved category selection, or null for every category (also for missing or invalid data). */
export function loadCategories(store: KeyValueStore | null = browserStore()): PuzzleCategory[] | null {
  try {
    const raw = store?.getItem(STORAGE_KEYS.categories)
    if (!raw) return null
    const data: unknown = JSON.parse(raw)
    return Array.isArray(data) ? normalizeCategories(data) : null
  } catch {
    return null
  }
}

/** Saves a selection; every category (or none) clears the key. Returns the normalized selection. */
export function saveCategories(
  selection: readonly PuzzleCategory[],
  store: KeyValueStore | null = browserStore(),
): PuzzleCategory[] | null {
  const next = normalizeCategories(selection)
  try {
    if (next === null) store?.removeItem(STORAGE_KEYS.categories)
    else store?.setItem(STORAGE_KEYS.categories, JSON.stringify(next))
  } catch {
    // Storage unavailable: the choice lasts until the page reloads.
  }
  return next
}
