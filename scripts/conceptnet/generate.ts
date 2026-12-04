// Stage 3 of 3: preview export (offline; reads build/<batch>/validated.json and answers.json).
//
// Builds one preview file of up to SETTINGS.target puzzles with sequential numeric ids:
//   1. The previously polished, editor-reviewed single-word puzzles (editorial/), unchanged
//      and exempt from ConceptNet rules. They carry no ConceptNet provenance.
//   2. Then ConceptNet answers, most familiar first, until the target is reached or answers run
//      out. Each gets up to six clues (lib/select.ts); missing positions are empty strings at
//      the end. Clue availability never disqualifies an answer. No answer or accepted answer
//      may repeat one in production games.json or earlier in the preview.
// Incomplete puzzles are for preview and editorial review only, never production. No
// temperature files are written.
//
//   npm run conceptnet:generate [-- --batch=conceptnet --target=1000]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isSingleWord, normalizeGuess, titleCase, validatePreviewPuzzle } from "../../src/logic/puzzleRules.ts";
import { CLUE_SOURCES, DATASET_VERSION, SETTINGS } from "./config.ts";
import { posOf, termOf } from "./lib/edges.ts";
import { BUILD_DIR, PRODUCTION_GAMES, batchDir } from "./lib/paths.ts";
import { addToIndex, duplicateOf, indexGames, type ExistingGame } from "./lib/rules.ts";
import { padClues, selectClues, type SelectionRules } from "./lib/select.ts";
import type { CandidateClue, ValidatedAnswer } from "./validate.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const BATCH = arg("batch") ?? "conceptnet";
const TARGET = Number(arg("target") ?? SETTINGS.target);
const EDITORIAL = join(batchDir(BATCH), "editorial", "games-preview-polished.json");

const RULES: SelectionRules = SETTINGS;

interface Game {
  id: number;
  answer: string;
  acceptedAnswers: string[];
  clues: string[];
}

interface Entry {
  game: Omit<Game, "id">;
  source: "editorial" | "conceptnet";
  category: string;
  chosen: CandidateClue[];
  meta?: ValidatedAnswer;
}

/** Every clue needs at least one outgoing edge whose start node is the answer (noun or untagged). */
function provenanceProblem(answer: string, clues: readonly CandidateClue[]): string | null {
  const missing = clues.find((c) => !c.provenance.some((p) => p.direction === "outgoing" && termOf(p.start) === answer && (posOf(p.start) === "" || posOf(p.start) === "n")));
  return missing ? `clue "${missing.text}" has no outgoing source edge` : null;
}

/** Interleaves entries by category (each keeps its rank order) so ids vary without quotas. */
function interleave(entries: readonly Entry[]): Entry[] {
  const queues = new Map<string, Entry[]>();
  for (const e of entries) queues.set(e.category, [...(queues.get(e.category) ?? []), e]);
  const out: Entry[] = [];
  while (out.length < entries.length) for (const q of queues.values()) { const next = q.shift(); if (next) out.push(next); }
  return out;
}

/** Whole-file checks: unique sequential ids, unique answers and accepted forms, per-puzzle preview validation. */
export function validateExport(games: readonly Game[]): { problems: string[]; checks: Record<string, boolean> } {
  const problems: string[] = [];
  const ids = new Set<number>();
  const forms = new Map<string, number>();
  for (const g of games) {
    if (!Number.isInteger(g.id) || g.id <= 0 || ids.has(g.id)) problems.push(`#${g.id}: id not a unique positive integer`);
    ids.add(g.id);
    for (const p of validatePreviewPuzzle(g)) problems.push(`#${g.id} ${g.answer}: ${p}`);
    for (const form of new Set([g.answer, ...g.acceptedAnswers].map(normalizeGuess))) {
      const owner = forms.get(form);
      if (owner !== undefined) problems.push(`#${g.id} ${g.answer}: "${form}" also belongs to #${owner}`);
      else forms.set(form, g.id);
    }
  }
  const sequential = games.every((g, i) => g.id === i + 1);
  const none = (pattern: RegExp) => !problems.some((p) => pattern.test(p));
  return {
    problems,
    checks: {
      "unique sequential numeric ids": sequential && none(/id not a unique/),
      "unique answers and accepted answers": none(/also belongs to/),
      "single-word answers and acceptedAnswers": none(/single word/),
      "exactly six strings per clues array (empties last)": none(/expected exactly|empty clues must|blank clues/),
      "clue lengths under 30 characters": none(/not under/),
      "no duplicate non-empty clues": none(/duplicates another clue/),
      "no answer leakage": none(/contains (the answer|a form)/),
    },
  };
}

function main(): void {
  const started = Date.now();
  const validated = JSON.parse(readFileSync(join(BUILD_DIR(BATCH), "validated.json"), "utf8")) as {
    answers: ValidatedAnswer[];
    seconds: number;
    atLeastSix: number;
    candidatePool: Record<string, number>;
    rejected: Record<string, number>;
  };
  const discovery = JSON.parse(readFileSync(join(BUILD_DIR(BATCH), "answers.json"), "utf8")) as {
    stats: Record<string, number> & { rejected: Record<string, number>; rejectedExamples?: Record<string, string[]> };
  };

  // Existing answers: production games.json (answers and accepted forms; its ids are a separate series).
  const index = indexGames(JSON.parse(readFileSync(PRODUCTION_GAMES, "utf8")) as ExistingGame[]);
  const isDuplicate = (g: Omit<Game, "id">) => duplicateOf({ id: "", ...g }, index, { checkId: false });
  const skipped: Record<string, string[]> = {};
  const skip = (reason: string, answer: string) => { (skipped[reason] ??= []).push(answer); };

  // 1. Editor-reviewed puzzles, single-word only, kept exactly as they are.
  const editorialAll = JSON.parse(readFileSync(EDITORIAL, "utf8")) as { answer: string; acceptedAnswers: string[]; clues: string[] }[];
  const editorial: Entry[] = [];
  for (const g of editorialAll) {
    if (!isSingleWord(g.answer)) { skip("editorial: not a single word (excluded)", g.answer); continue; }
    const game = { answer: g.answer, acceptedAnswers: g.acceptedAnswers, clues: g.clues };
    const duplicate = isDuplicate(game);
    if (duplicate) { skip(`editorial: ${duplicate} with production`, g.answer); continue; }
    addToIndex(index, { id: "", ...game });
    editorial.push({ game, source: "editorial", category: "editorial", chosen: [] });
  }

  // 2. ConceptNet answers, most familiar first, until the target is reached.
  const generated: Entry[] = [];
  for (const entry of validated.answers) {
    if (editorial.length + generated.length >= TARGET) break;
    const chosen = selectClues(entry.clues, RULES);
    if (provenanceProblem(entry.answer, chosen)) { skip("missing provenance", entry.answer); continue; }
    const game = { answer: titleCase(entry.answer), acceptedAnswers: entry.acceptedAnswers, clues: padClues(chosen.map((c) => c.text)) };
    const duplicate = isDuplicate(game);
    if (duplicate) { skip(`${duplicate} (production or earlier preview puzzle)`, entry.answer); continue; }
    const problems = validatePreviewPuzzle(game);
    if (problems.length > 0) { skip(`preview validation: ${problems[0]}`, entry.answer); continue; }
    addToIndex(index, { id: "", ...game });
    generated.push({ game, source: "conceptnet", category: entry.category, chosen, meta: entry });
  }

  const ordered = [...editorial, ...interleave(generated)];
  const games: Game[] = ordered.map((e, i) => ({ id: i + 1, ...e.game }));
  const provenance: Record<string, unknown> = {};
  ordered.forEach((e, i) => {
    provenance[String(i + 1)] = e.source === "editorial"
      ? { source: "editorial", answer: e.game.answer, note: "Previously AI-edited and editor-reviewed; exempt from ConceptNet rules; no ConceptNet provenance." }
      : {
          source: "conceptnet",
          answer: e.game.answer,
          category: e.category,
          kind: e.meta?.kind,
          mixedMeanings: e.meta?.mixed,
          clues: e.chosen.map((c, position) => ({ position: position + 1, clue: c.text, relation: c.relation, endConcept: c.label, contributors: c.contributors, fanIn: c.fanIn, weight: c.weight, edges: c.provenance })),
          emptyPositions: Array.from({ length: 6 - e.chosen.length }, (_, k) => e.chosen.length + k + 1),
        };
  });

  const dir = batchDir(BATCH);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "games-preview.json"), `${JSON.stringify(games, null, 2)}\n`);
  const sources = CLUE_SOURCES.map((s) => `${s.dataset} ${s.license} (${s.relations.join(", ")})`).join("; ");
  writeFileSync(join(dir, "clue-provenance.json"), `${JSON.stringify({ source: `${DATASET_VERSION} (conceptnet.io): ${sources}`, games: provenance }, null, 2)}\n`);

  // Diagnostics.
  const { problems, checks } = validateExport(games);
  const populated = [0, 0, 0, 0, 0, 0, 0];
  for (const g of games) {
    const n = g.clues.filter((c) => c !== "").length;
    populated[n] = (populated[n] ?? 0) + 1;
  }
  const relationCounts: Record<string, number> = {};
  for (const e of generated) for (const c of e.chosen) relationCounts[c.relation] = (relationCounts[c.relation] ?? 0) + 1;
  const poolTotal = Object.values(validated.candidatePool).reduce((a, b) => a + b, 0);
  const selectedTotal = Object.values(relationCounts).reduce((a, b) => a + b, 0);
  const share = (n: number, total: number) => (total === 0 ? "0%" : `${((100 * n) / total).toFixed(1)}%`);
  const generatedSixPlus = generated.filter((e) => (e.meta?.clues.length ?? 0) >= 6).length;
  const empty = games.reduce((n, g) => n + g.clues.filter((c) => c === "").length, 0);
  const complete = populated[6] ?? 0;
  const seconds = { discover: discovery.stats.seconds ?? 0, validate: validated.seconds, generate: (Date.now() - started) / 1000 };
  const categoryCounts: Record<string, number> = {};
  for (const e of generated) categoryCounts[e.category] = (categoryCounts[e.category] ?? 0) + 1;
  const stats = discovery.stats;
  const answerRejections = Object.values(stats.rejected).reduce((a, b) => a + b, 0);
  const n = (value: number | undefined) => (value ?? 0).toLocaleString();
  const lines = [
    `# ConceptNet preview: generation report (${new Date().toISOString().slice(0, 10)})`,
    "",
    `**${games.length} puzzles** in \`scripts/batches/conceptnet/games-preview.json\` (ids 1-${games.length}): ${editorial.length} editor-reviewed + ${generated.length} from ConceptNet. ${games.length >= TARGET ? "Target reached." : `**Shortfall: ${TARGET - games.length}** below the ${TARGET} target (answer pool exhausted).`} Preview only: incomplete puzzles must never be published.`,
    "",
    "## Answer discovery",
    "",
    "| Measure | Count |",
    "| --- | --- |",
    `| Edges read (all relationships, both directions, all sources) | ${n(stats.edgesRead)} |`,
    `| Discovered candidate answers (single-word terms) | ${n(stats.candidates)} |`,
    `| Rejected for answer-quality reasons | ${n(answerRejections)} |`,
    `| Suitable single-word answers before clue filtering | ${n(stats.suitable)} |`,
    `| Suitable answers with at least six valid candidate clues | ${n(validated.atLeastSix)} |`,
    `| Terms reached by IsA traversal from ${n(stats.seedCategories)} seed categories | ${n(stats.hierarchyMembers)} |`,
    `| Subcategories discovered automatically | ${n(stats.subcategories)} |`,
    `| Suitable answers with conflicting meanings (clues for every meaning kept) | ${n(stats.mixed)} |`,
    `| Suitable answers outside the seed categories | ${n(stats.outsideSeeds)} |`,
    "",
    "Answer-quality rejections:",
    "",
    ...Object.entries(stats.rejected).sort((a, b) => b[1] - a[1]).map(([r, c]) => {
      const examples = stats.rejectedExamples?.[r] ?? [];
      return `- ${r}: ${c.toLocaleString()}${examples.length > 0 ? ` (most familiar: ${examples.join(", ")})` : ""}`;
    }),
    "",
    "Skipped while filling the preview:",
    "",
    ...(Object.keys(skipped).length === 0 ? ["- none"] : Object.entries(skipped).map(([r, list]) => `- ${r}: ${list.length} (${list.slice(0, 12).join(", ")}${list.length > 12 ? ", ..." : ""})`)),
    "",
    "## Clues",
    "",
    "| Populated clues | Puzzles |",
    "| --- | --- |",
    ...populated.map((c, k) => `| ${k} | ${c} |`),
    "",
    `Complete puzzles: ${complete} (${editorial.length} editorial). Incomplete: ${games.length - complete}. Empty clue slots: ${empty.toLocaleString()}.`,
    `ConceptNet puzzles whose answer had at least six valid candidates: ${generatedSixPlus} of ${generated.length}.`,
    "",
    "Relationship bias check. Relationship type is not part of the ranking, so a selected share well above the candidate pool share would mean the ranking signals (contributors, fan-in) favour that relationship:",
    "",
    "| Relationship | Selected clues | Selected share | Candidate pool share |",
    "| --- | --- | --- | --- |",
    ...["UsedFor", "CapableOf", "HasA", "HasProperty"].map((r) => `| ${r} | ${relationCounts[r] ?? 0} | ${share(relationCounts[r] ?? 0, selectedTotal)} | ${share(validated.candidatePool[r] ?? 0, poolTotal)} |`),
    "",
    `Inappropriate candidate clues rejected by the family filter (all suitable answers): ${n(validated.rejected.inappropriate)}.`,
    "",
    `Candidate clue rejections (all suitable answers): ${Object.entries(validated.rejected).sort((a, b) => b[1] - a[1]).map(([r, c]) => `${r} ${c.toLocaleString()}`).join(" · ")}`,
    "",
    `ConceptNet puzzles by closest seed category: ${Object.entries(categoryCounts).sort((a, b) => b[1] - a[1]).map(([c, k]) => `${c} ${k}`).join(" · ")}`,
    "",
    "## Validation",
    "",
    ...Object.entries(checks).map(([name, ok]) => `- ${ok ? "PASS" : "FAIL"}: ${name}`),
    ...(problems.length > 0 ? ["", "Problems:", "", ...problems.slice(0, 40).map((p) => `- ${p}`)] : []),
    "",
    "## Execution",
    "",
    `Discovery ${seconds.discover.toFixed(1)} s, validation ${seconds.validate.toFixed(1)} s, export ${seconds.generate.toFixed(1)} s. Network requests: 0. One generation run; no thresholds adjusted. No temperature data generated.`,
    "",
    "## Known unresolved issues",
    "",
    "- Incomplete puzzles need editorial review to fill empty clues before any production use.",
    "- Crowd-sourced clue wording varies; grammar, ordering, and difficulty are left to editorial review.",
    "- Clues may mix meanings of one word, may name things of the same category, and are not spell-checked against the guess dictionary; these are resolved in editorial review.",
    "- Familiarity is estimated from crowd-sourced mention counts, which favour everyday objects and can rank some odd words highly.",
    "- Semantic duplicates are caught only where ConceptNet links the words (synonyms, WordNet hypernyms and manners, Wiktionary related terms).",
    "",
  ];
  writeFileSync(join(dir, "generation-report.md"), lines.join("\n"));
  writeFileSync(join(BUILD_DIR(BATCH), "generation-report.json"), `${JSON.stringify({ games: games.length, editorial: editorial.length, generated: generated.length, populated, empty, relationCounts, candidatePool: validated.candidatePool, checks, problems, skipped, seconds }, null, 2)}\n`);
  console.log(`Exported ${games.length}/${TARGET} puzzles (${editorial.length} editorial + ${generated.length} ConceptNet); complete ${complete}, incomplete ${games.length - complete}, empty clue slots ${empty}`);
  console.log(`Validation: ${Object.values(checks).every(Boolean) ? "all checks pass" : `${problems.length} problems`}`);
  console.log(`Output: ${join(dir, "games-preview.json")}  (${seconds.generate.toFixed(1)} s, 0 network requests)`);
}

main();
