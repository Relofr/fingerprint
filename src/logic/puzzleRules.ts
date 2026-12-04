// Plain relative imports with .ts extensions (no "@/" alias), so the puzzle
// tooling in scripts/puzzles can run this file directly with Node.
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

/** Letters in a guess, ignoring spaces, hyphens, and punctuation. */
export function letterCount(raw: string): number {
  return (normalizeGuess(raw).match(/[a-z]/g) ?? []).length
}

/** A puzzle's content before it is accepted: clue count not yet guaranteed. */
export interface PuzzleContent {
  answer: string
  acceptedAnswers: readonly string[]
  clues: readonly string[]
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

  for (const accepted of puzzle.acceptedAnswers) {
    if (accepted !== normalizeGuess(accepted)) {
      problems.push(`accepted answer "${accepted}" is not normalized`)
    }
  }

  const forbidden = [answer, ...puzzle.acceptedAnswers.map(normalizeGuess)]
  puzzle.clues.forEach((clue, index) => {
    if (clue.trim() === '') problems.push(`clue ${index + 1} is empty`)
    if (clue.length > MAX_CLUE_LENGTH) {
      problems.push(`clue ${index + 1} is longer than ${MAX_CLUE_LENGTH} characters`)
    }
    const words = ` ${normalizeGuess(clue).replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ')} `
    for (const form of forbidden) {
      if (form !== '' && words.includes(` ${form} `)) {
        problems.push(`clue ${index + 1} contains the answer "${form}"`)
      }
    }
    // Catch derived forms too ("candlelit" for candle). Skipped for 3-letter answers,
    // where the root shows up inside unrelated words ("ant" in "giant").
    if (/^[a-z]+$/.test(answer) && answer.length >= 4) {
      const root = answer.length > 4 ? answer.replace(/(es|s)$/, '') : answer
      if (words.split(' ').some((word) => word.includes(root))) {
        problems.push(`clue ${index + 1} contains a form of the answer`)
      }
    }
  })

  return problems
}
