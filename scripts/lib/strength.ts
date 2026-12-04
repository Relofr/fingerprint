// Unified clue strength: how strongly a clue on its own points to the answer, on one
// scale (0-1) for single words and phrases alike.
//
// Evidence: a clue's cached reverse associations (what the clue brings to mind) give a
// direct measure when present: 0.6 * reverse strength + 0.4 * the answer's share of the
// clue's top reverse scores (scaled). Many clues (most phrases) have no reverse data.
// Missing data is missing evidence, not a fixed value: a ridge regression fitted on the
// clues that do have reverse evidence predicts strength from features every clue has
// (relevance, specificity, familiarity, descriptive type, phrase and definition flags,
// competing answers). Clues with evidence blend the two; clues without use the prediction.

export interface StrengthFeatures {
  relevance: number;
  specificity: number;
  familiarity: number;
  /** 1 when the relationship type describes the answer itself. */
  descriptive: number;
  /** 1 for multiword clues. */
  phrase: number;
  /** 1 when the clue (also) comes from the answer's definition. */
  definition: number;
  /** Other answers in the set that share the clue. */
  crossAnswers: number;
}

export interface StrengthSettings {
  reverseStrengthWeight: number;
  reverseShareWeight: number;
  shareScale: number;
  /** Weight of direct reverse evidence when both are available. */
  evidenceWeight: number;
  ridge: number;
  /** Each other answer sharing the clue divides strength by (1 + this). */
  crossAnswerPenalty: number;
}

export interface ReverseEvidence {
  /** Answer's reverse-association strength (0 when absent from the clue's list). */
  strength: number;
  share: number;
}

const vector = (f: StrengthFeatures) => [1, f.relevance, f.specificity, f.familiarity, f.descriptive, f.phrase, f.definition, Math.min(3, f.crossAnswers)];

/** Direct strength from reverse evidence. */
export function evidenceStrength(reverse: ReverseEvidence, settings: StrengthSettings): number {
  const { reverseStrengthWeight: a, reverseShareWeight: b, shareScale } = settings;
  return (a * reverse.strength + b * Math.min(1, reverse.share * shareScale)) / (a + b);
}

/** Solves (XᵀX + λI) w = Xᵀy by Gaussian elimination (small, dense). */
function ridge(rows: number[][], targets: number[], lambda: number): number[] {
  const n = rows[0]?.length ?? 0;
  const a = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (j === n ? 0 : i === j && i > 0 ? lambda : 0)));
  rows.forEach((row, r) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) (a[i] as number[])[j] = ((a[i] as number[])[j] ?? 0) + (row[i] ?? 0) * (row[j] ?? 0);
      (a[i] as number[])[n] = ((a[i] as number[])[n] ?? 0) + (row[i] ?? 0) * (targets[r] ?? 0);
    }
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r]?.[col] ?? 0) > Math.abs(a[pivot]?.[col] ?? 0)) pivot = r;
    [a[col], a[pivot]] = [a[pivot] as number[], a[col] as number[]];
    const p = a[col]?.[col] ?? 0;
    if (Math.abs(p) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = (a[r]?.[col] ?? 0) / p;
      for (let c = col; c <= n; c++) (a[r] as number[])[c] = (a[r]?.[c] ?? 0) - factor * (a[col]?.[c] ?? 0);
    }
  }
  return Array.from({ length: n }, (_, i) => ((a[i]?.[n] ?? 0) / ((a[i]?.[i] ?? 0) || 1)));
}

export interface StrengthModel {
  weights: number[];
  trainingSize: number;
  /** Raw linear prediction. */
  /**
   * Expected evidence strength for these features. Deliberately not stretched to the
   * evidence distribution: clues without reverse data (mostly phrases) skew toward high
   * relevance, so rank-mapping them inflated every phrase above most words.
   */
  predict(features: StrengthFeatures): number;
}

/** Fits the prediction on clues that have reverse evidence. */
export function fitStrengthModel(samples: { features: StrengthFeatures; reverse: ReverseEvidence }[], settings: StrengthSettings): StrengthModel {
  const rows = samples.map((sample) => vector(sample.features));
  const targets = samples.map((sample) => evidenceStrength(sample.reverse, settings));
  const weights = rows.length > 0 ? ridge(rows, targets, settings.ridge) : [0];
  return {
    weights,
    trainingSize: rows.length,
    predict: (features) => Math.min(1, Math.max(0, vector(features).reduce((sum, x, i) => sum + x * (weights[i] ?? 0), 0))),
  };
}

export interface Strength {
  value: number;
  source: "evidence" | "estimate";
}

/** Final strength: blended with direct evidence when present, else the model's estimate. */
export function clueStrength(features: StrengthFeatures, reverse: ReverseEvidence | null, model: StrengthModel, settings: StrengthSettings): Strength {
  const predicted = model.predict(features);
  const raw = reverse ? settings.evidenceWeight * evidenceStrength(reverse, settings) + (1 - settings.evidenceWeight) * predicted : predicted;
  return { value: raw / (1 + settings.crossAnswerPenalty * features.crossAnswers), source: reverse ? "evidence" : "estimate" };
}
