// Turns one answer's cosine similarities (against every dictionary word) into temperatures.
//
// No universal cosine cut-offs: every answer is calibrated against its own distribution.
// Some answers sit close to everything (short, generic words), others far from
// everything, so a raw 0.45 can be noise for one answer and a strong link for another.
//
// For each word we measure, relative to that answer's distribution:
//   z      = (s - median) / spread   how unusual the similarity is for this answer
//   excess = s - median              how far above the answer's own baseline it is
//   rank   = position among all dictionary words (1 = most similar)
// A level is granted only when z AND excess both clear its bar. The excess bar is what
// stops a weak distribution (where nothing is truly close) from handing out "hot" just
// because some word ranks first. "burning" also needs a top rank, so it stays rare.
import { TEMPERATURES, type Temperature } from '../../src/constants/relatedness.ts'

export interface Calibration {
  /** Minimum z for cold, cool, warm, hot, burning (freezing has no minimum). */
  z: [number, number, number, number, number]
  /** Minimum excess over the median for the same levels. */
  excess: [number, number, number, number, number]
  /** Burning also requires a rank within this fraction of the dictionary... */
  burningTopFraction: number
  /** ...or within this many words, whichever is larger. */
  burningTopCount: number
}

/** Bump when CALIBRATION or the scoring below changes; rating files are rebuilt. */
export const CALIBRATION_VERSION = 2

export const CALIBRATION: Calibration = {
  z: [0.6, 1.7, 2.7, 3.9, 5.2],
  excess: [0.03, 0.1, 0.17, 0.26, 0.36],
  burningTopFraction: 0.0003,
  burningTopCount: 25,
}

export interface Distribution {
  median: number
  spread: number
  /** Similarities sorted descending (for rank lookups). */
  sortedDesc: Float32Array
}

/**
 * Center and spread of an answer's similarities, ignoring `exclude` (its own forms).
 * The spread is the standard deviation of the middle 98% of words, so a few hundred
 * near-duplicates at the top don't inflate it.
 */
export function describe(sims: Float32Array, exclude: ReadonlySet<number>): Distribution {
  const values = new Float32Array(sims.length - exclude.size)
  let k = 0
  for (let i = 0; i < sims.length; i++) if (!exclude.has(i)) values[k++] = sims[i]!
  const sorted = values.slice(0, k).sort()
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!
  const median = at(0.5)
  const lo = Math.floor(0.01 * sorted.length)
  const hi = Math.ceil(0.99 * sorted.length)
  let sum = 0
  let sumSq = 0
  for (let i = lo; i < hi; i++) {
    sum += sorted[i]!
    sumSq += sorted[i]! * sorted[i]!
  }
  const n = hi - lo
  const mean = sum / n
  const spread = Math.sqrt(Math.max(1e-9, sumSq / n - mean * mean))
  return { median, spread, sortedDesc: sorted.reverse() }
}

/** 1-based rank of a similarity among the answer's (descending) similarities. */
export function rankOf(dist: Distribution, s: number): number {
  const a = dist.sortedDesc
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (a[mid]! > s) lo = mid + 1
    else hi = mid
  }
  return lo + 1
}

export interface Scored {
  similarity: number
  z: number
  excess: number
  rank: number
  temperature: Temperature
}

export function temperatureFor(s: number, dist: Distribution, cal: Calibration = CALIBRATION): Scored {
  const z = (s - dist.median) / dist.spread
  const excess = s - dist.median
  const rank = rankOf(dist, s)
  let level = 0
  for (let i = 0; i < 5; i++) {
    if (z >= cal.z[i]! && excess >= cal.excess[i]!) level = i + 1
    else break
  }
  const burningRank = Math.max(cal.burningTopCount, Math.round(cal.burningTopFraction * dist.sortedDesc.length))
  if (level === 5 && rank > burningRank) level = 4
  return { similarity: s, z, excess, rank, temperature: TEMPERATURES[level]! }
}

/** Temperature level (0 = freezing ... 5 = burning) for every word, without rank details. */
export function temperatureLevels(sims: Float32Array, dist: Distribution, cal: Calibration = CALIBRATION): Uint8Array {
  const out = new Uint8Array(sims.length)
  const burningRank = Math.max(cal.burningTopCount, Math.round(cal.burningTopFraction * dist.sortedDesc.length))
  // Rank cut-off for burning, expressed as a similarity threshold.
  const burningFloor = dist.sortedDesc[Math.min(burningRank, dist.sortedDesc.length) - 1] ?? Infinity
  for (let i = 0; i < sims.length; i++) {
    const s = sims[i]!
    const z = (s - dist.median) / dist.spread
    const excess = s - dist.median
    let level = 0
    while (level < 5 && z >= cal.z[level]! && excess >= cal.excess[level]!) level++
    if (level === 5 && s < burningFloor) level = 4
    out[i] = level
  }
  return out
}
