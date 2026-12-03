/**
 * Builds preview games from validated clue candidates.
 *
 *   input:  scripts/associations-validated.json  (from validate-associations.ts)
 *           scripts/embedding-cache.json         (pairwise clue similarity)
 *           scripts/datamuse-cache.json          (reverse associations, for guessability)
 *           scripts/games-preview.v1.json        (previous games, for comparison)
 *   output: scripts/games-preview.json           (successful games, game-loader format)
 *           scripts/game-generation-report.json  (scores, selections, exclusions, skips)
 *
 * Never writes src/data/games.json (the production file).
 *
 * Quality and difficulty are kept separate:
 *   quality        validationScore (relevance, distinctiveness, specificity, familiarity...)
 *   diagnosticity  how strongly one clue points to the answer rather than to other
 *                  words, from the clue's reverse associations (what the clue brings to
 *                  mind) with the answer competing against every other word listed.
 *   cumulative     the same competition after several clues: a naive-Bayes posterior
 *                  over all words any revealed clue brings to mind.
 *
 * Selection per answer:
 *   1. Pool: concept representatives that are accepted, relevant, specific, familiar,
 *      not specialist/secondary-sense/generic.
 *   2. Opener: recognizable and clearly related, but weakly diagnostic.
 *   3. Closer: the most diagnostic clue that is not a generic category.
 *   4. Four more by Maximum Marginal Relevance under constraints: at most one synonym,
 *      one related object, one category; at least two characteristic/function clues;
 *      four or more relationship types when possible; no shared roots or near-duplicates.
 *   5. Order: opener, the middle clues from least to most diagnostic, closer.
 *   6. Final check with the game's own validatePuzzle rules.
 * Answers that cannot meet the requirements are skipped, never forced.
 */
import path from "node:path";
import { validatePuzzle } from "../src/logic/puzzleRules.ts";
import { loadWordList, normalize, readJSON, round, saveJSON } from "./lib/common.ts";
import { Datamuse, type DatamuseResult } from "./lib/datamuse.ts";
import { cosine, EmbeddingStore } from "./lib/embeddings.ts";
import { Morphology } from "./lib/morphology.ts";
import { assertShape, SchemaError, type ShapeSpec } from "./lib/schema.ts";
import { WordNet } from "./lib/wordnet.ts";
import type { RelationshipType, ValidatedAssociation, ValidatedEntry } from "./validate-associations.ts";

const DIR = path.resolve("scripts");
const INPUT = path.join(DIR, "associations-validated.json");
const CACHE = path.join(DIR, "embedding-cache.json");
const DATAMUSE_CACHE = path.join(DIR, "datamuse-cache.json");
const LEGACY_REVERSE_CACHE = path.join(DIR, "reverse-cache.json");
const PREVIOUS = path.join(DIR, "games-preview.v1.json");
const OUTPUT = path.join(DIR, "games-preview.json");
const REPORT = path.join(DIR, "game-generation-report.json");
const DICTIONARY = path.resolve("src/data/dictionary/words.txt");

const CHARACTERISTIC_TYPES: readonly RelationshipType[] = ["physical_feature", "behavior", "function", "material"];

/** Fields this script reads from associations-validated.json (schema version 2). */
const VALIDATED_SHAPE: ShapeSpec = {
  file: INPUT,
  remedy: '"npm run validate:associations" (and "npm run expand:candidates" first if candidates-expanded.json is also outdated)',
  entryFields: ["word", "definition", "inflections", "associations"],
  itemsKey: "associations",
  itemFields: [
    "word", "validationScore", "validationStatus", "rejectionReasons", "relationshipType", "relationshipConfidence",
    "relationshipEvidence", "endpoints", "sources", "duplicateOf", "crossAnswerCount", "partsOfSpeech", "scores",
    "reverse", "familiaritySource", "glasgowFamiliarity", "ageOfAcquisition", "wiktionarySense", "humanAssociation",
  ],
};

const CONFIG = {
  clueCount: 6,
  maxClueLength: 30,

  /** Pool requirements. */
  poolStatuses: ["accepted"] as string[],
  excludeReasons: ["generic", "unintended_sense", "low_relevance", "not_in_dictionary", "specialist_term", "secondary_sense"],
  minRelevance: 0.5,
  minSpecificity: 0.6,
  minFamiliarity: 0.4,
  /** Lone adjectives/verbs need more specificity; at most this many adjectives per game. */
  modifierMinSpecificity: 0.85,
  maxAdjectives: 1,
  /** A clue also listed for more than this share of the other answers is generic. */
  maxCrossAnswerShare: 0.15,

  opener: {
    /** Recognizable... */
    minFamiliarity: 0.55,
    /** ...and clearly related... */
    minRelevance: 0.6,
    minQuality: 0.6,
    /** ...preferring weak diagnosticity: score = quality * (1 - diagnosticity)^this. */
    hardnessExponent: 2,
  },
  closer: {
    /** The last clue must point at the answer at least this strongly on its own. */
    minDiagnosticity: 0.15,
    excludeTypes: ["category"] as RelationshipType[],
  },

  /** Requirements over the whole game. */
  maxPerType: { synonym: 1, related_object: 1, category: 1, cultural_reference: 1 } as Partial<Record<RelationshipType, number>>,
  maxPerSource: { definition: 1 } as Record<string, number>,
  minCharacteristic: 2,
  minDistinctTypes: 4,
  /** Clues more similar than this (bare-word cosine) are redundant. */
  maxPairSimilarity: 0.72,

  mmr: { lambda: 0.7, sameTypePenalty: 0.08 },

  /** Guessability model. */
  guess: {
    /** Smoothing for words a clue's reverse list omits, as a share of its top score. */
    smoothing: 0.02,
    /** Reverse-list entries used per clue. */
    listSize: 100,
    /**
     * Clues without a usable reverse list (most phrases) multiply the answer's weight by
     * 1 + this * validation guessability, leaving other words unchanged.
     */
    fallbackStrength: 9,
  },
};

interface Exclusion {
  word: string;
  reason: string;
}

interface Pick {
  candidate: ValidatedAssociation;
  role: "opener" | "closer" | "mmr";
  rationale: string;
}

const quality = (item: ValidatedAssociation) => item.validationScore / 100;
const display = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const isAdjective = (item: ValidatedAssociation) => !item.word.includes(" ") && item.partsOfSpeech[0] === "adj";
const isModifier = (item: ValidatedAssociation) => isAdjective(item) || (!item.word.includes(" ") && item.partsOfSpeech[0] === "v");

// ---------------------------------------------------------------------------
// Guessability model
// ---------------------------------------------------------------------------

/** What a clue brings to mind: its reverse associations, or null when unknown. */
type Evidence = Map<string, number> | null;

class GuessModel {
  private readonly lists = new Map<string, Evidence>();
  private readonly datamuse: Datamuse;

  constructor(datamuse: Datamuse) {
    this.datamuse = datamuse;
  }

  /** Reverse list for a clue (cached lookups only unless `fetch`). */
  async evidence(word: string, fetch: boolean): Promise<Evidence> {
    if (this.lists.has(word)) return this.lists.get(word) ?? null;
    if (!fetch && !this.datamuse.hasReverse(word, CONFIG.guess.listSize)) return null;
    const results: DatamuseResult[] = await this.datamuse.reverse(word, CONFIG.guess.listSize);
    const list: Evidence =
      results.length === 0 ? null : new Map(results.map((result) => [normalize(result.word), result.score ?? 0]));
    this.lists.set(word, list);
    return list;
  }

  /**
   * Posterior probability of the answer after the given clues, and its rank among all
   * words the clues bring to mind. Assumes clues are independent given the answer.
   */
  posterior(answer: string, clues: { word: string; evidence: Evidence; fallback: number }[]): { probability: number; rank: number; top: string[] } {
    const vocabulary = new Set<string>([answer]);
    for (const clue of clues) for (const word of clue.evidence?.keys() ?? []) vocabulary.add(word);

    const logScores = new Map<string, number>([...vocabulary].map((word) => [word, 0]));
    for (const clue of clues) {
      if (clue.evidence) {
        const top = Math.max(1, ...clue.evidence.values());
        const epsilon = CONFIG.guess.smoothing * top;
        for (const word of vocabulary) {
          logScores.set(word, (logScores.get(word) ?? 0) + Math.log((clue.evidence.get(word) ?? 0) + epsilon));
        }
      } else {
        logScores.set(answer, (logScores.get(answer) ?? 0) + Math.log(1 + CONFIG.guess.fallbackStrength * clue.fallback));
      }
    }
    const max = Math.max(...logScores.values());
    let total = 0;
    for (const value of logScores.values()) total += Math.exp(value - max);
    const answerScore = logScores.get(answer) ?? -Infinity;
    const ranked = [...logScores].sort((a, b) => b[1] - a[1]);
    return {
      probability: Math.exp(answerScore - max) / total,
      rank: ranked.findIndex(([word]) => word === answer) + 1,
      top: ranked.slice(0, 3).map(([word]) => word),
    };
  }
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

function buildPool(entry: ValidatedEntry, answerCount: number): { pool: ValidatedAssociation[]; excluded: Exclusion[] } {
  const maxCrossAnswers = Math.max(1, Math.floor(CONFIG.maxCrossAnswerShare * (answerCount - 1)));
  const pool: ValidatedAssociation[] = [];
  const excluded: Exclusion[] = [];
  for (const item of entry.associations) {
    let reason: string | null = null;
    const flag = item.rejectionReasons.find((r) => CONFIG.excludeReasons.includes(r));
    if (item.duplicateOf) reason = `duplicate concept of "${item.duplicateOf}"`;
    else if (!CONFIG.poolStatuses.includes(item.validationStatus)) {
      reason = `status ${item.validationStatus}${item.rejectionReasons.length ? ` (${item.rejectionReasons.join(", ")})` : ""}`;
    } else if (flag) reason = `flagged ${flag}${flag === "specialist_term" || flag === "secondary_sense" ? `: ${item.wiktionarySense ?? ""}` : ""}`;
    else if (item.word.length >= CONFIG.maxClueLength) reason = "too long";
    else if (item.scores.relevance < CONFIG.minRelevance) reason = `relevance ${item.scores.relevance} < ${CONFIG.minRelevance}`;
    else if (item.scores.specificity < CONFIG.minSpecificity) reason = `specificity ${item.scores.specificity} < ${CONFIG.minSpecificity}`;
    else if (item.scores.familiarity < CONFIG.minFamiliarity) reason = `familiarity ${item.scores.familiarity} < ${CONFIG.minFamiliarity}`;
    else if (isModifier(item) && item.scores.specificity < CONFIG.modifierMinSpecificity) reason = "generic modifier";
    else if (item.crossAnswerCount > maxCrossAnswers) reason = `shared with ${item.crossAnswerCount} other answers`;
    if (reason) excluded.push({ word: item.word, reason });
    else pool.push(item);
  }
  return { pool, excluded };
}

interface SelectionContext {
  pool: ValidatedAssociation[];
  diagnosticity: Map<ValidatedAssociation, number>;
  similarity: (a: ValidatedAssociation, b: ValidatedAssociation) => number;
  roots: Map<ValidatedAssociation, Set<string>>;
}

/** Whether `item` can join `selected` without breaking a per-game limit. */
function fits(item: ValidatedAssociation, selected: ValidatedAssociation[], context: SelectionContext): boolean {
  if (selected.includes(item)) return false;
  const usedRoots = new Set(selected.flatMap((other) => [...(context.roots.get(other) ?? [])]));
  if ([...(context.roots.get(item) ?? [])].some((root) => usedRoots.has(root))) return false;
  if (selected.some((other) => context.similarity(item, other) >= CONFIG.maxPairSimilarity)) return false;
  if (isAdjective(item) && selected.filter(isAdjective).length >= CONFIG.maxAdjectives) return false;
  for (const [source, limit] of Object.entries(CONFIG.maxPerSource)) {
    if (item.endpoints.includes(source) && selected.filter((other) => other.endpoints.includes(source)).length >= limit) return false;
  }
  const cap = CONFIG.maxPerType[item.relationshipType];
  return cap === undefined || selected.filter((other) => other.relationshipType === item.relationshipType).length < cap;
}

function select(context: SelectionContext): { picks: Pick[]; failure: string | null; notes: string[] } {
  const { pool, diagnosticity } = context;
  const notes: string[] = [];
  const d = (item: ValidatedAssociation) => diagnosticity.get(item) ?? 0;

  // Opener: recognizable, related, good, and weakly diagnostic.
  const openers = pool.filter(
    (item) =>
      item.scores.familiarity >= CONFIG.opener.minFamiliarity &&
      item.scores.relevance >= CONFIG.opener.minRelevance &&
      quality(item) >= CONFIG.opener.minQuality,
  );
  if (openers.length === 0) return { picks: [], failure: "no recognizable, clearly related opener", notes };
  const openerScore = (item: ValidatedAssociation) => quality(item) * (1 - d(item)) ** CONFIG.opener.hardnessExponent;
  const opener = openers.reduce((best, item) => (openerScore(item) > openerScore(best) ? item : best));

  // Closer: the most diagnostic non-category clue compatible with the opener.
  const closers = pool.filter(
    (item) =>
      item !== opener &&
      !CONFIG.closer.excludeTypes.includes(item.relationshipType) &&
      d(item) >= CONFIG.closer.minDiagnosticity &&
      fits(item, [opener], context),
  );
  if (closers.length === 0) return { picks: [], failure: `no clue diagnostic enough to finish (>= ${CONFIG.closer.minDiagnosticity})`, notes };
  const closer = closers.reduce((best, item) => (d(item) * quality(item) > d(best) * quality(best) ? item : best));

  const picks: Pick[] = [
    {
      candidate: opener,
      role: "opener",
      rationale: `opener: familiar (${opener.scores.familiarity}) and related (${opener.scores.relevance}), weakly diagnostic (${round(d(opener), 3)})`,
    },
    {
      candidate: closer,
      role: "closer",
      rationale: `closer: most diagnostic non-category clue (${round(d(closer), 3)}) x quality ${round(quality(closer), 3)}`,
    },
  ];

  while (picks.length < CONFIG.clueCount) {
    const selected = picks.map((pick) => pick.candidate);
    const remaining = CONFIG.clueCount - picks.length;
    let eligible = pool.filter((item) => fits(item, selected, context));
    if (eligible.length === 0) return { picks, failure: `only ${picks.length} clues fit the constraints`, notes };

    // Quotas: characteristic/function clues first, then distinct relationship types.
    const characteristics = selected.filter((item) => CHARACTERISTIC_TYPES.includes(item.relationshipType)).length;
    const characteristicNeed = CONFIG.minCharacteristic - characteristics;
    if (characteristicNeed >= remaining) {
      eligible = eligible.filter((item) => CHARACTERISTIC_TYPES.includes(item.relationshipType));
      if (eligible.length === 0) return { picks, failure: `fewer than ${CONFIG.minCharacteristic} characteristic/function clues available`, notes };
    } else {
      const types = new Set(selected.map((item) => item.relationshipType));
      if (CONFIG.minDistinctTypes - types.size >= remaining) {
        const newTypes = eligible.filter((item) => !types.has(item.relationshipType));
        if (newTypes.length > 0) eligible = newTypes;
        else notes.push(`could not reach ${CONFIG.minDistinctTypes} relationship types`);
      }
    }

    let best: { item: ValidatedAssociation; score: number; maxSim: number } | null = null;
    for (const item of eligible) {
      const maxSim = Math.max(...selected.map((other) => context.similarity(item, other)));
      const sameType = selected.filter((other) => other.relationshipType === item.relationshipType).length;
      const score = CONFIG.mmr.lambda * quality(item) - (1 - CONFIG.mmr.lambda) * Math.max(0, maxSim) - CONFIG.mmr.sameTypePenalty * sameType;
      if (!best || score > best.score) best = { item, score, maxSim };
    }
    if (!best) break;
    picks.push({
      candidate: best.item,
      role: "mmr",
      rationale: `MMR ${round(best.score, 3)}: quality ${round(quality(best.item), 3)}, max similarity to earlier picks ${round(best.maxSim, 3)}, type ${best.item.relationshipType}`,
    });
  }

  const characteristicCount = picks.filter((pick) => CHARACTERISTIC_TYPES.includes(pick.candidate.relationshipType)).length;
  if (characteristicCount < CONFIG.minCharacteristic) {
    return { picks, failure: `only ${characteristicCount} characteristic/function clues`, notes };
  }
  return { picks, failure: null, notes: [...new Set(notes)] };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const data = await readJSON<unknown>(INPUT, null);
  if (data === null) throw new SchemaError(`${INPUT} not found.\n  Fix: run "npm run validate:associations" first.`);
  assertShape(data, VALIDATED_SHAPE);
  const entries = data as ValidatedEntry[];
  const previous = await readJSON<{ answer: string; clues: string[] }[]>(PREVIOUS, []);

  const wordnet = new WordNet();
  const morphology = new Morphology(wordnet, await loadWordList(DICTIONARY));
  const store = await EmbeddingStore.load(CACHE);
  await store.ensure(entries.flatMap((entry) => entry.associations.map((item) => item.word)));
  const datamuse = await Datamuse.open(DATAMUSE_CACHE, LEGACY_REVERSE_CACHE, { requestDelay: 200, retries: 3, timeout: 15000, saveEvery: 10 });
  const model = new GuessModel(datamuse);

  const games: { id: string; answer: string; acceptedAnswers: string[]; clues: string[] }[] = [];
  const reportGames: unknown[] = [];
  const skipped: unknown[] = [];
  const candidateScores: Record<string, unknown[]> = {};
  const rejectedCandidates: Record<string, Exclusion[]> = {};
  const comparison: unknown[] = [];

  try {
    for (const entry of entries) {
      const answer = normalize(entry.word);
      const { pool, excluded } = buildPool(entry, entries.length);
      rejectedCandidates[entry.word] = excluded;

      // Diagnosticity of each pool clue on its own (cached reverse lists only).
      const diagnosticity = new Map<ValidatedAssociation, number>();
      for (const item of pool) {
        const evidence = await model.evidence(item.word, false);
        diagnosticity.set(item, model.posterior(answer, [{ word: item.word, evidence, fallback: item.scores.guessability }]).probability);
      }

      const context: SelectionContext = {
        pool,
        diagnosticity,
        similarity: (a, b) => cosine(store.get(a.word), store.get(b.word)),
        roots: new Map(pool.map((item) => [item, new Set(morphology.tokens(item.word).map((token) => morphology.stemOf(token)))])),
      };
      const { picks, failure, notes } =
        pool.length < CONFIG.clueCount
          ? { picks: [], failure: `only ${pool.length} suitable candidates`, notes: [] }
          : select(context);

      const selectedWords = new Set(picks.map((pick) => pick.candidate.word));
      candidateScores[entry.word] = entry.associations.map((item) => ({
        word: item.word,
        status: item.validationStatus,
        validationScore: item.validationScore,
        sources: item.endpoints,
        humanAssociation: item.humanAssociation,
        datamuseForward: item.enriched?.forwardStrength ?? null,
        reverseRank: item.reverse?.rank ?? null,
        vocabularyFamiliarity: item.scores.familiarity,
        familiaritySource: item.familiaritySource,
        relationshipType: item.relationshipType,
        specificity: item.scores.specificity,
        guessability: item.scores.guessability,
        diagnosticity: diagnosticity.has(item) ? round(diagnosticity.get(item) ?? 0) : null,
        selected: selectedWords.has(item.word),
        reasons: item.rejectionReasons,
      }));

      const previousGame = previous.find((game) => normalize(game.answer) === answer);
      if (failure) {
        skipped.push({ answer: entry.word, reason: failure, poolSize: pool.length, typesInPool: [...new Set(pool.map((item) => item.relationshipType))] });
        comparison.push({ answer: entry.word, previous: previousGame?.clues ?? null, current: null, note: `skipped: ${failure}` });
        console.log(`  ${entry.word.padEnd(11)} skipped: ${failure}`);
        continue;
      }

      // Order: opener, middle clues from least to most diagnostic, closer.
      const opener = picks.find((pick) => pick.role === "opener");
      const closer = picks.find((pick) => pick.role === "closer");
      if (!opener || !closer) continue;
      const middle = picks
        .filter((pick) => pick.role === "mmr")
        .sort((a, b) => (diagnosticity.get(a.candidate) ?? 0) - (diagnosticity.get(b.candidate) ?? 0));
      const ordered = [opener, ...middle, closer];

      // Cumulative guessability as clues are revealed (fetching reverse lists if needed).
      const revealed: { word: string; evidence: Evidence; fallback: number }[] = [];
      const cumulative: { probability: number; rank: number; top: string[] }[] = [];
      for (const pick of ordered) {
        revealed.push({ word: pick.candidate.word, evidence: await model.evidence(pick.candidate.word, true), fallback: pick.candidate.scores.guessability });
        cumulative.push(model.posterior(answer, revealed));
      }

      const clues = ordered.map((pick) => display(pick.candidate.word));
      const acceptedAnswers = [answer, ...entry.inflections.map((inflection) => inflection.form)];
      const problems = validatePuzzle({ answer: display(answer), acceptedAnswers, clues });
      if (problems.length > 0) {
        skipped.push({ answer: entry.word, reason: "failed game rules", problems, clues });
        console.log(`  ${entry.word.padEnd(11)} skipped: ${problems.join("; ")}`);
        continue;
      }

      games.push({ id: answer, answer: display(answer), acceptedAnswers, clues });
      reportGames.push({
        answer: entry.word,
        definition: entry.definition,
        acceptedAnswers,
        distinctTypes: new Set(ordered.map((pick) => pick.candidate.relationshipType)).size,
        notes,
        clues: ordered.map((pick, index) => ({
          position: index + 1,
          text: clues[index],
          role: pick.role,
          selectionRationale: pick.rationale,
          sources: pick.candidate.sources.map((source) => `${source.endpoint} (${source.query}, rank ${source.rank})`),
          humanAssociation: pick.candidate.humanAssociation,
          datamuseForward: pick.candidate.enriched?.forwardStrength ?? null,
          reverse: pick.candidate.reverse,
          vocabularyFamiliarity: pick.candidate.scores.familiarity,
          familiaritySource: pick.candidate.familiaritySource,
          glasgowFamiliarity: pick.candidate.glasgowFamiliarity,
          ageOfAcquisition: pick.candidate.ageOfAcquisition,
          relationshipType: pick.candidate.relationshipType,
          relationshipConfidence: pick.candidate.relationshipConfidence,
          relationshipEvidence: pick.candidate.relationshipEvidence,
          specificity: pick.candidate.scores.specificity,
          relevance: pick.candidate.scores.relevance,
          quality: pick.candidate.validationScore,
          estimatedGuessability: round(diagnosticity.get(pick.candidate) ?? 0),
          cumulativeGuessability: round(cumulative[index]?.probability ?? 0),
          answerRankAfterClue: cumulative[index]?.rank ?? null,
          leadingGuessesAfterClue: cumulative[index]?.top ?? [],
        })),
      });
      comparison.push({
        answer: entry.word,
        previous: previousGame?.clues ?? null,
        current: clues,
        kept: previousGame ? clues.filter((clue) => previousGame.clues.includes(clue)) : [],
        removed: previousGame
          ? previousGame.clues
              .filter((clue) => !clues.includes(clue))
              .map((clue) => ({
                clue,
                why: excluded.find((item) => item.word === normalize(clue))?.reason ?? "not chosen (outranked or constraint)",
              }))
          : [],
      });
      const curve = cumulative.map((step) => round(step.probability, 2)).join(" > ");
      console.log(`  ${entry.word.padEnd(11)} ${clues.join(" | ")}   [${curve}]`);
    }
  } finally {
    await datamuse.save();
  }

  await saveJSON(OUTPUT, games);
  await saveJSON(REPORT, {
    generatedAt: new Date().toISOString(),
    config: CONFIG,
    notes: [
      "humanAssociation is null: no openly licensed human association dataset was available (SWOW-EN is CC BY-NC-ND).",
      "estimatedGuessability: the answer's posterior from that clue alone; cumulativeGuessability: after all clues so far.",
      "Clues without reverse associations (most phrases) use validation guessability as a fallback.",
    ],
    summary: { answers: entries.length, generated: games.length, skipped: skipped.length },
    games: reportGames,
    skippedAnswers: skipped,
    comparisonWithPrevious: comparison,
    rejectedCandidates,
    candidateScores,
  });
  console.log(`\nGenerated ${games.length}/${entries.length} games. Skipped: ${skipped.length}.`);
  console.log(`Output: ${OUTPUT}\nReport: ${REPORT}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof SchemaError ? `
${error.message}` : error);
  process.exitCode = 1;
});
