// Stage 2b of 4: clue validation (offline; reads only the extracted cache and answers.json).
//
// For every answer found by discover.ts, builds its pool of valid candidate clues:
//   - Sources: direct outgoing HasA, UsedFor, CapableOf, and HasProperty edges whose start
//     node is exactly the answer (crowd-sourced, CC BY 4.0). No other relationship, no
//     incoming, partial-match, or multi-hop edge is ever a clue.
//   - Leakage is checked on the original label first and rejects the whole candidate; then
//     the family-content filter (lib/family.ts), characters, pronouns, explicit generic
//     filler labels, proper nouns, and malformed phrases. There is no word-count limit (only
//     the under-30-character display limit), no guess-dictionary spelling requirement, and
//     negations and comparisons are allowed when the clue has another content word. Clues
//     are not rejected for having more than one meaning, for naming something of the same
//     category, or for being widely shared: an outgoing edge from the answer is the association.
//     The natural clue text is checked again (length, leakage).
//   - Confirmation, rarity, and generic association frequency (fan-in) are recorded for
//     ranking only (lib/select.ts). No relationship type is preferred: every candidate goes
//     into one pool.
// Answers with few or no valid clues are kept: clue availability never disqualifies one.
//
//   npm run conceptnet:validate [-- --batch=conceptnet]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stemmer } from "stemmer";
import { CLUE_SOURCES, DATASET_VERSION, FUNCTION_WORDS, GENERIC_LABELS, PROPER_NOUN_CATEGORIES, SETTINGS } from "./config.ts";
import type { DiscoveredAnswer } from "./discover.ts";
import { OMCS_DATASET, clueSourceFilter, edgeUri, readRelation, termOf, type Edge } from "./lib/edges.ts";
import { unsuitableReason } from "./lib/family.ts";
import { LeakageChecker, type Morphology } from "./lib/leakage.ts";
import { BUILD_DIR, EXTRACT_META } from "./lib/paths.ts";
import { confirmingContributors, isOutgoingClueEdge } from "./lib/rules.ts";
import { CLUE_RELATIONS, QUALIFIER_WORDS, checkWords, naturalClue, tokens, wordingOf, type ClueRelation } from "./lib/text.ts";

const BATCH = process.argv.find((arg) => arg.startsWith("--batch="))?.slice(8) ?? "conceptnet";

/** Verifiable source of a clue: one ConceptNet edge, answer -> label. */
export interface ClueSource {
  edge: string;
  relation: ClueRelation;
  start: string;
  end: string;
  direction: "outgoing";
  weight: number;
  /** The contributor's wording of the end node, from the surface text ("a kitchen drawer"). */
  sourceLabel: string;
  surfaceText: string;
  datasetVersion: string;
  dataset: string;
  license: string;
  sources: unknown;
}

export interface CandidateClue {
  text: string;
  relation: ClueRelation;
  /** The end node's term ("four legs"). */
  label: string;
  /** Summed ConceptNet weight of the edges giving this clue (informational). */
  weight: number;
  /** Distinct contributors on this exact answer + relationship + clue (ranking only). */
  contributors: number;
  /** Concepts sharing this relation and label (lower is more distinctive; ranking only). */
  fanIn: number;
  /** Content-word stems, for keeping a puzzle's clues distinct. */
  stems: string[];
  /** Stems of words linked to the content words (synonyms, WordNet hypernyms, manners, related terms), for semantic duplicates. */
  synonyms: string[];
  provenance: ClueSource[];
}

export interface ValidatedAnswer extends DiscoveredAnswer {
  clues: CandidateClue[];
  rejected: Record<string, number>;
}

/** Relations whose single-word pairs mark two clue words as the same concept (filtering only; never shown). */
const LINK_RELATIONS: readonly { relation: string; datasets: readonly string[] }[] = [
  { relation: "Synonym", datasets: ["/d/wordnet/", "/d/wiktionary/"] },
  { relation: "SimilarTo", datasets: ["/d/wordnet/", "/d/wiktionary/"] },
  { relation: "IsA", datasets: ["/d/wordnet/"] }, // "tine" IsA "prong"
  { relation: "MannerOf", datasets: ["/d/wordnet/"] }, // "ride" MannerOf "travel"
  { relation: "RelatedTo", datasets: ["/d/wiktionary/en"] },
];

async function main(): Promise<void> {
  const started = Date.now();
  const meta = JSON.parse(readFileSync(EXTRACT_META, "utf8")) as { relations: Record<string, number> };
  const discovered = JSON.parse(readFileSync(join(BUILD_DIR(BATCH), "answers.json"), "utf8")) as {
    answers: DiscoveredAnswer[];
  };

  // Familiarity (crowd-sourced mentions): only for splitting compounds in the leakage check.
  const familiarity = new Map<string, number>();
  const properNoun = new Set<string>();
  for (const relation of Object.keys(meta.relations)) {
    await readRelation(relation, (cols) => {
      if (cols[4] !== OMCS_DATASET) return false;
      for (const term of [termOf(cols[0] ?? ""), termOf(cols[1] ?? "")]) familiarity.set(term, (familiarity.get(term) ?? 0) + 1);
      if (relation === "IsA" && PROPER_NOUN_CATEGORIES.some((w) => tokens(termOf(cols[1] ?? "")).includes(w))) properNoun.add(termOf(cols[0] ?? ""));
      return false;
    });
  }

  // Morphology (Wiktionary FormOf/DerivedFrom): leakage detection and shared roots only.
  const roots = new Map<string, string[]>();
  for (const relation of ["FormOf", "DerivedFrom"]) {
    for (const edge of await readRelation(relation, (cols) => !(cols[0] ?? "").slice(6).includes("_"))) {
      if (edge.start === edge.end) continue;
      const list = roots.get(edge.start);
      if (list) list.push(edge.end);
      else roots.set(edge.start, [edge.end]);
    }
  }
  const morphology: Morphology = {
    rootsOf: (word) => roots.get(word) ?? [],
    isTerm: (word) => (familiarity.get(word) ?? 0) >= SETTINGS.termMinFamiliarity,
  };

  // Words that mean the same concept (semantic duplicates between clues).
  const linked = new Map<string, Set<string>>();
  for (const { relation, datasets } of LINK_RELATIONS) {
    await readRelation(relation, (cols) => {
      if (!datasets.some((d) => (cols[4] ?? "").startsWith(d))) return false;
      const a = termOf(cols[0] ?? "");
      const b = termOf(cols[1] ?? "");
      if (a === b || a.includes(" ") || b.includes(" ")) return false;
      for (const [x, y] of [[a, b], [b, a]] as const) {
        if (!linked.has(x)) linked.set(x, new Set());
        linked.get(x)?.add(y);
      }
      return false;
    });
  }

  // Clue edges: the four descriptive relationships, crowd-sourced, CC BY 4.0.
  const edges = new Map<ClueRelation, Edge[]>();
  for (const relation of CLUE_RELATIONS) edges.set(relation, await readRelation(relation, clueSourceFilter(relation, CLUE_SOURCES)));
  const owners = new Map<string, Set<string>>();
  const byAnswer = new Map<string, Edge[]>();
  for (const [relation, list] of edges) {
    for (const edge of list) {
      const key = `${relation}|${edge.end}`;
      if (!owners.has(key)) owners.set(key, new Set());
      owners.get(key)?.add(edge.start);
      const existing = byAnswer.get(edge.start);
      if (existing) existing.push(edge);
      else byAnswer.set(edge.start, [edge]);
    }
  }
  const verbCounts = new Map<string, number>();
  for (const edge of edges.get("CapableOf") ?? []) {
    const first = edge.end.split(" ")[0] ?? "";
    verbCounts.set(first, (verbCounts.get(first) ?? 0) + 1);
  }
  const isVerb = (word: string) => (verbCounts.get(word) ?? 0) >= SETTINGS.verbMinCount;
  const wordsOf = (word: string) => [word, ...morphology.rootsOf(word).filter((root) => !root.includes(" "))];
  const stemsWithRoots = (word: string) => wordsOf(word).map((w) => stemmer(w));
  const linkedStems = (word: string) => wordsOf(word).flatMap((w) => [...(linked.get(w) ?? [])].map((s) => stemmer(s)));

  const results: ValidatedAnswer[] = [];
  const totals: Record<string, number> = {};
  const inappropriate: { answer: string; clue: string; reason: string }[] = [];
  for (const entry of discovered.answers) {
    const { answer } = entry;
    const leakage = new LeakageChecker(answer, morphology, entry.acceptedAnswers);
    const rejected: Record<string, number> = {};
    const reject = (reason: string) => { rejected[reason] = (rejected[reason] ?? 0) + 1; };
    const clues = new Map<string, CandidateClue & { edges: Edge[] }>();
    for (const edge of byAnswer.get(answer) ?? []) {
      if (!isOutgoingClueEdge(edge, answer)) { reject("not outgoing"); continue; }
      const relation = edge.relation;
      const { text: label, span } = wordingOf(edge, "end");
      // Leakage on the original label (node term and contributor wording): reject outright.
      if (leakage.leak(edge.end) || leakage.leak(span)) { reject("leakage"); continue; }
      const unsuitable = unsuitableReason(`${label} ${span}`);
      if (unsuitable) { reject("inappropriate"); inappropriate.push({ answer, clue: label, reason: unsuitable }); continue; }
      const words = tokens(label);
      if (words.length === 0) { reject("malformed"); continue; }
      const wordCheck = checkWords(label);
      if (!wordCheck.ok) { reject(wordCheck.reason ?? "malformed"); continue; }
      if (GENERIC_LABELS.has(label) || GENERIC_LABELS.has(edge.end)) { reject("generic"); continue; }
      if (properNoun.has(edge.end) || properNoun.has(label)) { reject("proper noun"); continue; }
      // An ability starts with a verb, possibly negated ("not fly", "cannot swim").
      const verb = QUALIFIER_WORDS.has(words[0] ?? "") ? words[1] : words[0];
      if (relation === "CapableOf" && !isVerb(verb ?? "")) { reject("malformed"); continue; }
      if (words.length === 1 && label.endsWith("ly")) { reject("malformed"); continue; } // adverbs ("commonly")
      // Meaningful: at least one content word besides negations and comparisons.
      const content = words.filter((w) => !FUNCTION_WORDS.has(w) && !QUALIFIER_WORDS.has(w));
      if (content.length === 0) { reject("malformed"); continue; }
      const sharing = owners.get(`${relation}|${edge.end}`) ?? new Set<string>();
      const text = naturalClue(relation, label, isVerb);
      if (text.length >= 30) { reject("too long"); continue; }
      if (leakage.leak(text)) { reject("leakage"); continue; }

      const provenance: ClueSource = {
        edge: edgeUri(edge), relation, start: edge.startUri, end: edge.endUri, direction: "outgoing", weight: edge.weight,
        sourceLabel: span, surfaceText: edge.surfaceText, datasetVersion: DATASET_VERSION, dataset: edge.dataset, license: edge.license,
        sources: JSON.parse(edge.sources) as unknown,
      };
      // One candidate per relationship + clue text; its edges all share answer, relation, and text.
      const key = `${relation}|${text}`;
      const existing = clues.get(key);
      if (existing) {
        existing.weight += edge.weight;
        existing.provenance.push(provenance);
        existing.edges.push(edge);
      } else {
        const stems = [...new Set([...content.flatMap(stemsWithRoots), stemmer(content.join(""))])];
        const synonyms = [...new Set(content.flatMap(linkedStems))].filter((s) => !stems.includes(s));
        clues.set(key, { text, relation, label: edge.end, weight: edge.weight, contributors: 0, fanIn: sharing.size, stems, synonyms, provenance: [provenance], edges: [edge] });
      }
    }
    for (const [reason, n] of Object.entries(rejected)) totals[reason] = (totals[reason] ?? 0) + n;
    const candidates: CandidateClue[] = [...clues.values()].map(({ edges: clueEdges, ...clue }) => ({
      ...clue,
      // Confirmation: contributors on this exact answer + relationship + clue only (never other concepts sharing it).
      contributors: Math.max(...[...new Set(clueEdges.map((e) => e.end))].map((end) => confirmingContributors(clueEdges, answer, clue.relation, end)), 0),
    }));
    results.push({ ...entry, clues: candidates.sort((a, b) => b.contributors - a.contributors), rejected });
  }

  mkdirSync(BUILD_DIR(BATCH), { recursive: true });
  const out = join(BUILD_DIR(BATCH), "validated.json");
  const atLeastSix = results.filter((r) => r.clues.length >= 6).length;
  const pool: Record<string, number> = {};
  for (const r of results) for (const c of r.clues) pool[c.relation] = (pool[c.relation] ?? 0) + 1;
  const seconds = (Date.now() - started) / 1000;
  writeFileSync(out, `${JSON.stringify({ generated: new Date().toISOString(), settings: SETTINGS, seconds, atLeastSix, candidatePool: pool, rejected: totals, inappropriate, answers: results })}\n`);
  console.log(`Answers: ${results.length.toLocaleString()} (${atLeastSix.toLocaleString()} with at least 6 valid candidate clues)`);
  console.log(`Clues kept: ${results.reduce((n, r) => n + r.clues.length, 0).toLocaleString()}; rejected: ${Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  console.log(`Output: ${out}  (${seconds.toFixed(1)} s, 0 network requests)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
