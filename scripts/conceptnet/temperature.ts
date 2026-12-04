// Temperature data from ConceptNet's semantic relatedness API, independent of clue generation.
//
//   npm run conceptnet:temperature -- fetch      /related for each validated preview answer (cached)
//   npm run conceptnet:temperature -- calibrate  /relatedness on validation.json pairs (cached);
//                                                temperature distribution per group and coverage
//   npm run conceptnet:temperature -- build      rating files from the cache only (no network)
//
// Requests are sequential, spaced by TEMPERATURE.minIntervalMs (ConceptNet allows 3600/hour,
// /related counting double), retried on 429/5xx, and cached by normalized answer, so a rerun
// makes no requests. Nothing here is used as a clue source, and gameplay never calls the API.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { dictionaryWords, encodeRatings, hashWordList } from "../../src/logic/relatedness.ts";
import { TEMPERATURE } from "./config.ts";
import { PIPELINE_DIR, ROOT, batchDir } from "./lib/paths.ts";
import { buildRatings, conceptNetTemperature, normalizeSimilarity, type RelatedTerm } from "./lib/temperature.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const COMMAND = process.argv[2] ?? "build";
const BATCH = arg("batch") ?? "conceptnet";
const OUT = arg("out") ?? join(batchDir(BATCH), "relatedness-conceptnet");
const CACHE = join(PIPELINE_DIR, "cache", "api");
const RELATED_DIR = join(CACHE, "related");
const PAIRS_FILE = join(CACHE, "relatedness.json");

interface Game {
  id: string;
  answer: string;
  acceptedAnswers: string[];
}

let requests = 0;
let last = 0;

async function getJson(path: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const wait = last + TEMPERATURE.minIntervalMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    last = Date.now();
    requests++;
    const response = await fetch(`${TEMPERATURE.api}${path}`, { headers: { "User-Agent": "pinpoint-offline-pipeline" } });
    if (response.ok) return response.json();
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= TEMPERATURE.retries) throw new Error(`ConceptNet API ${response.status} for ${path}`);
    await new Promise((resolve) => setTimeout(resolve, 2000 * 2 ** attempt));
  }
}

const key = (term: string) => term.trim().toLowerCase().replace(/\s+/g, "_");
const termOf = (uri: string) => (uri.split("/")[3] ?? "").replace(/_/g, " ");

/** Cached /related results for an answer (raw response kept), fetching once if missing. */
async function related(answer: string, offline: boolean): Promise<RelatedTerm[] | null> {
  const file = join(RELATED_DIR, `${key(answer)}.json`);
  if (!existsSync(file)) {
    if (offline) return null;
    const raw = (await getJson(`/related/c/en/${encodeURIComponent(key(answer))}?filter=/c/en&limit=${TEMPERATURE.relatedLimit}`)) as { related?: { "@id": string; weight: number }[] };
    mkdirSync(RELATED_DIR, { recursive: true });
    writeFileSync(file, JSON.stringify({ fetched: new Date().toISOString(), requestedLimit: TEMPERATURE.relatedLimit, response: raw }));
  }
  const cached = JSON.parse(readFileSync(file, "utf8")) as { response: { related?: { "@id": string; weight: number }[] } };
  return (cached.response.related ?? []).map((r) => ({ term: termOf(r["@id"]), weight: r.weight }));
}

function previewGames(): Game[] {
  return JSON.parse(readFileSync(join(batchDir(BATCH), "games-preview.json"), "utf8")) as Game[];
}

async function fetchAll(): Promise<void> {
  const games = previewGames();
  let fetched = 0;
  for (const game of games) {
    const list = await related(game.answer.toLowerCase(), false);
    fetched++;
    console.log(`  ${game.answer.padEnd(16)} ${list?.length ?? 0} related terms (requested ${TEMPERATURE.relatedLimit})`);
  }
  console.log(`Fetched or reused /related for ${fetched} answers; ${requests} API requests.`);
}

async function calibrate(): Promise<void> {
  const validation = JSON.parse(readFileSync(join(ROOT, "scripts", "relatedness", "validation.json"), "utf8")) as { answers: Record<string, Record<string, unknown>> };
  const pairs = existsSync(PAIRS_FILE) ? (JSON.parse(readFileSync(PAIRS_FILE, "utf8")) as Record<string, number>) : {};
  const table: Record<string, Record<string, number>> = {};
  const covered: Record<string, [number, number]> = {};
  for (const [answer, groups] of Object.entries(validation.answers)) {
    const list = await related(answer, false);
    const inList = new Set((list ?? []).map((r) => r.term));
    for (const [group, guesses] of Object.entries(groups)) {
      if (group === "examples" || !Array.isArray(guesses)) continue;
      for (const guess of guesses as string[]) {
        const pair = `${key(answer)}|${key(guess)}`;
        if (pairs[pair] === undefined) {
          const raw = (await getJson(`/relatedness?node1=/c/en/${encodeURIComponent(key(answer))}&node2=/c/en/${encodeURIComponent(key(guess))}`)) as { value: number };
          pairs[pair] = raw.value;
          mkdirSync(CACHE, { recursive: true });
          writeFileSync(PAIRS_FILE, JSON.stringify(pairs));
        }
        const temperature = conceptNetTemperature(normalizeSimilarity(pairs[pair] ?? 0), TEMPERATURE.thresholds);
        table[group] ??= { cold: 0, cool: 0, warm: 0, hot: 0 };
        (table[group] as Record<string, number>)[temperature] = ((table[group] as Record<string, number>)[temperature] ?? 0) + 1;
        const c = (covered[group] ??= [0, 0]);
        c[1]++;
        if (inList.has(guess)) c[0]++;
      }
    }
  }
  console.log(`Thresholds ${JSON.stringify(TEMPERATURE.thresholds)} on clamped /relatedness scores:`);
  for (const [group, counts] of Object.entries(table)) {
    const [inList, total] = covered[group] ?? [0, 0];
    console.log(`  ${group.padEnd(11)} ${Object.entries(counts).map(([t, n]) => `${t} ${n}`).join("  ")}   in /related list: ${inList}/${total}`);
  }
  console.log(`${requests} API requests.`);
}

async function build(): Promise<void> {
  const words = dictionaryWords(readFileSync(join(ROOT, "src", "data", "dictionary", "words.txt"), "utf8"));
  const hash = hashWordList(words);
  mkdirSync(OUT, { recursive: true });
  let built = 0;
  let scored = 0;
  const missing: string[] = [];
  for (const game of previewGames()) {
    const list = await related(game.answer.toLowerCase(), true);
    if (!list) { missing.push(game.answer); continue; }
    const ratings = buildRatings(words, list, [game.answer.toLowerCase(), ...game.acceptedAnswers], TEMPERATURE.thresholds);
    scored += ratings.filter((code) => code !== 0).length;
    writeFileSync(join(OUT, `${game.id}.bin`), gzipSync(encodeRatings(ratings, hash)));
    built++;
  }
  console.log(`Rating files: ${built} written to ${OUT}; ${missing.length} answers without cached /related results${missing.length ? ` (${missing.join(", ")}): run fetch` : ""}.`);
  if (built > 0) console.log(`Coverage: ${(scored / built).toFixed(0)} scored words per puzzle of ${words.length.toLocaleString()} (the rest show no temperature).`);
}

const commands: Record<string, () => Promise<void>> = { fetch: fetchAll, calibrate, build };
const run = commands[COMMAND];
if (!run) {
  console.error(`Unknown command "${COMMAND}". Use fetch, calibrate, or build.`);
  process.exit(1);
}
run().catch((error: unknown) => {
  console.error(`${error instanceof Error ? error.message : String(error)} (${requests} requests made; nothing was overwritten)`);
  process.exit(1);
});
