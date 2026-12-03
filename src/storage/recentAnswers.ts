import { RECENT_ANSWERS_LIMIT, STORAGE_KEYS } from '@/constants/storage'
import { browserStore, type KeyValueStore } from '@/storage/keyValueStore'

/** Recent puzzle answers, oldest first. Invalid or missing data reads as empty. */
export function loadRecentAnswers(store: KeyValueStore | null = browserStore()): string[] {
  try {
    const raw = store?.getItem(STORAGE_KEYS.recentAnswers)
    if (!raw) return []
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data.filter((item): item is string => typeof item === 'string').slice(-RECENT_ANSWERS_LIMIT)
  } catch {
    return []
  }
}

/** Records an answer (moving it to the end if already present) and keeps the newest N. */
export function rememberAnswer(answer: string, store: KeyValueStore | null = browserStore()): string[] {
  const key = answer.trim().toLowerCase()
  const next = [...loadRecentAnswers(store).filter((a) => a !== key), key].slice(-RECENT_ANSWERS_LIMIT)
  try {
    store?.setItem(STORAGE_KEYS.recentAnswers, JSON.stringify(next))
  } catch {
    // Storage unavailable: repeats just become a little more likely.
  }
  return next
}
