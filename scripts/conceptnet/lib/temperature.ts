// Mapping ConceptNet /related similarity onto the app's temperature scale (pure; unit-tested).
//
// /related returns Numberbatch cosine similarities (about -1 to 1). The score is clamped to
// 0-1 with no per-answer rescaling, then the configured thresholds on that score are mapped
// onto the app's own thresholds (src/constants/relatedness.ts) by piecewise-linear
// interpolation, so stored files keep the existing format and meaning. Words without a score
// stay unscored (shown without a temperature), never cold.
import { SCORE_CORRECT, SCORE_NONE, TEMPERATURE_THRESHOLDS, temperatureOf, type Temperature } from "../../../src/constants/relatedness.ts";
import { scoreCode } from "../../../src/logic/relatedness.ts";

export interface Thresholds {
  cool: number;
  warm: number;
  hot: number;
}

export interface RelatedTerm {
  /** ConceptNet term with spaces ("honey bee"). */
  term: string;
  /** Raw similarity from /related. */
  weight: number;
}

/** Raw similarity clamped to 0-1 (fixed for every answer). */
export function normalizeSimilarity(raw: number): number {
  return Math.min(1, Math.max(0, raw));
}

/** Temperature of a normalized ConceptNet score under the configured thresholds. */
export function conceptNetTemperature(score: number, t: Thresholds): Temperature {
  if (score >= t.hot) return "hot";
  if (score >= t.warm) return "warm";
  if (score >= t.cool) return "cool";
  return "cold";
}

/** The app score (0-1) whose temperature equals the ConceptNet temperature of `score`. */
export function toAppScore(score: number, t: Thresholds): number {
  const anchors: [number, number][] = [
    [0, 0],
    [t.cool, TEMPERATURE_THRESHOLDS.cool],
    [t.warm, TEMPERATURE_THRESHOLDS.warm],
    [t.hot, TEMPERATURE_THRESHOLDS.hot],
    [1, 0.99],
  ];
  for (let i = 1; i < anchors.length; i++) {
    const [x0, y0] = anchors[i - 1] ?? [0, 0];
    const [x1, y1] = anchors[i] ?? [1, 1];
    if (score <= x1) return y0 + ((score - x0) / (x1 - x0 || 1)) * (y1 - y0);
  }
  return 0.99;
}

/**
 * One rating byte per dictionary word: SCORE_CORRECT for accepted answers, a score for words
 * in the /related results, SCORE_NONE (unknown, no temperature) for everything else.
 */
export function buildRatings(dictionary: readonly string[], related: readonly RelatedTerm[], accepted: readonly string[], t: Thresholds): Uint8Array {
  const index = new Map(dictionary.map((word, i) => [word, i]));
  const ratings = new Uint8Array(dictionary.length).fill(SCORE_NONE);
  for (const { term, weight } of related) {
    const i = index.get(term);
    if (i === undefined) continue;
    const code = scoreCode(toAppScore(normalizeSimilarity(weight), t));
    ratings[i] = Math.max(ratings[i] ?? 0, code);
  }
  for (const form of accepted) {
    const i = index.get(form);
    if (i !== undefined) ratings[i] = SCORE_CORRECT;
  }
  return ratings;
}

/** Check that the mapping preserves temperatures: app temperature of the mapped score. */
export function appTemperature(score: number, t: Thresholds): Temperature {
  return temperatureOf(toAppScore(score, t));
}
