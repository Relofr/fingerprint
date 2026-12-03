/** Local date of daily puzzle #1. Changing this renumbers and reshuffles every day. */
export const DAILY_EPOCH = '2026-12-02'

/**
 * Seed for the daily shuffle. Every player computes the same order from it, so
 * everyone gets the same puzzle on the same (local) date. Changing it reshuffles.
 */
export const DAILY_SHUFFLE_SEED = 0x5f3759df

/**
 * TESTING AID: shows a "Next puzzle" button after finishing that jumps to the
 * following day's puzzle. Set to false before launch so players get one per day.
 */
export const ALLOW_SKIP_TO_NEXT_PUZZLE = true
