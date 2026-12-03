// Cached Datamuse client. Every response is stored by its exact query, so reruns make
// no repeat requests. The reverse-association cache written by enrich-associations.ts
// is read (never modified) so its existing lookups are reused too.
import { readJSON, saveJSON, sleep } from "./common.ts";

const API_URL = "https://api.datamuse.com/words";

export interface DatamuseResult {
  word: string;
  score?: number;
  tags?: string[];
  defs?: string[];
}

export interface DatamuseOptions {
  requestDelay: number;
  retries: number;
  timeout: number;
  /** Save the cache after this many new responses. */
  saveEvery: number;
}

export class Datamuse {
  requests = 0;
  hits = 0;
  private unsaved = 0;
  private readonly cacheFile: string;
  private readonly options: DatamuseOptions;
  private cache: Record<string, DatamuseResult[]> = {};
  private legacyReverse: Record<string, DatamuseResult[]> = {};

  private constructor(cacheFile: string, options: DatamuseOptions) {
    this.cacheFile = cacheFile;
    this.options = options;
  }

  static async open(cacheFile: string, legacyReverseFile: string, options: DatamuseOptions): Promise<Datamuse> {
    const client = new Datamuse(cacheFile, options);
    client.cache = checkCache(await readJSON<unknown>(cacheFile, {}), cacheFile);
    client.legacyReverse = checkCache(await readJSON<unknown>(legacyReverseFile, {}), legacyReverseFile);
    return client;
  }

  /** Stable cache key: the query string with parameters in sorted order. */
  static key(params: Record<string, string>): string {
    return new URLSearchParams(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))).toString();
  }

  isCached(params: Record<string, string>): boolean {
    return Object.hasOwn(this.cache, Datamuse.key(params));
  }

  async query(params: Record<string, string>): Promise<DatamuseResult[]> {
    const key = Datamuse.key(params);
    const cached = this.cache[key];
    if (cached) {
      this.hits++;
      return cached;
    }

    for (let attempt = 1; attempt <= this.options.retries; attempt++) {
      try {
        this.requests++;
        const response = await fetch(`${API_URL}?${key}`, { signal: AbortSignal.timeout(this.options.timeout) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const results = (await response.json()) as unknown;
        if (!Array.isArray(results)) throw new Error("Unexpected Datamuse response");

        this.cache[key] = results as DatamuseResult[];
        if (++this.unsaved >= this.options.saveEvery) await this.save();
        await sleep(this.options.requestDelay);
        return results as DatamuseResult[];
      } catch (error) {
        if (attempt === this.options.retries) throw error;
        console.warn(`\n  Datamuse request failed (${key}), retry ${attempt}`);
        await sleep(attempt * 2000);
      }
    }
    throw new Error(`Unable to fetch ${key}`);
  }

  /** Words triggered by `clue` (rel_trg), reusing enrich-associations' cache when it has the word. */
  hasReverse(clue: string, max: number): boolean {
    return Object.hasOwn(this.legacyReverse, clue) || this.isCached({ rel_trg: clue, max: String(max) });
  }

  async reverse(clue: string, max: number): Promise<DatamuseResult[]> {
    const legacy = this.legacyReverse[clue];
    if (legacy) {
      this.hits++;
      return legacy;
    }
    return this.query({ rel_trg: clue, max: String(max) });
  }

  /**
   * Writes the cache when it holds new responses. Read-only runs never rewrite it, so a
   * run that only reads cannot overwrite responses another run is adding.
   */
  async save(): Promise<void> {
    if (this.unsaved === 0) return;
    await saveJSON(this.cacheFile, this.cache, 0);
    this.unsaved = 0;
  }
}

/** A response cache: query -> array of results. Anything else is reported, not discarded. */
function checkCache(data: unknown, file: string): Record<string, DatamuseResult[]> {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`${file} is not a Datamuse response cache (expected an object of query -> results).`);
  }
  const bad = Object.entries(data).filter(([, value]) => !Array.isArray(value)).length;
  if (bad > 0) throw new Error(`${file}: ${bad} cached entries are not result arrays; the file may be corrupt.`);
  return data as Record<string, DatamuseResult[]>;
}

export interface ResultMeta {
  partsOfSpeech: string[];
  frequency: number | null;
  proper: boolean;
  synonym: boolean;
}

/** Reads POS, frequency (per million words), proper-noun and synonym tags. */
export function resultMeta(result: DatamuseResult): ResultMeta {
  const tags = result.tags ?? [];
  const frequencyTag = tags.find((tag) => tag.startsWith("f:"));
  const frequency = frequencyTag ? Number(frequencyTag.slice(2)) : null;
  return {
    partsOfSpeech: tags.filter((tag) => ["n", "v", "adj", "adv"].includes(tag)),
    frequency: frequency !== null && Number.isFinite(frequency) ? frequency : null,
    proper: tags.includes("prop"),
    synonym: tags.includes("syn"),
  };
}

/** Datamuse definitions ("n\t(television) An anchorman.") as plain text. */
export function parseDefinitions(result: DatamuseResult | undefined): string[] {
  return (result?.defs ?? [])
    .map((definition) => definition.split("\t").slice(1).join("\t").trim())
    .filter(Boolean);
}
