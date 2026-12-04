// Local sentence embeddings (Xenova/all-MiniLM-L6-v2, mean pooling, normalized), with a
// text-keyed disk cache so repeated words and reruns never re-embed.
//
// Cache format (scripts/cache/): embeddings.json = { model, dimensions, texts[] } and
// embeddings.bin = the vectors as consecutive little-endian float32 values, in `texts`
// order. Binary storage loads quickly and keeps the files compact.
import fs from "node:fs/promises";
import { readJSON } from "./common.ts";

export const MODEL = "Xenova/all-MiniLM-L6-v2";

interface IndexFile {
  model: string;
  dimensions: number;
  texts: string[];
}

/** Cosine similarity of two unit vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

export class MissingEmbeddingsError extends Error {}

export interface EnsureOptions {
  batchSize?: number;
  /** Save after this many new vectors (and always at the end). */
  saveEvery?: number;
}

export class EmbeddingStore {
  private readonly vectors = new Map<string, Float32Array>();
  private readonly indexFile: string;
  private readonly binFile: string;
  private dirty = false;

  private constructor(directory: string) {
    this.indexFile = `${directory}/embeddings.json`;
    this.binFile = `${directory}/embeddings.bin`;
  }

  /** Loads the cache in `directory` (empty when absent). Refuses a cache from another model. */
  static async load(directory: string): Promise<EmbeddingStore> {
    const store = new EmbeddingStore(directory);
    const index = await readJSON<IndexFile | null>(store.indexFile, null);
    if (!index) return store;
    if (index.model !== MODEL) {
      throw new Error(`${store.indexFile} holds embeddings from "${index.model}", not "${MODEL}". Move the cache aside to rebuild it.`);
    }
    const bytes = await fs.readFile(store.binFile);
    const expected = index.texts.length * index.dimensions * 4;
    if (bytes.byteLength !== expected) {
      throw new Error(`${store.binFile} has ${bytes.byteLength} bytes; its index expects ${expected}. The cache is inconsistent.`);
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const all = new Float32Array(copy.buffer);
    index.texts.forEach((text, i) => store.vectors.set(text, all.subarray(i * index.dimensions, (i + 1) * index.dimensions)));
    return store;
  }

  get size(): number {
    return this.vectors.size;
  }

  has(text: string): boolean {
    return this.vectors.has(text);
  }

  get(text: string): Float32Array {
    const vector = this.vectors.get(text);
    if (!vector) throw new MissingEmbeddingsError(`Missing embedding for "${text}".`);
    return vector;
  }

  /** Texts (from `texts`) without a cached vector. */
  missing(texts: Iterable<string>): string[] {
    return [...new Set(texts)].filter((text) => text !== "" && !this.vectors.has(text));
  }

  /** Removes the given texts (to invalidate entries derived from a removed source). */
  delete(texts: Iterable<string>): number {
    let removed = 0;
    for (const text of texts) if (this.vectors.delete(text)) removed++;
    if (removed > 0) this.dirty = true;
    return removed;
  }

  /** Adds vectors computed elsewhere (used when migrating an older cache format). */
  set(text: string, vector: Float32Array): void {
    this.vectors.set(text, vector);
    this.dirty = true;
  }

  /** Embeds every text not already cached, in length-sorted batches. Loads the model only if needed. */
  async ensure(texts: Iterable<string>, options: EnsureOptions = {}): Promise<number> {
    const batchSize = options.batchSize ?? 64;
    const saveEvery = options.saveEvery ?? 8192;
    const missing = this.missing(texts);
    if (missing.length === 0) return 0;

    console.log(`Embeddings: ${missing.length} to compute (${this.vectors.size} cached). Loading ${MODEL}...`);
    const { pipeline } = await import("@huggingface/transformers");
    const extract = await pipeline("feature-extraction", MODEL, { dtype: "fp32" });
    missing.sort((a, b) => a.length - b.length);

    let sinceSave = 0;
    for (let start = 0; start < missing.length; start += batchSize) {
      const batch = missing.slice(start, start + batchSize);
      const tensor = await extract(batch, { pooling: "mean", normalize: true });
      const data = tensor.data as Float32Array;
      const dims = tensor.dims[1] ?? data.length / batch.length;
      batch.forEach((text, index) => this.vectors.set(text, data.slice(index * dims, (index + 1) * dims)));
      this.dirty = true;
      sinceSave += batch.length;
      if (sinceSave >= saveEvery) {
        await this.save();
        sinceSave = 0;
      }
      process.stdout.write(`\r  embedded ${Math.min(start + batchSize, missing.length)}/${missing.length}`);
    }
    process.stdout.write("\n");
    await this.save();
    return missing.length;
  }

  /** Writes the cache if it changed (temp files, then rename). */
  async save(): Promise<void> {
    if (!this.dirty) return;
    const texts = [...this.vectors.keys()];
    const dimensions = this.vectors.values().next().value?.length ?? 384;
    const all = new Float32Array(texts.length * dimensions);
    texts.forEach((text, i) => all.set(this.vectors.get(text) ?? new Float32Array(dimensions), i * dimensions));
    await fs.mkdir(this.indexFile.replace(/\/[^/]+$/, ""), { recursive: true });
    await fs.writeFile(`${this.binFile}.tmp`, Buffer.from(all.buffer, all.byteOffset, all.byteLength));
    await fs.writeFile(`${this.indexFile}.tmp`, JSON.stringify({ model: MODEL, dimensions, texts } satisfies IndexFile));
    await fs.rename(`${this.binFile}.tmp`, this.binFile);
    await fs.rename(`${this.indexFile}.tmp`, this.indexFile);
    this.dirty = false;
  }
}
