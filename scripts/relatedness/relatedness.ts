// Hot-and-cold relatedness generator: `npm run relatedness -- <command>`.
// See docs/relatedness.md for the full workflow.
//
//   embed              Embed every dictionary word (resumable; cached in scripts/relatedness/cache/).
//   sample [--alpha=N] [--answer-alpha=N] Rate the validation set (validation.json) and write validation-report.md.
//   build [ids...]     Write a relatedness file (0-1 score per dictionary word) for every game
//                      (or just `ids`). Skips files already built with the current settings, so
//                      an interrupted run resumes. --force rebuilds everything.
//   status             Show what is cached and built.
//
// Games come from src/data/games.json and files go to public/relatedness/ by default;
// --games=<file> --out=<dir> build for another games file (a batch preview) instead.
// Uses the local MiniLM model and WordNet only: no network requests besides the one-time
// model download.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { RELATEDNESS_DIR, SCORE_CORRECT, TEMPERATURES, temperatureOf, type Temperature } from '../../src/constants/relatedness.ts'
import { dictionaryWords, encodeRatings, hashWordList, scoreCode } from '../../src/logic/relatedness.ts'
import { relatednessKey } from '../../src/logic/puzzleRules.ts'
import { CALIBRATION, CALIBRATION_VERSION, describe, scoreFor, scoresFor } from './calibrate.ts'
import { DIM, EmbeddingCache, MODEL, RECIPE, embedAnswers, embedTexts, normalize } from './embed.ts'
import { loadGlossIndex } from './wordnet.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HERE = join(ROOT, 'scripts', 'relatedness')
const CACHE_DIR = join(HERE, 'cache')
const argFlag = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const CUSTOM_OUT = argFlag('out')
const OUT_DIR = CUSTOM_OUT ? join(process.cwd(), CUSTOM_OUT) : join(ROOT, 'public', RELATEDNESS_DIR)
const MANIFEST_FILE = CUSTOM_OUT ? join(OUT_DIR, 'manifest.json') : join(HERE, 'manifest.json')
const VALIDATION_FILE = join(HERE, 'validation.json')
const REPORT_FILE = join(HERE, 'validation-report.md')
const PUZZLES_FILE = argFlag('games') ? join(process.cwd(), argFlag('games')!) : join(ROOT, 'src', 'data', 'games.json')
const DICTIONARY_FILE = join(ROOT, 'src', 'data', 'dictionary', 'words.txt')

/** Weight of the bare-word embedding against the definition embedding for guesses (see embed.ts). */
const ALPHA = 0.4
/**
 * The same weight for answers. Lower, so an answer leans on the sense its puzzle is
 * about (a bare "mouse" is the rodent; the technology puzzle means the device).
 */
const ANSWER_ALPHA = 0.25

interface PuzzleRecord {
  /** Numeric puzzle id in games files; rating files and the manifest are keyed by answer (relatednessKey). */
  id: number | string
  answer: string
  acceptedAnswers: string[]
  clues: string[]
  category?: string
}

interface Manifest {
  model: string
  recipe: string
  alpha: number
  answerAlpha: number
  calibrationVersion: number
  dictionaryHash: number
  wordCount: number
  /** Puzzle id -> fingerprint of the puzzle content its file was built from. */
  puzzles: Record<string, string>
}

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

function loadWords(): string[] {
  return dictionaryWords(readFileSync(DICTIONARY_FILE, 'utf8'))
}

function loadPuzzles(): PuzzleRecord[] {
  return JSON.parse(readFileSync(PUZZLES_FILE, 'utf8')) as PuzzleRecord[]
}

/** Dictionary indexes of the puzzle's answer and accepted forms (rated "correct"). */
function correctIndexes(p: PuzzleRecord, indexOf: ReadonlyMap<string, number>): Set<number> {
  const out = new Set<number>()
  for (const form of [p.answer, ...p.acceptedAnswers]) {
    const i = indexOf.get(form.trim().toLowerCase())
    if (i !== undefined) out.add(i)
  }
  return out
}

/** Cosine similarity of `vector` with every row of the (unit-length) word matrix. */
function similarities(matrix: Float32Array, vector: Float32Array): Float32Array {
  const n = matrix.length / DIM
  const out = new Float32Array(n)
  for (let r = 0; r < n; r++) {
    let s = 0
    const base = r * DIM
    for (let k = 0; k < DIM; k++) s += matrix[base + k]! * vector[k]!
    out[r] = s
  }
  return out
}

async function prepare(alpha: number) {
  const words = loadWords()
  const glosses = loadGlossIndex()
  const cache = new EmbeddingCache(CACHE_DIR)
  cache.load()
  await cache.fill(words, glosses)
  console.log('Composing word vectors...')
  const matrix = cache.matrix(words, alpha)
  const indexOf = new Map(words.map((w, i) => [w, i]))
  return { words, glosses, matrix, indexOf }
}

// ---------------------------------------------------------------------------

async function embed(): Promise<void> {
  const words = loadWords()
  const cache = new EmbeddingCache(CACHE_DIR)
  cache.load()
  const started = Date.now()
  await cache.fill(words, loadGlossIndex())
  console.log(`Cache holds ${cache.rows.size.toLocaleString()} words (${((Date.now() - started) / 1000).toFixed(0)}s this run).`)
}

interface ValidationFile {
  groups: Record<string, Temperature[]>
  answers: Record<string, Record<string, string[] | Record<string, Temperature>> & { examples?: Record<string, Temperature> }>
}

async function sample(alpha: number, answerAlpha: number): Promise<void> {
  const validation = JSON.parse(readFileSync(VALIDATION_FILE, 'utf8')) as ValidationFile
  const puzzles = loadPuzzles()
  const { words, glosses, matrix, indexOf } = await prepare(alpha)
  // Answers not in the games file are rated without clue context (their common senses).
  const targets = Object.keys(validation.answers).map(
    (a): PuzzleRecord => puzzles.find((p) => p.answer.toLowerCase() === a) ?? { id: a, answer: a, acceptedAnswers: [], clues: [] },
  )
  // The validation file uses the earlier six level names.
  const legacy: Record<string, Temperature> = { freezing: 'cold', cold: 'cold', cool: 'cool', warm: 'warm', hot: 'hot', burning: 'hot' }
  const levelOf = (name: string): Temperature => legacy[name] ?? 'cold'
  const answerVectors = await embedAnswers(targets, glosses, answerAlpha)

  const lines: string[] = [
    '# Relatedness validation report',
    '',
    `Generated by \`npm run relatedness -- sample\`. Model ${MODEL}, recipe ${RECIPE}, alpha ${alpha} (answers ${answerAlpha}), calibration v${CALIBRATION_VERSION}.`,
    '',
  ]
  const tally = new Map<string, { pass: number; total: number }>()
  const exampleTally = { exact: 0, withinOne: 0, total: 0 }
  const share = new Array<number>(TEMPERATURES.length).fill(0)
  const failures: string[] = []

  targets.forEach((p, t) => {
    const sims = similarities(matrix, answerVectors[t]!)
    const correct = correctIndexes(p, indexOf)
    const dist = describe(sims, correct)
    const scores = scoresFor(sims, dist)
    scores.forEach((score, i) => {
      if (!correct.has(i)) share[TEMPERATURES.indexOf(temperatureOf(score))]!++
    })
    const top = [...sims.keys()]
      .filter((i) => !correct.has(i))
      .sort((a, b) => sims[b]! - sims[a]!)
      .slice(0, 12)
      .map((i) => `${words[i]} (${temperatureOf(scores[i]!)} ${scores[i]!.toFixed(2)})`)

    lines.push(`## ${p.answer} (${p.clues.length > 0 ? `game ${p.id}` : 'no game: common senses'})`, '')
    lines.push(`Median similarity ${dist.median.toFixed(3)}, spread ${dist.spread.toFixed(3)}. Nearest words: ${top.join(', ')}.`, '')
    lines.push('| Group | Guess | Cosine | z | Excess | Rank | Score | Rating | OK |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |')

    const spec = validation.answers[p.answer.toLowerCase()]!
    const rows: [string, string, Temperature[] | null][] = []
    for (const [group, guesses] of Object.entries(spec)) {
      if (group === 'examples' || !Array.isArray(guesses)) continue
      for (const g of guesses) rows.push([group, g, validation.groups[group]?.map(levelOf) ?? null])
    }
    for (const a of p.acceptedAnswers) rows.push(['accepted', a, null])

    for (const [group, guess, allowed] of rows) {
      const i = indexOf.get(guess)
      if (correct.has(i ?? -1) || group === 'accepted') {
        const ok = correct.has(i ?? -1) || p.acceptedAnswers.includes(guess)
        lines.push(`| ${group} | ${guess} | | | | | 1 | correct | ${ok ? 'yes' : 'NO'} |`)
        continue
      }
      if (i === undefined) {
        lines.push(`| ${group} | ${guess} | | | | | | no score (not a single dictionary word) | n/a |`)
        continue
      }
      const scored = scoreFor(sims[i]!, dist)
      const ok = allowed ? allowed.includes(scored.temperature) : true
      const entry = tally.get(group) ?? { pass: 0, total: 0 }
      entry.total++
      if (ok) entry.pass++
      else failures.push(`${p.answer} / ${guess} (${group}): ${scored.temperature}`)
      tally.set(group, entry)
      lines.push(
        `| ${group} | ${guess} | ${scored.similarity.toFixed(3)} | ${scored.z.toFixed(1)} | ${scored.excess.toFixed(3)} | ${scored.rank} | ${scored.score.toFixed(2)} | ${scored.temperature} | ${ok ? 'yes' : 'NO'} |`,
      )
    }
    for (const [guess, expected] of Object.entries(spec.examples ?? {})) {
      const i = indexOf.get(guess)
      if (i === undefined) continue
      const got = TEMPERATURES.indexOf(scoreFor(sims[i]!, dist).temperature)
      const want = TEMPERATURES.indexOf(levelOf(expected))
      exampleTally.total++
      if (got === want) exampleTally.exact++
      if (Math.abs(got - want) <= 1) exampleTally.withinOne++
      lines.push(`| example | ${guess} | | | | | | expected ${expected}, got ${TEMPERATURES[got]} | ${got === want ? 'exact' : Math.abs(got - want) <= 1 ? 'off by one' : 'NO'} |`)
    }
    lines.push('')
  })

  const totalWords = share.reduce((a, b) => a + b, 0)
  const summary = [
    '## Summary',
    '',
    '| Group | Allowed | Pass |',
    '| --- | --- | --- |',
    ...[...tally].map(([g, { pass, total }]) => `| ${g} | ${[...new Set((validation.groups[g] ?? []).map(levelOf))].join(', ')} | ${pass}/${total} (${Math.round((100 * pass) / total)}%) |`),
    '',
    `Spec examples (mushroom): ${exampleTally.exact}/${exampleTally.total} exact, ${exampleTally.withinOne}/${exampleTally.total} within one level.`,
    '',
    'Share of all dictionary words per temperature (averaged over the sample answers):',
    '',
    TEMPERATURES.map((t, i) => `${t} ${((100 * share[i]!) / totalWords).toFixed(2)}%`).join(' · '),
    '',
    failures.length ? `Outside the allowed range:\n\n${failures.map((f) => `- ${f}`).join('\n')}` : 'Every rated guess is within its allowed range.',
    '',
  ]
  lines.splice(4, 0, ...summary)
  writeFileSync(REPORT_FILE, lines.join('\n'))
  console.log(summary.join('\n'))
  console.log(`Full report: ${REPORT_FILE}`)
}

/**
 * What a puzzle's temperatures are built from: answer, accepted forms, and clues. The games
 * file's `category` is display metadata and deliberately left out, so (re)categorizing puzzles
 * never invalidates or changes a rating file. Every file was built without a category.
 */
function scoringInput(p: PuzzleRecord): PuzzleRecord {
  return { id: p.id, answer: p.answer, acceptedAnswers: p.acceptedAnswers, clues: p.clues }
}

/**
 * Fingerprint of a puzzle's scoring input; a changed fingerprint means its file is rebuilt.
 * The trailing empty slot stands where the category used to be, so existing fingerprints stay valid.
 */
function puzzleKey(p: PuzzleRecord): string {
  const { answer, acceptedAnswers, clues } = scoringInput(p)
  return String(hashWordList([answer, ...acceptedAnswers, '|', ...clues, '|', '']))
}

function readManifest(): Manifest | null {
  return existsSync(MANIFEST_FILE) ? (JSON.parse(readFileSync(MANIFEST_FILE, 'utf8')) as Manifest) : null
}

async function build(ids: string[], force: boolean): Promise<void> {
  const puzzles = loadPuzzles()
  const words = loadWords()
  const settings: Omit<Manifest, 'puzzles'> = {
    model: MODEL,
    recipe: RECIPE,
    alpha: ALPHA,
    answerAlpha: ANSWER_ALPHA,
    calibrationVersion: CALIBRATION_VERSION,
    dictionaryHash: hashWordList(words),
    wordCount: words.length,
  }
  const previous = readManifest()
  const sameSettings = previous !== null && !force && (Object.keys(settings) as (keyof typeof settings)[]).every((k) => previous[k] === settings[k])
  const manifest: Manifest = { ...settings, puzzles: sameSettings ? previous.puzzles : {} }

  const wanted = ids.length > 0 ? puzzles.filter((p) => ids.includes(keyOf(p))) : puzzles
  if (ids.length > 0 && wanted.length !== ids.length) fail(`Unknown answer among: ${ids.join(', ')}`)
  const pending = wanted.filter(
    (p) => manifest.puzzles[keyOf(p)] !== puzzleKey(p) || !existsSync(join(OUT_DIR, `${keyOf(p)}.bin`)),
  )
  console.log(`${wanted.length - pending.length} of ${wanted.length} puzzles up to date; building ${pending.length}.`)
  if (pending.length === 0) return

  const started = Date.now()
  const { glosses, matrix, indexOf } = await prepare(ALPHA)
  mkdirSync(OUT_DIR, { recursive: true })
  const CHUNK = 50
  let done = 0
  for (let start = 0; start < pending.length; start += CHUNK) {
    const part = pending.slice(start, start + CHUNK)
    // Category is display metadata: it never shapes temperatures (see scoringInput).
    const vectors = await embedAnswers(part.map(scoringInput), glosses, ANSWER_ALPHA)
    part.forEach((p, k) => {
      const sims = similarities(matrix, vectors[k]!)
      const correct = correctIndexes(p, indexOf)
      const dist = describe(sims, correct)
      const scores = scoresFor(sims, dist)
      const ratings = new Uint8Array(scores.length)
      for (let i = 0; i < scores.length; i++) ratings[i] = scoreCode(scores[i]!)
      for (const i of correct) ratings[i] = SCORE_CORRECT
      writeFileSync(join(OUT_DIR, `${keyOf(p)}.bin`), gzipSync(encodeRatings(ratings, settings.dictionaryHash), { level: 9 }))
      manifest.puzzles[keyOf(p)] = puzzleKey(p)
    })
    done += part.length
    // Saved after every chunk, so an interrupted run resumes from here.
    writeFileSync(MANIFEST_FILE, JSON.stringify(manifest, null, 2) + '\n')
    const secs = (Date.now() - started) / 1000
    process.stdout.write(`\r  ${done}/${pending.length} puzzles, ${secs.toFixed(0)}s elapsed, ETA ${Math.round((secs / done) * (pending.length - done))}s   `)
  }
  process.stdout.write('\n')

  // Remove files for puzzles that no longer exist.
  const live = new Set(puzzles.map((p) => `${keyOf(p)}.bin`))
  for (const f of readdirSync(OUT_DIR)) if (f.endsWith('.bin') && !live.has(f)) rmSync(join(OUT_DIR, f))
  for (const id of Object.keys(manifest.puzzles)) if (!live.has(`${id}.bin`)) delete manifest.puzzles[id]
  writeFileSync(MANIFEST_FILE, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(0)}s.`)
  status()
}

/** Rating files are keyed by the normalized answer, never the numeric puzzle id. */
function keyOf(p: PuzzleRecord): string {
  return relatednessKey(p.answer)
}

function status(): void {
  const words = loadWords()
  const cache = new EmbeddingCache(CACHE_DIR)
  cache.load()
  const cached = words.filter((w) => cache.rows.has(w)).length
  const manifest = readManifest()
  const puzzles = loadPuzzles()
  const files = existsSync(OUT_DIR) ? readdirSync(OUT_DIR).filter((f) => f.endsWith('.bin')) : []
  const bytes = files.reduce((sum, f) => sum + statSync(join(OUT_DIR, f)).size, 0)
  const current = manifest?.dictionaryHash === hashWordList(words) && manifest.calibrationVersion === CALIBRATION_VERSION && manifest.alpha === ALPHA && manifest.answerAlpha === ANSWER_ALPHA && manifest.recipe === RECIPE
  const upToDate = current ? puzzles.filter((p) => manifest.puzzles[keyOf(p)] === puzzleKey(p) && files.includes(`${keyOf(p)}.bin`)).length : 0
  console.log(`Dictionary: ${words.length.toLocaleString()} words, ${cached.toLocaleString()} embedded.`)
  console.log(`Puzzles: ${upToDate} of ${puzzles.length} have current rating files.`)
  console.log(`Rating files: ${files.length}, ${(bytes / 1024 / 1024).toFixed(1)} MB total, ${files.length ? (bytes / files.length / 1024).toFixed(1) : 0} KB average.`)
  if (!current && manifest) console.log('Settings, dictionary, or calibration changed since the last build: run build to refresh.')
  console.log(`Calibration v${CALIBRATION_VERSION}: z ${CALIBRATION.z.map(([z, sc]) => `${z}->${sc}`).join(' ')}; excess ${CALIBRATION.excess.map(([e, sc]) => `${e}->${sc}`).join(' ')}.`)
}

/** Nearest dictionary words to an arbitrary text (debugging aid: `near <text>`). */
async function near(text: string): Promise<void> {
  const { words, matrix } = await prepare(ALPHA)
  const [v] = await embedTexts([text])
  const sims = similarities(matrix, normalize(v!))
  const top = [...sims.keys()].sort((a, b) => sims[b]! - sims[a]!).slice(0, 25)
  console.log(top.map((i) => `${words[i]} ${sims[i]!.toFixed(3)}`).join('\n'))
}

const [command, ...rest] = process.argv.slice(2)
const flags = new Map<string, string>(
  rest.filter((a) => a.startsWith('--')).map((a): [string, string] => {
    const [name = '', value = ''] = a.slice(2).split('=')
    return [name, value]
  }),
)
const args = rest.filter((a) => !a.startsWith('--'))

switch (command) {
  case 'embed':
    await embed()
    break
  case 'sample':
    await sample(
      flags.has('alpha') ? Number(flags.get('alpha')) : ALPHA,
      flags.has('answer-alpha') ? Number(flags.get('answer-alpha')) : ANSWER_ALPHA,
    )
    break
  case 'build':
    await build(args, flags.has('force'))
    break
  case 'status':
    status()
    break
  case 'near':
    await near(args.join(' '))
    break
  default:
    console.log('Usage: npm run relatedness -- <embed | sample [--alpha=N] [--answer-alpha=N] | build [ids...] [--force] | status | near <text>>')
    process.exit(command ? 1 : 0)
}
