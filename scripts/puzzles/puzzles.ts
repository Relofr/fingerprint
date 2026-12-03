// Fingerprint puzzle database tooling. Run with:  npm run puzzles -- <command> [args]
//
// Commands
//   candidates          Build the ranked answer pool from WordNet + SCOWL (scripts/puzzles/candidates.json)
//   next                Write the next batch's word list (work/batch-NNN.input.json)
//   check <draft.json>  Validate a draft batch automatically (exit 1 on problems)
//   accept <NNN>        Save a batch once every puzzle passed checks and review (batches/batch-NNN.json)
//   build               Assemble src/data/puzzles.json from all saved batches and re-validate it
//   dictionary          Build the guess-validation dictionary (src/data/dictionary/words.txt)
//   status              Show progress per category
//
// See docs/puzzles.md for the full workflow, including the AI generation and review steps.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MAX_CLUE_LENGTH, TOTAL_CLUES } from '../../src/constants/game.ts'
import { normalizeGuess, validatePuzzle } from '../../src/logic/puzzleRules.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HERE = join(ROOT, 'scripts', 'puzzles')
const WORK = join(HERE, 'work')
const BATCHES = join(HERE, 'batches')
const CANDIDATES_FILE = join(HERE, 'candidates.json')
const REJECTED_FILE = join(HERE, 'rejected.json')
const DATABASE_FILE = join(ROOT, 'src', 'data', 'puzzles.json')
const DICTIONARY_FILE = join(ROOT, 'src', 'data', 'dictionary', 'words.txt')

/** Total puzzles the database should contain. */
const TARGET_TOTAL = 1000
const BATCH_SIZE = 50
/** Extra words offered per batch, so the generator can skip unsuitable ones. */
const BATCH_SPARES = 50

/**
 * Game categories, the WordNet lexicographer files they draw from, and how many
 * puzzles each contributes to the 1,000. Quotas keep the database varied.
 */
const CATEGORIES = {
  animals: { lexnames: ['noun.animal'], quota: 120, maxLevel: 50 },
  plants: { lexnames: ['noun.plant'], quota: 60, maxLevel: 50 },
  nature: { lexnames: ['noun.object'], quota: 60, maxLevel: 50 },
  science: { lexnames: ['noun.phenomenon', 'noun.process'], quota: 40, maxLevel: 40 },
  materials: { lexnames: ['noun.substance'], quota: 60, maxLevel: 40 },
  food: { lexnames: ['noun.food'], quota: 120, maxLevel: 50 },
  objects: { lexnames: ['noun.artifact'], quota: 190, maxLevel: 40 },
  body: { lexnames: ['noun.body'], quota: 45, maxLevel: 40 },
  emotions: { lexnames: ['noun.feeling'], quota: 45, maxLevel: 40 },
  activities: { lexnames: ['noun.act'], quota: 70, maxLevel: 35 },
  concepts: { lexnames: ['noun.attribute', 'noun.state', 'noun.cognition'], quota: 60, maxLevel: 35 },
  places: { lexnames: ['noun.location'], quota: 40, maxLevel: 40 },
  people: { lexnames: ['noun.person'], quota: 50, maxLevel: 35 },
  culture: { lexnames: ['noun.event', 'noun.time', 'noun.communication'], quota: 40, maxLevel: 35 },
} as const satisfies Record<string, { lexnames: readonly string[]; quota: number; maxLevel: number }>

type Category = keyof typeof CATEGORIES
const CATEGORY_NAMES = Object.keys(CATEGORIES) as Category[]

/** WordNet lexicographer file numbers (lexnames) for nouns. Standard across WordNet 3.x. */
const NOUN_LEXNAMES: Record<number, string> = {
  3: 'noun.Tops', 4: 'noun.act', 5: 'noun.animal', 6: 'noun.artifact', 7: 'noun.attribute',
  8: 'noun.body', 9: 'noun.cognition', 10: 'noun.communication', 11: 'noun.event', 12: 'noun.feeling',
  13: 'noun.food', 14: 'noun.group', 15: 'noun.location', 16: 'noun.motive', 17: 'noun.object',
  18: 'noun.person', 19: 'noun.phenomenon', 20: 'noun.plant', 21: 'noun.possession', 22: 'noun.process',
  23: 'noun.quantity', 24: 'noun.relation', 25: 'noun.shape', 26: 'noun.state', 27: 'noun.substance',
  28: 'noun.time',
}

/** Never offered as answers: offensive, sexual, or otherwise unsuitable for a casual game. */
const BLOCKLIST = new Set([
  'abortion', 'anus', 'bastard', 'bitch', 'bomb', 'breast', 'buttock', 'cocaine', 'condom', 'corpse',
  'crack', 'dick', 'drug', 'erection', 'gay', 'genocide', 'heroin', 'homicide', 'hooker', 'incest',
  'murder', 'nazi', 'nipple', 'orgasm', 'penis', 'porn', 'prostitute', 'rape', 'semen', 'sex',
  'slave', 'slavery', 'sperm', 'suicide', 'terrorist', 'testicle', 'torture', 'vagina', 'whore',
])

/** A word that very polysemous makes an ambiguous puzzle ("line", "set"). */
const MAX_SENSES = 10

interface Candidate {
  word: string
  category: Category
  /** WordNet gloss of the primary sense: the meaning every clue must describe. */
  gloss: string
  /** SCOWL size level (10 = most common). */
  level: number
  /** SemCor tag count of the primary sense: a familiarity signal. */
  tagCount: number
}

interface DraftPuzzle {
  answer: string
  category: string
  acceptedAnswers: string[]
  clues: string[]
}

interface DraftBatch {
  batch: number
  puzzles: DraftPuzzle[]
  /** Words from the input the generator chose not to use, with a reason. */
  skipped?: { word: string; reason: string }[]
}

interface ReviewFile {
  batch: number
  reviews: { answer: string; verdict: 'pass' | 'fail'; problems?: string[] }[]
}

interface SavedPuzzle {
  answer: string
  category: Category
  acceptedAnswers: string[]
  clues: string[]
}

interface SavedBatch {
  batch: number
  /** False when saved with --unreviewed (passed automated checks only). */
  reviewed?: boolean
  puzzles: SavedPuzzle[]
}

// ---------------------------------------------------------------------------------------------
// Small helpers

const pad = (n: number) => String(n).padStart(3, '0')
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T
const writeJson = (path: string, data: unknown) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
}
const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

function savedBatches(): SavedBatch[] {
  if (!existsSync(BATCHES)) return []
  return readdirSync(BATCHES)
    .filter((f) => /^batch-\d{3}\.json$/.test(f))
    .sort()
    .map((f) => readJson<SavedBatch>(join(BATCHES, f)))
}

function usedAnswers(): Set<string> {
  return new Set(savedBatches().flatMap((b) => b.puzzles.map((p) => normalizeGuess(p.answer))))
}

function rejectedWords(): Record<string, string> {
  return existsSync(REJECTED_FILE) ? readJson<Record<string, string>>(REJECTED_FILE) : {}
}

function loadCandidates(): Candidate[] {
  if (!existsSync(CANDIDATES_FILE)) fail('No candidates yet. Run: npm run puzzles -- candidates')
  return readJson<Candidate[]>(CANDIDATES_FILE)
}

// ---------------------------------------------------------------------------------------------
// Data sources

const require = createRequire(import.meta.url)
const WORDNET_DIR = join(dirname(require.resolve('wordnet-db/package.json')), 'dict')
const SCOWL_DIR = dirname(require.resolve('wordlist-english/package.json'))
const SCOWL_LEVELS = [10, 20, 35, 40, 50, 55, 60, 70]

/** word → smallest SCOWL size level it appears at (lower = more common). */
function loadScowlLevels(maxLevel: number): Map<string, number> {
  const levels = new Map<string, number>()
  for (const level of SCOWL_LEVELS.filter((l) => l <= maxLevel)) {
    for (const variant of ['english', 'american', 'british']) {
      const words = JSON.parse(readFileSync(join(SCOWL_DIR, `${variant}-words-${level}.json`), 'utf8')) as string[]
      for (const word of words) {
        const w = word.toLowerCase()
        if (!levels.has(w)) levels.set(w, level)
      }
    }
  }
  return levels
}

interface Synset {
  lexname: string
  words: string[]
  gloss: string
}

function loadNounSynsets(): Map<string, Synset> {
  const synsets = new Map<string, Synset>()
  for (const line of readFileSync(join(WORDNET_DIR, 'data.noun'), 'utf8').split('\n')) {
    if (line === '' || line.startsWith(' ')) continue
    const [head = '', gloss = ''] = line.split(' | ')
    const parts = head.split(' ')
    const [offset = '', lexnum = '', , wordCountHex = '0'] = parts
    const words = Array.from({ length: Number.parseInt(wordCountHex, 16) }, (_, i) => parts[4 + i * 2] ?? '')
    synsets.set(offset, {
      lexname: NOUN_LEXNAMES[Number(lexnum)] ?? '',
      words,
      // Keep the full definition; drop only the quoted usage examples that follow it.
      gloss: gloss.split(/;\s*"/)[0]?.trim() ?? '',
    })
  }
  return synsets
}

interface SenseCounts {
  /** "lemma offset" → SemCor tag count of that noun sense. */
  nounSense: Map<string, number>
  /** lemma → total tag count as a noun. */
  noun: Map<string, number>
  /** lemma → highest total tag count as a verb, adjective, or adverb. */
  other: Map<string, number>
}

/** Usage counts from index.sense (key "lemma%ss_type:…"; ss_type 1 = noun, 2 = verb, 3/5 = adj, 4 = adv). */
function loadSenseCounts(): SenseCounts {
  const nounSense = new Map<string, number>()
  const noun = new Map<string, number>()
  const byPos = new Map<string, number>()
  for (const line of readFileSync(join(WORDNET_DIR, 'index.sense'), 'utf8').split('\n')) {
    const [key = '', offset = '', , countText = '0'] = line.split(' ')
    const [lemma = '', rest = ''] = key.split('%')
    const type = rest.charAt(0)
    const count = Number(countText)
    if (type === '1') {
      nounSense.set(`${lemma} ${offset}`, count)
      noun.set(lemma, (noun.get(lemma) ?? 0) + count)
    } else if (type !== '') {
      const pos = type === '5' ? '3' : type
      byPos.set(`${lemma} ${pos}`, (byPos.get(`${lemma} ${pos}`) ?? 0) + count)
    }
  }
  const other = new Map<string, number>()
  for (const [key, count] of byPos) {
    const lemma = key.split(' ')[0] ?? ''
    other.set(lemma, Math.max(other.get(lemma) ?? 0, count))
  }
  return { nounSense, noun, other }
}

function loadVerbLemmas(): Set<string> {
  const verbs = new Set<string>()
  for (const line of readFileSync(join(WORDNET_DIR, 'index.verb'), 'utf8').split('\n')) {
    const lemma = line.split(' ')[0] ?? ''
    if (lemma) verbs.add(lemma)
  }
  return verbs
}

/** "building" (build), "liking" (like): verb forms rather than things. "ceiling", "ring" are kept. */
function isVerbForm(word: string, verbs: Set<string>): boolean {
  if (!word.endsWith('ing')) return false
  const stem = word.slice(0, -3)
  return verbs.has(stem) || verbs.has(`${stem}e`) || (/(.)\1$/.test(stem) && verbs.has(stem.slice(0, -1)))
}

// ---------------------------------------------------------------------------------------------
// Commands

function buildCandidates(): void {
  const levels = loadScowlLevels(50)
  const synsets = loadNounSynsets()
  const senseCounts = loadSenseCounts()
  const verbs = loadVerbLemmas()
  const categoryOf = new Map<string, Category>()
  for (const name of CATEGORY_NAMES) for (const lex of CATEGORIES[name].lexnames) categoryOf.set(lex, name)

  const candidates: Candidate[] = []
  for (const line of readFileSync(join(WORDNET_DIR, 'index.noun'), 'utf8').split('\n')) {
    if (line === '' || line.startsWith(' ')) continue
    const parts = line.split(' ')
    const lemma = parts[0] ?? ''
    if (!/^[a-z]{3,10}$/.test(lemma) || BLOCKLIST.has(lemma) || /[^s]s$/.test(lemma)) continue
    if (isVerbForm(lemma, verbs)) continue
    // Mainly used as another part of speech ("small", "come", "draw"): skip.
    if ((senseCounts.other.get(lemma) ?? 0) > (senseCounts.noun.get(lemma) ?? 0)) continue
    const senseCount = Number(parts[2])
    const pointerCount = Number(parts[3])
    const offsets = parts.slice(4 + pointerCount + 2).filter((p) => /^\d{8}$/.test(p))
    const primary = synsets.get(offsets[0] ?? '')
    if (!primary || senseCount > MAX_SENSES) continue
    const category = categoryOf.get(primary.lexname)
    const level = levels.get(lemma)
    if (!category || level === undefined || level > CATEGORIES[category].maxLevel) continue
    // Proper nouns are stored capitalized in WordNet; require the lowercase form itself.
    if (!primary.words.includes(lemma)) continue
    candidates.push({
      word: lemma,
      category,
      gloss: primary.gloss,
      level,
      tagCount: senseCounts.nounSense.get(`${lemma} ${offsets[0]}`) ?? 0,
    })
  }

  // Most familiar first: common SCOWL level, then how often the primary sense is used.
  candidates.sort((a, b) => a.level - b.level || b.tagCount - a.tagCount || a.word.localeCompare(b.word))
  writeJson(CANDIDATES_FILE, candidates)
  console.log(`Wrote ${candidates.length} candidates to ${CANDIDATES_FILE}`)
  for (const name of CATEGORY_NAMES) {
    const n = candidates.filter((c) => c.category === name).length
    console.log(`  ${name.padEnd(11)} ${String(n).padStart(5)} candidates for quota ${CATEGORIES[name].quota}`)
  }
}

function acceptedByCategory(): Map<Category, number> {
  const counts = new Map<Category, number>(CATEGORY_NAMES.map((c) => [c, 0]))
  for (const batch of savedBatches()) for (const p of batch.puzzles) counts.set(p.category, (counts.get(p.category) ?? 0) + 1)
  return counts
}

interface BatchInput {
  batch: number
  size: number
  words: { word: string; category: Category; gloss: string }[]
}

/** Input files for batches that have been prepared but not yet saved. */
function pendingInputs(): BatchInput[] {
  if (!existsSync(WORK)) return []
  return readdirSync(WORK)
    .filter((f) => /^batch-\d{3}\.input\.json$/.test(f) && !existsSync(join(BATCHES, f.replace('.input', ''))))
    .map((f) => readJson<BatchInput>(join(WORK, f)))
}

function nextBatch(): void {
  const saved = savedBatches()
  const pending = pendingInputs()
  const savedTotal = saved.reduce((n, b) => n + b.puzzles.length, 0)
  const total = savedTotal + pending.reduce((n, b) => n + b.size, 0)
  if (total >= TARGET_TOTAL) fail(`Saved and in-progress batches already cover ${total} puzzles (target ${TARGET_TOTAL}).`)
  const batchNumber = Math.max(0, ...saved.map((b) => b.batch), ...pending.map((b) => b.batch)) + 1
  const size = Math.min(BATCH_SIZE, TARGET_TOTAL - total)

  // Words already used, rejected, or handed to another in-progress batch are off limits,
  // so several batches can be prepared and written in parallel.
  const used = usedAnswers()
  for (const input of pending) for (const w of input.words) used.add(w.word)
  const rejected = rejectedWords()
  const pool = new Map<Category, Candidate[]>(CATEGORY_NAMES.map((c) => [c, []]))
  for (const c of loadCandidates()) if (!used.has(c.word) && !(c.word in rejected)) pool.get(c.category)?.push(c)

  // Fill slots from whichever category is furthest behind its quota, so every
  // batch (and the final database) mixes categories evenly. In-progress batches
  // count as planned (their first `size` words, the ones most likely to be used).
  const counts = acceptedByCategory()
  const planned = new Map<Category, number>(CATEGORY_NAMES.map((c) => [c, 0]))
  for (const input of pending) {
    for (const w of input.words.slice(0, input.size)) planned.set(w.category, (planned.get(w.category) ?? 0) + 1)
  }
  const words: Candidate[] = []
  while (words.length < size + BATCH_SPARES) {
    const options = CATEGORY_NAMES.filter((c) => (pool.get(c)?.length ?? 0) > 0)
    if (options.length === 0) break
    const progress = (c: Category) => ((counts.get(c) ?? 0) + (planned.get(c) ?? 0)) / CATEGORIES[c].quota
    const category = options.reduce((best, c) => (progress(c) < progress(best) ? c : best))
    const next = pool.get(category)?.shift()
    if (!next) break
    planned.set(category, (planned.get(category) ?? 0) + 1)
    words.push(next)
  }

  const inputPath = join(WORK, `batch-${pad(batchNumber)}.input.json`)
  writeJson(inputPath, {
    batch: batchNumber,
    size,
    note: `Write exactly ${size} puzzles. Use words in order and skip unsuitable ones (record them in "skipped"); spares follow.`,
    words: words.map(({ word, category, gloss }) => ({ word, category, gloss })),
  })
  console.log(`Batch ${pad(batchNumber)}: ${size} puzzles needed, ${words.length} words offered -> ${inputPath}`)
}

const STOPWORDS = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'and', 'or', 'with', 'by', 'it', 'is', 'can', 'be', 'its', 'you', 'your', 'at', 'from', 'as'])
const contentWords = (clue: string) =>
  new Set(normalizeGuess(clue).replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOPWORDS.has(w)))

/** Automated checks for one draft puzzle; returns problems (empty when it passes). */
function checkPuzzle(p: DraftPuzzle, inputWords: Map<string, Candidate | { category: string }>, taken: Set<string>): string[] {
  const problems = [...validatePuzzle(p)]
  const answer = normalizeGuess(p.answer)
  if (p.answer !== answer) problems.push('answer must be lowercase')
  const source = inputWords.get(answer)
  if (!source) problems.push('answer is not one of this batch\'s input words')
  else if (source.category !== p.category) problems.push(`category should be "${source.category}"`)
  if (taken.has(answer)) problems.push('answer already used')
  if (p.acceptedAnswers.some((a) => a !== normalizeGuess(a))) problems.push('accepted answers must be lowercase')
  // Plurals aren't required (uncountable nouns like "anger" or "blood" have none), but a
  // made-up regular plural of the answer is the most common slip, so flag duplicates only.
  if (new Set(p.acceptedAnswers).size !== p.acceptedAnswers.length) problems.push('acceptedAnswers has duplicates')
  const seen = new Set<string>()
  p.clues.forEach((clue, i) => {
    const key = normalizeGuess(clue)
    if (seen.has(key)) problems.push(`clue ${i + 1} repeats an earlier clue`)
    seen.add(key)
    if (clue !== clue.trim() || /\s{2}/.test(clue)) problems.push(`clue ${i + 1} has stray spaces`)
    if (!/^[A-Z0-9"']/.test(clue)) problems.push(`clue ${i + 1} should start with a capital letter`)
    if (/\.$/.test(clue)) problems.push(`clue ${i + 1} should not end with a period`)
  })
  // Near-duplicates: two clues sharing most of their content words.
  for (let i = 0; i < p.clues.length; i++) {
    for (let j = i + 1; j < p.clues.length; j++) {
      const a = contentWords(p.clues[i] ?? '')
      const b = contentWords(p.clues[j] ?? '')
      const shared = [...a].filter((w) => b.has(w)).length
      if (shared > 0 && shared / Math.min(a.size, b.size) >= 0.67) problems.push(`clues ${i + 1} and ${j + 1} say nearly the same thing`)
    }
  }
  return problems
}

function checkDraft(path: string): { ok: DraftPuzzle[]; failed: Map<string, string[]> } {
  const draft = readJson<DraftBatch>(path)
  const inputPath = join(WORK, `batch-${pad(draft.batch)}.input.json`)
  if (!existsSync(inputPath)) fail(`Missing input file ${inputPath}`)
  const input = readJson<{ size: number; words: Candidate[] }>(inputPath)
  const inputWords = new Map(input.words.map((w) => [w.word, w]))
  const taken = usedAnswers()
  const ok: DraftPuzzle[] = []
  const failed = new Map<string, string[]>()
  for (const p of draft.puzzles) {
    if (!Array.isArray(p.clues) || !Array.isArray(p.acceptedAnswers) || typeof p.answer !== 'string') {
      failed.set(String(p.answer), ['malformed puzzle'])
      continue
    }
    const problems = checkPuzzle(p, inputWords, taken)
    taken.add(normalizeGuess(p.answer))
    if (problems.length === 0) ok.push(p)
    else failed.set(p.answer, problems)
  }
  return { ok, failed }
}

function runCheck(path: string | undefined): void {
  if (!path) fail('Usage: npm run puzzles -- check <draft.json>')
  const { ok, failed } = checkDraft(path as string)
  for (const [answer, problems] of failed) console.log(`FAIL ${answer}: ${problems.join('; ')}`)
  console.log(`${ok.length} passed, ${failed.size} failed automated checks.`)
  if (failed.size > 0) process.exit(1)
}

/**
 * Saves a batch. Normally every puzzle must pass the automated checks AND the separate
 * quality review. With `unreviewed`, the review step is skipped (automated checks still
 * apply) and the batch is marked `reviewed: false` so it can be reviewed later.
 */
function acceptBatch(arg: string | undefined, unreviewed: boolean): void {
  const batch = Number(arg)
  if (!Number.isInteger(batch) || batch < 1) fail('Usage: npm run puzzles -- accept <batch number> [--unreviewed]')
  const draftPath = join(WORK, `batch-${pad(batch)}.draft.json`)
  const reviewPath = join(WORK, `batch-${pad(batch)}.review.json`)
  if (!existsSync(draftPath)) fail(`Missing ${draftPath}`)
  if (!unreviewed && !existsSync(reviewPath)) fail(`Missing ${reviewPath} (or pass --unreviewed)`)
  const outPath = join(BATCHES, `batch-${pad(batch)}.json`)
  if (existsSync(outPath)) fail(`Batch ${pad(batch)} is already saved.`)

  const input = readJson<{ size: number }>(join(WORK, `batch-${pad(batch)}.input.json`))
  const { ok, failed } = checkDraft(draftPath)
  const review: ReviewFile = unreviewed
    ? { batch, reviews: ok.map((p) => ({ answer: p.answer, verdict: 'pass' as const })) }
    : readJson<ReviewFile>(reviewPath)
  const verdicts = new Map(review.reviews.map((r) => [normalizeGuess(r.answer), r]))
  const notReviewed = ok.filter((p) => !verdicts.has(p.answer))
  const reviewFailed = ok.filter((p) => verdicts.get(p.answer)?.verdict === 'fail')
  const passed = ok.filter((p) => verdicts.get(p.answer)?.verdict === 'pass')

  if (failed.size > 0 || notReviewed.length > 0 || reviewFailed.length > 0 || passed.length !== input.size) {
    for (const [answer, problems] of failed) console.log(`AUTOMATED FAIL ${answer}: ${problems.join('; ')}`)
    for (const p of notReviewed) console.log(`NOT REVIEWED ${p.answer}`)
    for (const p of reviewFailed) console.log(`REVIEW FAIL ${p.answer}: ${(verdicts.get(p.answer)?.problems ?? []).join('; ')}`)
    fail(`Batch ${pad(batch)} not saved: ${passed.length}/${input.size} puzzles passed both checks. Regenerate the failures and review again.`)
  }

  const draft = readJson<DraftBatch>(draftPath)
  writeJson(outPath, {
    batch,
    reviewed: !unreviewed,
    puzzles: passed.map((p) => ({
      answer: p.answer,
      category: p.category as Category,
      acceptedAnswers: [...new Set(p.acceptedAnswers.map(normalizeGuess))],
      clues: p.clues,
    })),
  } satisfies SavedBatch)
  const rejected = rejectedWords()
  for (const s of draft.skipped ?? []) rejected[normalizeGuess(s.word)] = s.reason
  writeJson(REJECTED_FILE, Object.fromEntries(Object.entries(rejected).sort(([a], [b]) => a.localeCompare(b))))
  const total = savedBatches().reduce((n, b) => n + b.puzzles.length, 0)
  console.log(`Saved ${outPath} (${passed.length} puzzles). Database progress: ${total}/${TARGET_TOTAL}.`)
}

function buildDatabase(): void {
  const batches = savedBatches()
  const puzzles = batches.flatMap((b) => b.puzzles)
  const problems: string[] = []
  const answers = new Set<string>()
  for (const p of puzzles) {
    const answer = normalizeGuess(p.answer)
    if (answers.has(answer)) problems.push(`duplicate answer "${answer}"`)
    answers.add(answer)
    for (const problem of validatePuzzle(p)) problems.push(`${answer}: ${problem}`)
    if (p.clues.length !== TOTAL_CLUES) problems.push(`${answer}: needs ${TOTAL_CLUES} clues`)
    if (p.clues.some((c) => c.length > MAX_CLUE_LENGTH)) problems.push(`${answer}: clue too long`)
  }
  if (problems.length > 0) fail(`Database not built:\n  ${problems.join('\n  ')}`)

  const database = puzzles.map((p, i) => ({
    id: String(i + 1).padStart(4, '0'),
    answer: p.answer.charAt(0).toUpperCase() + p.answer.slice(1),
    acceptedAnswers: p.acceptedAnswers,
    clues: p.clues,
    category: p.category,
  }))
  writeJson(DATABASE_FILE, database)
  console.log(`Wrote ${database.length} puzzles (${database.length * TOTAL_CLUES} clues) to ${DATABASE_FILE}`)
  if (database.length !== TARGET_TOTAL) console.log(`Note: target is ${TARGET_TOTAL}.`)
}

function buildDictionary(): void {
  const words = new Set<string>()
  // WordNet lemmas (all parts of speech), single plain words.
  for (const pos of ['noun', 'verb', 'adj', 'adv']) {
    for (const line of readFileSync(join(WORDNET_DIR, `index.${pos}`), 'utf8').split('\n')) {
      const lemma = line.split(' ')[0] ?? ''
      if (/^[a-z]{2,}$/.test(lemma)) words.add(lemma)
    }
  }
  // SCOWL adds inflected forms (plurals, past tenses) that WordNet's lemma lists lack.
  for (const word of loadScowlLevels(70).keys()) if (/^[a-z]{2,}$/.test(word)) words.add(word)
  words.add('a')
  words.add('i')
  // Every puzzle answer and accepted form is always a valid guess.
  if (existsSync(DATABASE_FILE)) {
    for (const p of readJson<{ answer: string; acceptedAnswers: string[] }[]>(DATABASE_FILE)) {
      for (const form of [p.answer, ...p.acceptedAnswers]) for (const w of normalizeGuess(form).split(/[\s-]+/)) if (w) words.add(w)
    }
  }
  mkdirSync(dirname(DICTIONARY_FILE), { recursive: true })
  writeFileSync(DICTIONARY_FILE, `${[...words].sort().join('\n')}\n`)
  console.log(`Wrote ${words.size} words to ${DICTIONARY_FILE}`)
}

function status(): void {
  const saved = savedBatches()
  const total = saved.reduce((n, b) => n + b.puzzles.length, 0)
  const counts = acceptedByCategory()
  console.log(`Saved batches: ${saved.length} | puzzles: ${total}/${TARGET_TOTAL} | rejected words: ${Object.keys(rejectedWords()).length}`)
  const unreviewed = saved.filter((b) => b.reviewed === false)
  if (unreviewed.length > 0) {
    console.log(`Not yet reviewed (saved with --unreviewed): ${unreviewed.map((b) => pad(b.batch)).join(', ')}`)
  }
  for (const name of CATEGORY_NAMES) console.log(`  ${name.padEnd(11)} ${String(counts.get(name) ?? 0).padStart(4)} / ${CATEGORIES[name].quota}`)
  const drafts = existsSync(WORK) ? readdirSync(WORK).filter((f) => f.endsWith('.input.json')) : []
  const pending = drafts.filter((f) => !existsSync(join(BATCHES, f.replace('.input', ''))))
  if (pending.length > 0) console.log(`In progress: ${pending.join(', ')}`)
}

const [command, arg] = process.argv.slice(2)
switch (command) {
  case 'candidates': buildCandidates(); break
  case 'next': nextBatch(); break
  case 'check': runCheck(arg); break
  case 'accept': acceptBatch(arg, process.argv.includes('--unreviewed')); break
  case 'build': buildDatabase(); break
  case 'dictionary': buildDictionary(); break
  case 'status': status(); break
  default:
    console.log('Usage: npm run puzzles -- <candidates|next|check <draft>|accept <n>|build|dictionary|status>')
    process.exit(command ? 1 : 0)
}
