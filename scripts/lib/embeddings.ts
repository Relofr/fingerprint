// Local sentence embeddings (Xenova/all-MiniLM-L6-v2, mean pooling, normalized), with a
// text-keyed disk cache so repeated words and reruns never re-embed.
import { pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { readJSON, saveJSON } from "./common.ts";

export const MODEL = "Xenova/all-MiniLM-L6-v2";

interface CacheFile {
  model: string;
  vectors: Record<string, string>;
}

let extractor: Promise<FeatureExtractionPipeline> | null = null;

/** Loads the model once per process. */
function getExtractor(): Promise<FeatureExtractionPipeline> {
  extractor ??= pipeline("feature-extraction", MODEL, { dtype: "fp32" });
  return extractor;
}

function encodeVector(vector: Float32Array): string {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength).toString("base64");
}

function decodeVector(encoded: string): Float32Array {
  const bytes = Buffer.from(encoded, "base64");
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer);
}

/** Cosine similarity of two unit vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

export interface EnsureOptions {
  batchSize?: number;
  /** Save the cache after this many new vectors (the file gets large). */
  saveEvery?: number;
}

export class EmbeddingStore {
  private readonly vectors = new Map<string, Float32Array>();
  private readonly file: string;

  private constructor(file: string) {
    this.file = file;
  }

  static async load(file: string): Promise<EmbeddingStore> {
    const store = new EmbeddingStore(file);
    const cache = await readJSON<unknown>(file, null);
    if (cache === null) return store;
    // Never discard an existing cache: a later save would overwrite it.
    if (typeof cache !== "object" || typeof (cache as CacheFile).vectors !== "object" || (cache as CacheFile).vectors === null) {
      throw new Error(`${file} is not an embedding cache ({ model, vectors }). Move it aside to rebuild it.`);
    }
    const { model, vectors } = cache as CacheFile;
    if (model !== MODEL) {
      throw new Error(`${file} holds embeddings from "${model}", not "${MODEL}". Move it aside (or change MODEL back) to avoid mixing models.`);
    }
    for (const [text, encoded] of Object.entries(vectors)) store.vectors.set(text, decodeVector(encoded));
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
    if (!vector) throw new Error(`Missing embedding for "${text}"`);
    return vector;
  }

  /** Embeds every text not already cached, in batches, saving periodically. */
  async ensure(texts: Iterable<string>, options: EnsureOptions = {}): Promise<void> {
    const batchSize = options.batchSize ?? 64;
    const saveEvery = options.saveEvery ?? 2048;
    const missing = [...new Set(texts)].filter((text) => text !== "" && !this.vectors.has(text));
    if (missing.length === 0) {
      console.log(`Embeddings: all ${this.vectors.size} cached.`);
      return;
    }

    console.log(`Embeddings: ${missing.length} to compute (${this.vectors.size} cached). Loading ${MODEL}...`);
    const extract = await getExtractor();
    // Similar lengths per batch means less padding.
    missing.sort((a, b) => a.length - b.length);

    let sinceSave = 0;
    for (let start = 0; start < missing.length; start += batchSize) {
      const batch = missing.slice(start, start + batchSize);
      const tensor = await extract(batch, { pooling: "mean", normalize: true });
      const data = tensor.data as Float32Array;
      const dims = tensor.dims[1] ?? data.length / batch.length;
      batch.forEach((text, index) => this.vectors.set(text, data.slice(index * dims, (index + 1) * dims)));

      sinceSave += batch.length;
      if (sinceSave >= saveEvery) {
        await this.save();
        sinceSave = 0;
      }
      const done = Math.min(start + batchSize, missing.length);
      process.stdout.write(`\r  embedded ${done}/${missing.length}`);
    }
    process.stdout.write("\n");
    await this.save();
  }

  async save(): Promise<void> {
    const vectors: Record<string, string> = {};
    for (const [text, vector] of this.vectors) vectors[text] = encodeVector(vector);
    await saveJSON(this.file, { model: MODEL, vectors } satisfies CacheFile, 0);
  }
}
