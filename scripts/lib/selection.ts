// Six-clue selection over a pool of validated candidates (pure: no I/O).
//
// Sequence, with bounded retries over (closer, opener) pairs so an early choice cannot
// sink an otherwise valid game:
//   1. Reserve a final clue: the strongest descriptive clue (not a category, related
//      object, cultural reference, context, or unknown).
//   2. Choose a first clue that is meaningful (familiar, relevant, good quality, not too
//      weak) but challenging (not too strong): quality x (1 - strength).
//   3. Fill four intermediate clues by Maximum Marginal Relevance under per-game limits
//      and quotas (characteristic/function, descriptive, distinct relationship types).
//   4. Order the intermediate clues from weakest to strongest; the final clue goes last.
//   5. Validate the complete game.
import type { RelationshipType } from "../config.ts";

export interface SelectableClue {
  word: string;
  relationshipType: RelationshipType;
  /** False for similar entities (other organisms of the same kind, means-like-only results). */
  describesAnswer: boolean;
  endpoints: string[];
  partsOfSpeech: string[];
  roots: string[];
  /** Descriptive quality (validation's scores.descriptive); 0 when absent. */
  descriptive?: number;
  /** Matching WordNet synset, then its direct hypernyms (optional). */
  concepts?: string[];
  /** 0-1 clue quality (validation score / 100). */
  quality: number;
  /** 0-1 unified strength: how strongly the clue alone points to the answer. */
  strength: number;
  familiarity: number;
  relevance: number;
}

export interface SelectionSettings {
  clueCount: number;
  maxPerType: Partial<Record<RelationshipType, number>>;
  /** Clues sourced only from the answer's definition (paraphrases) allowed per game. */
  maxDefinitionOnly: number;
  minCharacteristic: number;
  minDescriptive: number;
  minDistinctTypes: number;
  maxPairSimilarity: number;
  maxAdjectives: number;
  characteristicTypes: readonly RelationshipType[];
  descriptiveTypes: readonly RelationshipType[];
  mmr: { lambda: number; sameTypePenalty: number };
  opener: { minFamiliarity: number; minRelevance: number; minQuality: number; minStrength: number; maxStrength: number; excludeTypes: readonly RelationshipType[] };
  closer: { minStrength: number; minDescriptive: number; minFamiliarity: number; excludeTypes: readonly RelationshipType[] };
  retries: { closers: number; openers: number };
  /** Cumulative strength: a clue adds less when it is similar to earlier clues. */
  redundancyDiscount: number;
}

export type Role = "opener" | "middle" | "closer";

export interface Pick<T extends SelectableClue> {
  clue: T;
  role: Role;
  rationale: string;
}

export interface SelectionResult<T extends SelectableClue> {
  picks: Pick<T>[];
  failure: string | null;
  notes: string[];
  attempts: number;
  cumulative: number[];
}

/** Sourced only from our own text about the answer (definition or enriched description). */
/** Same WordNet synset, or one is the other's direct hypernym ("ship" and "vessel", "rucksack" and "kit bag"). */
export function sameConcept(a: SelectableClue, b: SelectableClue): boolean {
  const [ownA, ownB] = [a.concepts?.[0], b.concepts?.[0]];
  return (ownA !== undefined && (b.concepts ?? []).includes(ownA)) || (ownB !== undefined && (a.concepts ?? []).includes(ownB));
}

/**
 * How diagnostic a clue is: association strength, or descriptive quality for accurate,
 * distinctive characteristics that lack association evidence. Orders clues and picks the last.
 */
export const diagnostic = (clue: SelectableClue) => Math.max(clue.strength, clue.descriptive ?? 0);

export const isDefinitionOnly = (clue: SelectableClue) =>
  clue.endpoints.length > 0 && clue.endpoints.every((e) => e === "definition" || e === "description");
const isAdjective = (clue: SelectableClue) => !clue.word.includes(" ") && clue.partsOfSpeech[0] === "adj";

function fits<T extends SelectableClue>(clue: T, selected: T[], similarity: (a: T, b: T) => number, s: SelectionSettings): boolean {
  if (selected.includes(clue)) return false;
  const usedRoots = new Set(selected.flatMap((other) => other.roots));
  if (clue.roots.some((root) => usedRoots.has(root))) return false;
  if (selected.some((other) => sameConcept(clue, other))) return false;
  if (selected.some((other) => similarity(clue, other) >= s.maxPairSimilarity)) return false;
  if (isAdjective(clue) && selected.filter(isAdjective).length >= s.maxAdjectives) return false;
  if (isDefinitionOnly(clue) && selected.filter(isDefinitionOnly).length >= s.maxDefinitionOnly) return false;
  const cap = s.maxPerType[clue.relationshipType];
  return cap === undefined || selected.filter((other) => other.relationshipType === clue.relationshipType).length < cap;
}

/** Cumulative strength after each clue (noisy-OR, discounted for redundancy with earlier clues). */
export function cumulativeStrength<T extends SelectableClue>(ordered: T[], similarity: (a: T, b: T) => number, discount: number): number[] {
  let miss = 1;
  return ordered.map((clue, index) => {
    const redundancy = index === 0 ? 0 : Math.max(0, ...ordered.slice(0, index).map((other) => similarity(clue, other)));
    miss *= 1 - clue.strength * (1 - discount * redundancy);
    return 1 - miss;
  });
}

function fillMiddle<T extends SelectableClue>(
  opener: T,
  closer: T,
  pool: T[],
  similarity: (a: T, b: T) => number,
  s: SelectionSettings,
): { middle: Pick<T>[]; failure: string | null; notes: string[] } {
  const isCharacteristic = (c: T) => c.describesAnswer && s.characteristicTypes.includes(c.relationshipType);
  const isDescriptive = (c: T) => c.describesAnswer && s.descriptiveTypes.includes(c.relationshipType);
  const middle: Pick<T>[] = [];
  const notes: string[] = [];
  while (middle.length < s.clueCount - 2) {
    const selected = [opener, closer, ...middle.map((pick) => pick.clue)];
    const remaining = s.clueCount - selected.length;
    let eligible = pool.filter((clue) => fits(clue, selected, similarity, s));
    if (eligible.length === 0) return { middle, failure: `only ${selected.length} clues fit the constraints`, notes };

    const characteristicNeed = s.minCharacteristic - selected.filter(isCharacteristic).length;
    const descriptiveNeed = s.minDescriptive - selected.filter(isDescriptive).length;
    if (characteristicNeed >= remaining) {
      eligible = eligible.filter(isCharacteristic);
      if (eligible.length === 0) return { middle, failure: `fewer than ${s.minCharacteristic} characteristic/function clues available`, notes };
    } else if (descriptiveNeed >= remaining) {
      eligible = eligible.filter(isDescriptive);
      if (eligible.length === 0) return { middle, failure: `fewer than ${s.minDescriptive} descriptive clues available`, notes };
    } else {
      const types = new Set(selected.map((c) => c.relationshipType));
      if (s.minDistinctTypes - types.size >= remaining) {
        const fresh = eligible.filter((c) => !types.has(c.relationshipType));
        if (fresh.length > 0) eligible = fresh;
        else notes.push(`could not reach ${s.minDistinctTypes} relationship types`);
      }
    }

    let best: { clue: T; score: number; maxSim: number } | null = null;
    for (const clue of eligible) {
      const maxSim = Math.max(...selected.map((other) => similarity(clue, other)));
      const sameType = selected.filter((other) => other.relationshipType === clue.relationshipType).length;
      const score = s.mmr.lambda * clue.quality - (1 - s.mmr.lambda) * Math.max(0, maxSim) - s.mmr.sameTypePenalty * sameType;
      if (!best || score > best.score) best = { clue, score, maxSim };
    }
    if (!best) break;
    middle.push({
      clue: best.clue,
      role: "middle",
      rationale: `MMR ${best.score.toFixed(3)}: quality ${best.clue.quality.toFixed(3)}, strength ${best.clue.strength.toFixed(3)}, max similarity ${best.maxSim.toFixed(3)}, type ${best.clue.relationshipType}`,
    });
  }
  return { middle, failure: null, notes };
}

export function selectGame<T extends SelectableClue>(pool: T[], similarity: (a: T, b: T) => number, s: SelectionSettings): SelectionResult<T> {
  const empty = (failure: string): SelectionResult<T> => ({ picks: [], failure, notes: [], attempts: 0, cumulative: [] });
  if (pool.length < s.clueCount) return empty(`only ${pool.length} suitable candidates`);

  const closers = pool
    .filter(
      (c) =>
        c.describesAnswer &&
        !s.closer.excludeTypes.includes(c.relationshipType) &&
        c.familiarity >= s.closer.minFamiliarity &&
        (c.strength >= s.closer.minStrength || (c.descriptive ?? 0) >= s.closer.minDescriptive),
    )
    .sort((a, b) => diagnostic(b) - diagnostic(a) || b.quality - a.quality)
    .slice(0, s.retries.closers);
  if (closers.length === 0) return empty(`no clue diagnostic enough to finish (strength >= ${s.closer.minStrength} or descriptive >= ${s.closer.minDescriptive})`);

  const openerScore = (c: T) => c.quality * (1 - c.strength);
  // Preferred first clues say something about the answer (typed, descriptive, not a lone
  // verb); when none is in range, any meaningful clue in range is used.
  const preferred = (c: T) => c.describesAnswer && !s.opener.excludeTypes.includes(c.relationshipType) && !(!c.word.includes(" ") && c.partsOfSpeech[0] === "v");
  const inRange = pool.filter(
    (c) =>
      c.familiarity >= s.opener.minFamiliarity &&
        c.relevance >= s.opener.minRelevance &&
        c.quality >= s.opener.minQuality &&
        c.strength >= s.opener.minStrength &&
      c.strength <= s.opener.maxStrength &&
      (c.descriptive ?? 0) < s.closer.minDescriptive,
  );
  const openers = (inRange.some(preferred) ? inRange.filter(preferred) : inRange).sort((a, b) => openerScore(b) - openerScore(a));
  if (openers.length === 0) return empty("no meaningful but challenging first clue");

  let attempts = 0;
  let lastFailure = "no valid combination of first and final clues";
  for (const closer of closers) {
    for (const opener of openers.filter((o) => o !== closer && diagnostic(o) < diagnostic(closer) && fits(o, [closer], similarity, s)).slice(0, s.retries.openers)) {
      attempts++;
      const { middle, failure, notes } = fillMiddle(opener, closer, pool, similarity, s);
      if (failure) {
        lastFailure = failure;
        continue;
      }
      const all = [opener, closer, ...middle.map((pick) => pick.clue)];
      const characteristic = all.filter((c) => c.describesAnswer && s.characteristicTypes.includes(c.relationshipType)).length;
      const descriptive = all.filter((c) => c.describesAnswer && s.descriptiveTypes.includes(c.relationshipType)).length;
      if (characteristic < s.minCharacteristic || descriptive < s.minDescriptive) {
        lastFailure = `only ${characteristic} characteristic and ${descriptive} descriptive clues`;
        continue;
      }
      const ordered = [...middle].sort((a, b) => diagnostic(a.clue) - diagnostic(b.clue));
      const picks: Pick<T>[] = [
        { clue: opener, role: "opener", rationale: `first: meaningful (relevance ${opener.relevance.toFixed(2)}, familiarity ${opener.familiarity.toFixed(2)}) but challenging (strength ${opener.strength.toFixed(3)})` },
        ...ordered,
        { clue: closer, role: "closer", rationale: `final: most diagnostic descriptive clue (strength ${closer.strength.toFixed(3)}, descriptive ${(closer.descriptive ?? 0).toFixed(3)})` },
      ];
      const clues = picks.map((pick) => pick.clue);
      return { picks, failure: null, notes: [...new Set(notes)], attempts, cumulative: cumulativeStrength(clues, similarity, s.redundancyDiscount) };
    }
  }
  return { ...empty(lastFailure), attempts };
}
