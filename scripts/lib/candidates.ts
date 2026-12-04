// Assembles each answer's clue candidates from Datamuse responses, WordNet, and the
// intended definition. Shared by fetch:associations (online client: requests whatever is
// uncached) and validate:associations (offline client: records what is missing).
//
// Sources (each candidate keeps a record of every source that produced it):
//   rel_trg        primary: triggers ("duck" -> "quack")
//   rel_jjb        adjectives used with the answer ("duck" -> "wild")
//   rel_com        parts of the answer; sparse but distinctive
//   rel_par        things the answer is part of
//   rel_spc        what the answer is a kind of ("duck" -> "bird")
//   rel_gen        kinds of the answer ("duck" -> "mallard")
//   ml             means-like, with the definition's key words as topics
//   ml_definition  means-like the whole intended definition (reverse dictionary)
//   definition     words and phrases from our definition and WordNet's gloss
//   description    words and phrases from our enriched description (optional); how much
//                  Datamuse evidence they get is SOURCING.descriptionEvidence
//   collocation    attested two-word phrases ("webbed feet", "shoulder straps")
//
// Raw Datamuse scores are not comparable across endpoints, so each source's scores are
// normalized within that source's own result list before candidates are merged.
import { SOURCING, type DescriptionEvidence } from "../config.ts";
import { normalize, round } from "./common.ts";
import { Datamuse, resultMeta, type DatamuseResult } from "./datamuse.ts";
import { Morphology, pluralCandidates, STOPWORDS } from "./morphology.ts";
import { extractPhrases } from "./phrases.ts";
import type { WordNet } from "./wordnet.ts";

export interface Provenance {
  endpoint: string;
  /** The query that produced it (topics / definition text for ml queries). */
  query: string;
  rank: number;
  rawScore: number | null;
  /** 0-1, normalized within this source's own result list. */
  normalizedScore: number;
}

export interface ReverseStats {
  /** Rank of the answer in the clue's own associations (null: absent). */
  rank: number | null;
  rawScore: number;
  strength: number;
  /** Answer's share of the top reverse scores: low means strong competing answers. */
  share: number;
  competitors: string[];
}

export interface Candidate {
  word: string;
  sources: Provenance[];
  endpoints: string[];
  /** Best per-source normalized score plus a small multi-source bonus (0-1). */
  sourceScore: number;
  partsOfSpeech: string[];
  frequency: number | null;
  proper: boolean;
  synonym: boolean;
  /** null when no reverse lookup is cached (not the same as "no reverse association"). */
  reverse: ReverseStats | null;
}

export interface Inflection {
  form: string;
  source: "dictionary" | "datamuse";
  frequency: number | null;
}

export interface AnswerCandidates {
  word: string;
  definition: string;
  /** Definitions of the intended meaning that phrases were taken from (ours + WordNet). */
  definitionTexts: string[];
  /** Our longer original description of the answer, when written (a separate candidate source). */
  descriptionText: string | null;
  /** Attested plural forms, for accepted answers. */
  inflections: Inflection[];
  sourceCounts: Record<string, number>;
  /** Datamuse queries caused only by the description: made (uncached = network), or skipped. */
  descriptionLookups: DescriptionLookups;
  candidates: Candidate[];
}

export interface DescriptionLookups {
  /** Description-related queries the assembly made or would have made. */
  queries: number;
  /** Of those made, how many were not cached (network requests online; missing offline). */
  uncached: number;
  /** Not made because descriptionEvidence is "cached" or "withheld". */
  skipped: number;
}

export interface AssemblyContext {
  datamuse: Datamuse;
  wordnet: WordNet;
  dictionary: Set<string>;
  /** Request uncached reverse lookups (fetch step). Otherwise only cached ones are used. */
  fetchReverse: boolean;
  /** Datamuse evidence for description-only candidates (default SOURCING.descriptionEvidence). */
  descriptionEvidence?: DescriptionEvidence;
}

/** Rank- and score-based normalization within one result list. */
function normalizeWithin(results: DatamuseResult[]): number[] {
  const highest = Math.max(1, ...results.map((result) => result.score ?? 0));
  return results.map((result, index) => {
    const rankStrength = 1 / Math.log2(index + 2);
    return result.score === undefined ? rankStrength : 0.5 * ((result.score ?? 0) / highest) + 0.5 * rankStrength;
  });
}

function isUsable(word: string, answer: string): boolean {
  return (
    /^[a-z][a-z' -]*$/.test(word) &&
    word.length < SOURCING.maxClueLength &&
    word.split(/[\s-]+/).length <= SOURCING.maxClueWords &&
    word !== answer &&
    !word.includes(answer)
  );
}

/**
 * Content words of a definition or description, plus its phrases (scripts/lib/phrases.ts:
 * adjective/noun pairs, noun compounds, verb-object phrases). Without WordNet, words only.
 */
export function definitionPhrases(definition: string, answer: string, wordnet?: WordNet, morphology?: Morphology): { words: string[]; phrases: string[] } {
  const tokens = normalize(definition).replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean);
  const isContent = (token: string) => token.length >= 3 && !STOPWORDS.has(token) && token !== answer;
  const words = [...new Set(tokens.filter(isContent))];
  const phrases = wordnet && morphology ? extractPhrases(definition, answer, { wordnet, morphology }) : [];
  return { words, phrases };
}

/** Parts of speech from WordNet, most common sense first (used when Datamuse tags are withheld). */
function wordnetTags(word: string, wordnet: WordNet, morphology: Morphology): string[] {
  if (word.includes(" ")) return [];
  const senses = wordnet.senses(word).length > 0 ? wordnet.senses(word) : wordnet.senses(morphology.lemma(word));
  const letter = { noun: "n", verb: "v", adj: "adj", adv: "adv" } as const;
  return [...new Set(senses.map((sense) => letter[sense.pos]))];
}

export function reverseStats(answer: string, results: DatamuseResult[]): ReverseStats {
  const index = results.findIndex((result) => normalize(result.word) === answer);
  const scores = results.map((result) => result.score ?? 0);
  const highest = Math.max(1, ...scores);
  const topSum = scores.slice(0, SOURCING.reverseShareTop).reduce((sum, score) => sum + score, 0) || 1;
  const competitors = results.filter((result) => normalize(result.word) !== answer).slice(0, 3).map((result) => result.word);
  if (index === -1) return { rank: null, rawScore: 0, strength: 0, share: 0, competitors };
  const rawScore = scores[index] ?? 0;
  return {
    rank: index + 1,
    rawScore,
    strength: round(0.5 * (rawScore / highest) + 0.5 * (1 / Math.log2(index + 2))),
    share: round(rawScore / topSum),
    competitors,
  };
}

class CandidateSet {
  private readonly byWord = new Map<string, Candidate>();
  private readonly answer: string;

  constructor(answer: string) {
    this.answer = answer;
  }

  add(rawWord: string, provenance: Provenance, meta: Partial<Pick<Candidate, "partsOfSpeech" | "frequency" | "proper" | "synonym">>): void {
    const word = normalize(rawWord);
    if (!isUsable(word, this.answer)) return;
    const existing = this.byWord.get(word);
    if (!existing) {
      this.byWord.set(word, {
        word,
        sources: [provenance],
        endpoints: [provenance.endpoint],
        sourceScore: 0,
        partsOfSpeech: meta.partsOfSpeech ?? [],
        frequency: meta.frequency ?? null,
        proper: meta.proper ?? false,
        synonym: meta.synonym ?? false,
        reverse: null,
      });
      return;
    }
    existing.sources.push(provenance);
    if (!existing.endpoints.includes(provenance.endpoint)) existing.endpoints.push(provenance.endpoint);
    existing.partsOfSpeech = [...new Set([...existing.partsOfSpeech, ...(meta.partsOfSpeech ?? [])])];
    existing.frequency ??= meta.frequency ?? null;
    existing.proper ||= meta.proper ?? false;
    existing.synonym ||= meta.synonym ?? false;
  }

  finish(): Candidate[] {
    const candidates = [...this.byWord.values()];
    for (const candidate of candidates) {
      const best = Math.max(...candidate.sources.map((source) => source.normalizedScore));
      const bonus = Math.min(SOURCING.multiSourceBonusCap, SOURCING.multiSourceBonus * (candidate.endpoints.length - 1));
      candidate.sourceScore = round(Math.min(1, best + bonus));
    }
    return candidates.sort((a, b) => b.sourceScore - a.sourceScore);
  }
}

function addResults(set: CandidateSet, endpoint: string, query: string, results: DatamuseResult[]): number {
  const normalized = normalizeWithin(results);
  results.forEach((result, index) => {
    set.add(
      result.word,
      { endpoint, query, rank: index + 1, rawScore: result.score ?? null, normalizedScore: round(normalized[index] ?? 0) },
      resultMeta(result),
    );
  });
  return results.length;
}

/** Builds one answer's candidates. Deterministic for a given cache, so fetch and validate agree. */
export async function assembleCandidates(
  answerWord: string,
  definition: string,
  context: AssemblyContext,
  description: string | null = null,
  authored: readonly string[] = [],
): Promise<AnswerCandidates> {
  const { datamuse, wordnet, dictionary } = context;
  const evidence = context.descriptionEvidence ?? SOURCING.descriptionEvidence;
  const answer = normalize(answerWord);
  const descriptionLookups: DescriptionLookups = { queries: 0, uncached: 0, skipped: 0 };
  /**
   * A query needed only because of the description. "fetch" makes it; "cached" reads the
   * cache without requesting; "withheld" ignores even cached responses (a fresh answer).
   */
  const descriptionQuery = async (params: Record<string, string>): Promise<DatamuseResult[] | undefined> => {
    descriptionLookups.queries++;
    if (evidence === "fetch") {
      if (!datamuse.peek(params)) descriptionLookups.uncached++;
      return datamuse.query(params);
    }
    descriptionLookups.skipped++;
    return evidence === "cached" ? datamuse.peek(params) : undefined;
  };
  const set = new CandidateSet(answer);
  const sourceCounts: Record<string, number> = {};

  // Primary: rel_trg, top results that pass basic filters.
  const primaryResults = (await datamuse.query({ rel_trg: answer, max: String(SOURCING.primaryResults), md: "pf" }))
    .filter((result) => isUsable(normalize(result.word), answer) && (resultMeta(result).frequency ?? 0) >= SOURCING.primaryMinFrequency)
    .slice(0, SOURCING.primaryMax);
  sourceCounts.rel_trg = addResults(set, "rel_trg", answer, primaryResults);
  const primaryWords = new Set(primaryResults.map((result) => normalize(result.word)));

  for (const [endpoint, max] of Object.entries(SOURCING.relationEndpoints)) {
    sourceCounts[endpoint] = addResults(set, endpoint, answer, await datamuse.query({ [endpoint]: answer, md: "pf", max: String(max) }));
  }

  // Definitions of the intended meaning: ours and WordNet's most common noun sense.
  const wordnetSense = wordnet.senses(answer, "noun")[0];
  const definitionTexts = [definition, ...(wordnetSense ? [wordnet.synset(wordnetSense.id).gloss] : [])];
  const { words } = definitionPhrases(definition, answer);
  const morphology = new Morphology(wordnet, dictionary);
  const phrases = [...new Set(definitionTexts.flatMap((text) => definitionPhrases(text, answer, wordnet, morphology).phrases))];
  const topics = words.slice(0, SOURCING.mlTopics).join(",");
  sourceCounts.ml = addResults(set, "ml", `${answer} [topics: ${topics}]`, await datamuse.query({ ml: answer, topics, md: "pf", max: String(SOURCING.mlMax) }));
  const definitionText = normalize(definition).replace(/[.]+$/, "");
  sourceCounts.ml_definition = addResults(
    set,
    "ml_definition",
    definitionText,
    await datamuse.query({ ml: definitionText, md: "pf", max: String(SOURCING.mlDefinitionMax) }),
  );

  // Words and head phrases from the definitions, with frequency/POS looked up by spelling.
  let definitionCount = 0;
  for (const phrase of [...words, ...phrases]) {
    const results = await datamuse.query({ sp: phrase, md: "pf", max: "1" });
    const match = results.find((result) => normalize(result.word) === phrase);
    const tags = match ? resultMeta(match).partsOfSpeech : [];
    // Single verbs/participles from a definition ("eaten", "carried") are filler.
    if (!phrase.includes(" ") && tags.length > 0 && !tags.some((tag) => tag === "n" || tag === "adj")) continue;
    set.add(
      phrase,
      { endpoint: "definition", query: definitionText, rank: definitionCount + 1, rawScore: null, normalizedScore: SOURCING.definitionSourceScore },
      match ? resultMeta(match) : {},
    );
    definitionCount++;
  }
  sourceCounts.definition = definitionCount;

  // Enriched description (optional): words and phrases from our longer original description,
  // kept as their own source so their contribution can be measured. Spelling lookups for
  // words the definitions already looked up are normal queries; the rest are description-only.
  let descriptionCount = 0;
  if (description) {
    const looked = new Set([...words, ...phrases]);
    // Structured candidates (written per answer) are used as given; prose is extracted.
    const described = authored.length > 0 ? { words: [], phrases: authored.map((phrase) => normalize(phrase)) } : definitionPhrases(description, answer, wordnet, morphology);
    for (const phrase of [...described.words, ...described.phrases]) {
      const params = { sp: phrase, md: "pf", max: "1" };
      const results = (looked.has(phrase) ? await datamuse.query(params) : await descriptionQuery(params)) ?? [];
      const match = results.find((result) => normalize(result.word) === phrase);
      // Without Datamuse evidence: WordNet parts of speech, frequency unknown (not zero).
      const meta = match ? resultMeta(match) : { partsOfSpeech: wordnetTags(phrase, wordnet, morphology) };
      const tags = meta.partsOfSpeech;
      if (!phrase.includes(" ") && tags.length > 0 && !tags.some((tag) => tag === "n" || tag === "adj")) continue;
      set.add(
        phrase,
        { endpoint: "description", query: "description", rank: descriptionCount + 1, rawScore: null, normalizedScore: SOURCING.descriptionSourceScore },
        meta,
      );
      descriptionCount++;
    }
  }
  sourceCounts.description = descriptionCount;

  // Collocations: a strong single-word candidate followed by a word the corpus attests
  // after it; kept when that word is itself a candidate or a strong noun follower.
  const current = set.finish();
  const candidateWords = new Set(current.map((candidate) => candidate.word));
  // Without description lookups, seeds and reverse-lookup slots are chosen as if the
  // description were absent, so they need no new requests.
  const ranked = evidence === "fetch" ? current : rankWithoutDescription(current);
  // Seeds are describing words (adjectives: "webbed", "stringed"); noun seeds name other
  // things and produced phrases about them ("squid giant", "dragonfly larvae").
  const seeds = ranked
    .filter((candidate) => !candidate.word.includes(" ") && SOURCING.collocationSeedPos.includes(candidate.partsOfSpeech[0] ?? ""))
    .slice(0, SOURCING.collocationSeeds);
  let collocationCount = 0;
  for (const seed of seeds) {
    const params = { lc: seed.word, sp: "*", md: "p", max: String(SOURCING.collocationResults) };
    const results = (isDescriptionOnly(seed) ? await descriptionQuery(params) : await datamuse.query(params)) ?? [];
    const normalized = normalizeWithin(results);
    let strongNouns = 0;
    for (const [index, result] of results.entries()) {
      const next = normalize(result.word);
      if (next.includes(" ") || next.length < 3 || STOPWORDS.has(next) || next === answer || !resultMeta(result).partsOfSpeech.includes("n")) continue;
      // Only followers that are themselves candidates, near the top of the seed's list.
      if (!candidateWords.has(next) || index + 1 > SOURCING.collocationMaxRank) continue;
      if (strongNouns >= SOURCING.collocationsPerSeed) break;
      strongNouns++;
      set.add(
        `${seed.word} ${next}`,
        {
          endpoint: "collocation",
          query: `${seed.word} _ (follower is a candidate)`,
          rank: index + 1,
          rawScore: result.score ?? null,
          normalizedScore: round(seed.sourceScore * (normalized[index] ?? 0)),
        },
        { partsOfSpeech: ["n"] },
      );
      collocationCount++;
    }
  }
  sourceCounts.collocation = collocationCount;

  const candidates = set.finish();

  // Reverse lookups for guessability: every primary candidate and the top new ones.
  // Optional: the offline step uses whatever is cached and never records them as missing.
  // Only the strongest primary candidates get requested reverse lookups (cached ones are always used).
  const primaryFetched = new Set(primaryResults.slice(0, SOURCING.reverseLookupsPrimary).map((result) => normalize(result.word)));
  const reverseRanked = evidence === "fetch" ? candidates : rankWithoutDescription(candidates);
  const topNew = new Set(reverseRanked.filter((c) => !primaryWords.has(c.word)).slice(0, SOURCING.reverseLookupsPerAnswer).map((c) => c.word));
  for (const candidate of candidates) {
    const params = { rel_trg: candidate.word, max: String(SOURCING.reverseMax) };
    const wanted = primaryFetched.has(candidate.word) || topNew.has(candidate.word);
    let results: DatamuseResult[] | undefined;
    if (isDescriptionOnly(candidate)) {
      // Description-only candidates: counted as description lookups when wanted.
      if (evidence === "withheld") results = undefined;
      else if (evidence === "fetch" && context.fetchReverse && wanted) results = await descriptionQuery(params);
      else {
        if (wanted && evidence === "cached") {
          descriptionLookups.queries++;
          descriptionLookups.skipped++;
        }
        results = datamuse.peek(params);
      }
    } else {
      results = context.fetchReverse && wanted ? await datamuse.query(params) : datamuse.peek(params);
    }
    if (results) candidate.reverse = reverseStats(answer, results);
  }

  // Plural forms: rule-based candidates kept when the dictionary or the corpus attests them.
  const inflections: Inflection[] = [];
  for (const form of pluralCandidates(answer)) {
    if (dictionary.has(form)) {
      inflections.push({ form, source: "dictionary", frequency: null });
      continue;
    }
    const match = (await datamuse.query({ sp: form, md: "f", max: "1" })).find((result) => normalize(result.word) === form);
    const frequency = match ? resultMeta(match).frequency : null;
    if (frequency !== null && frequency >= SOURCING.minPluralFrequency) inflections.push({ form, source: "datamuse", frequency });
  }

  return { word: answerWord, definition, definitionTexts, descriptionText: description, inflections, sourceCounts, descriptionLookups, candidates };
}

/** Found only in the enriched description. */
const isDescriptionOnly = (candidate: Candidate) => candidate.endpoints.every((endpoint) => endpoint === "description");

/**
 * Candidates ranked as if the description were absent: description-only candidates dropped,
 * and source scores recomputed without description provenance.
 */
function rankWithoutDescription(candidates: Candidate[]): Candidate[] {
  const scoreOf = (candidate: Candidate) => {
    const sources = candidate.sources.filter((source) => source.endpoint !== "description");
    const endpoints = new Set(sources.map((source) => source.endpoint));
    const best = Math.max(...sources.map((source) => source.normalizedScore));
    return round(Math.min(1, best + Math.min(SOURCING.multiSourceBonusCap, SOURCING.multiSourceBonus * (endpoints.size - 1))));
  };
  return candidates
    .filter((candidate) => !isDescriptionOnly(candidate))
    .map((candidate) => ({ candidate, score: scoreOf(candidate) }))
    .sort((a, b) => b.score - a.score)
    .map(({ candidate }) => candidate);
}

/**
 * Answer words with their intended definitions and optional enriched descriptions. A
 * definitions entry is a string (the definition) or { definition, description?, candidates? }:
 * candidates is a structured list of descriptive phrases ("long neck", "eats leaves").
 */
export function answerList(
  words: unknown,
  definitions: unknown,
  wordsFile: string,
  definitionsFile: string,
): { word: string; definition: string; description: string | null; candidates: string[] }[] {
  if (!Array.isArray(words) || !words.every((word) => typeof word === "string")) {
    throw new Error(`${wordsFile} must be a JSON array of answer words.`);
  }
  if (typeof definitions !== "object" || definitions === null) throw new Error(`${definitionsFile} must map each answer to its definition.`);
  const lookup = definitions as Record<string, unknown>;
  type Entry = { definition: string; description: string | null; candidates: string[] };
  const entryOf = (word: string): Entry | null => {
    const value = lookup[normalize(word)];
    if (typeof value === "string") return { definition: value, description: null, candidates: [] };
    if (typeof value === "object" && value !== null && typeof (value as { definition?: unknown }).definition === "string") {
      const { definition, description, candidates } = value as { definition: string; description?: unknown; candidates?: unknown };
      const list = Array.isArray(candidates) ? candidates.filter((item): item is string => typeof item === "string") : [];
      // A structured list doubles as the description text that classification reads.
      const text = typeof description === "string" ? description : list.length > 0 ? `${list.join(". ")}.` : null;
      return { definition, description: text, candidates: list };
    }
    return null;
  };
  const missing = (words as string[]).filter((word) => entryOf(word) === null);
  if (missing.length > 0) throw new Error(`Add definitions to ${definitionsFile} for: ${missing.join(", ")}`);
  return (words as string[]).map((word) => ({ word, ...(entryOf(word) as Entry) }));
}
