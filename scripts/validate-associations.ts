/**
 * Semantic clue validation.
 *
 *   input:  scripts/candidates-expanded.json     (from expand-candidates.ts)
 *           src/data/dictionary/words.txt        (recognizable-word check)
 *           WordNet (wordnet-db, local)          (senses, lexical categories, relations)
 *   output: scripts/associations-validated.json  (every candidate, with all scores)
 *           scripts/validation-report.json       (summary for calibration)
 *   cache:  scripts/embedding-cache.json         (embeddings by text; safe to delete)
 *
 * For each candidate this estimates, independently:
 *   relevance        closeness to the intended meaning (definition and answer word)
 *   familiarity      soft signal: frequency, WordNet/dictionary presence, source support
 *   specificity      closer to this answer's meaning than to other answers' meanings
 *   distinctiveness  specificity plus relationship-type priority (features > objects)
 *   guessability     reverse association strength and share, minus competing answers
 *   difficulty       1 - guessability/familiarity mix (not derived from similarity)
 * and a relationshipType (physical_feature, behavior, function, material, habitat,
 * category, context, cultural_reference, related_object, synonym, unknown), which is
 * an estimate with a confidence, not a fact.
 *
 * Intended meaning: the answer's other senses (WordNet and Datamuse/Wiktionary) are
 * alternatives. A clue whose best match is an alternative sense ("reporter" for anchor,
 * "pistol" for hammer) is penalized and capped at needs_review. No answer-specific lists.
 *
 * Duplicate concepts (goose/geese, erupt/eruption, harbor/harbour) are grouped by
 * lemma, WordNet derivation, and stem, each merge confirmed by embedding similarity
 * so words that merely share a stem stay apart. The strongest member represents the
 * group; the others stay in the output, marked duplicate_concept.
 *
 * All weights and thresholds are experimental settings for calibration. Embedding
 * signals alone never reject a candidate (at worst: needs_review). Resuming: the
 * embedding cache is saved as it grows; scoring itself takes seconds.
 */
import path from "node:path";
import type { ExpandedCandidate, ExpandedEntry } from "./expand-candidates.ts";
import { clamp01, loadWordList, normalize, percentileOf, quantiles, readJSON, round, saveJSON } from "./lib/common.ts";
import { cosine, EmbeddingStore, MODEL } from "./lib/embeddings.ts";
import { loadGlasgowNorms, senseLabels, senseText, type Norm, type SenseLabel } from "./lib/familiarity.ts";
import { Morphology, pluralForms } from "./lib/morphology.ts";
import { assertShape, SCHEMA_VERSIONS, SchemaError, type ShapeSpec } from "./lib/schema.ts";
import { answerRelations, WordNet, type AnswerRelations, type Synset } from "./lib/wordnet.ts";

const DIR = path.resolve("scripts");
const INPUT = path.join(DIR, "candidates-expanded.json");
const OUTPUT = path.join(DIR, "associations-validated.json");
const REPORT = path.join(DIR, "validation-report.json");
const CACHE = path.join(DIR, "embedding-cache.json");
const DICTIONARY = path.resolve("src/data/dictionary/words.txt");
const GLASGOW = path.join(DIR, "data/glasgow-norms/download/13428_2018_1099_MOESM2_ESM.csv");

export const RELATIONSHIP_TYPES = [
  "physical_feature", "behavior", "function", "material", "habitat", "category",
  "context", "cultural_reference", "related_object", "synonym", "unknown",
] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];
type PrototypeType = Exclude<RelationshipType, "synonym" | "unknown">;

export const CONFIG = {
  embedding: { batchSize: 64, saveEvery: 4096 },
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

  familiarity: {
    /** Frequencies (per million) mapped to 0..1 on a log scale. */
    lowFrequency: 0.1,
    highFrequency: 30,
    /** Used when Datamuse has no frequency for the word. */
    unknownFrequencyScore: 0.3,
    /** WordNet sense count at which polysemy familiarity saturates. */
    polysemySaturation: 8,
    weights: { frequency: 0.4, polysemy: 0.2, wordnet: 0.15, dictionary: 0.1, sources: 0.15 },
  },
  /**
   * Glasgow Norms (human familiarity and age-of-acquisition ratings, 1-7) when the word
   * is rated; otherwise the estimate above, scaled down slightly since the norms cover
   * the most common ~5,500 words.
   */
  glasgow: { familiarityWeight: 0.65, ageWeight: 0.35, normShare: 0.7, unratedFactor: 0.9 },
  /**
   * Specialist vocabulary: the clue's sense that matches the answer carries a specialist,
   * dated, or regional Wiktionary label, or most of its senses do. Words people rate as
   * familiar (Glasgow FAM >= knownFamiliarity) are exempt.
   */
  specialist: { labeledShare: 0.75, knownFamiliarity: 4.5, familiarityFactor: 0.6 },
  /**
   * Secondary sense: the clue only fits through a later, less common sense ("beetle" as a
   * mallet). Flagged when the matching Wiktionary sense is at or past this index and
   * clearly closer to the answer than the clue's primary sense.
   */
  secondarySense: { minIndex: 2, minGap: 0.12 },
  /** Familiarity below this adds a mild "obscure" penalty (never a rejection). */
  obscureFamiliarity: 0.3,
  /** Unknown to WordNet and the dictionary and rarer than this: unrecognized (rejected). */
  unrecognizedFrequency: 0.3,

  generic: {
    /** Specificity percentile below this is generic. */
    specificityPercentile: 0.12,
    /** Very common words need more specificity to avoid being generic. */
    highFrequency: 150,
    highFrequencySpecificityPercentile: 0.35,
  },
  /** Vague filler (general English, not answer-specific): rejected outright. */
  vagueWords: [
    "thing", "things", "stuff", "object", "item", "items", "part", "parts", "piece", "way", "lot",
    "kind", "type", "sort", "use", "good", "bad", "big", "small", "large", "little", "new", "old",
    "great", "nice", "many", "much", "other", "various", "different", "common", "usual", "general",
    "certain", "whole", "same", "time", "place", "area", "day", "year", "someone", "something",
  ],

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
    /** WordNet lexicographer category -> type prior. */
    lexnamePrior: 0.12,
    /** Datamuse endpoint -> type prior. */
    sourcePrior: 0.1,
    /** Confidence for a direct WordNet relation (part, substance, hypernym...). */
    wordnetConfidence: 0.85,
    /** Confidence ceiling for heuristic classifications. */
    heuristicMaxConfidence: 0.75,
    /** Below this best score the type is unknown. */
    minScore: 0.12,
    /** Bare-word similarity at which an ml result counts as a synonym. */
    synonymWordSimilarity: 0.75,
  },

  /** Relationship priority for distinctiveness (features over related objects). */
  typePriority: {
    physical_feature: 1, behavior: 1, function: 1, material: 0.9, habitat: 0.75,
    context: 0.6, cultural_reference: 0.6, category: 0.5, unknown: 0.5, synonym: 0.4, related_object: 0.35,
  } satisfies Record<RelationshipType, number>,
  distinctiveness: { type: 0.5, specificity: 0.5 },

  guessability: {
    reverseStrength: 0.6,
    reverseShare: 0.4,
    /** Share of the clue's top reverse scores is multiplied by this, then capped at 1. */
    shareScale: 3,
    /** Each other answer in this set that also has the clue divides guessability by (1 + this). */
    crossAnswerPenalty: 0.3,
    /** When no reverse lookup was made. */
    unknownReverse: 0.3,
    /** Minimum guessability for phrases taken from the intended definition. */
    definitionFloor: 0.75,
    /** Minimum guessability by relationship type. */
    typeFloors: { synonym: 0.8, category: 0.45 } as Partial<Record<RelationshipType, number>>,
  },
  difficulty: { guessability: 0.7, familiarity: 0.3 },

  /** Clue-quality weights (validationScore); difficulty is kept separate. */
  weights: { relevance: 0.35, distinctiveness: 0.2, specificity: 0.15, association: 0.2, familiarity: 0.1 },
  penalties: { generic: 0.75, obscure: 0.9, specialist: 0.7, secondarySense: 0.8 },
  thresholds: { accepted: 55, needsReview: 42 },
  /** A low score is rejected only if it still fails with this neutral relevance/specificity. */
  neutralSemantic: 0.5,
  reviewCaps: ["unintended_sense", "not_in_dictionary"],

  dedup: { lemmaMinSimilarity: 0.35, derivationMinSimilarity: 0.45, stemMinSimilarity: 0.55 },
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ValidationStatus = "accepted" | "needs_review" | "rejected";

type Reason =
  // Hard: always rejected.
  | "too_long" | "invalid_characters" | "contains_answer" | "answer_variant" | "answer_component"
  | "unrecognized" | "part_of_speech" | "vague" | "taxonomic_name" | "duplicate_concept"
  // Soft: penalty and/or needs_review cap.
  | "not_in_dictionary" | "obscure" | "specialist_term" | "secondary_sense" | "generic" | "unintended_sense"
  | "low_relevance" | "low_validation_score";

const HARD: ReadonlySet<Reason> = new Set([
  "too_long", "invalid_characters", "contains_answer", "answer_variant", "answer_component",
  "unrecognized", "part_of_speech", "vague", "taxonomic_name", "duplicate_concept",
]);

export interface Scores {
  relevance: number;
  familiarity: number;
  specificity: number;
  distinctiveness: number;
  guessability: number;
  difficulty: number;
}

export interface ValidatedAssociation extends Omit<ExpandedCandidate, "enriched"> {
  enriched?: ExpandedCandidate["enriched"];
  lemma: string;
  bestGloss: string | null;
  bestSenseCategory: string | null;
  /** Wiktionary sense that best matches the intended meaning, its index, and labels. */
  wiktionarySense: string | null;
  wiktionarySenseIndex: number | null;
  senseLabels: SenseLabel[];
  familiaritySource: "glasgow" | "estimate";
  glasgowFamiliarity: number | null;
  ageOfAcquisition: number | null;
  /** Human association strength: not available (no openly licensed dataset). */
  humanAssociation: null;
  definitionSimilarity: number;
  wordSimilarity: number;
  alternativeSimilarity: number | null;
  alternativeDefinition: string | null;
  specificityRaw: number;
  crossAnswerCount: number;
  scores: Scores;
  semanticScore: number;
  relationshipType: RelationshipType;
  relationshipConfidence: number;
  relationshipEvidence: string;
  duplicateOf: string | null;
  duplicates: string[];
  validationScore: number;
  validationStatus: ValidationStatus;
  rejectionReasons: Reason[];
}

export interface ValidatedEntry {
  schemaVersion: number;
  word: string;
  definition: string;
  answerKind: "natural" | "artifact";
  intendedSense: string | null;
  definitionTexts: string[];
  inflections: ExpandedEntry["inflections"];
  alternativeDefinitions: string[];
  counts: Record<ValidationStatus, number>;
  associations: ValidatedAssociation[];
}

interface AnswerContext {
  answer: string;
  entry: ExpandedEntry;
  answerStem: string;
  plurals: string[];
  parts: string[];
  intendedTexts: string[];
  alternatives: string[];
  synset: Synset | null;
  relations: AnswerRelations | null;
  kind: "natural" | "artifact";
}

/** Raw signals computed before cross-candidate normalization. */
interface Raw {
  candidate: ExpandedCandidate;
  context: AnswerContext;
  lemma: string;
  reasons: Reason[];
  senses: Synset[];
  bestSense: Synset | null;
  intendedSim: number;
  primarySim: number;
  wordSim: number;
  altSim: number | null;
  altDefinition: string | null;
  specificityRaw: number;
  relevanceRaw: number;
  familiarity: number;
  known: { wordnet: boolean; dictionary: boolean };
  norm: Norm | null;
  wiktionary: { index: number; text: string; labels: SenseLabel[]; gap: number } | null;
  labeledShare: number;
}

/** Fields this script reads from candidates-expanded.json (schema version 2). */
const EXPANDED_SHAPE: ShapeSpec = {
  file: INPUT,
  remedy: '"npm run expand:candidates" (cached Datamuse responses are reused)',
  entryFields: ["word", "definition", "definitionTexts", "senses", "inflections", "sourceCounts", "candidates"],
  itemsKey: "candidates",
  itemFields: ["word", "sources", "endpoints", "sourceScore", "partsOfSpeech", "frequency", "proper", "synonym", "reverse"],
};

/**
 * Glasgow Norms are optional: without the file, familiarity falls back to the
 * frequency/WordNet estimate for every word (familiaritySource "estimate").
 */
async function loadOptionalNorms(file: string): Promise<Map<string, Norm>> {
  try {
    return await loadGlasgowNorms(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    console.warn(`Glasgow Norms not found at ${file}; using estimated familiarity only (see THIRD_PARTY_NOTICES.md).`);
    return new Map();
  }
}

// ---------------------------------------------------------------------------
// Answer context
// ---------------------------------------------------------------------------

const NATURAL_LEXNAMES = new Set(["noun.animal", "noun.plant", "noun.object", "noun.phenomenon", "noun.body", "noun.location"]);

/** Rough stem for spotting derived forms (volcano -> volcan, cactus -> cact). */
function crudeStem(word: string): string {
  for (const suffix of ["us", "um", "es", "s", "y", "e", "o", "a"]) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) return word.slice(0, -suffix.length);
  }
  return word;
}

function compoundParts(answer: string, wordnet: WordNet): string[] {
  const parts = new Set<string>();
  for (let i = 4; i <= answer.length - 3; i++) {
    const [left, right] = [answer.slice(0, i), answer.slice(i)];
    if (wordnet.has(left) && wordnet.has(right)) {
      parts.add(left);
      parts.add(right);
    }
  }
  return [...parts];
}

function buildContext(entry: ExpandedEntry, wordnet: WordNet, store: EmbeddingStore): AnswerContext {
  const answer = normalize(entry.word);
  const definition = store.get(entry.definition);
  const answerPattern = new RegExp(`\\b${answer}\\b`);

  // Intended WordNet sense: the noun sense closest to the intended definition.
  const nounSenses = wordnet.senses(answer, "noun").map((sense) => wordnet.synset(sense.id));
  let synset: Synset | null = null;
  let best = -Infinity;
  for (const candidate of nounSenses) {
    const similarity = cosine(store.get(candidate.gloss), definition);
    if (similarity > best) [best, synset] = [similarity, candidate];
  }

  const intendedTexts = [entry.definition];
  const alternatives: string[] = [];
  const consider = (text: string, derivedFromIntended: boolean) => {
    if (!text || intendedTexts.includes(text) || alternatives.includes(text)) return;
    const similarity = cosine(store.get(text), definition);
    // Figurative/extended uses ("a violent outburst" for volcano) build on the intended
    // meaning, so clues matching them are not about another meaning: ignore them.
    if (/^\([^)]*\b(figurative|figuratively|by extension|metaphorically)\b[^)]*\)/i.test(text)) return;
    // Senses that derive from the intended sense, or mention the answer while staying
    // close to it ("to strike with a hammer"), describe the same thing.
    const mentionsAnswer = answerPattern.test(text.toLowerCase()) && similarity >= CONFIG.mentionSenseSimilarity;
    if (similarity >= CONFIG.sameSenseSimilarity || derivedFromIntended || mentionsAnswer) {
      intendedTexts.push(text);
    } else {
      alternatives.push(text);
    }
  };
  for (const sense of wordnet.senses(answer)) {
    const other = wordnet.synset(sense.id);
    const derived = synset !== null && other.pointers.some((pointer) => pointer.symbol === "+" && pointer.id === synset?.id);
    consider(other.gloss, other.id === synset?.id || derived);
  }
  for (const text of entry.senses) consider(text, false);

  return {
    answer,
    entry,
    answerStem: crudeStem(answer),
    plurals: pluralForms(answer),
    parts: compoundParts(answer, wordnet),
    intendedTexts,
    alternatives,
    synset,
    relations: synset ? answerRelations(wordnet, synset.id) : null,
    kind: synset && NATURAL_LEXNAMES.has(synset.lexname) ? "natural" : "artifact",
  };
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function ruleReasons(raw: Pick<Raw, "candidate" | "context" | "lemma" | "known">, morphology: Morphology): Reason[] {
  const reasons: Reason[] = [];
  const { candidate, context } = raw;
  const clue = candidate.word;
  const tokens = clue.split(/[\s-]+/).filter(Boolean);
  const { answer } = context;
  const answerLemma = morphology.lemma(answer);
  const answerStem = morphology.stemOf(answer);
  const derived = [...morphology.derivations(answerLemma)].filter((word) => word.slice(0, 3) === answer.slice(0, 3));

  if (clue.length >= CONFIG.maxClueLength) reasons.push("too_long");
  if (!/^[a-z][a-z' -]*$/.test(clue)) reasons.push("invalid_characters");

  if (clue.includes(answer)) {
    reasons.push("contains_answer");
  } else if (
    tokens.some((token) => {
      const lemma = morphology.lemma(token);
      return (
        lemma === answerLemma ||
        morphology.stemOf(token) === answerStem ||
        token.startsWith(context.answerStem) ||
        (context.answerStem.length >= 5 && token.includes(context.answerStem)) ||
        context.plurals.includes(token) ||
        derived.includes(lemma)
      );
    })
  ) {
    reasons.push("answer_variant");
  }

  if (tokens.some((token) => context.parts.some((part) => morphology.lemma(token) === morphology.lemma(part)))) {
    reasons.push("answer_component");
  }

  if (CONFIG.vagueWords.includes(clue)) reasons.push("vague");
  if (/^(order|family|genus|class|phylum|suborder|subfamily|superfamily|tribe) /.test(clue)) reasons.push("taxonomic_name");

  const frequency = candidate.frequency ?? 0;
  if (!raw.known.wordnet && !raw.known.dictionary) {
    reasons.push(frequency < CONFIG.unrecognizedFrequency && !candidate.proper ? "unrecognized" : "not_in_dictionary");
  }

  const tags = candidate.partsOfSpeech;
  if (tags.length > 0 && !tags.some((tag) => CONFIG.allowedPartsOfSpeech.includes(tag))) reasons.push("part_of_speech");

  return reasons;
}

/**
 * Soft familiarity estimate. Corpus frequency alone undervalues recognizable words
 * ("wingspan", "tentacle"), so it is mixed with WordNet polysemy (common words tend
 * to have many senses) and, for compounds of two words, the polysemy of the parts.
 */
function familiarityOf(
  candidate: ExpandedCandidate,
  known: Raw["known"],
  wordnet: WordNet,
  morphology: Morphology,
  norm: Norm | null,
  specialist: boolean,
): number {
  const estimate = estimatedFamiliarity(candidate, known, wordnet, morphology);
  const g = CONFIG.glasgow;
  let familiarity = estimate * g.unratedFactor;
  if (norm) {
    const rated =
      (g.familiarityWeight * ((norm.familiarity - 1) / 6) + g.ageWeight * ((7 - norm.ageOfAcquisition) / 6)) /
      (g.familiarityWeight + g.ageWeight);
    familiarity = g.normShare * rated + (1 - g.normShare) * estimate;
  }
  return clamp01(specialist ? familiarity * CONFIG.specialist.familiarityFactor : familiarity);
}

/** True when the clue reads as specialist, dated, or regional vocabulary. */
function isSpecialist(raw: Pick<Raw, "norm" | "wiktionary" | "labeledShare">): boolean {
  if (raw.norm && raw.norm.familiarity >= CONFIG.specialist.knownFamiliarity) return false;
  return (raw.wiktionary?.labels.length ?? 0) > 0 || raw.labeledShare >= CONFIG.specialist.labeledShare;
}

/** True when the clue fits the answer only through a later, less common sense. */
function isSecondarySense(raw: Pick<Raw, "wiktionary">): boolean {
  const sense = raw.wiktionary;
  return sense !== null && sense.index >= CONFIG.secondarySense.minIndex && sense.gap >= CONFIG.secondarySense.minGap;
}

function estimatedFamiliarity(candidate: ExpandedCandidate, known: Raw["known"], wordnet: WordNet, morphology: Morphology): number {
  const settings = CONFIG.familiarity;
  const frequencyScore =
    candidate.frequency === null
      ? settings.unknownFrequencyScore
      : clamp01(Math.log(Math.max(candidate.frequency, 1e-6) / settings.lowFrequency) / Math.log(settings.highFrequency / settings.lowFrequency));

  const polysemyOf = (word: string) =>
    clamp01(Math.log2(1 + wordnet.senses(morphology.lemma(word)).length) / Math.log2(1 + settings.polysemySaturation));
  const tokens = candidate.word.split(/[\s-]+/).filter(Boolean);
  let polysemy = Math.min(...tokens.map(polysemyOf));
  if (tokens.length === 1) {
    const word = tokens[0] ?? "";
    for (let i = 3; i <= word.length - 3; i++) {
      const [left, right] = [word.slice(0, i), word.slice(i)];
      if (wordnet.has(left) && wordnet.has(right)) polysemy = Math.max(polysemy, Math.min(polysemyOf(left), polysemyOf(right)));
    }
  }

  const sources = clamp01((candidate.endpoints.length - 1) / 2);
  const { weights } = settings;
  return clamp01(
    (weights.frequency * frequencyScore +
      weights.polysemy * polysemy +
      weights.wordnet * Number(known.wordnet) +
      weights.dictionary * Number(known.dictionary) +
      weights.sources * sources) /
      (weights.frequency + weights.polysemy + weights.wordnet + weights.dictionary + weights.sources),
  );
}

// ---------------------------------------------------------------------------
// Relationship classification
// ---------------------------------------------------------------------------

/** Answer categories where a clue of the same category is a different thing of the same kind. */
const SAME_KIND_CATEGORIES = new Set(["noun.animal", "noun.plant", "noun.artifact", "noun.food"]);

const LEXNAME_TYPES: Record<string, PrototypeType> = {
  "noun.body": "physical_feature", "noun.shape": "physical_feature", "noun.attribute": "physical_feature",
  "adj.all": "physical_feature", "adj.ppl": "physical_feature",
  "noun.substance": "material",
  "noun.location": "habitat", "noun.object": "habitat",
  "noun.animal": "related_object", "noun.plant": "related_object", "noun.artifact": "related_object", "noun.food": "related_object",
  "noun.person": "cultural_reference", "noun.communication": "cultural_reference",
  "noun.event": "context", "noun.time": "context", "noun.act": "context", "noun.state": "context",
  "noun.phenomenon": "context", "noun.process": "context", "noun.group": "context", "adj.pert": "context",
};

const SOURCE_TYPES: Record<string, PrototypeType> = {
  rel_com: "physical_feature", rel_spc: "category", rel_gen: "category", rel_par: "context", rel_jjb: "physical_feature",
};

interface Classification {
  type: RelationshipType;
  confidence: number;
  evidence: string;
}

function classify(raw: Raw, prototypes: Map<PrototypeType, Float32Array>, store: EmbeddingStore): Classification {
  const wordSim = raw.wordSim;
  const { candidate, context, senses, bestSense } = raw;
  const relations = context.relations;
  const settings = CONFIG.relationship;

  // 1. Direct WordNet relations of the answer's intended sense.
  if (relations) {
    const ids = new Set(senses.map((sense) => sense.id));
    const hit = (set: Set<string>) => [...ids].some((id) => set.has(id));
    const direct: [Set<string>, RelationshipType, string][] = [
      [relations.parts, "physical_feature", "WordNet: part of the answer (or its kind)"],
      [relations.substances, "material", "WordNet: substance of the answer"],
      [relations.ancestors, "category", "WordNet: hypernym of the answer"],
      [relations.subtypes, "category", "WordNet: kind of the answer"],
      [relations.wholes, "context", "WordNet: the answer is part of it"],
      [relations.siblings, "related_object", "WordNet: shares the answer's parent class"],
    ];
    for (const [set, type, evidence] of direct) {
      if (hit(set)) return { type, confidence: settings.wordnetConfidence, evidence };
    }
  }

  // 2. Synonyms in WordNet (rucksack for backpack), and other things of the same kind
  //    as the answer (gull for penguin, satchel for backpack): separate related objects.
  if (context.synset?.words.includes(candidate.word)) {
    return { type: "synonym", confidence: settings.wordnetConfidence, evidence: "WordNet: in the answer's synset" };
  }
  const answerCategory = context.synset?.lexname ?? "";
  if (
    bestSense?.pos === "noun" &&
    bestSense.lexname === answerCategory &&
    SAME_KIND_CATEGORIES.has(answerCategory) &&
    !candidate.endpoints.some((endpoint) => endpoint === "rel_spc" || endpoint === "rel_gen")
  ) {
    return { type: "related_object", confidence: 0.7, evidence: `same WordNet category as the answer (${answerCategory})` };
  }

  // 3. Strong tags.
  if (candidate.proper) return { type: "cultural_reference", confidence: 0.7, evidence: "Datamuse: proper noun" };
  if (candidate.synonym || (candidate.endpoints.includes("ml") && wordSim >= settings.synonymWordSimilarity)) {
    return { type: "synonym", confidence: 0.7, evidence: candidate.synonym ? "Datamuse: synonym tag" : "ml result very close to the answer word" };
  }

  // 4. Scored: prototype similarity plus lexical, source, and part-of-speech priors.
  const representation = bestSense ? store.get(bestSense.gloss) : store.get(candidate.word);
  const scores = new Map<PrototypeType, number>();
  for (const [type, vector] of prototypes) scores.set(type, cosine(representation, vector));
  const bump = (type: PrototypeType, amount: number) => scores.set(type, (scores.get(type) ?? 0) + amount);

  const actionType: PrototypeType = context.kind === "natural" ? "behavior" : "function";
  const lexname = bestSense?.lexname ?? "";
  if (lexname.startsWith("verb.")) bump(actionType, settings.lexnamePrior * 2);
  else if (LEXNAME_TYPES[lexname]) bump(LEXNAME_TYPES[lexname], settings.lexnamePrior);
  for (const endpoint of candidate.endpoints) {
    const type = SOURCE_TYPES[endpoint];
    if (type) bump(type, settings.sourcePrior);
  }
  const tags = candidate.partsOfSpeech;
  if (tags.length > 0 && tags.every((tag) => tag === "v")) bump(actionType, settings.sourcePrior);

  const ranked = [...scores].sort((a, b) => b[1] - a[1]);
  const [top, second] = [ranked[0], ranked[1]];
  if (!top || top[1] < settings.minScore) return { type: "unknown", confidence: 0.2, evidence: "no signal above threshold" };

  let [type] = top;
  let evidence = `prototype ${top[0]} (${round(top[1], 3)})${lexname ? `, sense category ${lexname}` : ""}`;
  // "category" needs hypernym-like evidence; otherwise it is a similar but separate thing.
  if (type === "category") {
    const inDefinition = normalize(context.entry.definition)
      .split(/[^a-z]+/)
      .some((token) => token === candidate.word || (token.endsWith(candidate.word) && candidate.word.length >= 4));
    if (!inDefinition && !candidate.endpoints.some((endpoint) => endpoint === "rel_spc" || endpoint === "rel_gen")) {
      type = "related_object";
      evidence += "; no hypernym evidence, treated as related object";
    }
  }
  const margin = top[1] - (second?.[1] ?? 0);
  return { type, confidence: round(Math.min(settings.heuristicMaxConfidence, 0.35 + margin * 4), 3), evidence };
}

// ---------------------------------------------------------------------------
// Deduplication
// ---------------------------------------------------------------------------

function deduplicate(items: ValidatedAssociation[], morphology: Morphology, store: EmbeddingStore): void {
  const parent = items.map((_, index) => index);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i] ?? i] ?? i;
    return i;
  };
  const similarity = (a: number, b: number) =>
    cosine(store.get(items[a]?.word ?? ""), store.get(items[b]?.word ?? ""));

  const mergeBuckets = (keyOf: (item: ValidatedAssociation) => string, minSimilarity: number) => {
    const buckets = new Map<string, number[]>();
    items.forEach((item, index) => {
      const key = keyOf(item);
      buckets.set(key, [...(buckets.get(key) ?? []), index]);
    });
    for (const members of buckets.values()) {
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          const [a, b] = [members[i] ?? 0, members[j] ?? 0];
          if (similarity(a, b) >= minSimilarity) parent[find(a)] = find(b);
        }
      }
    }
  };

  mergeBuckets((item) => morphology.lemmaKey(item.word), CONFIG.dedup.lemmaMinSimilarity);
  mergeBuckets((item) => morphology.stemKey(item.word), CONFIG.dedup.stemMinSimilarity);

  // WordNet derivations (erupt <-> eruption), single words sharing their first letters.
  const byLemma = new Map<string, number[]>();
  items.forEach((item, index) => byLemma.set(item.lemma, [...(byLemma.get(item.lemma) ?? []), index]));
  items.forEach((item, index) => {
    if (item.word.includes(" ")) return;
    for (const derived of morphology.derivations(item.lemma)) {
      if (derived === item.lemma || derived.slice(0, 3) !== item.lemma.slice(0, 3)) continue;
      for (const other of byLemma.get(derived) ?? []) {
        if (similarity(index, other) >= CONFIG.dedup.derivationMinSimilarity) parent[find(index)] = find(other);
      }
    }
  });

  const groups = new Map<number, number[]>();
  items.forEach((_, index) => groups.set(find(index), [...(groups.get(find(index)) ?? []), index]));
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const eligible = members.filter((index) => !items[index]?.rejectionReasons.some((reason) => HARD.has(reason)));
    const pool = eligible.length > 0 ? eligible : members;
    const representative = pool.reduce((best, index) =>
      (items[index]?.validationScore ?? 0) > (items[best]?.validationScore ?? 0) ? index : best,
    );
    const head = items[representative];
    if (!head) continue;
    for (const index of members) {
      const item = items[index];
      if (!item || index === representative) continue;
      item.duplicateOf = head.word;
      if (!item.rejectionReasons.includes("duplicate_concept")) item.rejectionReasons.push("duplicate_concept");
      head.duplicates.push(item.word);
    }
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const data = await readJSON<unknown>(INPUT, null);
  if (data === null) throw new SchemaError(`${INPUT} not found.
  Fix: run "npm run expand:candidates" first.`);
  assertShape(data, EXPANDED_SHAPE);
  const entries = data as ExpandedEntry[];

  console.log("Loading WordNet, dictionary, and embedding cache...");
  const wordnet = new WordNet();
  const dictionary = await loadWordList(DICTIONARY);
  const norms = await loadOptionalNorms(GLASGOW);
  const morphology = new Morphology(wordnet, dictionary);
  const store = await EmbeddingStore.load(CACHE);

  const knownOf = (word: string) => {
    const tokens = word.split(/[\s-]+/).filter(Boolean);
    return {
      wordnet: wordnet.has(word) || tokens.every((token) => wordnet.has(morphology.lemma(token))),
      dictionary: dictionary.has(word) || tokens.every((token) => dictionary.has(token)),
    };
  };
  /** WordNet senses for a clue: the phrase itself, or the lemma of a single word. */
  const sensesOf = (word: string): Synset[] => {
    const lemma = wordnet.has(word) ? word : word.includes(" ") ? "" : morphology.lemma(word);
    return lemma ? wordnet.senses(lemma).slice(0, CONFIG.glossesPerClue).map((sense) => wordnet.synset(sense.id)) : [];
  };

  // Everything that needs an embedding, embedded once (cached across runs).
  const texts = new Set<string>(Object.values(CONFIG.prototypes));
  for (const entry of entries) {
    const answer = normalize(entry.word);
    texts.add(answer);
    texts.add(entry.definition);
    for (const sense of entry.senses) texts.add(sense);
    for (const sense of wordnet.senses(answer)) texts.add(wordnet.synset(sense.id).gloss);
    for (const candidate of entry.candidates) {
      texts.add(candidate.word);
      for (const sense of candidate.wiktionary ?? []) texts.add(senseText(sense));
      for (const sense of sensesOf(candidate.word)) texts.add(sense.gloss);
    }
  }
  await store.ensure(texts, CONFIG.embedding);

  const prototypes = new Map<PrototypeType, Float32Array>(
    (Object.entries(CONFIG.prototypes) as [PrototypeType, string][]).map(([type, text]) => [type, store.get(text)]),
  );
  const contexts = entries.map((entry) => buildContext(entry, wordnet, store));
  const definitionVectors = contexts.map((context) => store.get(context.entry.definition));

  // How many answers each concept appears under (competing associations).
  const answersByLemma = new Map<string, Set<string>>();
  for (const context of contexts) {
    for (const candidate of context.entry.candidates) {
      const key = morphology.lemmaKey(candidate.word);
      answersByLemma.set(key, (answersByLemma.get(key) ?? new Set()).add(context.answer));
    }
  }

  // Pass 1: raw signals.
  console.log("Scoring...");
  const raws: Raw[] = [];
  contexts.forEach((context, contextIndex) => {
    const intended = context.intendedTexts.map((text) => store.get(text));
    const alternatives = context.alternatives.map((text) => store.get(text));
    const definition = definitionVectors[contextIndex] ?? store.get(context.entry.definition);
    const answerVector = store.get(context.answer);
    const others = definitionVectors.filter((_, index) => index !== contextIndex);

    for (const candidate of context.entry.candidates) {
      const senses = sensesOf(candidate.word);
      const reps = [store.get(candidate.word), ...senses.map((sense) => store.get(sense.gloss))];
      const maxOver = (targets: Float32Array[]) =>
        targets.length === 0 ? -1 : Math.max(...reps.flatMap((rep) => targets.map((target) => cosine(rep, target))));

      // The clue's best sense, from its main part of speech when it has senses in it
      // ("wax" the substance, not "to wax").
      const mainPos = ({ n: "noun", v: "verb", adj: "adj", adv: "adv" } as const)[
        (candidate.partsOfSpeech[0] ?? "") as "n" | "v" | "adj" | "adv"
      ];
      const posSenses = senses.filter((sense) => sense.pos === mainPos);
      let bestSense: Synset | null = null;
      let bestSenseSim = -Infinity;
      for (const sense of posSenses.length > 0 ? posSenses : senses) {
        const similarity = Math.max(...intended.map((target) => cosine(store.get(sense.gloss), target)));
        if (similarity > bestSenseSim) [bestSenseSim, bestSense] = [similarity, sense];
      }

      const intendedSim = maxOver(intended);
      const primarySim = maxOver([definition]);
      const wordSim = cosine(reps[0] ?? answerVector, answerVector);

      let altSim: number | null = null;
      let altDefinition: string | null = null;
      context.alternatives.forEach((text, index) => {
        const target = alternatives[index];
        if (!target) return;
        const similarity = Math.max(...reps.map((rep) => cosine(rep, target)));
        if (altSim === null || similarity > altSim) [altSim, altDefinition] = [similarity, text];
      });

      const otherMean = others.reduce((sum, vector) => sum + maxOver([vector]), 0) / Math.max(1, others.length);
      const known = knownOf(candidate.word);
      const lemma = morphology.lemmaKey(candidate.word);

      // Glasgow rating for the word (or its lemma), and the Wiktionary sense that
      // matches the intended meaning: which one it is and how it is labeled.
      const norm = norms.get(candidate.word) ?? norms.get(morphology.lemma(candidate.word)) ?? null;
      const wiktionarySenses = candidate.wiktionary ?? [];
      let wiktionary: Raw["wiktionary"] = null;
      if (wiktionarySenses.length > 0) {
        const sims = wiktionarySenses.map((sense) =>
          Math.max(...intended.map((target) => cosine(store.get(senseText(sense)), target))),
        );
        const index = sims.indexOf(Math.max(...sims));
        const text = wiktionarySenses[index] ?? "";
        wiktionary = { index, text, labels: senseLabels(text), gap: (sims[index] ?? 0) - (sims[0] ?? 0) };
      }
      const labeledShare =
        wiktionarySenses.length === 0
          ? 0
          : wiktionarySenses.filter((sense) => senseLabels(sense).length > 0).length / wiktionarySenses.length;

      const raw: Raw = {
        candidate,
        context,
        lemma,
        reasons: [],
        senses,
        bestSense,
        intendedSim,
        primarySim,
        wordSim,
        altSim,
        altDefinition,
        specificityRaw: primarySim - otherMean,
        relevanceRaw: CONFIG.semanticMix.definition * intendedSim + CONFIG.semanticMix.word * wordSim,
        familiarity: 0,
        known,
        norm,
        wiktionary,
        labeledShare,
      };
      raw.familiarity = familiarityOf(candidate, known, wordnet, morphology, norm, isSpecialist(raw));
      raw.reasons = ruleReasons(raw, morphology);
      raws.push(raw);
    }
  });

  // Pass 2: normalize and combine.
  const relevancePct = percentileOf(raws.map((raw) => raw.relevanceRaw));
  const specificityPct = percentileOf(raws.map((raw) => raw.specificityRaw));
  const { weights } = CONFIG;
  const totalWeight = weights.relevance + weights.distinctiveness + weights.specificity + weights.association + weights.familiarity;

  const validated = new Map<string, ValidatedAssociation[]>();
  /** Score with neutral embedding signals, used only to decide rejection below. */
  const neutralScores = new Map<ValidatedAssociation, number>();
  for (const raw of raws) {
    const { candidate, context } = raw;
    const reasons = [...raw.reasons];
    const relevance = relevancePct(raw.relevanceRaw);
    const specificity = specificityPct(raw.specificityRaw);
    const classification = classify(raw, prototypes, store);

    // Intended meaning.
    let senseFactor = 1;
    if (raw.altSim !== null && raw.altSim >= CONFIG.alternativeMinSimilarity) {
      const gap = raw.altSim - raw.intendedSim - CONFIG.senseMargin;
      if (gap > 0) {
        reasons.push("unintended_sense");
        senseFactor = 1 - CONFIG.unintendedMaxPenalty * clamp01(gap / CONFIG.unintendedFullGap);
      }
    }

    const frequency = candidate.frequency ?? 0;
    const generic =
      specificity < CONFIG.generic.specificityPercentile ||
      (frequency >= CONFIG.generic.highFrequency && specificity < CONFIG.generic.highFrequencySpecificityPercentile);
    if (generic) reasons.push("generic");
    if (raw.familiarity < CONFIG.obscureFamiliarity) reasons.push("obscure");
    const specialist = isSpecialist(raw);
    const secondary = isSecondarySense(raw);
    if (specialist) reasons.push("specialist_term");
    if (secondary) reasons.push("secondary_sense");
    if (relevance < 0.15) reasons.push("low_relevance");

    const distinctiveness =
      (CONFIG.distinctiveness.type * CONFIG.typePriority[classification.type] + CONFIG.distinctiveness.specificity * specificity) /
      (CONFIG.distinctiveness.type + CONFIG.distinctiveness.specificity);

    const crossAnswerCount = Math.max(0, (answersByLemma.get(raw.lemma)?.size ?? 1) - 1);
    const g = CONFIG.guessability;
    const reverse = candidate.reverse;
    // An empty reverse list (common for phrases) means "unknown", not "unguessable".
    const reverseKnown = reverse !== null && (reverse.rank !== null || reverse.competitors.length > 0);
    let guessability = reverseKnown
      ? (g.reverseStrength * reverse.strength + g.reverseShare * Math.min(1, reverse.share * g.shareScale)) / (g.reverseStrength + g.reverseShare)
      : g.unknownReverse;
    guessability /= 1 + g.crossAnswerPenalty * crossAnswerCount;
    // Paraphrases of the definition, synonyms, and categories give a lot away
    // regardless of what the reverse lookup says.
    if (candidate.endpoints.includes("definition")) guessability = Math.max(guessability, g.definitionFloor);
    guessability = Math.max(guessability, g.typeFloors[classification.type] ?? 0);
    const d = CONFIG.difficulty;
    const difficulty = 1 - (d.guessability * guessability + d.familiarity * raw.familiarity) / (d.guessability + d.familiarity);

    const scoreWith = (rel: number, spec: number, dist: number) =>
      (100 *
        (weights.relevance * rel +
          weights.distinctiveness * dist +
          weights.specificity * spec +
          weights.association * candidate.sourceScore +
          weights.familiarity * raw.familiarity)) /
      totalWeight;
    const obscurity =
      (reasons.includes("obscure") ? CONFIG.penalties.obscure : 1) *
      (specialist ? CONFIG.penalties.specialist : 1) *
      (secondary ? CONFIG.penalties.secondarySense : 1);
    const validationScore =
      scoreWith(relevance, specificity, distinctiveness) * senseFactor * (generic ? CONFIG.penalties.generic : 1) * obscurity;
    const neutral = CONFIG.neutralSemantic;
    const scoreWithoutEmbeddings =
      scoreWith(neutral, neutral, (CONFIG.distinctiveness.type * CONFIG.typePriority.unknown + CONFIG.distinctiveness.specificity * neutral) /
        (CONFIG.distinctiveness.type + CONFIG.distinctiveness.specificity)) * obscurity;

    const item: ValidatedAssociation = {
      ...candidate,
      lemma: raw.lemma,
      bestGloss: raw.bestSense?.gloss ?? null,
      bestSenseCategory: raw.bestSense?.lexname ?? null,
      wiktionarySense: raw.wiktionary?.text ?? null,
      wiktionarySenseIndex: raw.wiktionary?.index ?? null,
      senseLabels: raw.wiktionary?.labels ?? [],
      familiaritySource: raw.norm ? "glasgow" : "estimate",
      glasgowFamiliarity: raw.norm ? round(raw.norm.familiarity, 3) : null,
      ageOfAcquisition: raw.norm ? round(raw.norm.ageOfAcquisition, 3) : null,
      humanAssociation: null,
      definitionSimilarity: round(raw.intendedSim),
      wordSimilarity: round(raw.wordSim),
      alternativeSimilarity: raw.altSim === null ? null : round(raw.altSim),
      alternativeDefinition: raw.altDefinition,
      specificityRaw: round(raw.specificityRaw),
      crossAnswerCount,
      scores: {
        relevance: round(relevance),
        familiarity: round(raw.familiarity),
        specificity: round(specificity),
        distinctiveness: round(distinctiveness),
        guessability: round(guessability),
        difficulty: round(difficulty),
      },
      semanticScore: round(relevance),
      relationshipType: classification.type,
      relationshipConfidence: classification.confidence,
      relationshipEvidence: classification.evidence,
      duplicateOf: null,
      duplicates: [],
      validationScore: round(validationScore, 2),
      validationStatus: "needs_review",
      rejectionReasons: reasons,
    };
    neutralScores.set(item, scoreWithoutEmbeddings);
    validated.set(context.answer, [...(validated.get(context.answer) ?? []), item]);
  }

  // Pass 3: deduplicate and decide statuses.
  const results: ValidatedEntry[] = contexts.map((context) => {
    const items = validated.get(context.answer) ?? [];
    deduplicate(items, morphology, store);
    const counts: Record<ValidationStatus, number> = { accepted: 0, needs_review: 0, rejected: 0 };
    for (const item of items) {
      const neutral = neutralScores.get(item) ?? 0;
      const reasons = item.rejectionReasons;
      if (reasons.some((reason) => HARD.has(reason))) item.validationStatus = "rejected";
      else if (item.validationScore >= CONFIG.thresholds.accepted && !CONFIG.reviewCaps.some((cap) => reasons.includes(cap as Reason))) {
        item.validationStatus = "accepted";
      } else if (item.validationScore >= CONFIG.thresholds.needsReview) item.validationStatus = "needs_review";
      else {
        reasons.push("low_validation_score");
        // Embedding signals alone never reject: if the other signals pass, review it.
        item.validationStatus = neutral >= CONFIG.thresholds.needsReview ? "needs_review" : "rejected";
      }
      counts[item.validationStatus]++;
    }
    items.sort((a, b) => b.validationScore - a.validationScore);
    console.log(
      `  ${context.entry.word.padEnd(11)} accepted ${String(counts.accepted).padStart(3)}  review ${String(counts.needs_review).padStart(3)}  ` +
        `rejected ${String(counts.rejected).padStart(3)}  (${context.alternatives.length} other senses${context.synset ? "" : ", no WordNet sense"})`,
    );
    return {
      schemaVersion: SCHEMA_VERSIONS.validated,
      word: context.entry.word,
      definition: context.entry.definition,
      answerKind: context.kind,
      intendedSense: context.synset?.gloss ?? null,
      definitionTexts: context.entry.definitionTexts,
      inflections: context.entry.inflections,
      alternativeDefinitions: context.alternatives,
      counts,
      associations: items,
    };
  });

  await saveJSON(OUTPUT, results);
  const report = buildReport(results, raws);
  await saveJSON(REPORT, report);

  console.log(`\nAssociations: ${report.totalAssociations}`);
  console.log(`Accepted: ${report.counts.accepted}  Needs review: ${report.counts.needs_review}  Rejected: ${report.counts.rejected}`);
  if (report.answersWithFewerThanSixAccepted.length > 0) {
    console.log(`Fewer than six accepted: ${report.answersWithFewerThanSixAccepted.map((entry) => entry.word).join(", ")}`);
  }
  console.log(`Output: ${OUTPUT}\nReport: ${REPORT}`);
}

function buildReport(results: ValidatedEntry[], raws: Raw[]) {
  const all = results.flatMap((entry) => entry.associations);
  const counts: Record<ValidationStatus, number> = { accepted: 0, needs_review: 0, rejected: 0 };
  const reasons: Record<string, number> = {};
  const types: Record<string, Record<ValidationStatus, number>> = {};
  for (const item of all) {
    counts[item.validationStatus]++;
    for (const reason of item.rejectionReasons) reasons[reason] = (reasons[reason] ?? 0) + 1;
    types[item.relationshipType] ??= { accepted: 0, needs_review: 0, rejected: 0 };
    (types[item.relationshipType] as Record<ValidationStatus, number>)[item.validationStatus]++;
  }

  return {
    generatedAt: new Date().toISOString(),
    model: MODEL,
    config: CONFIG,
    totalAnswers: results.length,
    totalAssociations: all.length,
    counts,
    rejectionReasons: Object.fromEntries(Object.entries(reasons).sort(([, a], [, b]) => b - a)),
    relationshipTypes: types,
    signalQuantiles: {
      definitionSimilarity: quantiles(raws.map((raw) => raw.intendedSim)),
      wordSimilarity: quantiles(raws.map((raw) => raw.wordSim)),
      alternativeSimilarity: quantiles(raws.flatMap((raw) => (raw.altSim === null ? [] : [raw.altSim]))),
      specificityRaw: quantiles(raws.map((raw) => raw.specificityRaw)),
      familiarity: quantiles(raws.map((raw) => raw.familiarity)),
      validationScore: quantiles(all.map((item) => item.validationScore)),
    },
    answersWithFewerThanSixAccepted: results
      .filter((entry) => entry.counts.accepted < 6)
      .map((entry) => ({ word: entry.word, ...entry.counts })),
    perAnswer: Object.fromEntries(
      results.map((entry) => [
        entry.word,
        {
          counts: entry.counts,
          alternativeDefinitions: entry.alternativeDefinitions.length,
          duplicateGroups: entry.associations
            .filter((item) => item.duplicates.length > 0)
            .map((item) => [item.word, ...item.duplicates].join(" / ")),
          unintendedExamples: entry.associations
            .filter((item) => item.rejectionReasons.includes("unintended_sense"))
            .slice(0, 8)
            .map((item) => ({ word: item.word, matched: item.alternativeDefinition })),
          top: entry.associations
            .filter((item) => item.validationStatus !== "rejected")
            .slice(0, 15)
            .map((item) => ({
              word: item.word,
              validationScore: item.validationScore,
              validationStatus: item.validationStatus,
              relationshipType: item.relationshipType,
              relationshipConfidence: item.relationshipConfidence,
              scores: item.scores,
              endpoints: item.endpoints,
              rejectionReasons: item.rejectionReasons,
            })),
        },
      ]),
    ),
  };
}

main().catch((error: unknown) => {
  console.error(error instanceof SchemaError ? `
${error.message}` : error);
  process.exitCode = 1;
});
