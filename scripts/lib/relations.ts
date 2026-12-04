// WordNet-based relationship tests between a clue and the answer, independent of any
// particular answer: is a sense a whole organism, a body or plant part, or a life stage;
// does a definition phrase describe a feature ("with webbed feet") or an action
// ("stores water"). Used by validate-associations.ts and its regression tests.
import type { Morphology } from "./morphology.ts";
import type { Synset, WordNet } from "./wordnet.ts";

export class SenseTypes {
  private readonly wordnet: WordNet;
  private readonly organism: string | undefined;
  private readonly parts: string[];
  private readonly lifeStages: string[];
  private readonly cache = new Map<string, Set<string>>();

  constructor(wordnet: WordNet) {
    this.wordnet = wordnet;
    const first = (lemma: string, glossIncludes = "") =>
      wordnet.senses(lemma, "noun").find((sense) => wordnet.synset(sense.id).gloss.includes(glossIncludes))?.id;
    this.organism = first("organism", "living thing");
    this.parts = [first("body part"), first("plant part")].filter((id): id is string => id !== undefined);
    // Developmental stages: larva (caterpillar), pupa (chrysalis), insect nymph, young animal.
    this.lifeStages = [first("larva"), first("pupa"), first("nymph", "larva"), first("young", "immature animal")].filter(
      (id): id is string => id !== undefined,
    );
  }

  private ancestors(sense: Synset): Set<string> {
    let set = this.cache.get(sense.id);
    if (!set) {
      set = this.wordnet.closure(sense.id, ["@", "@i"], 16);
      this.cache.set(sense.id, set);
    }
    return set;
  }

  /** A complete living thing (goose, deer), not a part of one. */
  isOrganism(sense: Synset): boolean {
    return this.organism !== undefined && this.ancestors(sense).has(this.organism) && !this.isPart(sense);
  }

  /** An anatomical or plant part (foot, wing, gill, stem). */
  isPart(sense: Synset): boolean {
    const ancestors = this.ancestors(sense);
    return this.parts.some((part) => part === sense.id || ancestors.has(part));
  }

  /** A developmental stage of an organism (larva, pupa, nymph, young animal). */
  isLifeStage(sense: Synset): boolean {
    const ancestors = this.ancestors(sense);
    return this.lifeStages.some((stage) => stage === sense.id || ancestors.has(stage));
  }
}

/** Words that end the clause a phrase belongs to when scanning backward. */
const CLAUSE_BOUNDARIES = new Set(["that", "which", "who", "used", "to", "is", "are", "was", "were"]);

/**
 * The words before `phrase` in the first definition containing it: `previous` is the three
 * words just before it, `clause` every word back to the start of its clause.
 */
function contextOf(phrase: string, texts: readonly string[]): { previous: string[]; clause: string[] } | null {
  const words = phrase.split(" ");
  for (const text of texts) {
    const tokens = text.toLowerCase().replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean);
    for (let i = 0; i + words.length <= tokens.length; i++) {
      if (words.every((word, k) => tokens[i + k] === word)) {
        let start = i;
        while (start > 0 && !CLAUSE_BOUNDARIES.has(tokens[start - 1] ?? "")) start--;
        return { previous: tokens.slice(Math.max(0, i - 3), i), clause: tokens.slice(start, i) };
      }
    }
  }
  return null;
}

/**
 * A definition phrase governed by "with"/"has"/"having" in its clause describes a feature
 * of the answer ("a waterbird with a broad flat bill and webbed feet", "a bag ... with
 * shoulder straps"), including coordinated phrases after the first.
 */
export function isFeaturePhrase(phrase: string, definitionTexts: readonly string[]): boolean {
  if (!phrase.includes(" ")) return false;
  const context = contextOf(phrase, definitionTexts);
  return context !== null && context.clause.some((word) => word === "with" || word === "has" || word === "having");
}

/**
 * A verb-object phrase from a definition ("stores water", "points north", "guides ships",
 * "drive nails"): the first word is a verb form (third-person "-s", or after "to"/"that"/
 * "which"), it is not an adjective or "-ing"/"-ed" modifier, and the second word is a noun.
 */
export function isVerbObjectPhrase(phrase: string, definitionTexts: readonly string[], wordnet: WordNet, morphology: Morphology): boolean {
  const words = phrase.split(" ");
  if (words.length !== 2) return false;
  const [verb = "", object = ""] = words;
  if (/(ing|ed)$/.test(verb)) return false;
  const base = morphology.lemma(verb);
  const hasVerbSense = wordnet.senses(base, "verb").length > 0;
  const isAdjective = wordnet.senses(verb, "adj").length > 0;
  const objectIsNoun = wordnet.senses(object, "noun").length > 0 || wordnet.senses(morphology.lemma(object), "noun").length > 0;
  if (!hasVerbSense || isAdjective || !objectIsNoun) return false;
  const context = contextOf(phrase, definitionTexts);
  const afterMarker = context !== null && ["to", "that", "which", "it"].includes(context.previous.at(-1) ?? "");
  return afterMarker || (verb.endsWith("s") && base !== verb);
}
