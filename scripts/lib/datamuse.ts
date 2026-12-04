// Cached Datamuse client. Every response is stored by its exact query (without any API
// key), so reruns make no repeat requests.
//
// Modes:
//   online   fetches uncached queries (used only by `npm run fetch:associations`).
//   offline  never touches the network: uncached queries return [] and are recorded in
//            `missing`, so callers can report what to fetch.
//
// API key: set DATAMUSE_API_KEY in the environment (for example in a git-ignored .env
// file loaded by your shell). Datamuse has not published how keys are passed; the query
// parameter name defaults to "key" and can be changed with DATAMUSE_API_KEY_PARAM. The key
// is added only to outgoing requests: never to cache keys, logs, or frontend code.
import { readJSON, saveJSON, sleep } from "./common.ts";

const API_URL = "https://api.datamuse.com/words";

export interface DatamuseResult {
  word: string;
  score?: number;
  tags?: string[];
}

export interface DatamuseOptions {
  offline: boolean;
  requestDelay?: number;
  retries?: number;
  timeout?: number;
  /** Save after this many new responses... */
  saveEvery?: number;
  /** ...or after this long since the last save. */
  saveIntervalMs?: number;
}

export class Datamuse {
  requests = 0;
  hits = 0;
  /** Queries an offline run needed but the cache lacked. */
  readonly missing = new Set<string>();
  private unsaved = 0;
  private lastSave = Date.now();
  private cache: Record<string, DatamuseResult[]> = {};
  private readonly file: string;
  private readonly options: Required<DatamuseOptions>;

  private constructor(file: string, options: DatamuseOptions) {
    this.file = file;
    this.options = { requestDelay: 200, retries: 3, timeout: 15000, saveEvery: 100, saveIntervalMs: 30000, ...options };
  }

  static async open(file: string, options: DatamuseOptions): Promise<Datamuse> {
    const client = new Datamuse(file, options);
    client.cache = checkCache(await readJSON<unknown>(file, {}), file);
    if (!options.offline) {
      // Keep fetched responses if the run is interrupted.
      process.once("SIGINT", () => {
        void client.save().finally(() => process.exit(130));
      });
    }
    return client;
  }

  /** Stable cache key: the query string with parameters in sorted order. */
  static key(params: Record<string, string>): string {
    return new URLSearchParams(Object.entries(params).sort(([a], [b]) => a.localeCompare(b))).toString();
  }

  /** Cached results, or undefined (never fetches, never records as missing). */
  peek(params: Record<string, string>): DatamuseResult[] | undefined {
    return this.cache[Datamuse.key(params)];
  }

  /** Cached results; online mode fetches when uncached, offline mode records it as missing. */
  async query(params: Record<string, string>): Promise<DatamuseResult[]> {
    const key = Datamuse.key(params);
    const cached = this.cache[key];
    if (cached) {
      this.hits++;
      return cached;
    }
    if (this.options.offline) {
      this.missing.add(key);
      return [];
    }
    const results = await this.fetch(key);
    this.cache[key] = results;
    this.unsaved++;
    if (this.unsaved >= this.options.saveEvery || Date.now() - this.lastSave >= this.options.saveIntervalMs) await this.save();
    return results;
  }

  private async fetch(key: string): Promise<DatamuseResult[]> {
    const apiKey = process.env.DATAMUSE_API_KEY;
    const keyParam = process.env.DATAMUSE_API_KEY_PARAM || "key";
    const url = `${API_URL}?${key}${apiKey ? `&${encodeURIComponent(keyParam)}=${encodeURIComponent(apiKey)}` : ""}`;
    for (let attempt = 1; attempt <= this.options.retries; attempt++) {
      try {
        this.requests++;
        const response = await fetch(url, { signal: AbortSignal.timeout(this.options.timeout) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const results = (await response.json()) as unknown;
        if (!Array.isArray(results)) throw new Error("Unexpected Datamuse response");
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

  /** Writes the cache when it holds new responses; read-only runs never rewrite it. */
  async save(): Promise<void> {
    if (this.unsaved === 0) return;
    await saveJSON(this.file, this.cache, 0);
    this.unsaved = 0;
    this.lastSave = Date.now();
  }

  /** Removes cached queries matching `test`; returns how many were removed. */
  prune(test: (key: string) => boolean): number {
    let removed = 0;
    for (const key of Object.keys(this.cache)) {
      if (test(key)) {
        delete this.cache[key];
        removed++;
      }
    }
    if (removed > 0) this.unsaved += removed;
    return removed;
  }

  /** Adds results under a query (used when migrating older caches). */
  put(params: Record<string, string>, results: DatamuseResult[]): void {
    const key = Datamuse.key(params);
    if (this.cache[key]) return;
    this.cache[key] = results;
    this.unsaved++;
  }

  get size(): number {
    return Object.keys(this.cache).length;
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
