/**
 * `npm run generate:games`: builds preview games from validated clue candidates.
 *
 * Fully offline: no Datamuse requests, no dictionary or dataset downloads, no embedding
 * model. It only reads prepared files and reports what is missing and which command
 * prepares it.
 *
 *   input:  scripts/build/associations-validated.json  (from validate:associations)
 *           scripts/cache/embeddings.{json,bin}         (pairwise clue similarity)
 *           scripts/games-preview.baseline.json         (earlier games, for comparison)
 *           scripts/words.json, word-definitions.json   (only to check the validated data is current)
 *   output: scripts/games-preview.json                  (successful games, game-loader format)
 *           scripts/build/game-generation-report.json   (scores, selections, exclusions, skips)
 *
 * Selection and ordering live in scripts/lib/selection.ts; clue strength comes from
 * validation (one scale for words and phrases). Never writes src/data/games.json.
 * Settings: scripts/config.ts.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { titleCase, validatePuzzle } from "../src/logic/puzzleRules.ts";
import { CHARACTERISTIC_TYPES, DESCRIPTIVE_TYPES, PATHS, SELECTION as CONFIG } from "./config.ts";
import { answerList } from "./lib/candidates.ts";
import { normalize, readJSON, round, saveJSON } from "./lib/common.ts";
import { cosine, EmbeddingStore } from "./lib/embeddings.ts";
import { validationInputHash } from "./lib/inputHash.ts";
import { assertShape, SCHEMA_VERSIONS, SchemaError, type ShapeSpec } from "./lib/schema.ts";
import { selectGame, type SelectableClue, type SelectionSettings } from "./lib/selection.ts";
import type { ValidatedAssociation, ValidatedEntry } from "./validate-associations.ts";

/** Fields this script reads from associations-validated.json (schema version 6). */
const VALIDATED_SHAPE: ShapeSpec = {
  file: PATHS.validated,
  remedy: '"npm run validate:associations" (after "npm run fetch:associations" if the Datamuse cache is incomplete)',
  entryFields: ["schemaVersion", "inputHash", "word", "definition", "inflections", "associations"],
  itemsKey: "associations",
  itemFields: [
    "word", "validationScore", "validationStatus", "rejectionReasons", "relationshipType", "relationshipConfidence",
    "relationshipEvidence", "endpoints", "sources", "duplicateOf", "crossAnswerCount", "partsOfSpeech", "scores",
    "roots", "concepts", "datamuseForward", "specialistDomain", "secondarySenseIndex", "describesAnswer", "strengthSource",
    "definitionSimilarity",
  ],
};

const SETTINGS: SelectionSettings = { ...CONFIG, characteristicTypes: CHARACTERISTIC_TYPES, descriptiveTypes: DESCRIPTIVE_TYPES };

interface Clue extends SelectableClue {
  item: ValidatedAssociation;
}

interface Exclusion {
  word: string;
  reason: string;
}

const display = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const isModifier = (item: ValidatedAssociation) =>
  !item.word.includes(" ") && (item.partsOfSpeech[0] === "adj" || item.partsOfSpeech[0] === "v");

/** Validated candidates that may appear in a game, with the reason for each exclusion. */
function buildPool(entry: ValidatedEntry, answerCount: number): { pool: ValidatedAssociation[]; excluded: Exclusion[] } {
  const maxCrossAnswers = Math.max(1, Math.floor(CONFIG.maxCrossAnswerShare * (answerCount - 1)));
  const pool: ValidatedAssociation[] = [];
  const excluded: Exclusion[] = [];
  for (const item of entry.associations) {
    let reason: string | null = null;
    const flag = item.rejectionReasons.find((r) => CONFIG.excludeReasons.includes(r));
    const relatedNeedsEvidence = item.relationshipType === "related_object" || item.relationshipType === "cultural_reference";
    if (item.duplicateOf) reason = `duplicate concept of "${item.duplicateOf}"`;
    else if (!CONFIG.poolStatuses.includes(item.validationStatus)) {
      reason = `status ${item.validationStatus}${item.rejectionReasons.length ? ` (${item.rejectionReasons.join(", ")})` : ""}`;
    } else if (flag) reason = `flagged ${flag}${flag === "specialist_term" ? ` (${item.specialistDomain ?? ""})` : ""}`;
    else if (item.word.length >= CONFIG.maxClueLength) reason = "too long";
    else if (item.scores.relevance < CONFIG.minRelevance) reason = `relevance ${item.scores.relevance} < ${CONFIG.minRelevance}`;
    else if (item.scores.specificity < CONFIG.minSpecificity) reason = `specificity ${item.scores.specificity} < ${CONFIG.minSpecificity}`;
    else if (item.scores.familiarity < CONFIG.minFamiliarity) reason = `familiarity ${item.scores.familiarity} < ${CONFIG.minFamiliarity}`;
    else if (isModifier(item) && item.scores.specificity < CONFIG.modifierMinSpecificity) reason = "generic modifier";
    else if (item.crossAnswerCount > maxCrossAnswers) reason = `shared with ${item.crossAnswerCount} other answers`;
    else if (item.relationshipType === "unknown" && !item.endpoints.some((e) => e === "definition" || e === "description")) {
      reason = "untyped Datamuse-only clue: no evidence it describes the answer";
    }
    else if (relatedNeedsEvidence && !item.describesAnswer) reason = `similar entity, not a description (${item.relationshipEvidence})`;
    else if (relatedNeedsEvidence && !item.relationshipEvidence.startsWith("WordNet:") && item.definitionSimilarity < CONFIG.minRelatedDefinitionSimilarity) {
      reason = `${item.relationshipType} without intended-sense evidence (definition similarity ${item.definitionSimilarity} < ${CONFIG.minRelatedDefinitionSimilarity})`;
    }
    if (reason) excluded.push({ word: item.word, reason });
    else pool.push(item);
  }
  return { pool, excluded };
}

const toClue = (item: ValidatedAssociation): Clue => ({
  item,
  word: item.word,
  relationshipType: item.relationshipType,
  describesAnswer: item.describesAnswer,
  endpoints: item.endpoints,
  partsOfSpeech: item.partsOfSpeech,
  roots: item.roots,
  concepts: item.concepts,
  quality: item.validationScore / 100,
  strength: item.scores.strength,
  descriptive: item.scores.descriptive,
  familiarity: item.scores.familiarity,
  relevance: item.scores.relevance,
});

/**
 * Rejects validated data built from different inputs: the word list, definitions,
 * descriptions, validation settings, or schema version changed since validation ran.
 */
function assertCurrent(entries: ValidatedEntry[], words: unknown, definitions: unknown): void {
  const remedy = `  Fix: run "npm run validate:associations"${process.argv.slice(2).length > 0 ? ` -- ${process.argv.slice(2).join(" ")}` : ""} (after fetch:associations if it reports missing responses).`;
  const versions = new Set(entries.map((entry) => entry.schemaVersion));
  if (versions.size !== 1 || !versions.has(SCHEMA_VERSIONS.validated)) {
    throw new SchemaError(`${PATHS.validated}: schema version ${[...versions].join(", ")}, expected ${SCHEMA_VERSIONS.validated}.\n${remedy}`);
  }
  const expected = validationInputHash(answerList(words, definitions, PATHS.words, PATHS.definitions));
  const stale = entries.filter((entry) => entry.inputHash !== expected);
  if (stale.length > 0) {
    throw new SchemaError(
      `${PATHS.validated} is stale: it was validated from different inputs (word list, definitions, descriptions, or validation settings changed since).\n${remedy}`,
    );
  }
}

async function main(): Promise<void> {
  const started = performance.now();
  const data = await readJSON<unknown>(PATHS.validated, null);
  if (data === null) throw new SchemaError(`${PATHS.validated} not found.\n  Fix: run "npm run validate:associations" first.`);
  assertShape(data, VALIDATED_SHAPE);
  const entries = data as ValidatedEntry[];
  assertCurrent(entries, await readJSON<unknown>(PATHS.words, null), await readJSON<unknown>(PATHS.definitions, null));
  const previous = await readJSON<{ answer: string; clues: string[] }[]>(PATHS.previousPreview, []);

  // Embeddings must already exist: this command never loads the model.
  const store = await EmbeddingStore.load(PATHS.embeddingCache);
  const pools = new Map(entries.map((entry) => [entry.word, buildPool(entry, entries.length)]));
  const missingVectors = store.missing([...pools.values()].flatMap(({ pool }) => pool.map((item) => item.word)));
  if (missingVectors.length > 0) {
    throw new SchemaError(
      `${missingVectors.length} clue embeddings are missing from ${PATHS.embeddingCache} (e.g. "${missingVectors.slice(0, 3).join('", "')}").\n  Fix: run "npm run validate:associations" (it computes embeddings).`,
    );
  }
  const similarity = (a: Clue, b: Clue) => cosine(store.get(a.word), store.get(b.word));
  const loaded = performance.now();

  const games: { id: string; answer: string; acceptedAnswers: string[]; clues: string[] }[] = [];
  const reportGames: unknown[] = [];
  const skipped: unknown[] = [];
  const candidateScores: Record<string, unknown[]> = {};
  const rejectedCandidates: Record<string, Exclusion[]> = {};
  const comparison: unknown[] = [];

  for (const entry of entries) {
    const answer = normalize(entry.word);
    const { pool, excluded } = pools.get(entry.word) ?? { pool: [], excluded: [] };
    rejectedCandidates[entry.word] = excluded;
    const result = selectGame(pool.map(toClue), similarity, SETTINGS);
    const selectedWords = new Set(result.picks.map((pick) => pick.clue.word));

    candidateScores[entry.word] = entry.associations.map((item) => ({
      word: item.word,
      status: item.validationStatus,
      validationScore: item.validationScore,
      sources: item.endpoints,
      relationshipType: item.relationshipType,
      describesAnswer: item.describesAnswer,
      vocabularyFamiliarity: item.scores.familiarity,
      specificity: item.scores.specificity,
      strength: item.scores.strength,
  descriptive: item.scores.descriptive,
      strengthSource: item.strengthSource,
      selected: selectedWords.has(item.word),
      reasons: item.rejectionReasons,
    }));

    const previousGame = previous.find((game) => normalize(game.answer) === answer);
    if (result.failure) {
      skipped.push({ answer: entry.word, reason: result.failure, attempts: result.attempts, poolSize: pool.length, typesInPool: [...new Set(pool.map((item) => item.relationshipType))] });
      comparison.push({ answer: entry.word, previous: previousGame?.clues ?? null, current: null, note: `skipped: ${result.failure}` });
      console.log(`  ${entry.word.padEnd(11)} skipped: ${result.failure}`);
      continue;
    }

    const clues = result.picks.map((pick) => display(pick.clue.word));
    const acceptedAnswers = [answer, ...entry.inflections.map((inflection) => inflection.form)];
    const problems = validatePuzzle({ answer: titleCase(answer), acceptedAnswers, clues });
    if (problems.length > 0) {
      skipped.push({ answer: entry.word, reason: "failed game rules", problems, clues });
      console.log(`  ${entry.word.padEnd(11)} skipped: ${problems.join("; ")}`);
      continue;
    }

    games.push({ id: answer, answer: titleCase(answer), acceptedAnswers, clues });
    reportGames.push({
      answer: entry.word,
      definition: entry.definition,
      acceptedAnswers,
      attempts: result.attempts,
      distinctTypes: new Set(result.picks.map((pick) => pick.clue.relationshipType)).size,
      notes: result.notes,
      clues: result.picks.map((pick, index) => ({
        position: index + 1,
        text: clues[index],
        role: pick.role,
        selectionRationale: pick.rationale,
        sources: pick.clue.item.sources.map((source) => `${source.endpoint} (${source.query}, rank ${source.rank})`),
        datamuseForward: pick.clue.item.datamuseForward,
        reverse: pick.clue.item.reverse,
        vocabularyFamiliarity: pick.clue.familiarity,
        relationshipType: pick.clue.relationshipType,
        relationshipConfidence: pick.clue.item.relationshipConfidence,
        relationshipEvidence: pick.clue.item.relationshipEvidence,
        specificity: pick.clue.item.scores.specificity,
        relevance: pick.clue.relevance,
        quality: pick.clue.item.validationScore,
        strength: pick.clue.strength,
        strengthSource: pick.clue.item.strengthSource,
        cumulativeStrength: round(result.cumulative[index] ?? 0),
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
            .map((clue) => ({ clue, why: excluded.find((item) => item.word === normalize(clue))?.reason ?? "not chosen (outranked or constraint)" }))
        : [],
    });
    const curve = result.picks.map((pick) => round(pick.clue.strength, 2)).join(" ");
    console.log(`  ${entry.word.padEnd(11)} ${clues.join(" | ")}   [strength ${curve}]`);
  }

  await saveJSON(PATHS.preview, games);
  await mkdir(path.dirname(PATHS.generationReport), { recursive: true });
  await saveJSON(PATHS.generationReport, {
    generatedAt: new Date().toISOString(),
    config: CONFIG,
    notes: [
      "Generated offline from prepared files: no network requests, downloads, or model loading.",
      "strength: how strongly the clue alone points to the answer (one scale for words and phrases); cumulativeStrength: after all clues so far, discounted for redundancy.",
    ],
    summary: { answers: entries.length, generated: games.length, skipped: skipped.length },
    games: reportGames,
    skippedAnswers: skipped,
    comparisonWithPrevious: comparison,
    rejectedCandidates,
    candidateScores,
  });

  const finished = performance.now();
  console.log(`\nGenerated ${games.length}/${entries.length} games. Skipped: ${skipped.length}.`);
  console.log(
    `Network requests: 0  (load ${((loaded - started) / 1000).toFixed(2)} s, selection + write ${((finished - loaded) / 1000).toFixed(2)} s, total ${((finished - started) / 1000).toFixed(2)} s)`,
  );
  console.log(`Output: ${PATHS.preview}\nReport: ${PATHS.generationReport}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `\n${error.message}` : error);
  process.exitCode = 1;
});
