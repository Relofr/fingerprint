// Turns one answer's cosine similarities (against every dictionary word) into relatedness
// scores (0-1), which the game maps to Cold / Cool / Warm / Hot (src/constants/relatedness.ts).
//
// No universal cosine cut-offs: every answer is calibrated against its own distribution.
// Some answers sit close to everything (short, generic words), others far from
// everything, so a raw 0.45 can be noise for one answer and a strong link for another.
//
// For each word we measure, relative to that answer's distribution:
//   z      = (s - median) / spread   how unusual the similarity is for this answer
//   excess = s - median              how far above the answer's own baseline it is
//   rank   = position among all dictionary words (1 = most similar)
// Each measure is mapped to a score through the calibrated anchor points below; the word's
// score is the LOWER of the two, so both must be high (the excess bar stops a weak
// distribution, where nothing is truly close, from handing out "hot" because some word
// ranks first). Scores above topScore also need a top rank, so they stay rare.
import { temperatureOf, type Temperature } from '../../src/constants/relatedness.ts'

export interface Calibration {
  /** z values and the score each maps to (piecewise linear, increasing). */
  z: readonly (readonly [number, number])[]
  /** Excess-over-median values and their scores. */
  excess: readonly (readonly [number, number])[]
  /** Scores above this need a rank within the top fraction or count below. */
  topScore: number
  topFraction: number
  topCount: number
}

/** Bump when CALIBRATION or the scoring below changes; relatedness files are rebuilt. */
export const CALIBRATION_VERSION = 3

/**
 * Anchors carried over from the six-level calibration (v2) that was validated against
 * scripts/relatedness/validation.json: its Cool/Warm/Hot bars become scores 0.35/0.55/0.75
 * (the game's thresholds) and its Burning bar 0.9.
 */
export const CALIBRATION: Calibration = {
  z: [[0, 0], [0.6, 0.15], [1.7, 0.35], [2.7, 0.55], [3.9, 0.75], [5.2, 0.9], [7, 0.99]],
  excess: [[0, 0], [0.03, 0.15], [0.1, 0.35], [0.17, 0.55], [0.26, 0.75], [0.36, 0.9], [0.5, 0.99]],
  topScore: 0.9,
  topFraction: 0.0003,
  topCount: 25,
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

/** Piecewise-linear interpolation through increasing anchor points, clamped at both ends. */
function interpolate(points: Calibration['z'], x: number): number {
  const first = points[0]!
  if (x <= first[0]) return first[1]
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i]!
    const [x0, y0] = points[i - 1]!
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
  }
  return points.at(-1)![1]
}

export interface Scored {
  similarity: number
  z: number
  excess: number
  rank: number
  score: number
  temperature: Temperature
}

/** Score for one similarity, without the top-rank cap (applied by scoresFor and scoreFor). */
function rawScore(s: number, dist: Distribution, cal: Calibration): number {
  const z = (s - dist.median) / dist.spread
  const excess = s - dist.median
  return Math.min(interpolate(cal.z, z), interpolate(cal.excess, excess))
}

function topFloor(dist: Distribution, cal: Calibration): number {
  const rank = Math.max(cal.topCount, Math.round(cal.topFraction * dist.sortedDesc.length))
  return dist.sortedDesc[Math.min(rank, dist.sortedDesc.length) - 1] ?? Infinity
}

export function scoreFor(s: number, dist: Distribution, cal: Calibration = CALIBRATION): Scored {
  let score = rawScore(s, dist, cal)
  if (score > cal.topScore && s < topFloor(dist, cal)) score = cal.topScore
  return { similarity: s, z: (s - dist.median) / dist.spread, excess: s - dist.median, rank: rankOf(dist, s), score, temperature: temperatureOf(score) }
}

/** Relatedness score (0-1, below 1) for every word. */
export function scoresFor(sims: Float32Array, dist: Distribution, cal: Calibration = CALIBRATION): Float32Array {
  const out = new Float32Array(sims.length)
  const floor = topFloor(dist, cal)
  for (let i = 0; i < sims.length; i++) {
    let score = rawScore(sims[i]!, dist, cal)
    if (score > cal.topScore && sims[i]! < floor) score = cal.topScore
    out[i] = Math.min(0.99, score)
  }
  return out
}
