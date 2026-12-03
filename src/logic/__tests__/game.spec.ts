import { describe, expect, it } from 'vitest'
import { INITIAL_REVEALED_CLUES, MAX_CLUE_LENGTH, MAX_GUESSES, MIN_GUESS_LETTERS, TOTAL_CLUES } from '@/constants/game'
import {
  buildShareText,
  calculateScore,
  createInitialState,
  formatScore,
  isCorrectGuess,
  isTooShort,
  letterCount,
  needsWordCheck,
  normalizeGuess,
  remainingGuesses,
  submitGuess,
  validatePuzzle,
} from '@/logic/game'
import type { GameState, GuessRating, Puzzle } from '@/types/game'

const puzzle: Puzzle = {
  id: 'test',
  answer: 'Bicycle',
  acceptedAnswers: ['bike', 'push bike'],
  clues: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
}

function play(guesses: string[], state: GameState = createInitialState(puzzle.id)): GameState {
  return guesses.reduce((current, guess) => submitGuess(current, puzzle, guess).state, state)
}

describe('createInitialState', () => {
  it('starts playing with the initial clues revealed and no guesses', () => {
    const state = createInitialState('abc')
    expect(state).toEqual({ puzzleId: 'abc', guesses: [], ratings: [], revealedClues: 1, status: 'playing' })
    expect(INITIAL_REVEALED_CLUES).toBe(1)
    expect(remainingGuesses(state)).toBe(MAX_GUESSES)
  })
})

describe('normalizeGuess / isCorrectGuess', () => {
  it('trims, collapses whitespace, and lowercases', () => {
    expect(normalizeGuess('  Push   BIKE ')).toBe('push bike')
  })

  it('matches the primary answer case-insensitively', () => {
    expect(isCorrectGuess(puzzle, 'bicycle')).toBe(true)
    expect(isCorrectGuess(puzzle, '  BICYCLE  ')).toBe(true)
  })

  it('matches accepted alternative answers', () => {
    expect(isCorrectGuess(puzzle, 'Bike')).toBe(true)
    expect(isCorrectGuess(puzzle, 'push  bike')).toBe(true)
  })

  it('rejects wrong and empty guesses', () => {
    expect(isCorrectGuess(puzzle, 'tricycle')).toBe(false)
    expect(isCorrectGuess(puzzle, '   ')).toBe(false)
  })
})

describe('submitGuess', () => {
  it('ignores empty submissions without consuming an attempt', () => {
    const state = createInitialState(puzzle.id)
    const result = submitGuess(state, puzzle, '   ')
    expect(result.outcome).toBe('empty')
    expect(result.state).toBe(state)
  })

  it('ignores duplicate guesses regardless of case or spacing', () => {
    const state = play(['car'])
    const result = submitGuess(state, puzzle, '  CAR ')
    expect(result.outcome).toBe('duplicate')
    expect(result.state).toBe(state)
    expect(result.state.guesses).toHaveLength(1)
    expect(result.state.revealedClues).toBe(INITIAL_REVEALED_CLUES + 1)
  })

  it('reveals one clue per incorrect guess without mutating input', () => {
    const state = createInitialState(puzzle.id)
    const result = submitGuess(state, puzzle, ' Car ')
    expect(result.outcome).toBe('incorrect')
    expect(result.state.revealedClues).toBe(2)
    expect(result.state.guesses).toEqual(['Car'])
    expect(state.guesses).toEqual([])
    expect(state.revealedClues).toBe(1)
  })

  it('wins immediately and reveals all clues', () => {
    const result = submitGuess(play(['car']), puzzle, 'BIKE')
    expect(result.outcome).toBe('won')
    expect(result.state.status).toBe('won')
    expect(result.state.revealedClues).toBe(TOTAL_CLUES)
  })

  it('loses after the sixth incorrect guess and reveals all clues', () => {
    const five = play(['ant', 'bee', 'cat', 'dog', 'elk'])
    expect(five.status).toBe('playing')
    expect(five.revealedClues).toBe(TOTAL_CLUES)

    const result = submitGuess(five, puzzle, 'fox')
    expect(result.outcome).toBe('lost')
    expect(result.state.status).toBe('lost')
    expect(result.state.guesses).toHaveLength(MAX_GUESSES)
    expect(result.state.revealedClues).toBe(TOTAL_CLUES)
  })

  it('can still win on the sixth guess', () => {
    const state = play(['ant', 'bee', 'cat', 'dog', 'elk', 'bicycle'])
    expect(state.status).toBe('won')
    expect(calculateScore(state)).toBe(6)
  })

  it('rejects guesses under the minimum letter count without consuming an attempt', () => {
    const state = createInitialState(puzzle.id)
    for (const short of ['b', ' A ', 'ox', 'a-b', 'i i']) {
      const result = submitGuess(state, puzzle, short)
      expect(result.outcome).toBe('tooShort')
      expect(result.state).toBe(state)
    }
    expect(MIN_GUESS_LETTERS).toBe(3)
    expect(submitGuess(state, puzzle, 'car').outcome).toBe('incorrect')
  })

  it('counts only letters toward the minimum', () => {
    expect(letterCount(' Push-Bike ')).toBe(8)
    expect(isTooShort('a b')).toBe(true)
    expect(isTooShort('a b c')).toBe(false)
    expect(needsWordCheck(createInitialState(puzzle.id), puzzle, 'ox')).toBe(false)
  })

  it('rejects unrecognized words without consuming an attempt', () => {
    const realWords = (guess: string) => ['car', 'boat'].includes(guess.toLowerCase())
    const state = play(['car'])
    const result = submitGuess(state, puzzle, 'qwzx', realWords)
    expect(result.outcome).toBe('invalid')
    expect(result.state).toBe(state)
    expect(submitGuess(state, puzzle, 'boat', realWords).outcome).toBe('incorrect')
  })

  it('always accepts the correct answer even if the validator rejects it', () => {
    const result = submitGuess(createInitialState(puzzle.id), puzzle, 'push bike', () => false)
    expect(result.outcome).toBe('won')
  })

  it('reports duplicates before checking the word list', () => {
    const state = play(['car'])
    expect(submitGuess(state, puzzle, 'CAR', () => false).outcome).toBe('duplicate')
  })

  it('ignores guesses after the game has ended', () => {
    const won = play(['bike'])
    const result = submitGuess(won, puzzle, 'car')
    expect(result.outcome).toBe('finished')
    expect(result.state).toBe(won)
  })
})

describe('needsWordCheck', () => {
  it('is true only for new, nonempty, wrong guesses during play', () => {
    const state = play(['car'])
    expect(needsWordCheck(state, puzzle, 'boat')).toBe(true)
    expect(needsWordCheck(state, puzzle, '   ')).toBe(false)
    expect(needsWordCheck(state, puzzle, 'CAR')).toBe(false)
    expect(needsWordCheck(state, puzzle, 'bike')).toBe(false)
    expect(needsWordCheck(play(['bike']), puzzle, 'boat')).toBe(false)
  })
})

describe('scoring', () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 5],
    [6, 6],
  ])('a win on guess %i scores %i/6', (attempt, expected) => {
    const misses = ['ant', 'bee', 'cat', 'dog', 'elk'].slice(0, attempt - 1)
    const state = play([...misses, 'bicycle'])
    expect(calculateScore(state)).toBe(expected)
    expect(formatScore(calculateScore(state))).toBe(`${expected}/6`)
  })

  it('an unsolved puzzle scores X/6', () => {
    const lost = play(['ant', 'bee', 'cat', 'dog', 'elk', 'fox'])
    expect(calculateScore(lost)).toBeNull()
    expect(formatScore(calculateScore(lost))).toBe('X/6')
  })

  it('in-progress games have no score', () => {
    expect(calculateScore(play(['ant']))).toBeNull()
  })
})

describe('buildShareText', () => {
  it('is spoiler-free and shows the attempt pattern', () => {
    const text = buildShareText(play(['car', 'bike']))
    expect(text).toBe('Fingerprint 2/6\n⬛🟩⬜⬜⬜⬜')
    expect(text).not.toContain(puzzle.id)
    expect(text.toLowerCase()).not.toContain('bike')
    expect(text.toLowerCase()).not.toContain('car')
  })

  it('shows X/6 for a loss', () => {
    expect(buildShareText(play(['ant', 'bee', 'cat', 'dog', 'elk', 'fox']))).toBe(
      'Fingerprint X/6\n⬛⬛⬛⬛⬛⬛',
    )
  })

  it('colours each guess by its displayed temperature', () => {
    const ratings: Record<string, GuessRating> = { ant: 'freezing', bee: 'cool', cat: 'warm', dog: 'burning' }
    let state = createInitialState(puzzle.id)
    for (const guess of ['ant', 'bee', 'cat', 'dog', 'elk', 'bike']) {
      state = submitGuess(state, puzzle, guess, undefined, (g) => ratings[g] ?? null).state
    }
    expect(buildShareText(state)).toBe('Fingerprint 6/6\n🟦🟪🟨🟧⬛🟩')
  })
})

describe('validatePuzzle', () => {
  const good = {
    answer: 'Anchor',
    acceptedAnswers: ['anchors'],
    clues: ['Heavy', 'Keeps you grounded', 'Reads the news', 'On a chain', 'Sailor tattoo', 'Dropped at sea'],
  }

  it('accepts a well-formed puzzle', () => {
    expect(validatePuzzle(good)).toEqual([])
  })

  it(`requires exactly six non-empty clues of at most ${MAX_CLUE_LENGTH} characters`, () => {
    expect(validatePuzzle({ ...good, clues: good.clues.slice(0, 5) })).toContain('expected 6 clues')
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), ''] })).toContain('clue 6 is empty')
    const tooLong = 'x'.repeat(MAX_CLUE_LENGTH + 1)
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), tooLong] })).toContain(
      `clue 6 is longer than ${MAX_CLUE_LENGTH} characters`,
    )
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'y'.repeat(MAX_CLUE_LENGTH)] })).toEqual([])
  })

  it('rejects clues containing the answer, an accepted form, or a derived form', () => {
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'Drop the anchor'] })).toContain(
      'clue 6 contains the answer "anchor"',
    )
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'Two anchors'] })).toContain(
      'clue 6 contains the answer "anchors"',
    )
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'Anchorage nearby'] })).toContain(
      'clue 6 contains a form of the answer',
    )
  })

  it('skips the derived-form check for 3-letter answers', () => {
    const key = { answer: 'Ant', acceptedAnswers: ['ants'], clues: ['Tiny', 'Giant colony', 'Six legs', 'Picnic pest', 'Very strong', 'Has a queen'] }
    expect(validatePuzzle(key)).toEqual([])
  })

  it('requires a guessable answer: plain letters, at least 3 of them', () => {
    expect(validatePuzzle({ ...good, answer: 'ox' })).toContain('answer must have at least 3 letters')
    expect(validatePuzzle({ ...good, answer: 'r2d2' })).toContain('answer must be plain letters')
    expect(validatePuzzle({ ...good, answer: '' })).toContain('missing answer')
  })
})
