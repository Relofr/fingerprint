
import {
  readFile,
  writeFile,
  rename
} from "node:fs/promises";

const API_URL = "https://api.datamuse.com/words";

const WORDS_PATH = "scripts/words.json";
const OUTPUT_PATH = "scripts/associations.json";

const SETTINGS = {
  maxResults: 1000,
  requestDelay: 250,
  maxRetries: 3,
  timeout: 30000,
};

interface DatamuseResult {
  word: string;
  score: number;
  tags?: string[];
}

interface Association {
  word: string;
  score: number;
  partsOfSpeech: string[];
  frequency: number | null;
}

interface WordData {
  word: string;
  source: "datamuse";
  endpoint: "rel_trg";
  associations: Association[];
}

const sleep = (ms: number) =>
  new Promise(resolve => setTimeout(resolve, ms));

function normalizeResult(
  result: DatamuseResult
): Association {
  const tags = result.tags ?? [];

  const frequencyTag = tags.find(
    tag => tag.startsWith("f:")
  );

  const frequency = frequencyTag
    ? Number(frequencyTag.slice(2))
    : null;

  return {
    word: result.word,
    score: result.score,
    partsOfSpeech: tags.filter(
      tag => ["n", "v", "adj", "adv", "u"].includes(tag)
    ),
    frequency:
      frequency !== null && Number.isFinite(frequency)
        ? frequency
        : null,
  };
}

async function fetchAssociations(
  word: string
): Promise<Association[]> {
  const params = new URLSearchParams({
    rel_trg: word,
    max: String(SETTINGS.maxResults),
    md: "pf",
  });

  const url = `${API_URL}?${params.toString()}`;

  for (
    let attempt = 1;
    attempt <= SETTINGS.maxRetries;
    attempt++
  ) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(SETTINGS.timeout),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data: DatamuseResult[] =
        await response.json();

      if (!Array.isArray(data)) {
        throw new Error("Unexpected API response");
      }

      return data.map(normalizeResult);

    } catch (error) {
      if (attempt === SETTINGS.maxRetries) {
        throw error;
      }

      console.warn(
        `Retrying "${word}" (${attempt}/${SETTINGS.maxRetries})`
      );

      await sleep(1000 * Math.pow(2, attempt - 1));
    }
  }

  throw new Error(`Unable to fetch "${word}"`);
}

async function loadExisting(): Promise<WordData[]> {
  try {
    const content = await readFile(
      OUTPUT_PATH,
      "utf8"
    );

    const data = JSON.parse(content);

    if (!Array.isArray(data)) {
      throw new Error("Invalid output file");
    }

    return data.filter(
      entry =>
        entry.source === "datamuse" &&
        entry.endpoint === "rel_trg" &&
        Array.isArray(entry.associations)
    );

  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      return [];
    }

    throw error;
  }
}

async function saveResults(
  results: Map<string, WordData>
) {
  const temporaryPath = `${OUTPUT_PATH}.tmp`;

  await writeFile(
    temporaryPath,
    JSON.stringify([...results.values()], null, 2),
    "utf8"
  );

  await rename(temporaryPath, OUTPUT_PATH);
}

async function main() {
  const input: string[] = JSON.parse(
    await readFile(WORDS_PATH, "utf8")
  );

  const words = [...new Set(
    input.map(word => word.trim().toLowerCase())
  )].filter(Boolean);

  const existing = await loadExisting();

  const results = new Map<string, WordData>(
    existing.map(entry => [entry.word, entry])
  );

  const remaining = words.filter(
    word => !results.has(word)
  );

  const failed: string[] = [];

  console.log(`Total words: ${words.length}`);
  console.log(`Already downloaded: ${words.length - remaining.length}`);
  console.log(`Remaining: ${remaining.length}\n`);

  for (let i = 0; i < remaining.length; i++) {
    const word = remaining[i];

    try {
      const associations =
        await fetchAssociations(word);

      results.set(word, {
        word,
        source: "datamuse",
        endpoint: "rel_trg",
        associations,
      });

      await saveResults(results);

      console.log(
        `[${i + 1}/${remaining.length}] ` +
        `${word}: ${associations.length} associations`
      );

    } catch (error) {
      failed.push(word);

      console.error(
        `Failed: ${word}`,
        error instanceof Error
          ? error.message
          : error
      );
    }

    await sleep(SETTINGS.requestDelay);
  }

  console.log("\nDownload complete!");
  console.log(`Saved words: ${results.size}`);
  console.log(`Failed words: ${failed.length}`);
  console.log(`Output: ${OUTPUT_PATH}`);

  if (failed.length > 0) {
    console.log(`Failed: ${failed.join(", ")}`);
    process.exitCode = 1;
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
