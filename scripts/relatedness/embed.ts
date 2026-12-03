// Word embeddings with Transformers.js (Xenova/all-MiniLM-L6-v2, mean pooling, normalized),
// run locally in Node. Used only by the generator: the game never loads the model.
//
// A word's vector mixes two embeddings, cached separately so the mix can be retuned
// without re-embedding:
//   bare  = embed("word")
//   gloss = weighted mean of embed("<WordNet definition>") over its top senses
// Definitions anchor the vector to meaning. They are embedded without the word itself,
// so the only spelling signal is the bare part: this damps the model's tendency to
// score words as similar just because they share letters ("mole" / "molest").
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers'
import type { GlossIndex } from './wordnet.ts'

export const MODEL = 'Xenova/all-MiniLM-L6-v2'
export const DIM = 384
/** Bump when the text recipe below changes; invalidates the embedding cache. */
export const RECIPE = 'bare+gloss3:v2'
/** Weights of a guess word's 1st, 2nd, 3rd most common senses. */
const GUESS_SENSE_WEIGHTS = [1, 0.5, 0.3]
/** Senses considered when choosing an answer's intended meaning from its puzzle. */
const ANSWER_SENSES = 8
const BATCH = 64

let extractor: Promise<FeatureExtractionPipeline> | null = null
function model(): Promise<FeatureExtractionPipeline> {
  extractor ??= pipeline('feature-extraction', MODEL, { dtype: 'fp32' })
  return extractor
}

/** Embeds texts (mean pooling, unit length). Returns one Float32Array per text, in input order. */
export async function embedTexts(texts: readonly string[]): Promise<Float32Array[]> {
  const extract = await model()
  const out: Float32Array[] = new Array(texts.length)
  // Sort by length so each batch pads to a similar length (much faster).
  const order = texts.map((_, i) => i).sort((a, b) => texts[a]!.length - texts[b]!.length)
  for (let start = 0; start < order.length; start += BATCH) {
    const ids = order.slice(start, start + BATCH)
    const tensor = await extract(ids.map((i) => texts[i]!), { pooling: 'mean', normalize: true })
    const data = tensor.data as Float32Array
    ids.forEach((id, k) => (out[id] = data.slice(k * DIM, (k + 1) * DIM)))
  }
  return out
}

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!
  return s
}

export function normalize(v: Float32Array): Float32Array {
  const n = Math.sqrt(dot(v, v)) || 1
  for (let i = 0; i < v.length; i++) v[i]! /= n
  return v
}

/** Weighted mean of vectors (weights need not sum to 1). Zero vector when empty. */
function weightedMean(vectors: Float32Array[], weights: number[]): Float32Array {
  const out = new Float32Array(DIM)
  const total = weights.reduce((a, b) => a + b, 0)
  if (total <= 0) return out
  vectors.forEach((v, k) => {
    const w = weights[k]! / total
    for (let i = 0; i < DIM; i++) out[i]! += w * v[i]!
  })
  return out
}

/** Final word vector: alpha * bare + (1 - alpha) * gloss, unit length. Words without glosses use bare. */
export function compose(bare: ArrayLike<number>, gloss: ArrayLike<number>, alpha: number): Float32Array {
  let hasGloss = false
  for (let i = 0; i < DIM; i++) if (gloss[i] !== 0) { hasGloss = true; break }
  const v = new Float32Array(DIM)
  for (let i = 0; i < DIM; i++) v[i] = hasGloss ? alpha * bare[i]! + (1 - alpha) * gloss[i]! : bare[i]!
  return normalize(v)
}

/** Embeds dictionary words: their bare vectors and sense-weighted gloss vectors. */
async function embedWords(words: readonly string[], glosses: GlossIndex): Promise<{ bare: Float32Array[]; gloss: Float32Array[] }> {
  const texts: string[] = []
  const plan = words.map((word) => {
    const bareAt = texts.push(word) - 1
    const senseAt = glosses.glosses(word, GUESS_SENSE_WEIGHTS.length).map((g) => texts.push(g) - 1)
    return { bareAt, senseAt }
  })
  const vectors = await embedTexts(texts)
  return {
    bare: plan.map((p) => vectors[p.bareAt]!),
    gloss: plan.map((p) => weightedMean(p.senseAt.map((i) => vectors[i]!), GUESS_SENSE_WEIGHTS.slice(0, p.senseAt.length))),
  }
}

export interface AnswerInput {
  answer: string
  category?: string
  clues: readonly string[]
}

/**
 * Embeds puzzle answers. Unlike guesses, an answer's senses are weighted by how well
 * each matches its puzzle (category and clues), so "seal" in an animal puzzle leans on
 * the marine mammal rather than the wax stamp. Clue text only picks among the
 * answer's own WordNet senses; it is not mixed into the vector.
 */
export async function embedAnswers(inputs: readonly AnswerInput[], glosses: GlossIndex, alpha: number): Promise<Float32Array[]> {
  const texts: string[] = []
  const plan = inputs.map(({ answer, category, clues }) => {
    const word = answer.toLowerCase()
    const bareAt = texts.push(word) - 1
    const contextAt = texts.push(`${category ?? ''}: ${clues.join(', ')}`) - 1
    const senseAt = glosses.glosses(word, ANSWER_SENSES).map((g) => texts.push(g) - 1)
    return { bareAt, contextAt, senseAt }
  })
  const vectors = await embedTexts(texts)
  return plan.map((p) => {
    const context = vectors[p.contextAt]!
    const senses = p.senseAt.map((i) => vectors[i]!)
    // Sharpened relevance to the puzzle, with a mild preference for common senses.
    const weights = senses.map((v, rank) => Math.max(0.02, dot(v, context)) ** 3 / (1 + 0.15 * rank))
    return compose(vectors[p.bareAt]!, weightedMean(senses, weights), alpha)
  })
}

// ---------------------------------------------------------------------------
// Embedding cache: scripts/relatedness/cache/ (not committed). Append-only, keyed by
// word, so an interrupted run resumes where it stopped and a changed dictionary only
// embeds its new words.

interface CacheMeta {
  model: string
  recipe: string
}

export class EmbeddingCache {
  private readonly wordsFile: string
  private readonly bareFile: string
  private readonly glossFile: string
  private readonly metaFile: string
  readonly rows = new Map<string, number>()
  private bare = new Float16Array(0)
  private gloss = new Float16Array(0)

  readonly dir: string

  constructor(dir: string) {
    this.dir = dir
    this.wordsFile = join(dir, 'words.txt')
    this.bareFile = join(dir, 'bare.f16')
    this.glossFile = join(dir, 'gloss.f16')
    this.metaFile = join(dir, 'meta.json')
  }

  /** Loads what is cached; discards it if the model or recipe changed. */
  load(): void {
    mkdirSync(this.dir, { recursive: true })
    const meta: CacheMeta = { model: MODEL, recipe: RECIPE }
    const current = existsSync(this.metaFile) ? (JSON.parse(readFileSync(this.metaFile, 'utf8')) as CacheMeta) : null
    if (!current || current.model !== meta.model || current.recipe !== meta.recipe || !existsSync(this.wordsFile)) {
      writeFileSync(this.metaFile, JSON.stringify(meta, null, 2))
      for (const f of [this.wordsFile, this.bareFile, this.glossFile]) writeFileSync(f, '')
    }
    const words = readFileSync(this.wordsFile, 'utf8').split('\n').filter((w) => w !== '')
    const bareBuf = readFileSync(this.bareFile)
    const glossBuf = readFileSync(this.glossFile)
    const rowBytes = DIM * 2
    // A run killed mid-write leaves files of different lengths: keep only complete rows.
    const count = Math.min(words.length, Math.floor(bareBuf.length / rowBytes), Math.floor(glossBuf.length / rowBytes))
    if (count < words.length || bareBuf.length !== count * rowBytes || glossBuf.length !== count * rowBytes) {
      writeFileSync(this.wordsFile, words.slice(0, count).map((w) => w + '\n').join(''))
      writeFileSync(this.bareFile, bareBuf.subarray(0, count * rowBytes))
      writeFileSync(this.glossFile, glossBuf.subarray(0, count * rowBytes))
    }
    this.bare = new Float16Array(bareBuf.buffer.slice(bareBuf.byteOffset, bareBuf.byteOffset + count * rowBytes))
    this.gloss = new Float16Array(glossBuf.buffer.slice(glossBuf.byteOffset, glossBuf.byteOffset + count * rowBytes))
    this.rows.clear()
    words.slice(0, count).forEach((w, i) => this.rows.set(w, i))
  }

  /** Embeds every word not yet cached, in resumable chunks, with progress output. */
  async fill(words: readonly string[], glosses: GlossIndex, chunk = 2048): Promise<void> {
    const missing = [...new Set(words)].filter((w) => !this.rows.has(w))
    if (missing.length === 0) return
    const started = Date.now()
    console.log(`Embedding ${missing.length.toLocaleString()} words (${this.rows.size.toLocaleString()} cached)...`)
    for (let start = 0; start < missing.length; start += chunk) {
      const part = missing.slice(start, start + chunk)
      const { bare, gloss } = await embedWords(part, glosses)
      const toF16 = (vs: Float32Array[]) => {
        const out = new Float16Array(vs.length * DIM)
        vs.forEach((v, k) => out.set(v, k * DIM))
        return Buffer.from(out.buffer)
      }
      // Vectors first, then words: load() trims any row whose word line is missing.
      appendFileSync(this.bareFile, toF16(bare))
      appendFileSync(this.glossFile, toF16(gloss))
      appendFileSync(this.wordsFile, part.map((w) => w + '\n').join(''))
      const done = Math.min(start + chunk, missing.length)
      const secs = (Date.now() - started) / 1000
      const eta = (secs / done) * (missing.length - done)
      process.stdout.write(`\r  ${done.toLocaleString()}/${missing.length.toLocaleString()} words, ${Math.round(done / secs)}/s, ETA ${Math.round(eta)}s   `)
    }
    process.stdout.write('\n')
    this.load()
  }

  /** Composed unit vectors for `words` (all must be cached), packed row-major. */
  matrix(words: readonly string[], alpha: number): Float32Array {
    const out = new Float32Array(words.length * DIM)
    words.forEach((w, i) => {
      const row = this.rows.get(w)
      if (row === undefined) throw new Error(`"${w}" is not in the embedding cache`)
      out.set(compose(this.bare.subarray(row * DIM, (row + 1) * DIM), this.gloss.subarray(row * DIM, (row + 1) * DIM), alpha), i * DIM)
    })
    return out
  }
}
