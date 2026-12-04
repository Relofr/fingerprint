// Choosing and ordering a puzzle's six clues (pure; unit-tested in __tests__).
//
// Order: 1 a recognizable, moderately distinctive opener; 2-5 from broadest to narrowest;
// 6 a strong defining final clue. All clues are descriptive (HasA, UsedFor, CapableOf,
// HasProperty) and there is no relationship diversity requirement or per-relationship limit:
// all six may share a relationship. The only constraint between clues is that no two carry
// the same information (same concept, shared root, or synonym). Recognizability is
// confirmation (contributors on the exact answer + relationship + clue); distinctiveness is
// fan-in (how many concepts share the clue). A clue shared by very many concepts (fan-in above
// genericMaxFanIn) is ranked after all others: a penalty, not a rejection. Agreement and
// specificity are preferences for the first and final clues, never requirements. Relationship
// type is never part of the ranking. Fewer than six clues are returned when there are not
// enough distinct valid candidates: weaker or redundant clues are never added to fill a puzzle.
import type { ClueRelation } from "./text.ts";

export interface Selectable {
  text: string;
  relation: ClueRelation;
  /** The end-node concept ("four legs"). */
  label: string;
  /** Distinct contributors on this exact answer + relationship + clue. */
  contributors: number;
  fanIn: number;
  /** Content-word stems (with FormOf/DerivedFrom roots). */
  stems: readonly string[];
  /** Stems of synonyms of the content words (ConceptNet Synonym edges), for semantic duplicates. */
  synonyms: readonly string[];
}

export interface SelectionRules {
  /** Clues shared by more concepts than this rank last (generic association penalty). */
  genericMaxFanIn: number;
  confirmMinContributors: number;
  openerMinFanIn: number;
  openerMaxFanIn: number;
}

const CLUES = 6;

/**
 * Two clues carry the same information: exact duplicate text or concept, a shared
 * content-word root ("Sharp teeth" / "Has teeth"), or a synonym ("Used to sleep" / "Used to rest").
 */
export function overlaps(a: Selectable, b: Selectable): boolean {
  if (a.text.toLowerCase() === b.text.toLowerCase() || a.label === b.label) return true;
  return a.stems.some((stem) => b.stems.includes(stem) || b.synonyms.includes(stem)) || b.stems.some((stem) => a.synonyms.includes(stem));
}

/** 1 for a generic (widely shared) clue: every ordering puts these after the rest. */
const common = (clue: Selectable, rules: SelectionRules) => (clue.fanIn > rules.genericMaxFanIn ? 1 : 0);
const confirmed = (clue: Selectable, rules: SelectionRules) => (clue.contributors >= rules.confirmMinContributors ? 1 : 0);
const moderate = (clue: Selectable, rules: SelectionRules) => (clue.fanIn >= rules.openerMinFanIn && clue.fanIn <= rules.openerMaxFanIn ? 1 : 0);

/** Opener: not generic, recognizable (confirmed), then moderately distinctive, then most contributors. */
const byOpener = (rules: SelectionRules) => (a: Selectable, b: Selectable) =>
  common(a, rules) - common(b, rules) || confirmed(b, rules) - confirmed(a, rules) || moderate(b, rules) - moderate(a, rules) || b.contributors - a.contributors || b.fanIn - a.fanIn;

/** Final: not generic, confirmed, then most specific (rarest), then most contributors. */
const byFinal = (rules: SelectionRules) => (a: Selectable, b: Selectable) =>
  common(a, rules) - common(b, rules) || confirmed(b, rules) - confirmed(a, rules) || a.fanIn - b.fanIn || b.contributors - a.contributors;

/** Middle clues: not generic, strongest first (confirmed, contributors), rarity as the last tie-break. */
const byStrength = (rules: SelectionRules) => (a: Selectable, b: Selectable) =>
  common(a, rules) - common(b, rules) || confirmed(b, rules) - confirmed(a, rules) || b.contributors - a.contributors || a.fanIn - b.fanIn;

/**
 * Up to six ordered, distinct clues (none when there are no candidates). Order: the opener,
 * then broadest to narrowest, then the strongest defining clue last. The final/opener pair
 * that yields the most distinct clues wins (first in ranking order on ties).
 */
export function selectClues<T extends Selectable>(candidates: readonly T[], rules: SelectionRules): T[] {
  if (candidates.length === 0) return [];
  const strongest = [...candidates].sort(byStrength(rules));
  // The ten best finals and openers are tried: enough for any pool, and it bounds the search.
  const finals = [...candidates].sort(byFinal(rules)).slice(0, 10);
  const openers = [...candidates].sort(byOpener(rules)).slice(0, 10);
  let best: T[] = [finals[0] as T];
  for (const final of finals) {
    for (const opener of openers) {
      if (opener === final || overlaps(opener, final)) continue;
      const chosen = [final, opener];
      for (const clue of strongest) {
        if (chosen.length === CLUES) break;
        if (!chosen.some((other) => other === clue || overlaps(other, clue))) chosen.push(clue);
      }
      // 2-5 from broadest (most shared) to narrowest, then the final clue.
      const middle = chosen.slice(2).sort((a, b) => b.fanIn - a.fanIn || a.contributors - b.contributors);
      const ordered = [opener, ...middle, final];
      if (ordered.length > best.length) best = ordered;
      if (best.length === CLUES) return best;
    }
  }
  return best;
}

/** A preview clue tuple: the chosen clues, then empty strings, always exactly six strings. */
export function padClues(clues: readonly string[]): string[] {
  return [...clues.slice(0, CLUES), ...Array.from({ length: Math.max(0, CLUES - clues.length) }, () => "")];
}
