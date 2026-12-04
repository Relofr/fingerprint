// Answer discovery rules (pure; unit-tested in __tests__). Discovery is separate from clue
// generation: it may use every ConceptNet relationship, in either direction, and follows IsA
// hierarchies down from seed categories. None of this is ever a clue source.
import type { Kind } from "../config.ts";

/** One IsA edge: child IsA parent. `childSense` is the WordNet sense label on the child node, if any. */
export interface IsaLink {
  child: string;
  parent: string;
  childSense?: string;
}

export interface Membership {
  /** Seed category label -> fewest IsA steps from one of its terms (0 = a seed term itself). */
  seeds: Map<string, number>;
  /** Kind -> evidence (sum of 1 / (depth + 1) over the seeds reaching the term). */
  kinds: Map<Kind, number>;
}

export interface Hierarchy {
  members: Map<string, Membership>;
  /** Terms below a seed that have children of their own: discovered subcategories. */
  subcategories: Set<string>;
}

/**
 * Follows IsA edges downward from every seed term, up to `maxDepth` steps. A sense-tagged
 * child whose sense is of another kind is not followed ("bat/n/wn/artifact" is not reached
 * from "animal"), so one word's meanings stay apart.
 */
export function traverseCategories(
  links: readonly IsaLink[],
  seeds: Readonly<Record<string, { kind: Kind; terms: readonly string[] }>>,
  senseKinds: Readonly<Record<string, Kind>>,
  maxDepth: number,
): Hierarchy {
  const children = new Map<string, IsaLink[]>();
  for (const link of links) {
    if (link.child === link.parent) continue;
    const list = children.get(link.parent);
    if (list) list.push(link);
    else children.set(link.parent, [link]);
  }
  const members = new Map<string, Membership>();
  const subcategories = new Set<string>();
  const record = (term: string, label: string, kind: Kind, depth: number) => {
    let m = members.get(term);
    if (!m) {
      m = { seeds: new Map(), kinds: new Map() };
      members.set(term, m);
    }
    const previous = m.seeds.get(label);
    if (previous !== undefined && previous <= depth) return false;
    m.seeds.set(label, depth);
    return true;
  };
  for (const [label, { kind, terms }] of Object.entries(seeds)) {
    let frontier = [...new Set(terms)];
    for (const term of frontier) record(term, label, kind, 0);
    for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const parent of frontier) {
        const list = children.get(parent) ?? [];
        if (depth > 1 && list.length > 0) subcategories.add(parent);
        for (const link of list) {
          const senseKind = link.childSense === undefined ? undefined : senseKinds[link.childSense];
          if (link.childSense !== undefined && senseKind !== kind && !(kind === "mythical" && senseKind === undefined)) continue;
          if (record(link.child, label, kind, depth)) next.push(link.child);
        }
      }
      frontier = next;
    }
  }
  // Kind evidence: closer seeds count more.
  for (const m of members.values()) {
    for (const [label, depth] of m.seeds) {
      const kind = seeds[label]?.kind;
      if (kind) m.kinds.set(kind, (m.kinds.get(kind) ?? 0) + 1 / (depth + 1));
    }
  }
  return { members, subcategories };
}

const KIND_ORDER: readonly Kind[] = ["living", "artifact", "body", "natural", "material", "shape", "mythical"];

/** The answer's chosen meaning: the kind with the most category evidence, else its first concrete WordNet sense. */
export function primaryKind(membership: Membership | undefined, senseKindsOfTerm: readonly Kind[]): Kind | undefined {
  const scored = [...(membership?.kinds ?? new Map<Kind, number>())].sort((a, b) => b[1] - a[1] || KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]));
  return scored[0]?.[0] ?? [...senseKindsOfTerm].sort((a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b))[0];
}

/** Whether a word has meanings of conflicting kinds (from its categories or its WordNet senses). */
export function isMixed(kinds: Iterable<Kind>, conflicts: readonly (readonly [Kind, Kind])[]): boolean {
  const set = new Set(kinds);
  return conflicts.some(([a, b]) => set.has(a) && set.has(b));
}

/** The seed category closest to the term (ties: fewer letters, then alphabetical), for variety and sibling checks. */
export function primarySeed(membership: Membership | undefined, kind: Kind | undefined, seeds: Readonly<Record<string, { kind: Kind }>>): string | undefined {
  const entries = [...(membership?.seeds ?? new Map<string, number>())].filter(([label]) => kind === undefined || seeds[label]?.kind === kind);
  entries.sort((a, b) => a[1] - b[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]));
  return entries[0]?.[0];
}

/**
 * Whether a crowd-sourced IsA phrase names an actual category ("hoofed mammal", "building")
 * rather than a comparison or description ("bigger than person", "growling at man"). Only
 * category statements count as evidence of category membership.
 */
export function isCategoryStatement(phrase: string, nonCategoryWords: readonly string[]): boolean {
  const words = phrase.split(" ").filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  return !words.some((w) => nonCategoryWords.includes(w));
}

export interface AnswerFacts {
  term: string;
  inDictionary: boolean;
  /** WordNet sense label -> edges carrying it on the term's nodes ("artifact": 16, "communication": 32). */
  senseCounts: Readonly<Record<string, number>>;
  membership?: Membership;
  /** Within three IsA steps of a mythical-creature seed (unicorn, mermaid): exempt from the person and abstract checks. */
  mythical: boolean;
  /** The word is an inflected form (plural) of another noun ("cats", "lovers"). */
  inflected: boolean;
  /** A function word, pronoun, or other grammatical fragment. */
  fragment: boolean;
  /** Part-of-speech tags on the term's nodes: noun, verb, adjective, adverb uses. */
  pos: { n: number; v: number; a: number; r: number };
  /** Mid-sentence capitalization in crowd-sourced sentences. */
  capitalized: { upper: number; lower: number };
  /** Crowd-sourced category statements (IsA to a plain noun phrase) and how many name an abstract kind, a person, or a proper-noun kind. */
  isa: { total: number; abstract: number; person: number; proper: number };
  /** Crowd-sourced statements involving the term, and how many are physical (location, material, parts). */
  physical: { total: number; physical: number };
  unsuitable: boolean;
}

export interface AnswerRules {
  senseKinds: Readonly<Record<string, Kind>>;
  abstractSenses: readonly string[];
  properNounShare: number;
  verbShare: number;
  crowdConsensusShare: number;
  crowdMinStatements: number;
  physicalMinShare: number;
  physicalMinStatements: number;
}

/** Concrete and abstract WordNet sense evidence (edge counts); domain labels count as neither. */
export function concreteness(senseCounts: Readonly<Record<string, number>>, rules: Pick<AnswerRules, "senseKinds" | "abstractSenses">): { concrete: number; abstract: number } {
  let concrete = 0;
  let abstract = 0;
  for (const [label, n] of Object.entries(senseCounts)) {
    if (rules.senseKinds[label] !== undefined) concrete += n;
    else if (rules.abstractSenses.includes(label)) abstract += n;
  }
  return { concrete, abstract };
}

const consensus = (count: number, total: number, rules: AnswerRules) => count >= rules.crowdMinStatements && count / total >= rules.crowdConsensusShare;

/**
 * Why a term is not a suitable answer, or null. No minimum number of relationships,
 * occurrences, contributors, or clues: only whether it is a concrete noun that can be typed as
 * one word. Abstract concepts, emotions, traits, actions, human classifications, descriptive
 * words, and fragments are rejected. A noun is never rejected just because it also has a verb
 * or other grammatical use, nor by a single crowd-sourced statement: crowd classifications
 * reject only by consensus, and weaker or conflicting evidence lowers the ranking instead
 * (answerPriority).
 */
export function answerRejection(facts: AnswerFacts, rules: AnswerRules): string | null {
  if (!/^[a-z]{3,}$/.test(facts.term)) return "not a single word of 3+ letters A-Z";
  if (!facts.inDictionary) return "not in the guess dictionary";
  if (facts.unsuitable) return "unsuitable for a family game";
  if (facts.fragment) return "grammatical fragment";
  if (facts.inflected) return "inflected form of another word";
  const { upper, lower } = facts.capitalized;
  if (upper + lower >= 2 && upper / (upper + lower) >= rules.properNounShare) return "proper noun";
  if (consensus(facts.isa.proper, facts.isa.total, rules)) return "proper noun (crowd consensus)";
  const { concrete, abstract } = concreteness(facts.senseCounts, rules);
  const concreteDominant = concrete >= 3 && concrete > abstract;
  if ((facts.senseCounts.person ?? 0) > 0 && concrete === 0 && !facts.mythical) return "person, profession, or human classification";
  if (consensus(facts.isa.person, facts.isa.total, rules) && !facts.mythical && !concreteDominant) return "person or human classification (crowd consensus)";
  const { n, v, a, r } = facts.pos;
  if (a + r >= 3 && a + r > n && !concreteDominant) return "descriptive word (mostly an adjective or adverb)";
  if (v >= 3 && v > rules.verbShare * n && !concreteDominant) return "action (mostly a verb)";
  if (abstract > 0 && concrete === 0 && !facts.mythical) return "abstract (act, feeling, trait, idea, or state)";
  if (consensus(facts.isa.abstract, facts.isa.total, rules) && !concreteDominant) return "abstract (crowd consensus)";
  const { total, physical } = facts.physical;
  if (total >= rules.physicalMinStatements && physical / total < rules.physicalMinShare && !facts.mythical) return "abstract (no physical evidence)";
  if (concrete === 0 && !facts.membership) return "not concrete (no concrete sense or category)";
  if (facts.term.endsWith("ing") && concrete === 0) return "action or activity";
  return null;
}

/**
 * Ranking weight for a suitable answer: familiarity, lowered by conflicting or questionable
 * classification evidence: abstract WordNet senses, non-noun uses, and crowd category
 * statements that call it abstract, a person, or a proper noun. Familiar, clearly concrete
 * everyday nouns come first.
 */
export function answerPriority(familiarity: number, facts: Pick<AnswerFacts, "senseCounts" | "pos" | "isa">, rules: Pick<AnswerRules, "senseKinds" | "abstractSenses">): number {
  const { concrete, abstract } = concreteness(facts.senseCounts, rules);
  const { n, v, a, r } = facts.pos;
  const questionable = facts.isa.abstract + facts.isa.person + facts.isa.proper;
  const concreteShare = (concrete + 1) / (concrete + abstract + 1);
  const nounShare = (n + 1) / (n + v + a + r + 1);
  const crowdShare = (facts.isa.total - Math.min(questionable, facts.isa.total) + 1) / (facts.isa.total + 1);
  return familiarity * concreteShare * nounShare * crowdShare;
}

/** Share of mid-sentence capitalized occurrences, from a contributor's [[bracketed]] spans. */
export function countCapitalization(surfaceText: string, add: (word: string, upper: boolean) => void): void {
  for (const match of surfaceText.matchAll(/\[\[([^\]]+)\]\]/g)) {
    if (match.index === 0) continue; // sentence-initial capitals say nothing
    for (const word of (match[1] ?? "").split(/[^A-Za-z]+/)) {
      if (!/^[A-Za-z]{3,}$/.test(word)) continue;
      add(word.toLowerCase(), word[0] !== word[0]?.toLowerCase());
    }
  }
}
