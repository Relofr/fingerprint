/**
 * Expands each answer's clue candidates beyond the primary rel_trg associations.
 *
 *   input:  scripts/enriched-associations.json  (primary rel_trg candidates; read only)
 *           scripts/word-definitions.json       (intended meaning of each answer)
 *   output: scripts/candidates-expanded.json    (every candidate with provenance)
 *   cache:  scripts/datamuse-cache.json         (every Datamuse response, by query)
 *           scripts/reverse-cache.json          (read only: reused reverse lookups)
 *
 * Sources (each candidate keeps a record of every source that produced it):
 *   rel_trg        primary: triggers ("duck" -> "quack"), from enriched-associations.json
 *   rel_jjb        adjectives used with the answer ("duck" -> "wild")
 *   rel_com        parts of the answer ("bird" -> "wing"); sparse but distinctive
 *   rel_par        things the answer is part of
 *   rel_spc        what the answer is a kind of ("duck" -> "bird")
 *   rel_gen        kinds of the answer ("duck" -> "mallard")
 *   ml             means-like, with the definition's key words as topics
 *   ml_definition  means-like the whole intended definition (reverse dictionary)
 *   definition     words and two-word phrases taken from the intended definition
 *
 * Raw Datamuse scores are not comparable across endpoints, so each source's scores
 * are normalized within that source's own result list before candidates are merged.
 *
 * Reverse lookups (rel_trg of the clue) feed the guessability estimate. Primary
 * candidates already have them; new candidates get them up to a per-answer cap.
 * Rerunning is cheap: cached queries are never requested again.
 */
import path from "node:path";
import { loadWordList, normalize, readJSON, round, saveJSON } from "./lib/common.ts";
import { Datamuse, parseDefinitions, resultMeta, type DatamuseResult } from "./lib/datamuse.ts";
import { pluralCandidates, STOPWORDS } from "./lib/morphology.ts";
import { SCHEMA_VERSIONS } from "./lib/schema.ts";
import { WordNet } from "./lib/wordnet.ts";

const DIR = path.resolve("scripts");
const ENRICHED = path.join(DIR, "enriched-associations.json");
const DEFINITIONS = path.join(DIR, "word-definitions.json");
const OUTPUT = path.join(DIR, "candidates-expanded.json");
const CACHE = path.join(DIR, "datamuse-cache.json");
const LEGACY_REVERSE_CACHE = path.join(DIR, "reverse-cache.json");
const DICTIONARY = path.resolve("src/data/dictionary/words.txt");

export const CONFIG = {
  datamuse: { requestDelay: 200, retries: 3, timeout: 15000, saveEvery: 10 },

  /** Supplemental relation endpoints and how many results to take from each. */
  relationEndpoints: { rel_jjb: 40, rel_com: 30, rel_par: 30, rel_spc: 20, rel_gen: 40 } as Record<string, number>,
  mlMax: 60,
  mlDefinitionMax: 60,
  /** Datamuse accepts up to 5 topic words. */
  mlTopics: 5,

  /** Normalized score given to words taken from the intended definition. */
  definitionSourceScore: 0.75,
  /** Bonus per additional independent source, capped. */
  multiSourceBonus: 0.05,
  multiSourceBonusCap: 0.15,

  maxClueLength: 30,
  maxClueWords: 3,

  /** Reverse lookups (rel_trg of the clue) size and per-answer cap for new candidates. */
  reverseMax: 100,
  reverseLookupsPerAnswer: 40,
  /** Results counted when measuring how much of a clue's reverse list the answer holds. */
  reverseShareTop: 10,

  /** Collocations: strongest single-word candidates used as seeds, and words kept per seed. */
  collocationSeeds: 30,
  collocationResults: 50,
  collocationsPerSeed: 2,

  /** Wiktionary senses fetched for the strongest candidates (plus every phrase). */
  wiktionaryLookupsPerAnswer: 150,
  wiktionarySenses: 8,

  /** Corpus frequency (per million) at which a rule-generated plural counts as attested. */
  minPluralFrequency: 0.05,
};

// ---------------------------------------------------------------------------
// Types (also read by validate-associations.ts)
// ---------------------------------------------------------------------------

export interface EnrichedAssociation {
  word: string;
  score: number;
  partsOfSpeech: string[];
  frequency: number;
  reverseRank: number | null;
  reverseRawScore: number;
  reverseStrength: number;
  forwardStrength: number;
  familiarity: number;
  qualityScore: number;
}

interface EnrichedEntry {
  word: string;
  source: string;
  endpoint: string;
  associations: EnrichedAssociation[];
}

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
  /** Same formula as enrich-associations.ts. */
  strength: number;
  /** Answer's share of the top reverse scores: low means strong competing answers. */
  share: number;
  competitors: string[];
}

export interface ExpandedCandidate {
  word: string;
  sources: Provenance[];
  endpoints: string[];
  /** Best per-source normalized score plus a small multi-source bonus (0-1). */
  sourceScore: number;
  partsOfSpeech: string[];
  frequency: number | null;
  proper: boolean;
  synonym: boolean;
  /** null when no reverse lookup was made (not the same as "no reverse association"). */
  reverse: ReverseStats | null;
  /** Original rel_trg record from enriched-associations.json, unchanged. */
  enriched?: EnrichedAssociation;
  /** Wiktionary senses with their labels ("(zoology) ..."), when looked up. */
  wiktionary?: string[];
}

export interface Inflection {
  form: string;
  source: "dictionary" | "datamuse";
  frequency: number | null;
}

export interface ExpandedEntry {
  schemaVersion: number;
  word: string;
  definition: string;
  /** Definitions of the intended meaning that phrases were taken from. */
  definitionTexts: string[];
  /** Datamuse (Wiktionary) definitions of the answer, all senses. */
  senses: string[];
  /** Attested plural forms, for accepted answers. */
  inflections: Inflection[];
  sourceCounts: Record<string, number>;
  candidates: ExpandedCandidate[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Rank- and score-based normalization within one result list (as in enrich-associations.ts). */
function normalizeWithin(results: DatamuseResult[]): number[] {
  const highest = Math.max(1, ...results.map((result) => result.score ?? 0));
  return results.map((result, index) => {
    const scoreStrength = (result.score ?? 0) / highest;
    const rankStrength = 1 / Math.log2(index + 2);
    return result.score === undefined ? rankStrength : 0.5 * scoreStrength + 0.5 * rankStrength;
  });
}

function isUsable(word: string, answer: string): boolean {
  return (
    /^[a-z][a-z' -]*$/.test(word) &&
    word.length < CONFIG.maxClueLength &&
    word.split(/[\s-]+/).length <= CONFIG.maxClueWords &&
    word !== answer &&
    !word.includes(answer)
  );
}

/**
 * Content words of the definition, plus the head pair of each run of content words
 * ("spiny desert plant" -> "desert plant"; "webbed feet"), avoiding fragments that
 * cross phrase boundaries ("large colorful", "view distant").
 */
function definitionPhrases(definition: string, answer: string): { words: string[]; phrases: string[] } {
  const tokens = normalize(definition).replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean);
  const isContent = (token: string) => token.length >= 3 && !STOPWORDS.has(token) && token !== answer;
  const words = [...new Set(tokens.filter(isContent))];
  const phrases: string[] = [];
  let run: string[] = [];
  for (const token of [...tokens, ""]) {
    if (isContent(token)) {
      run.push(token);
      continue;
    }
    if (run.length >= 2) phrases.push(run.slice(-2).join(" "));
    run = [];
  }
  return { words, phrases: [...new Set(phrases)] };
}

function reverseStats(answer: string, results: DatamuseResult[]): ReverseStats {
  const index = results.findIndex((result) => normalize(result.word) === answer);
  const scores = results.map((result) => result.score ?? 0);
  const highest = Math.max(1, ...scores);
  const topSum = scores.slice(0, CONFIG.reverseShareTop).reduce((sum, score) => sum + score, 0) || 1;
  const competitors = results
    .filter((result) => normalize(result.word) !== answer)
    .slice(0, 3)
    .map((result) => result.word);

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
  private readonly byWord = new Map<string, ExpandedCandidate>();
  private readonly answer: string;

  constructor(answer: string) {
    this.answer = answer;
  }

  add(
    rawWord: string,
    provenance: Provenance,
    meta: Partial<Pick<ExpandedCandidate, "partsOfSpeech" | "frequency" | "proper" | "synonym">>,
  ): void {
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

  get(word: string): ExpandedCandidate | undefined {
    return this.byWord.get(word);
  }

  finish(): ExpandedCandidate[] {
    const candidates = [...this.byWord.values()];
    for (const candidate of candidates) {
      const best = Math.max(...candidate.sources.map((source) => source.normalizedScore));
      const bonus = Math.min(CONFIG.multiSourceBonusCap, CONFIG.multiSourceBonus * (candidate.endpoints.length - 1));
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

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function expandAnswer(
  entry: EnrichedEntry,
  definition: string,
  datamuse: Datamuse,
  wordnet: WordNet,
  dictionary: Set<string>,
): Promise<ExpandedEntry> {
  const answer = normalize(entry.word);
  const set = new CandidateSet(answer);
  const sourceCounts: Record<string, number> = {};

  // Answer senses (all meanings), for intended-meaning validation.
  const senseResults = await datamuse.query({ sp: answer, md: "d", max: "1" });
  const senses = parseDefinitions(senseResults.find((result) => normalize(result.word) === answer));

  // Primary: rel_trg from the enriched file (no new requests).
  const primary = [...entry.associations].sort((a, b) => b.score - a.score);
  const primaryNormalized = normalizeWithin(primary.map((item) => ({ word: item.word, score: item.score })));
  primary.forEach((item, index) => {
    set.add(
      item.word,
      { endpoint: "rel_trg", query: answer, rank: index + 1, rawScore: item.score, normalizedScore: round(primaryNormalized[index] ?? 0) },
      { partsOfSpeech: item.partsOfSpeech, frequency: item.frequency },
    );
    const candidate = set.get(normalize(item.word));
    if (candidate) candidate.enriched = item;
  });
  sourceCounts.rel_trg = primary.length;

  for (const [endpoint, max] of Object.entries(CONFIG.relationEndpoints)) {
    const results = await datamuse.query({ [endpoint]: answer, md: "pf", max: String(max) });
    sourceCounts[endpoint] = addResults(set, endpoint, answer, results);
  }

  // Definitions of the intended meaning: ours, WordNet's most common noun sense, and
  // Wiktionary's first sense. Phrases come from all three; single words from ours.
  const wordnetGloss = wordnet.senses(answer, "noun")[0];
  const definitionTexts = [
    definition,
    ...(wordnetGloss ? [wordnet.synset(wordnetGloss.id).gloss] : []),
    ...(senses[0] ? [senses[0].replace(/^\([^)]*\)\s*/, "")] : []),
  ];
  const { words } = definitionPhrases(definition, answer);
  const phrases = [...new Set(definitionTexts.flatMap((text) => definitionPhrases(text, answer).phrases))];
  const topics = words.slice(0, CONFIG.mlTopics).join(",");
  sourceCounts.ml = addResults(
    set,
    "ml",
    `${answer} [topics: ${topics}]`,
    await datamuse.query({ ml: answer, topics, md: "pf", max: String(CONFIG.mlMax) }),
  );

  const definitionText = normalize(definition).replace(/[.]+$/, "");
  sourceCounts.ml_definition = addResults(
    set,
    "ml_definition",
    definitionText,
    await datamuse.query({ ml: definitionText, md: "pf", max: String(CONFIG.mlDefinitionMax) }),
  );

  // Words and short phrases from the definition, with frequency/POS looked up by spelling.
  let definitionCount = 0;
  for (const phrase of [...words, ...phrases]) {
    const results = await datamuse.query({ sp: phrase, md: "pf", max: "1" });
    const match = results.find((result) => normalize(result.word) === phrase);
    // Single verbs/participles from a definition ("eaten", "carried") are filler.
    const tags = match ? resultMeta(match).partsOfSpeech : [];
    if (!phrase.includes(" ") && tags.length > 0 && !tags.some((tag) => tag === "n" || tag === "adj")) continue;
    set.add(
      phrase,
      { endpoint: "definition", query: definitionText, rank: definitionCount + 1, rawScore: null, normalizedScore: CONFIG.definitionSourceScore },
      match ? resultMeta(match) : {},
    );
    definitionCount++;
  }
  sourceCounts.definition = definitionCount;

  // Collocations: two-word phrases that actually occur ("webbed feet", "shoulder straps"):
  // a strong single-word candidate followed by a word Datamuse's corpus attests after
  // it. Kept when the following word is itself a candidate for this answer, or is
  // among the strongest noun followers (later relevance checks filter the rest).
  // (Datamuse's `topics` is not used here: it injects topic words that never follow.)
  const current = set.finish();
  const candidateWords = new Set(current.map((candidate) => candidate.word));
  const seeds = current
    .filter((candidate) => !candidate.word.includes(" ") && !/^(v|adv)$/.test(candidate.partsOfSpeech[0] ?? ""))
    .slice(0, CONFIG.collocationSeeds);
  let collocationCount = 0;
  for (const seed of seeds) {
    const results = await datamuse.query({ lc: seed.word, sp: "*", md: "p", max: String(CONFIG.collocationResults) });
    const normalized = normalizeWithin(results);
    let strongNouns = 0;
    for (const [index, result] of results.entries()) {
      const next = normalize(result.word);
      if (next.includes(" ") || next.length < 3 || STOPWORDS.has(next) || next === answer || !resultMeta(result).partsOfSpeech.includes("n")) continue;
      const isCandidate = candidateWords.has(next);
      if (!isCandidate && strongNouns >= CONFIG.collocationsPerSeed) continue;
      if (!isCandidate) strongNouns++;
      set.add(
        `${seed.word} ${next}`,
        {
          endpoint: "collocation",
          query: `${seed.word} _${isCandidate ? " (follower is a candidate)" : ""}`,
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

  // Wiktionary senses (with labels like "(zoology)", "(archaic)", "(British)") for the
  // strongest candidates and every phrase, used to spot specialist vocabulary.
  const lookups = new Set([
    ...candidates.slice(0, CONFIG.wiktionaryLookupsPerAnswer).map((candidate) => candidate.word),
    ...candidates.filter((candidate) => candidate.word.includes(" ")).map((candidate) => candidate.word),
  ]);
  for (const candidate of candidates) {
    if (!lookups.has(candidate.word)) continue;
    const results = await datamuse.query({ sp: candidate.word, md: "d", max: "1" });
    const match = results.find((result) => normalize(result.word) === candidate.word);
    candidate.wiktionary = parseDefinitions(match).slice(0, CONFIG.wiktionarySenses);
  }

  // Reverse lookups: every cached one is used; uncached ones only for the top new
  // candidates by source score (a fixed set, so reruns never request more).
  const topNew = new Set(
    candidates
      .filter((candidate) => !candidate.enriched)
      .slice(0, CONFIG.reverseLookupsPerAnswer)
      .map((candidate) => candidate.word),
  );
  for (const candidate of candidates) {
    if (!datamuse.hasReverse(candidate.word, CONFIG.reverseMax) && !topNew.has(candidate.word)) continue;
    candidate.reverse = reverseStats(answer, await datamuse.reverse(candidate.word, CONFIG.reverseMax));
  }

  // Plural forms: rule-based candidates, kept when the dictionary lists them or
  // Datamuse's corpus attests them (volcanoes and volcanos).
  const inflections: Inflection[] = [];
  for (const form of pluralCandidates(answer)) {
    if (dictionary.has(form)) {
      inflections.push({ form, source: "dictionary", frequency: null });
      continue;
    }
    const results = await datamuse.query({ sp: form, md: "f", max: "1" });
    const match = results.find((result) => normalize(result.word) === form);
    const frequency = match ? resultMeta(match).frequency : null;
    if (frequency !== null && frequency >= CONFIG.minPluralFrequency) inflections.push({ form, source: "datamuse", frequency });
  }

  return { schemaVersion: SCHEMA_VERSIONS.expanded, word: entry.word, definition, definitionTexts, senses, inflections, sourceCounts, candidates };
}

async function main(): Promise<void> {
  const entries = await readJSON<EnrichedEntry[]>(ENRICHED, []);
  if (entries.length === 0) throw new Error(`No associations found in ${ENRICHED}`);
  const definitions = await readJSON<Record<string, string>>(DEFINITIONS, {});
  const missing = entries.map((entry) => normalize(entry.word)).filter((word) => !definitions[word]);
  if (missing.length > 0) throw new Error(`Add definitions to ${DEFINITIONS} for: ${missing.join(", ")}`);

  const datamuse = await Datamuse.open(CACHE, LEGACY_REVERSE_CACHE, CONFIG.datamuse);
  const wordnet = new WordNet();
  const dictionary = await loadWordList(DICTIONARY);
  const output: ExpandedEntry[] = [];

  try {
    for (const [index, entry] of entries.entries()) {
      const before = datamuse.requests;
      const expanded = await expandAnswer(entry, definitions[normalize(entry.word)] ?? "", datamuse, wordnet, dictionary);
      output.push(expanded);
      const counts = Object.entries(expanded.sourceCounts)
        .map(([source, count]) => `${source} ${count}`)
        .join(", ");
      console.log(
        `[${index + 1}/${entries.length}] ${entry.word.padEnd(11)} ${String(expanded.candidates.length).padStart(4)} candidates ` +
          `(${datamuse.requests - before} requests)  ${counts}`,
      );
    }
  } finally {
    await datamuse.save();
  }

  await saveJSON(OUTPUT, output);
  const total = output.reduce((sum, entry) => sum + entry.candidates.length, 0);
  console.log(`\nCandidates: ${total}  Datamuse requests: ${datamuse.requests}  cache hits: ${datamuse.hits}`);
  console.log(`Output: ${OUTPUT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
