/**
 * `npm run validate:associations`: assembles and scores every clue candidate. Offline,
 * except that the embedding model is downloaded on first use.
 *
 *   input:  scripts/words.json, scripts/word-definitions.json
 *           scripts/cache/datamuse.json   (from fetch:associations; never fetched here)
 *           WordNet (wordnet-db, local)   (senses, glosses, domains, relations)
 *   output: scripts/build/associations-validated.json  (every candidate, with all scores)
 *           scripts/build/validation-report.json       (summary for calibration)
 *   cache:  scripts/cache/embeddings.{json,bin}        (only new texts are embedded)
 *
 * For each candidate this estimates, independently:
 *   relevance        closeness to the intended meaning (definition and answer word)
 *   familiarity      soft estimate: corpus frequency, WordNet polysemy, dictionary, sources
 *   specificity      closer to this answer's meaning than to other answers' meanings
 *   distinctiveness  specificity plus relationship-type priority (features > objects)
 *   strength         how strongly the clue alone points to the answer, on one scale for words
 *                    and phrases (reverse evidence, or a model calibrated on it; lib/strength.ts)
 *   difficulty       1 - strength (kept separate from quality)
 * and a relationshipType estimate with a confidence.
 *
 * Intended meaning: the answer's other WordNet senses are alternatives; a clue whose best
 * match is an alternative ("reporter" for anchor) is penalized and capped at needs_review.
 * Specialist and secondary-sense vocabulary is detected from WordNet domain tags and
 * sense ranks. Duplicate concepts are grouped by lemma, derivation, and stem, each merge
 * confirmed by embedding similarity. Embedding signals alone never reject a candidate.
 * All settings live in scripts/config.ts.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { CHARACTERISTIC_TYPES, DESCRIPTIVE_TYPES, PATHS, SCORING as CONFIG, SOURCING, type PrototypeType, type RelationshipType } from "./config.ts";
import { answerList, assembleCandidates, type AnswerCandidates, type Candidate, type Inflection } from "./lib/candidates.ts";
import { clamp01, loadWordList, normalize, percentileOf, quantiles, readJSON, round, saveJSON } from "./lib/common.ts";
import { Datamuse } from "./lib/datamuse.ts";
import { cosine, EmbeddingStore, MODEL } from "./lib/embeddings.ts";
import { Morphology, pluralForms } from "./lib/morphology.ts";
import { validationInputHash } from "./lib/inputHash.ts";
import { SCHEMA_VERSIONS } from "./lib/schema.ts";
import { loadScowlLevels } from "./lib/scowl.ts";
import { isFeaturePhrase, isVerbObjectPhrase, SenseTypes } from "./lib/relations.ts";
import { clueStrength, fitStrengthModel, type ReverseEvidence, type StrengthFeatures } from "./lib/strength.ts";
import { answerRelations, WordNet, type AnswerRelations, type Synset } from "./lib/wordnet.ts";

export type { RelationshipType };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ValidationStatus = "accepted" | "needs_review" | "rejected";

type Reason =
  // Hard: always rejected.
  | "too_long" | "invalid_characters" | "contains_answer" | "answer_variant" | "answer_component"
  | "unrecognized" | "part_of_speech" | "vague" | "taxonomic_name" | "duplicate_concept" | "fragment" | "unsupported"
  // Soft: penalty and/or needs_review cap.
  | "not_in_dictionary" | "obscure" | "specialist_term" | "secondary_sense" | "generic" | "unintended_sense"
  | "low_relevance" | "low_validation_score";

const HARD: ReadonlySet<Reason> = new Set([
  "too_long", "invalid_characters", "contains_answer", "answer_variant", "answer_component",
  "unrecognized", "part_of_speech", "vague", "taxonomic_name", "duplicate_concept", "fragment", "unsupported",
]);

export interface Scores {
  relevance: number;
  familiarity: number;
  specificity: number;
  distinctiveness: number;
  /** 0-1 unified strength: how strongly the clue alone points to the answer. */
  strength: number;
  /**
   * 0-1 descriptive quality: an accurate, distinctive characteristic of the answer (feature,
   * behavior, function, material) supported by its definitions or a WordNet relation. Lets
   * descriptive clues finish a game without reverse-association evidence (lib/selection.ts).
   */
  descriptive: number;
  /** 1 - strength (kept separate from quality). */
  difficulty: number;
}

export interface ValidatedAssociation extends Candidate {
  lemma: string;
  /** Stems of the content words, for spotting shared roots between clues. */
  roots: string[];
  /** The clue's matching WordNet synset, then its direct hypernyms (for same-concept checks). */
  concepts: string[];
  /** rel_trg normalized score, when the clue came from the primary source. */
  datamuseForward: number | null;
  bestGloss: string | null;
  bestSenseCategory: string | null;
  /** False for similar entities (same kind as the answer, or means-like results only). */
  describesAnswer: boolean;
  /** "evidence": from cached reverse associations (blended); "estimate": predicted without them. */
  strengthSource: "evidence" | "estimate";
  /** WordNet domain that marks the matching sense as specialist, dated, or regional. */
  specialistDomain: string | null;
  /** Rank (0 = most common) of the matching WordNet sense when it is a rarer secondary sense. */
  secondarySenseIndex: number | null;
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
  /** Fingerprint of the answers, definitions, descriptions, and settings (lib/inputHash.ts). */
  inputHash: string;
  word: string;
  definition: string;
  answerKind: "natural" | "artifact";
  intendedSense: string | null;
  definitionTexts: string[];
  inflections: Inflection[];
  alternativeDefinitions: string[];
  counts: Record<ValidationStatus, number>;
  associations: ValidatedAssociation[];
}

interface AnswerContext {
  answer: string;
  entry: AnswerCandidates;
  answerStem: string;
  /** Domain tags of the intended sense (exempt from the specialist check). */
  domains: Set<string>;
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
  candidate: Candidate;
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
  specialistDomain: string | null;
  secondarySenseIndex: number | null;
  /** For a phrase not in WordNet: its head word's senses, and the one closest to the answer. */
  headSenses: Synset[];
  headSense: Synset | null;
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

function buildContext(entry: AnswerCandidates, wordnet: WordNet, store: EmbeddingStore): AnswerContext {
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

  return {
    answer,
    entry,
    answerStem: crudeStem(answer),
    domains: new Set(synset ? Object.values(wordnet.domains(synset.id)).flat() : []),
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

  if (CONFIG.vagueWords.includes(clue) || (tokens.length > 1 && CONFIG.vagueHeads.includes(tokens.at(-1) ?? ""))) reasons.push("vague");
  // A lone modifier from an authored phrase ("eight" from "eight arms"): the phrase is the clue.
  const authored = (endpoints: string[]) => endpoints.every((endpoint) => endpoint === "definition" || endpoint === "description");
  if (
    tokens.length === 1 &&
    authored(candidate.endpoints) &&
    raw.context.entry.candidates.some((other) => other.word.startsWith(`${clue} `) && authored(other.endpoints))
  ) {
    reasons.push("fragment");
  }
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
  candidate: Candidate,
  known: Raw["known"],
  wordnet: WordNet,
  morphology: Morphology,
  scowl: Map<string, number>,
  specialist: boolean,
): number {
  const estimate = estimatedFamiliarity(candidate, known, wordnet, morphology, scowl);
  return clamp01(specialist ? estimate * CONFIG.specialist.familiarityFactor : estimate);
}

/**
 * The specialist, dated, or regional WordNet domain of a sense, unless the answer's own
 * sense shares it (nautical words for "anchor"). null when none applies.
 */
function specialistDomainOf(sense: Synset | null, wordnet: WordNet, answerDomains: Set<string>): string | null {
  if (!sense) return null;
  const { topics, regions, usages } = wordnet.domains(sense.id);
  const s = CONFIG.specialist;
  const hit =
    topics.find((topic) => s.topics.includes(topic) && !answerDomains.has(topic)) ??
    usages.find((usage) => s.usages.includes(usage)) ??
    regions.find((region) => s.regions.includes(region) && !answerDomains.has(region));
  return hit ?? null;
}

function estimatedFamiliarity(candidate: Candidate, known: Raw["known"], wordnet: WordNet, morphology: Morphology, scowl: Map<string, number>): number {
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

  // SCOWL level of the rarest word (a word or its lemma, whichever is more common).
  const scowlScore = Math.min(
    ...tokens.map((token) => {
      const level = Math.min(scowl.get(token) ?? Infinity, scowl.get(morphology.lemma(token)) ?? Infinity);
      return Number.isFinite(level) ? (settings.scowlScores[level] ?? settings.scowlAbsent) : settings.scowlAbsent;
    }),
  );

  const sources = clamp01((candidate.endpoints.length - 1) / 2);
  const { weights } = settings;
  return clamp01(
    (weights.frequency * frequencyScore +
      weights.scowl * scowlScore +
      weights.polysemy * polysemy +
      weights.wordnet * Number(known.wordnet) +
      weights.dictionary * Number(known.dictionary) +
      weights.sources * sources) /
      (weights.frequency + weights.scowl + weights.polysemy + weights.wordnet + weights.dictionary + weights.sources),
  );
}

// ---------------------------------------------------------------------------
// Relationship classification
// ---------------------------------------------------------------------------

/** Nouns that name concrete things (never a function or behavior). */
const CONCRETE_NOUN_CATEGORIES = new Set([
  "noun.artifact", "noun.object", "noun.animal", "noun.plant", "noun.food", "noun.substance", "noun.person", "noun.location", "noun.body",
]);
/** Nouns for sounds, acts, events, and processes (behaviors of a natural answer). */
const ACTION_NOUN_CATEGORIES = new Set(["noun.act", "noun.event", "noun.process", "noun.phenomenon", "noun.communication"]);

/** Synset ids a synset points to with `symbol` (part and substance meronyms here). */
const wordnetRelated = (synset: Synset, symbol: string) => synset.pointers.filter((pointer) => pointer.symbol === symbol).map((pointer) => pointer.id);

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
  /** False for other things of the same kind and means-like-only results (similar entities). */
  describesAnswer?: boolean;
}

/** Datamuse sources that return words similar in meaning to the answer, not descriptions of it. */
const MEANS_LIKE = new Set(["ml", "ml_definition"]);

/** Answers whose descriptions are structured candidate lists (word-definitions.json). */
const STRUCTURED_ANSWERS = new Set<string>();

/** WordNet helpers shared by classification. */
interface ClassifyTools {
  wordnet: WordNet;
  morphology: Morphology;
  senseTypes: SenseTypes;
}

/**
 * Classifies how a clue relates to the answer, using the clue's relevant sense (the one
 * closest to the intended meaning; for a phrase not in WordNet, its head word's).
 */
function classify(raw: Raw, prototypes: Map<PrototypeType, Float32Array>, store: EmbeddingStore, tools: ClassifyTools): Classification {
  const { candidate, context, senses, bestSense } = raw;
  const settings = CONFIG.relationship;
  const relations = context.relations;
  const relevant = bestSense ?? raw.headSense;
  const isPhrase = candidate.word.includes(" ");
  const answerCategory = context.synset?.lexname ?? "";
  const fromHypernymSource = candidate.endpoints.some((endpoint) => endpoint === "rel_spc" || endpoint === "rel_gen");

  // 0. Only means-like sources (words similar to the answer): a similar entity, unless the
  //    clue is a direct part or substance of the answer's own sense (not an inherited one).
  const meansLikeOnly = candidate.endpoints.every((endpoint) => MEANS_LIKE.has(endpoint));
  const directParts = context.synset ? new Set([...wordnetRelated(context.synset, "%p"), ...wordnetRelated(context.synset, "%s")]) : new Set<string>();
  if (meansLikeOnly && !senses.some((sense) => directParts.has(sense.id))) {
    return { type: "related_object", confidence: 0.6, evidence: "means-like results only: a similar entity, not a description", describesAnswer: false };
  }

  // 1. Phrases from the answer's definition that describe the answer itself.
  const describingTexts = [...context.entry.definitionTexts, ...(context.entry.descriptionText ? [context.entry.descriptionText] : [])];
  if (isPhrase && candidate.endpoints.some((endpoint) => endpoint === "definition" || endpoint === "description")) {
    if (isVerbObjectPhrase(candidate.word, describingTexts, tools.wordnet, tools.morphology)) {
      return { type: "function", confidence: 0.8, evidence: "definition: verb-object phrase (what the answer does)" };
    }
    if (isFeaturePhrase(candidate.word, describingTexts)) {
      return { type: "physical_feature", confidence: 0.8, evidence: 'definition: feature introduced by "with"/"having"' };
    }
  }

  // 2. Direct WordNet relations of the answer's intended sense (any sense of the clue);
  //    sibling classes only through the clue's relevant sense.
  if (relations) {
    // Hypernyms may match any sense of the clue; every other relation uses its relevant sense
    // (any-sense matching made "bird" a part of duck through an unrelated sense).
    const anySense = (set: Set<string>) => senses.some((sense) => set.has(sense.id));
    const relevantSense = (set: Set<string>) => relevant !== null && set.has(relevant.id);
    const direct: [boolean, RelationshipType, string][] = [
      [relevantSense(relations.parts), "physical_feature", "WordNet: part of the answer (or its kind)"],
      [relevantSense(relations.substances), "material", "WordNet: substance of the answer"],
      [anySense(relations.ancestors), "category", "WordNet: hypernym of the answer"],
      [relevantSense(relations.subtypes), "category", "WordNet: kind of the answer"],
      [relevantSense(relations.wholes), "context", "WordNet: the answer is part of it"],
    ];
    for (const [matched, type, evidence] of direct) {
      if (matched) return { type, confidence: settings.wordnetConfidence, evidence };
    }
    if (relevant && relations.siblings.has(relevant.id)) {
      return { type: "related_object", confidence: settings.wordnetConfidence, evidence: "WordNet: shares the answer's parent class", describesAnswer: false };
    }
    // A phrase whose head word is one of the answer's own classes ("desert plant").
    if (isPhrase && raw.headSenses.some((sense) => relations.ancestors.has(sense.id))) {
      return { type: "category", confidence: settings.wordnetConfidence, evidence: "WordNet: phrase head is a hypernym of the answer" };
    }
  }

  // 3. Synonyms in WordNet (rucksack for backpack).
  if (context.synset?.words.includes(candidate.word)) {
    return { type: "synonym", confidence: settings.wordnetConfidence, evidence: "WordNet: in the answer's synset" };
  }

  if (relevant) {
    // 4a. Another thing of the same kind (goose for duck, mandolin for guitar, guava for
    //     pineapple): a common sense of the clue shares a close hypernym with any noun sense
    //     of the answer (the fruit and the plant are different senses). Misleading, not descriptive.
    if (relevant.pos === "noun" && !fromHypernymSource && !candidate.endpoints.includes("definition") && isSibling(relevant, candidate.word, context.answer, tools)) {
      return { type: "related_object", confidence: 0.7, evidence: "WordNet: another thing of the same kind", describesAnswer: false };
    }
    // 4. Anatomical or plant parts (tentacle, wing, gill, short legs) describe the answer.
    if (tools.senseTypes.isPart(relevant)) {
      return { type: "physical_feature", confidence: 0.8, evidence: `WordNet: anatomical or plant part (${relevant.words[0] ?? ""})` };
    }
    // 5. Life stages (caterpillar for butterfly) are related but informative.
    if (tools.senseTypes.isLifeStage(relevant)) {
      return { type: "related_object", confidence: 0.7, evidence: "WordNet: a life stage of an organism" };
    }
    // 6. Another whole organism (gull for penguin): a similar entity. A clue from the
    //    answer's own definition names the answer's class instead ("desert plant").
    // A Datamuse-only clue is checked across its common senses: its relevant sense may be a
    // derived one ("leopard" the pelt, "maize" the colour) while players read the organism.
    const datamuseOnly = !candidate.endpoints.some((endpoint) => endpoint === "definition" || endpoint === "description");
    const checked = datamuseOnly ? [relevant, ...senses.filter((sense) => sense.pos === "noun").slice(0, CONFIG.organismSenses)] : [relevant];
    const organismSense = checked.find((sense) => sense.pos === "noun" && tools.senseTypes.isOrganism(sense) && !relations?.ancestors.has(sense.id));
    const organism = organismSense !== undefined && (CONFIG.sameKindCategories.includes(answerCategory) || (answerCategory === "noun.food" && organismSense.lexname === "noun.plant"));
    if (organism && candidate.endpoints.includes("definition")) {
      return { type: "category", confidence: 0.7, evidence: "definition: names the answer's class" };
    }
    if (organism && !fromHypernymSource) {
      return { type: "related_object", confidence: 0.7, evidence: `another organism (${organismSense.lexname})`, describesAnswer: false };
    }
  }

  // 7. Strong tags. A WordNet instance ("Red Sea") is a proper name, not a description.
  if (candidate.proper) return { type: "cultural_reference", confidence: 0.7, evidence: "Datamuse: proper noun" };
  if (relevant?.pointers.some((pointer) => pointer.symbol === "@i")) {
    return { type: "cultural_reference", confidence: 0.7, evidence: "a named instance in WordNet (proper name), not a relation to the answer" };
  }
  if (candidate.synonym || (candidate.endpoints.includes("ml") && raw.wordSim >= settings.synonymWordSimilarity)) {
    return { type: "synonym", confidence: 0.7, evidence: candidate.synonym ? "Datamuse: synonym tag" : "ml result very close to the answer word" };
  }

  // 8. Scored: prototype similarity plus lexical, source, and part-of-speech priors.
  const representation = relevant ? store.get(relevant.gloss) : store.get(candidate.word);
  const scores = new Map<PrototypeType, number>();
  for (const [type, vector] of prototypes) scores.set(type, cosine(representation, vector));
  const bump = (type: PrototypeType, amount: number) => scores.set(type, (scores.get(type) ?? 0) + amount);

  const actionType: PrototypeType = context.kind === "natural" ? "behavior" : "function";
  const lexname = relevant?.lexname ?? "";
  if (lexname.startsWith("verb.")) bump(actionType, settings.lexnamePrior * 2);
  // For a living or natural answer, a sound, act, or process is something it does ("quack").
  else if (context.kind === "natural" && ACTION_NOUN_CATEGORIES.has(lexname)) bump("behavior", settings.lexnamePrior * 2);
  else if (LEXNAME_TYPES[lexname]) bump(LEXNAME_TYPES[lexname], settings.lexnamePrior);
  for (const endpoint of candidate.endpoints) {
    const type = SOURCE_TYPES[endpoint];
    if (type) bump(type, settings.sourcePrior);
  }
  const tags = candidate.partsOfSpeech;
  if (tags.length > 0 && tags.every((tag) => tag === "v")) bump(actionType, settings.sourcePrior);
  // A noun naming a concrete thing cannot be the answer's function or behavior ("sickle").
  const namesAThing = (isPhrase || (relevant?.pos === "noun" && CONCRETE_NOUN_CATEGORIES.has(relevant.lexname))) && !/ing$/.test(candidate.word);
  if (namesAThing) {
    scores.delete("function");
    scores.delete("behavior");
  }

  const ranked = [...scores].sort((a, b) => b[1] - a[1]);
  const [top, second] = [ranked[0], ranked[1]];
  // A structured candidate was written to describe the answer: its best descriptive type is
  // trusted at low confidence even when prototypes alone are inconclusive.
  const authored = STRUCTURED_ANSWERS.has(context.answer) && candidate.endpoints.includes("description");
  if (authored && top && DESCRIPTIVE_TYPES.includes(top[0]) && (top[1] < settings.minScore || raw.intendedSim < settings.minTypedDefinitionSimilarity)) {
    return { type: top[0], confidence: 0.35, evidence: `authored candidate; prototype ${top[0]} (${round(top[1], 3)})` };
  }
  if (!top || top[1] < settings.minScore) return { type: "unknown", confidence: 0.2, evidence: `no type scored above ${settings.minScore}` };

  let [type] = top;
  let evidence = `prototype ${top[0]} (${round(top[1], 3)})${lexname ? `, sense category ${lexname}` : ""}`;
  // A descriptive type from prototypes alone needs the clue to relate to the intended meaning.
  if (DESCRIPTIVE_TYPES.includes(type) && raw.intendedSim < settings.minTypedDefinitionSimilarity) {
    return { type: "unknown", confidence: 0.2, evidence: `${evidence}; definition similarity ${round(raw.intendedSim, 3)} too low to trust the type` };
  }
  // "category" needs hypernym evidence about the intended meaning.
  if (type === "category") {
    const inDefinition = normalize(context.entry.definition)
      .split(/[^a-z]+/)
      .some((token) => token === candidate.word || (token.endsWith(candidate.word) && candidate.word.length >= 4));
    const intendedHypernymSource = fromHypernymSource && (raw.altSim === null || raw.intendedSim >= raw.altSim);
    if (!inDefinition && !intendedHypernymSource) {
      type = "related_object";
      evidence += "; no hypernym evidence for the intended sense, treated as related object";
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
  const started = performance.now();
  const answers = answerList(await readJSON<unknown>(PATHS.words, null), await readJSON<unknown>(PATHS.definitions, null), PATHS.words, PATHS.definitions);
  const wordnet = new WordNet();
  const dictionary = await loadWordList(PATHS.dictionary);
  const morphology = new Morphology(wordnet, dictionary);
  const scowl = loadScowlLevels();
  const store = await EmbeddingStore.load(PATHS.embeddingCache);

  // Candidates from the Datamuse cache only. Anything missing is reported, not fetched.
  const datamuse = await Datamuse.open(PATHS.datamuseCache, { offline: true });
  const entries: AnswerCandidates[] = [];
  for (const { word, definition, description, candidates } of answers) {
    if (candidates && candidates.length > 0) STRUCTURED_ANSWERS.add(word);
    entries.push(await assembleCandidates(word, definition, { datamuse, wordnet, dictionary, fetchReverse: false }, description, candidates));
  }
  const inputHash = validationInputHash(answers);
  const skippedLookups = entries.reduce((sum, entry) => sum + entry.descriptionLookups.skipped, 0);
  console.log(`Description evidence: ${SOURCING.descriptionEvidence}${skippedLookups > 0 ? ` (${skippedLookups} description-only lookups not used)` : ""}`);
  if (datamuse.missing.size > 0) {
    const sample = [...datamuse.missing].slice(0, 5).join("\n    ");
    throw new Error(
      `${datamuse.missing.size} Datamuse responses are not cached, for example:\n    ${sample}\n  Fix: run "npm run fetch:associations" first.`,
    );
  }
  const loaded = performance.now();

  const knownOf = (word: string) => {
    const tokens = word.split(/[\s-]+/).filter(Boolean);
    return {
      wordnet: wordnet.has(word) || tokens.every((token) => wordnet.has(morphology.lemma(token))),
      dictionary: dictionary.has(word) || tokens.every((token) => dictionary.has(token)),
    };
  };
  /** Rank of each clue sense in WordNet (>= 100: tagged in WordNet's corpus), by synset id. */
  const ranks = new Map<string, number>();
  /** WordNet senses for a clue (most common first): the phrase itself, or the lemma of a single word. */
  const sensesOf = (word: string): Synset[] => {
    const lemma = wordnet.has(word) ? word : word.includes(" ") ? "" : morphology.lemma(word);
    if (!lemma) return [];
    return wordnet
      .senses(lemma)
      .slice(0, CONFIG.glossesPerClue)
      .map((sense) => {
        ranks.set(sense.id, sense.rank);
        return wordnet.synset(sense.id);
      });
  };

  // Everything that needs an embedding, embedded once (cached across runs).
  const texts = new Set<string>(Object.values(CONFIG.prototypes));
  for (const entry of entries) {
    const answer = normalize(entry.word);
    texts.add(answer);
    texts.add(entry.definition);
    for (const sense of wordnet.senses(answer)) texts.add(wordnet.synset(sense.id).gloss);
    for (const candidate of entry.candidates) {
      texts.add(candidate.word);
      for (const sense of sensesOf(candidate.word)) texts.add(sense.gloss);
      // Head words of phrases not in WordNet (used to find the phrase's relevant sense).
      if (candidate.word.includes(" ") && !wordnet.has(candidate.word)) {
        const head = candidate.word.split(/[ -]+/).at(-1) ?? "";
        for (const sense of [...sensesOf(head), ...sensesOf(morphology.lemma(head))]) texts.add(sense.gloss);
      }
    }
  }
  const embedded = await store.ensure(texts, CONFIG.embedding);
  const embeddedAt = performance.now();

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

      // For a phrase not in WordNet: its head word's senses and the one closest to the answer.
      // Both the head as written and its base form ("legs" alone is only "staying power").
      const head = candidate.word.split(/[ -]+/).at(-1) ?? "";
      const headSenses =
        senses.length === 0 && candidate.word.includes(" ")
          ? [...new Map([...sensesOf(head), ...sensesOf(morphology.lemma(head))].map((sense) => [sense.id, sense])).values()]
          : [];
      let headSense: Synset | null = null;
      let headFit = -Infinity;
      for (const sense of headSenses.filter((s) => s.pos === "noun")) {
        const fit = Math.max(...intended.map((target) => cosine(store.get(sense.gloss), target)));
        if (fit > headFit) [headFit, headSense] = [fit, sense];
      }

      const otherMean = others.reduce((sum, vector) => sum + maxOver([vector]), 0) / Math.max(1, others.length);
      const known = knownOf(candidate.word);
      const lemma = morphology.lemmaKey(candidate.word);

      // Secondary sense: the matching sense is a rarer, untagged one of the clue's senses
      // in that part of speech while its first sense is tagged, and it fits clearly better.
      const pool = posSenses.length > 0 ? posSenses : senses;
      const first = pool[0];
      const senseIndex = bestSense ? pool.indexOf(bestSense) : -1;
      const rankOf = (sense: Synset | undefined) => (sense ? (ranks.get(sense.id) ?? 0) : 0);
      const fitOf = (sense: Synset | undefined) => (sense ? Math.max(...intended.map((target) => cosine(store.get(sense.gloss), target))) : 0);
      // Not secondary when the meaning is the first sense in some part of speech
      // ("quack": the noun's first sense is a charlatan, the verb's is the duck's call).
      const firstSenses = senses.filter((sense, index) => senses.findIndex((other) => other.pos === sense.pos) === index);
      const bestFit = fitOf(bestSense ?? undefined);
      const fitsSomeFirstSense = firstSenses.some((sense) => fitOf(sense) >= bestFit - CONFIG.secondarySense.minGap);
      const secondarySenseIndex =
        senseIndex >= CONFIG.secondarySense.minIndex &&
        rankOf(bestSense ?? undefined) < 100 &&
        rankOf(first) >= 100 &&
        bestFit - fitOf(first) >= CONFIG.secondarySense.minGap &&
        !fitsSomeFirstSense &&
        wordSim < CONFIG.secondarySense.maxWordSimilarity
          ? senseIndex
          : null;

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
        specialistDomain: specialistDomainOf(bestSense, wordnet, context.domains),
        headSenses,
        headSense,
        secondarySenseIndex,
      };
      raw.familiarity = familiarityOf(candidate, known, wordnet, morphology, scowl, raw.specialistDomain !== null);
      raw.reasons = ruleReasons(raw, morphology);
      raws.push(raw);
    }
  });

  // Pass 2: normalize and combine.
  const relevancePct = percentileOf(raws.map((raw) => raw.relevanceRaw));
  const specificityPct = percentileOf(raws.map((raw) => raw.specificityRaw));
  const { weights } = CONFIG;
  const totalWeight = weights.relevance + weights.distinctiveness + weights.specificity + weights.association + weights.familiarity;

  const tools: ClassifyTools = { wordnet, morphology, senseTypes: new SenseTypes(wordnet) };

  // Pass 2a: classification, normalized signals, and intended-sense penalties.
  const interim = raws.map((raw) => {
    const { candidate } = raw;
    const reasons = [...raw.reasons];
    const relevance = relevancePct(raw.relevanceRaw);
    const specificity = specificityPct(raw.specificityRaw);
    const classification = classify(raw, prototypes, store, tools);

    // Intended meaning: a penalty proportional to how much better an alternative sense fits.
    // Small differences cost little; only a clear margin flags (and caps) the clue.
    let senseFactor = 1;
    if (raw.altSim !== null && raw.altSim >= CONFIG.alternativeMinSimilarity && raw.altSim > raw.intendedSim) {
      const gap = raw.altSim - raw.intendedSim;
      senseFactor = 1 - CONFIG.unintendedMaxPenalty * clamp01(gap / CONFIG.unintendedFullGap);
      if (gap > CONFIG.senseMargin) reasons.push("unintended_sense");
    }

    const frequency = candidate.frequency ?? 0;
    const generic =
      specificity < CONFIG.generic.specificityPercentile ||
      (frequency >= CONFIG.generic.highFrequency && specificity < CONFIG.generic.highFrequencySpecificityPercentile);
    if (generic) reasons.push("generic");
    if (raw.familiarity < CONFIG.obscureFamiliarity) reasons.push("obscure");
    const specialist = raw.specialistDomain !== null;
    const secondary = raw.secondarySenseIndex !== null;
    if (specialist) reasons.push("specialist_term");
    if (secondary) reasons.push("secondary_sense");
    if (relevance < 0.15) reasons.push("low_relevance");

    const describesAnswer = classification.describesAnswer ?? true;
    const distinctiveness =
      (CONFIG.distinctiveness.type * CONFIG.typePriority[classification.type] + CONFIG.distinctiveness.specificity * specificity) /
      (CONFIG.distinctiveness.type + CONFIG.distinctiveness.specificity);
    const crossAnswerCount = Math.max(0, (answersByLemma.get(raw.lemma)?.size ?? 1) - 1);

    const reverse = candidate.reverse;
    // An empty reverse list (common for phrases) is missing evidence, not "unguessable".
    const reverseEvidence: ReverseEvidence | null =
      reverse !== null && (reverse.rank !== null || reverse.competitors.length > 0) ? { strength: reverse.strength, share: reverse.share } : null;
    const features: StrengthFeatures = {
      relevance,
      specificity,
      familiarity: raw.familiarity,
      descriptive: Number(describesAnswer && DESCRIPTIVE_TYPES.includes(classification.type)),
      phrase: Number(candidate.word.includes(" ")),
      definition: Number(candidate.endpoints.some((endpoint) => endpoint === "definition" || endpoint === "description")),
      crossAnswers: crossAnswerCount,
    };
    return { raw, reasons, relevance, specificity, classification, senseFactor, generic, specialist, secondary, describesAnswer, distinctiveness, crossAnswerCount, reverseEvidence, features };
  });

  // Pass 2b: one strength scale. The model is calibrated on clues with reverse evidence and
  // estimates strength for clues without it (most phrases).
  const strengthModel = fitStrengthModel(
    interim.flatMap((entry) => (entry.reverseEvidence ? [{ features: entry.features, reverse: entry.reverseEvidence }] : [])),
    CONFIG.strength,
  );

  const validated = new Map<string, ValidatedAssociation[]>();
  /** Score with neutral embedding signals, used only to decide rejection below. */
  const neutralScores = new Map<ValidatedAssociation, number>();
  for (const entry of interim) {
    const { raw, reasons, relevance, specificity, classification, senseFactor, generic, specialist, secondary, distinctiveness } = entry;
    const { candidate, context } = raw;
    const strength = clueStrength(entry.features, entry.reverseEvidence, strengthModel, CONFIG.strength);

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
      roots: [...new Set(morphology.tokens(candidate.word).map((token) => morphology.stemOf(token)))],
      concepts: conceptsOf(raw.bestSense ?? raw.headSense),
      datamuseForward: candidate.sources.find((source) => source.endpoint === "rel_trg")?.normalizedScore ?? null,
      bestGloss: (raw.bestSense ?? raw.headSense)?.gloss ?? null,
      bestSenseCategory: (raw.bestSense ?? raw.headSense)?.lexname ?? null,
      specialistDomain: raw.specialistDomain,
      secondarySenseIndex: raw.secondarySenseIndex,
      definitionSimilarity: round(raw.intendedSim),
      wordSimilarity: round(raw.wordSim),
      alternativeSimilarity: raw.altSim === null ? null : round(raw.altSim),
      alternativeDefinition: raw.altDefinition,
      specificityRaw: round(raw.specificityRaw),
      crossAnswerCount: entry.crossAnswerCount,
      scores: {
        relevance: round(relevance),
        familiarity: round(raw.familiarity),
        specificity: round(specificity),
        distinctiveness: round(distinctiveness),
        strength: round(strength.value),
        descriptive: descriptiveScore(classification, entry.describesAnswer, candidate.endpoints, raw.intendedSim, specificity, raw.familiarity, entry.crossAnswerCount),
        difficulty: round(1 - strength.value),
      },
      semanticScore: round(relevance),
      relationshipType: classification.type,
      relationshipConfidence: classification.confidence,
      relationshipEvidence: classification.evidence,
      describesAnswer: entry.describesAnswer,
      strengthSource: strength.source,
      duplicateOf: null,
      duplicates: [],
      validationScore: round(validationScore, 2),
      validationStatus: "needs_review",
      rejectionReasons: reasons,
    };
    if (isUnsupported(item)) reasons.push("unsupported");
    neutralScores.set(item, scoreWithoutEmbeddings);
    validated.set(context.answer, [...(validated.get(context.answer) ?? []), item]);
  }
  console.log(`Strength model: fitted on ${strengthModel.trainingSize} clues with reverse evidence; weights ${strengthModel.weights.map((w) => w.toFixed(3)).join(", ")}`);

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
      inputHash,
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

  await mkdir(path.dirname(PATHS.validated), { recursive: true });
  await saveJSON(PATHS.validated, results, 0);
  const report = buildReport(results, raws);
  await saveJSON(PATHS.validationReport, report);
  const done = performance.now();
  const secs = (from: number, to: number) => ((to - from) / 1000).toFixed(1);
  console.log(`\nTimings: load + assemble ${secs(started, loaded)} s, embeddings ${secs(loaded, embeddedAt)} s (${embedded} new), scoring + write ${secs(embeddedAt, done)} s, total ${secs(started, done)} s`);

  console.log(`\nAssociations: ${report.totalAssociations}`);
  console.log(`Accepted: ${report.counts.accepted}  Needs review: ${report.counts.needs_review}  Rejected: ${report.counts.rejected}`);
  if (report.answersWithFewerThanSixAccepted.length > 0) {
    console.log(`Fewer than six accepted: ${report.answersWithFewerThanSixAccepted.map((entry) => entry.word).join(", ")}`);
  }
  console.log(`Output: ${PATHS.validated}\nReport: ${PATHS.validationReport}\nNext: npm run generate:games`);
}

/**
 * Descriptive quality (see Scores.descriptive): definition similarity x specificity x
 * familiarity x classification confidence, for characteristic types with real evidence.
 * Contextual and related clues score 0: they never finish a game on this basis.
 */
/** Filler: a single Datamuse-only word whose reverse lookup lacks the answer, with little descriptive evidence. */
function isUnsupported(item: ValidatedAssociation): boolean {
  const datamuseOnly = !item.endpoints.some((endpoint) => endpoint === "definition" || endpoint === "description");
  const reverseLacksAnswer = item.reverse !== null && item.reverse !== undefined && item.reverse.rank === null;
  return datamuseOnly && !item.word.includes(" ") && reverseLacksAnswer && item.scores.descriptive < CONFIG.unsupported.maxDescriptive;
}

function descriptiveScore(
  classification: Classification,
  describesAnswer: boolean,
  endpoints: string[],
  definitionSimilarity: number,
  specificity: number,
  familiarity: number,
  crossAnswers: number,
): number {
  if (!describesAnswer || !CHARACTERISTIC_TYPES.includes(classification.type)) return 0;
  const evidence = endpoints.some((endpoint) => endpoint === "definition" || endpoint === "description") || classification.evidence.startsWith("WordNet:");
  if (!evidence) return 0;
  const value = Math.max(0, definitionSimilarity) * specificity * familiarity * classification.confidence;
  return round(value / (1 + CONFIG.strength.crossAnswerPenalty * crossAnswers));
}

/** Any noun sense of the answer and a common sense of the clue share a close hypernym (and neither is the other's kind). */
function isSibling(relevant: Synset, word: string, answer: string, tools: ClassifyTools): boolean {
  const { wordnet, morphology } = tools;
  const lemma = wordnet.has(word) ? word : word.includes(" ") ? "" : morphology.lemma(word);
  const clueSenses = [relevant.id, ...(lemma ? wordnet.senses(lemma, "noun").slice(0, CONFIG.siblingSenses).map((sense) => sense.id) : [])];
  const answerSenses = wordnet.senses(answer, "noun").slice(0, 3).map((sense) => sense.id);
  const kinds = (id: string) => CONFIG.sameKindCategories.includes(wordnet.synset(id).lexname) || wordnet.synset(id).lexname === "noun.food";
  return answerSenses.some((answerId) =>
    [...new Set(clueSenses)].some((clueId) => {
      if (clueId === answerId) return false;
      const depth = kinds(answerId) && kinds(clueId) ? CONFIG.sameKindDepth + 1 : CONFIG.sameKindDepth;
      const answerUp = wordnet.closure(answerId, ["@"], depth);
      const clueUp = wordnet.closure(clueId, ["@"], depth);
      return !answerUp.has(clueId) && !clueUp.has(answerId) && [...clueUp].some((id) => answerUp.has(id));
    }),
  );
}

/** A sense and its direct hypernyms: "ship" -> [ship, vessel]. Empty without a sense. */
function conceptsOf(sense: Synset | null | undefined): string[] {
  if (!sense) return [];
  return [sense.id, ...sense.pointers.filter((pointer) => pointer.symbol === "@" || pointer.symbol === "@i").map((pointer) => pointer.id)];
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
  console.error(error instanceof Error ? `\n${error.message}` : error);
  process.exitCode = 1;
});
