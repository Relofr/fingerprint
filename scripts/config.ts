/**
 * Every path, weight, and threshold used by the clue pipeline, in one place.
 * All weights and thresholds are experimental settings for calibration, not
 * established measures of clue quality.
 *
 *   SOURCING   what fetch:associations requests and how candidates are assembled
 *   SCORING    how validate:associations scores candidates
 *   SELECTION  how generate:games picks and orders six clues
 */
import path from "node:path";

const SCRIPTS = path.resolve("scripts");

/**
 * Optional answer batch, kept separate from the main word list: `--batch=<name>` (or
 * PIPELINE_BATCH) reads scripts/batches/<name>/{words,word-definitions}.json and writes its
 * own preview and build files. Caches are shared. Without it, the main list is used.
 */
const batchFlag = process.argv.find((arg) => arg.startsWith("--batch="))?.slice("--batch=".length);
export const BATCH = (batchFlag ?? process.env.PIPELINE_BATCH ?? "").trim() || null;
const INPUT_DIR = BATCH ? path.join(SCRIPTS, "batches", BATCH) : SCRIPTS;

/**
 * Description evidence mode (see SOURCING.descriptionEvidence). Default "cached" (no description requests). When given
 * explicitly with --description-evidence=<mode> (or PIPELINE_DESCRIPTION_EVIDENCE), build
 * files go to build/[batch/]description-<mode>/ and the preview to
 * games-preview.description-<mode>.json, so approaches can be compared side by side.
 */
export const DESCRIPTION_EVIDENCE_MODES = ["fetch", "cached", "withheld"] as const;
export type DescriptionEvidence = (typeof DESCRIPTION_EVIDENCE_MODES)[number];
const evidenceFlag = (
  process.argv.find((arg) => arg.startsWith("--description-evidence="))?.slice("--description-evidence=".length) ??
  process.env.PIPELINE_DESCRIPTION_EVIDENCE ??
  ""
).trim();
if (evidenceFlag && !(DESCRIPTION_EVIDENCE_MODES as readonly string[]).includes(evidenceFlag)) {
  throw new Error(`--description-evidence must be one of: ${DESCRIPTION_EVIDENCE_MODES.join(", ")} (got "${evidenceFlag}").`);
}
const DESCRIPTION_EVIDENCE: DescriptionEvidence = (evidenceFlag || "cached") as DescriptionEvidence;
const VARIANT = evidenceFlag ? `description-${evidenceFlag}` : null;

const BUILD_DIR = path.join(SCRIPTS, "build", ...(BATCH ? [BATCH] : []), ...(VARIANT ? [VARIANT] : []));
const PREVIEW_NAME = VARIANT ? `games-preview.${VARIANT}.json` : "games-preview.json";

export const PATHS = {
  words: path.join(INPUT_DIR, "words.json"),
  definitions: path.join(INPUT_DIR, "word-definitions.json"),
  dictionary: path.resolve("src/data/dictionary/words.txt"),
  /** Local caches (git-ignored, shared by all batches): raw Datamuse responses and embeddings. */
  datamuseCache: path.join(SCRIPTS, "cache/datamuse.json"),
  embeddingCache: path.join(SCRIPTS, "cache"),
  /** Local build outputs (git-ignored): scored candidates and reports. */
  validated: path.join(BUILD_DIR, "associations-validated.json"),
  validationReport: path.join(BUILD_DIR, "validation-report.json"),
  generationReport: path.join(BUILD_DIR, "game-generation-report.json"),
  /** Preview games (words only; safe to commit). Never the production file. */
  preview: path.join(INPUT_DIR, PREVIEW_NAME),
  previousPreview: BATCH ? path.join(INPUT_DIR, "games-preview.previous.json") : path.join(SCRIPTS, "games-preview.baseline.json"),
};

export const RELATIONSHIP_TYPES = [
  "physical_feature", "behavior", "function", "material", "habitat", "category",
  "context", "cultural_reference", "related_object", "synonym", "unknown",
] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];
export type PrototypeType = Exclude<RelationshipType, "synonym" | "unknown">;

export const CHARACTERISTIC_TYPES: readonly RelationshipType[] = ["physical_feature", "behavior", "function", "material"];
/** Relationships that describe the answer itself (characteristics plus habitat). */
export const DESCRIPTIVE_TYPES: readonly RelationshipType[] = [...CHARACTERISTIC_TYPES, "habitat"];

// ---------------------------------------------------------------------------

export const SOURCING = {
  /** Primary source: rel_trg ("duck" -> "quack"), top results after basic filtering. */
  primaryMax: 100,
  primaryResults: 1000,
  primaryMinFrequency: 0.05,

  /** Supplemental relation endpoints and how many results to take from each. */
  relationEndpoints: { rel_jjb: 40, rel_com: 30, rel_par: 30, rel_spc: 20, rel_gen: 40 } as Record<string, number>,
  mlMax: 60,
  mlDefinitionMax: 60,
  /** Datamuse accepts up to 5 topic words. */
  mlTopics: 5,

  /** Normalized score given to words taken from the intended definitions. */
  definitionSourceScore: 0.75,
  /** Same weight for words from the enriched description (no extra preference for authored text). */
  descriptionSourceScore: 0.75,
  /** Bonus per additional independent source, capped. */
  multiSourceBonus: 0.05,
  multiSourceBonusCap: 0.15,

  maxClueLength: 30,
  maxClueWords: 3,

  /**
   * Phrase extraction from definitions and descriptions (scripts/lib/phrases.ts).
   * preventionVerbs: "prevent X from <gerund>" yields "prevents <gerund>".
   */
  phrases: { preventionVerbs: ["prevent", "stop"] as string[] },

  /**
   * Datamuse evidence for candidates that come only from an enriched description:
   *   fetch     request spelling lookups and reverse lookups for them (~60 requests per answer)
   *   cached    default: no description-related requests; use cached responses when present
   *   withheld  no description-related requests and ignore cached ones (simulates a
   *             fresh answer; used to compare approaches)
   * Override with --description-evidence=<mode> (outputs then go to a separate folder).
   */
  descriptionEvidence: DESCRIPTION_EVIDENCE,

  /** Collocations: strongest single-word candidates used as seeds, and words kept per seed. */
  collocationSeeds: 30,
  collocationResults: 50,
  collocationsPerSeed: 2,
  /**
   * A collocation is kept only when the following word is itself a candidate for the answer
   * and ranks in the top N words that follow the seed (deep or unrelated followers produced
   * fragments like "giant water" and "rain forest").
   */
  collocationMaxRank: 5,
  /** Parts of speech a collocation seed may have (its first Datamuse tag). */
  collocationSeedPos: ["adj"] as string[],

  /** Reverse lookups (rel_trg of the clue): list size, and how many non-primary candidates get one. */
  reverseMax: 100,
  reverseLookupsPerAnswer: 40,
  /** Primary (rel_trg) candidates that get a requested reverse lookup, strongest first. */
  reverseLookupsPrimary: 40,
  /** Results counted when measuring how much of a clue's reverse list the answer holds. */
  reverseShareTop: 10,

  /** Corpus frequency (per million) at which a rule-generated plural counts as attested. */
  minPluralFrequency: 0.05,
};

// ---------------------------------------------------------------------------

export const SCORING = {
  embedding: { batchSize: 64, saveEvery: 8192 },
  /** WordNet senses embedded per clue (for disambiguating the clue itself). */
  glossesPerClue: 12,

  maxClueLength: 30,
  allowedPartsOfSpeech: ["n", "v", "adj"],

  /** Answer senses at least this similar to the intended definition count as intended. */
  sameSenseSimilarity: 0.45,
  /** A sense that mentions the answer word counts as intended only above this similarity. */
  mentionSenseSimilarity: 0.35,
  /** Unintended: best alternative-sense match beats the intended match by this margin... */
  senseMargin: 0.03,
  /** ...and is at least this similar to that alternative sense. */
  alternativeMinSimilarity: 0.35,
  /** Gap (beyond the margin) at which the unintended-sense penalty is at its maximum. */
  unintendedFullGap: 0.15,
  unintendedMaxPenalty: 0.6,

  /** Relevance mix before percentile normalization. */
  semanticMix: { definition: 0.7, word: 0.3 },

  /**
   * Familiarity is a soft estimate from corpus frequency, SCOWL size level (the smallest
   * SCOWL list containing the word: 10 = most common), WordNet polysemy (common words tend
   * to have many senses; compounds use their parts), dictionary presence, and source
   * agreement. Low frequency alone never rejects a word.
   */
  familiarity: {
    lowFrequency: 0.1,
    highFrequency: 30,
    unknownFrequencyScore: 0.3,
    polysemySaturation: 8,
    /** SCOWL level -> score; words in no list up to 70 score `scowlAbsent`. Phrases use their rarest word. */
    scowlScores: { 10: 1, 20: 1, 35: 1, 40: 0.85, 50: 0.65, 55: 0.5, 60: 0.35, 70: 0.15 } as Record<number, number>,
    scowlAbsent: 0.1,
    // Polysemy is down-weighted: technical words with many senses ("jigger", "pinion") looked familiar.
    weights: { frequency: 0.25, scowl: 0.45, polysemy: 0.05, wordnet: 0.1, dictionary: 0.05, sources: 0.1 },
  },
  /** Familiarity below this adds a mild "obscure" penalty (never a rejection). */
  obscureFamiliarity: 0.3,
  /** Unknown to WordNet and the dictionary and rarer than this: unrecognized (rejected). */
  unrecognizedFrequency: 0.3,

  /**
   * Specialist vocabulary, from WordNet domain tags on the clue's sense that matches the
   * answer: a technical topic, a dated usage, or a regional variety. Exempt when the
   * answer's own sense carries the same domain (nautical words for "anchor").
   */
  specialist: {
    topics: [
      "zoology", "botany", "anatomy", "medicine", "pathology", "chemistry", "physics", "geology", "mineralogy",
      "biology", "biochemistry", "genetics", "mathematics", "geometry", "architecture", "heraldry", "law",
      "military", "linguistics", "grammar", "computer science", "electronics", "engineering", "mechanics",
      "astronomy", "meteorology", "surgery", "pharmacology", "psychiatry", "taxonomy", "entomology", "ornithology",
    ],
    usages: ["archaism", "archaicism", "obsolete"],
    regions: ["britain", "united kingdom", "uk", "scotland", "ireland", "australia", "new zealand", "south africa", "india"],
    familiarityFactor: 0.6,
  },
  /**
   * Secondary sense: the clue fits the answer only through a later, rarer WordNet sense
   * ("beetle" as a mallet): the matching sense is untagged in WordNet's corpus while the
   * clue's first sense is tagged, it matches the answer clearly better, and the bare word
   * is not itself associated with the answer (bare-word similarity below maxWordSimilarity).
   * A rarer sense alone is not enough: "quack" (duck's call) stays valid.
   */
  secondarySense: { minIndex: 1, minGap: 0.12, maxWordSimilarity: 0.4 },

  generic: {
    specificityPercentile: 0.12,
    highFrequency: 150,
    highFrequencySpecificityPercentile: 0.35,
  },
  /** Vague filler (general English, not answer-specific): rejected outright. */
  vagueWords: [
    "thing", "things", "stuff", "object", "item", "items", "part", "parts", "piece", "way", "lot",
    "kind", "type", "sort", "use", "good", "bad", "big", "small", "large", "little", "new", "old",
    "great", "nice", "many", "much", "other", "various", "different", "common", "usual", "general",
    "certain", "whole", "same", "time", "place", "area", "day", "year", "someone", "something",
    "creature", "creatures", "animal", "animals", "organism", "food",
  ],

  /** Phrases ending in one of these say nothing specific ("heavy object", "sea creature"): rejected as vague. */
  vagueHeads: ["object", "objects", "thing", "things", "item", "items", "piece", "part", "stuff", "creature", "creatures", "animal", "animals", "device", "kind", "type", "sort", "place", "area"],
  /**
   * Answer categories where a clue naming another member is a different thing of the same
   * kind (gull for penguin). Not noun.artifact: it spans every man-made thing (nails, chain).
   */
  sameKindCategories: ["noun.animal", "noun.plant"],
  /**
   * A single word found only through Datamuse, whose reverse lookup does not return the answer,
   * and with little descriptive evidence is filler ("zone", "main" for island): rejected.
   */
  unsupported: { maxDescriptive: 0.15 },
  /** Common senses of a Datamuse-only clue checked for naming another organism (leopard for elephant). */
  organismSenses: 2,
  /** Any clue sharing a hypernym within this many steps of the answer is another thing of the same kind. */
  sameKindDepth: 2,
  /** Noun senses of a clue checked for being another thing of the same kind ("beaver" the hat, the fur, the rodent). */
  siblingSenses: 5,

  /** Prototype descriptions embedded for relationship classification. */
  prototypes: {
    physical_feature: "a body part, physical feature, shape, color, pattern, or visible characteristic, such as wings, legs, a beak, a handle, a shell, stripes",
    behavior: "an action or behavior something does by itself, such as swimming, flying, erupting, crawling, flowing, growing",
    function: "the purpose or use of a tool or object, what people use it for, such as cutting, shelter, navigation, lighting, carrying",
    material: "a material or substance something is made of, such as wood, metal, wax, rubber, cloth, stone, glass",
    habitat: "a place, environment, or habitat where something lives or is found, such as ocean, desert, forest, pond, coast, mountain",
    category: "a general class or kind of thing, such as animal, bird, tool, plant, instrument, building, fungus",
    context: "a situation, season, event, or activity in which something appears, such as winter, holiday, camping, school, night",
    cultural_reference: "a famous fictional character, person, brand, film, book, song, or story",
    related_object: "a separate object or creature commonly found or used together with something else",
  } satisfies Record<PrototypeType, string>,

  relationship: {
    lexnamePrior: 0.12,
    sourcePrior: 0.1,
    wordnetConfidence: 0.85,
    heuristicMaxConfidence: 0.75,
    /** Raised from 0.12, then 0.22: weakly typed clues ("pull" as function, "camera" as related) become unknown. */
    minScore: 0.3,
    /** A descriptive type inferred from prototypes alone needs at least this definition similarity. */
    minTypedDefinitionSimilarity: 0.4,
    synonymWordSimilarity: 0.75,
  },

  /** Relationship priority for distinctiveness (features over related objects). */
  typePriority: {
    physical_feature: 1, behavior: 1, function: 1, material: 0.9, habitat: 0.75,
    context: 0.6, cultural_reference: 0.6, category: 0.5, unknown: 0.5, synonym: 0.4, related_object: 0.35,
  } satisfies Record<RelationshipType, number>,
  distinctiveness: { type: 0.5, specificity: 0.5 },

  /**
   * Unified clue strength (see scripts/lib/strength.ts): reverse-association evidence where
   * cached, blended with a ridge model calibrated on that evidence; the model alone otherwise.
   * No fixed values for phrases or definition clues.
   */
  strength: { reverseStrengthWeight: 0.6, reverseShareWeight: 0.4, shareScale: 3, evidenceWeight: 0.7, ridge: 1, crossAnswerPenalty: 0.3 },

  /** Clue-quality weights (validationScore); difficulty is kept separate. */
  weights: { relevance: 0.35, distinctiveness: 0.2, specificity: 0.15, association: 0.2, familiarity: 0.1 },
  /** secondarySense is a soft penalty only: a rarer WordNet sense is not unfamiliar to people. */
  penalties: { generic: 0.75, obscure: 0.9, specialist: 0.7, secondarySense: 0.85 },
  thresholds: { accepted: 55, needsReview: 42 },
  /** A low score is rejected only if it still fails with this neutral relevance/specificity. */
  neutralSemantic: 0.5,
  reviewCaps: ["unintended_sense", "not_in_dictionary"],

  dedup: { lemmaMinSimilarity: 0.35, derivationMinSimilarity: 0.45, stemMinSimilarity: 0.55 },
};

// ---------------------------------------------------------------------------

export const SELECTION = {
  clueCount: 6,
  maxClueLength: 30,

  /** Pool requirements. Secondary senses are a score penalty in validation, not an exclusion. */
  poolStatuses: ["accepted"] as string[],
  excludeReasons: ["generic", "unintended_sense", "low_relevance", "not_in_dictionary", "specialist_term"],
  minRelevance: 0.5,
  /** Lowered from 0.6: it excluded good descriptive clues (handle, reef, hiking). */
  minSpecificity: 0.5,
  /** Recalibrated from 0.4 when SCOWL levels joined the familiarity estimate (scale moved up). */
  minFamiliarity: 0.5,
  /**
   * Related objects and cultural references need real evidence about the intended meaning:
   * a WordNet relation, or definition similarity at least this high (bare-word similarity
   * alone is not enough: "daisy" for duck, "goblin" for octopus).
   */
  minRelatedDefinitionSimilarity: 0.5,
  /** Lone adjectives/verbs need more specificity; at most this many adjectives per game. */
  modifierMinSpecificity: 0.85,
  maxAdjectives: 1,
  /** A clue also listed for more than this share of the other answers is generic. */
  maxCrossAnswerShare: 0.15,

  /** First clue: meaningful (familiar, relevant, good) but challenging (strength in range). */
  opener: {
    minFamiliarity: 0.55, minRelevance: 0.6, minQuality: 0.6, minStrength: 0.03, maxStrength: 0.15,
    /** The first clue must say something about the answer: not untyped, not a lone verb ("pull"). */
    excludeTypes: ["unknown", "cultural_reference"] as RelationshipType[],
  },
  /** Final clue: the strongest descriptive clue, at least this strong on the unified scale. */
  closer: {
    /** About the 60th percentile of accepted clues on the unified scale (median ~0.14). */
    minStrength: 0.2,
    /**
     * ...or descriptive quality at least this high (Scores.descriptive: an accurate,
     * distinctive feature/behavior/function/material without association evidence).
     */
    minDescriptive: 0.3,
    /** The final clue must be a word most players know. */
    minFamiliarity: 0.6,
    excludeTypes: ["category", "related_object", "cultural_reference", "context", "unknown"] as RelationshipType[],
  },
  /** Bounded retries over the strongest final clues and best first clues. */
  retries: { closers: 4, openers: 4 },

  maxPerType: { synonym: 1, related_object: 1, category: 1, cultural_reference: 1 } as Partial<Record<RelationshipType, number>>,
  /** Clues sourced only from the answer's definition (paraphrases) allowed per game. */
  maxDefinitionOnly: 2,
  minCharacteristic: 2,
  /** At least this many clues that describe the answer (DESCRIPTIVE_TYPES; unknown never counts). */
  minDescriptive: 3,
  minDistinctTypes: 4,
  /** Clues more similar than this (bare-word cosine) are redundant. */
  maxPairSimilarity: 0.65,

  mmr: { lambda: 0.7, sameTypePenalty: 0.08 },
  /** Cumulative strength: how much similarity to earlier clues discounts a clue's contribution. */
  redundancyDiscount: 0.8,
};
