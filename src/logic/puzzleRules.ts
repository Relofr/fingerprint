// Plain relative imports with .ts extensions (no "@/" alias), so the puzzle
// tooling in scripts/puzzles can run this file directly with Node.
import { isPuzzleCategory } from '../constants/categories.ts'
import { MAX_CLUE_LENGTH, MIN_GUESS_LETTERS, TOTAL_CLUES } from '../constants/game.ts'

/** Collapses internal whitespace and trims, preserving case for display. */
export function cleanGuess(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

/** Canonical form used for all comparisons: trimmed, single-spaced, lowercase. */
export function normalizeGuess(raw: string): string {
  return cleanGuess(raw).toLowerCase()
}

/** Display form of an answer: every space- or hyphen-separated word capitalized ("Ice Cream"). */
export function titleCase(raw: string): string {
  return normalizeGuess(raw).replace(/(^|[\s-])([a-z])/g, (_, separator: string, letter: string) => separator + letter.toUpperCase())
}

/** Short words kept lowercase in clue title case unless first or last. */
const MINOR_WORDS = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'of', 'at', 'by', 'to', 'in', 'on', 'as', 'from', 'with', 'into', 'onto', 'than'])

/**
 * Display form of a clue in title case: "May wear a crown" -> "May Wear a Crown",
 * "Pocket-sized" -> "Pocket-Sized". Only first letters change, so acronyms stay as written
 * ("Shows TV"); short words stay lowercase unless they are first or last.
 */
export function clueTitleCase(clue: string): string {
  const words = clue.trim().split(/\s+/)
  return words
    .map((word, i) => {
      const lower = word.toLowerCase()
      if (i > 0 && i < words.length - 1 && MINOR_WORDS.has(lower)) return lower
      return word.replace(/(^|-)([a-z])/g, (_, separator: string, letter: string) => separator + letter.toUpperCase())
    })
    .join(' ')
}

/** One English word of letters A-Z only (case-insensitive): no spaces, hyphens, digits, or punctuation. */
export function isSingleWord(raw: string): boolean {
  return /^[a-z]+$/.test(normalizeGuess(raw))
}

/**
 * Key of a puzzle's temperature file (public/relatedness/<key>.bin): the normalized answer,
 * independent of the puzzle's numeric id, clue wording, and order in the games file.
 */
export function relatednessKey(answer: string): string {
  return normalizeGuess(answer).replace(/\s+/g, '-')
}

/** Letters in a guess, ignoring spaces, hyphens, and punctuation. */
export function letterCount(raw: string): number {
  return (normalizeGuess(raw).match(/[a-z]/g) ?? []).length
}

/** A puzzle's content before it is accepted: clue count not yet guaranteed. */
export interface PuzzleContent {
  answer: string
  acceptedAnswers: readonly string[]
  clues: readonly string[]
  /** Optional, but when present it must be a known category id (see PUZZLE_CATEGORIES). */
  category?: unknown
}

/**
 * Returns human-readable problems with a puzzle's content; empty when valid.
 * Used to vet AI-generated puzzles before they reach players.
 */
export function validatePuzzle(puzzle: PuzzleContent): string[] {
  const problems: string[] = []
  const answer = normalizeGuess(puzzle.answer)

  if (answer === '') problems.push('missing answer')
  else if (!/^[a-z]+(?:[ -][a-z]+)*$/.test(answer)) problems.push('answer must be plain letters')
  else if (letterCount(answer) < MIN_GUESS_LETTERS) {
    problems.push(`answer must have at least ${MIN_GUESS_LETTERS} letters`)
  }
  if (puzzle.clues.length !== TOTAL_CLUES) problems.push(`expected ${TOTAL_CLUES} clues`)
  if (puzzle.acceptedAnswers.length === 0) problems.push('needs at least one accepted answer')
  if (puzzle.category !== undefined && !isPuzzleCategory(puzzle.category)) {
    problems.push(`unknown category "${String(puzzle.category)}"`)
  }

  for (const accepted of puzzle.acceptedAnswers) {
    if (accepted !== normalizeGuess(accepted)) {
      problems.push(`accepted answer "${accepted}" is not normalized`)
    }
  }

  puzzle.clues.forEach((clue, index) => {
    if (clue.trim() === '') problems.push(`clue ${index + 1} is empty`)
  })
  problems.push(...clueProblems(answer, puzzle.acceptedAnswers, puzzle.clues, (clue) => clue.length > MAX_CLUE_LENGTH, `longer than ${MAX_CLUE_LENGTH} characters`))
  return problems
}

/**
 * Checks shared by production and preview validation: length, duplicate clues, and answer
 * leakage. Leakage matches whole words only: a clue may not contain the answer or an accepted
 * form as a separate word ("Has a king" for king), but may contain it inside a longer word
 * ("Can rule a kingdom", "Uses a microphone"). Empty clues are skipped (production reports
 * them separately).
 */
function clueProblems(
  answer: string,
  acceptedAnswers: readonly string[],
  clues: readonly string[],
  tooLong: (clue: string) => boolean,
  lengthRule: string,
): string[] {
  const problems: string[] = []
  const forbidden = [answer, ...acceptedAnswers.map(normalizeGuess)]
  const seen = new Set<string>()
  clues.forEach((clue, index) => {
    if (clue.trim() === '') return
    if (tooLong(clue)) problems.push(`clue ${index + 1} is ${lengthRule}`)
    const key = normalizeGuess(clue)
    if (seen.has(key)) problems.push(`clue ${index + 1} duplicates another clue`)
    seen.add(key)
    const words = ` ${normalizeGuess(clue).replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ')} `
    for (const form of forbidden) {
      if (form !== '' && words.includes(` ${form} `)) {
        problems.push(`clue ${index + 1} contains the answer "${form}"`)
      }
    }
  })
  return problems
}

/**
 * Validation for preview exports only (never production): incomplete puzzles may leave clue
 * positions empty (""), but empties must come last. Answers and accepted answers must be
 * single words of letters A-Z, and populated clues must be under MAX_CLUE_LENGTH characters,
 * unique, and free of the answer. Production puzzles still go through validatePuzzle.
 */
export function validatePreviewPuzzle(puzzle: PuzzleContent): string[] {
  const problems: string[] = []
  const answer = normalizeGuess(puzzle.answer)
  if (!isSingleWord(answer)) problems.push('answer must be a single word of letters A-Z')
  else if (answer.length < MIN_GUESS_LETTERS) problems.push(`answer must have at least ${MIN_GUESS_LETTERS} letters`)
  if (puzzle.acceptedAnswers.length === 0) problems.push('needs at least one accepted answer')
  for (const accepted of puzzle.acceptedAnswers) {
    if (accepted !== normalizeGuess(accepted) || !isSingleWord(accepted)) problems.push(`accepted answer "${accepted}" is not a normalized single word`)
  }
  if (puzzle.clues.length !== TOTAL_CLUES || puzzle.clues.some((clue) => typeof clue !== 'string')) problems.push(`expected exactly ${TOTAL_CLUES} strings`)
  const firstEmpty = puzzle.clues.findIndex((clue) => clue === '')
  if (firstEmpty >= 0 && puzzle.clues.slice(firstEmpty).some((clue) => clue !== '')) problems.push('empty clues must come last')
  if (puzzle.clues.some((clue) => clue !== '' && clue.trim() === '')) problems.push('blank clues must be empty strings')
  problems.push(...clueProblems(answer, puzzle.acceptedAnswers, puzzle.clues, (clue) => clue.length >= MAX_CLUE_LENGTH, `not under ${MAX_CLUE_LENGTH} characters`))
  return problems
}
