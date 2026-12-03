
import fs from "node:fs/promises";
import path from "node:path";

interface Association {
  word: string;
  score: number;
  partsOfSpeech: string[];
  frequency: number;
}

interface WordEntry {
  word: string;
  source: string;
  endpoint: string;
  associations: Association[];
}

interface DatamuseResult {
  word: string;
  score: number;
}

const DIR = path.resolve("scripts");

const INPUT = path.join(DIR, "associations.json");
const OUTPUT = path.join(DIR, "enriched-associations.json");
const CACHE = path.join(DIR, "reverse-cache.json");

const CONFIG = {
  maxCandidates: 100,
  reverseResults: 100,
  requestDelay: 200,
  minFrequency: 0.05,
  maxClueLength: 29,
  retries: 3,
};

const sleep = (ms: number) =>
  new Promise(resolve => setTimeout(resolve, ms));

const normalize = (word: string) =>
  word.toLowerCase().trim();

async function readJSON<T>(
  file: string,
  fallback: T
): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error: any) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

async function saveJSON(file: string, data: unknown) {
  await fs.writeFile(
    file,
    JSON.stringify(data, null, 2)
  );
}

// Basic inflection filtering.
// More advanced semantic filtering comes later.
function root(word: string): string {
  return normalize(word)
    .replace(/ies$/, "y")
    .replace(/ing$/, "")
    .replace(/ed$/, "")
    .replace(/s$/, "");
}

function isValidClue(
  answer: string,
  clue: Association
): boolean {
  const word = normalize(clue.word);
  const target = normalize(answer);

  if (!word) return false;
  if (word.length > CONFIG.maxClueLength) return false;
  if (word === target) return false;
  if (root(word) === root(target)) return false;
  if (word.includes(target)) return false;
  if (!/^[a-z][a-z -]*$/.test(word)) return false;
  if (clue.frequency < CONFIG.minFrequency) return false;

  return true;
}

const cache = await readJSON<
  Record<string, DatamuseResult[]>
>(CACHE, {});

let requestCount = 0;
let cacheHits = 0;

async function getReverseAssociations(
  clue: string
): Promise<DatamuseResult[]> {
  const key = normalize(clue);

  if (Object.hasOwn(cache, key)) {
    cacheHits++;
    return cache[key];
  }

  const params = new URLSearchParams({
    rel_trg: key,
    max: String(CONFIG.reverseResults),
  });

  for (let attempt = 1; attempt <= CONFIG.retries; attempt++) {
    try {
      requestCount++;

      const response = await fetch(
        `https://api.datamuse.com/words?${params}`,
        { signal: AbortSignal.timeout(15000) }
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const results =
        await response.json() as DatamuseResult[];

      if (!Array.isArray(results)) {
        throw new Error("Invalid API response");
      }

      cache[key] = results;

      await saveJSON(CACHE, cache);
      await sleep(CONFIG.requestDelay);

      return results;
    } catch (error) {
      console.warn(
        `Request failed for "${key}" (${attempt})`
      );

      if (attempt === CONFIG.retries) throw error;

      await sleep(attempt * 2000);
    }
  }

  throw new Error(`Unable to fetch "${key}"`);
}

function calculateFamiliarity(frequency: number) {
  return Math.min(
    1,
    Math.log1p(Math.max(0, frequency)) / Math.log1p(50)
  );
}

function calculateReverseScore(
  answer: string,
  results: DatamuseResult[]
) {
  const index = results.findIndex(
    item => normalize(item.word) === normalize(answer)
  );

  if (index === -1) {
    return {
      reverseRank: null,
      reverseRawScore: 0,
      reverseStrength: 0,
    };
  }

  const highestScore = Math.max(
    1,
    ...results.map(item => item.score)
  );

  const scoreStrength =
    results[index].score / highestScore;

  const rankStrength =
    1 / Math.log2(index + 2);

  return {
    reverseRank: index + 1,
    reverseRawScore: results[index].score,
    reverseStrength:
      0.5 * scoreStrength + 0.5 * rankStrength,
  };
}

async function enrichWord(entry: WordEntry) {
  const seen = new Set<string>();

  const candidates = [...entry.associations]
    .sort((a, b) => b.score - a.score)
    .filter(clue => {
      if (!isValidClue(entry.word, clue)) return false;

      const key = root(clue.word);

      if (seen.has(key)) return false;

      seen.add(key);
      return true;
    })
    .slice(0, CONFIG.maxCandidates);

  const highestScore = Math.max(
    1,
    ...entry.associations.map(item => item.score)
  );

  const enriched = [];

  for (const clue of candidates) {
    const reverseResults =
      await getReverseAssociations(clue.word);

    const reverse = calculateReverseScore(
      entry.word,
      reverseResults
    );

    const forwardStrength =
      clue.score / highestScore;

    const familiarity =
      calculateFamiliarity(clue.frequency);

    // Preliminary quality score.
    const qualityScore = (
      reverse.reverseStrength * 0.50 +
      forwardStrength * 0.30 +
      familiarity * 0.20
    ) * 100;

    enriched.push({
      ...clue,
      ...reverse,
      forwardStrength:
        Number(forwardStrength.toFixed(4)),
      familiarity:
        Number(familiarity.toFixed(4)),
      qualityScore:
        Number(qualityScore.toFixed(2)),
    });

    console.log(
      `  ${clue.word.padEnd(25)} ` +
      `Quality: ${qualityScore.toFixed(1)} ` +
      `Reverse rank: ${reverse.reverseRank ?? "N/A"}`
    );
  }

  return {
    ...entry,
    associations: enriched.sort(
      (a, b) => b.qualityScore - a.qualityScore
    ),
  };
}

async function main() {
  const entries = await readJSON<WordEntry[]>(INPUT, []);

  if (!entries.length) {
    throw new Error("No associations found in input file.");
  }

  const completed = await readJSON<any[]>(OUTPUT, []);

  const completedWords = new Set(
    completed.map(entry => normalize(entry.word))
  );

  for (const [index, entry] of entries.entries()) {
    if (completedWords.has(normalize(entry.word))) {
      console.log(`Skipping ${entry.word} (completed)`);
      continue;
    }

    console.log(
      `\n[${index + 1}/${entries.length}] ${entry.word}`
    );

    const result = await enrichWord(entry);

    completed.push(result);
    completedWords.add(normalize(entry.word));

    await saveJSON(OUTPUT, completed);
  }

  console.log("\nEnrichment complete!");
  console.log(`Words processed: ${completed.length}`);
  console.log(`API requests: ${requestCount}`);
  console.log(`Cache hits: ${cacheHits}`);
  console.log(`Output: ${OUTPUT}`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
