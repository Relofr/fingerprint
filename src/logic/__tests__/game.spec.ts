import { describe, expect, it } from 'vitest'
import { INITIAL_REVEALED_CLUES, MAX_CLUE_LENGTH, MAX_GUESSES, MIN_GUESS_LETTERS, TOTAL_CLUES } from '@/constants/game'
import {
  buildShareText,
  calculateScore,
  createInitialState,
  formatScore,
  isCorrectGuess,
  isSingleWord,
  isTooShort,
  letterCount,
  needsWordCheck,
  rankGuesses,
  normalizeGuess,
  titleCase,
  remainingGuesses,
  restoreGame,
  submitGuess,
  validatePreviewPuzzle,
  validatePuzzle,
} from '@/logic/game'
import { clueTitleCase } from '@/logic/puzzleRules'
import type { GameState, Puzzle } from '@/types/game'

const puzzle: Puzzle = {
  id: 7,
  answer: 'Bicycle',
  acceptedAnswers: ['bike', 'push bike'],
  clues: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'],
}

function play(guesses: string[], state: GameState = createInitialState(puzzle.id)): GameState {
  return guesses.reduce((current, guess) => submitGuess(current, puzzle, guess).state, state)
}

describe('createInitialState', () => {
  it('starts playing with the initial clues revealed and no guesses', () => {
    const state = createInitialState(3)
    expect(state).toEqual({ puzzleId: 3, guesses: [], ratings: [], revealedClues: 1, status: 'playing' })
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
    for (const short of ['b', ' A ', 'ox']) {
      const result = submitGuess(state, puzzle, short)
      expect(result.outcome).toBe('tooShort')
      expect(result.state).toBe(state)
    }
    expect(MIN_GUESS_LETTERS).toBe(3)
    expect(submitGuess(state, puzzle, 'car').outcome).toBe('incorrect')
  })

  it('rejects anything but a single word of letters A-Z without consuming an attempt or rating it', () => {
    const state = play(['car'])
    let rated = 0
    const rate = () => {
      rated++
      return 'hot' as const
    }
    for (const bad of ['push bike', 'ice-cream', 'r2d2', 'cat!', 'a-b', 'i i', 'café']) {
      const result = submitGuess(state, puzzle, bad, () => true, rate)
      expect(result.outcome, bad).toBe('notSingleWord')
      expect(result.state).toBe(state)
      expect(needsWordCheck(state, puzzle, bad)).toBe(false)
    }
    expect(rated).toBe(0)
    expect(isSingleWord(' Bike ')).toBe(true)
    expect(submitGuess(state, puzzle, 'BOAT', () => true, rate).outcome).toBe('incorrect')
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
    const result = submitGuess(createInitialState(puzzle.id), puzzle, 'Bike', () => false)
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
    expect(text).toBe('Pinpoint 2/6\n⬛🟩⬜⬜⬜⬜')
    expect(text.toLowerCase()).not.toContain('bike')
    expect(text.toLowerCase()).not.toContain('car')
  })

  it('names the mode: the daily number for Daily, the actual puzzle id for Endless', () => {
    expect(buildShareText(play(['car', 'bike']), { mode: 'daily', number: 12 })).toBe('Pinpoint Daily #12 2/6\n⬛🟩⬜⬜⬜⬜')
    expect(buildShareText(play(['car', 'bike']), { mode: 'endless', number: puzzle.id })).toBe(
      'Pinpoint Endless #7 2/6\n⬛🟩⬜⬜⬜⬜',
    )
  })

  it('shows X/6 for a loss', () => {
    expect(buildShareText(play(['ant', 'bee', 'cat', 'dog', 'elk', 'fox']))).toBe(
      'Pinpoint X/6\n⬛⬛⬛⬛⬛⬛',
    )
  })
})

describe('restoreGame', () => {
  const saved = (state: GameState) => ({ puzzleId: state.puzzleId, guesses: state.guesses, ratings: state.ratings, status: state.status })

  it('rebuilds clues, attempts, and status from the guesses, keeping saved temperatures', () => {
    const state = submitGuess(play(['ant']), puzzle, 'bee', () => true, () => 'warm').state
    const restored = restoreGame(saved(state), puzzle)
    expect(restored).toEqual(state)
    expect(restored?.revealedClues).toBe(3)
    expect(restored?.ratings).toEqual([null, 'warm'])
  })

  it('restores won and lost games as finished', () => {
    expect(restoreGame(saved(play(['car', 'bike'])), puzzle)?.status).toBe('won')
    const lost = play(['ant', 'bee', 'cat', 'dog', 'elk', 'fox'])
    expect(restoreGame(saved(lost), puzzle)).toEqual(lost)
  })

  it('rejects progress that does not fit the puzzle', () => {
    const state = play(['ant', 'bee'])
    expect(restoreGame({ ...saved(state), puzzleId: 8 }, puzzle)).toBeNull()
    expect(restoreGame({ ...saved(state), status: 'won' }, puzzle)).toBeNull()
    expect(restoreGame({ ...saved(state), guesses: ['ant', 'ant'] }, puzzle)).toBeNull()
    expect(restoreGame({ ...saved(state), guesses: ['a'] }, puzzle)).toBeNull()
    expect(restoreGame({ ...saved(play(['car', 'bike'])), guesses: ['car', 'bike', 'cat'] }, puzzle)).toBeNull()
  })

  it('never lets a saved rating mark a wrong guess correct', () => {
    const state = play(['ant'])
    expect(restoreGame({ ...saved(state), ratings: ['correct'] }, puzzle)?.ratings).toEqual([null])
  })
})

describe('titleCase', () => {
  it('capitalizes every word of an answer', () => {
    expect(titleCase('duck')).toBe('Duck')
    expect(titleCase('  ICE   cream ')).toBe('Ice Cream')
    expect(titleCase('jack-o-lantern')).toBe('Jack-O-Lantern')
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

  it('rejects clues containing the answer or an accepted form as a whole word', () => {
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'Drop the anchor'] })).toContain(
      'clue 6 contains the answer "anchor"',
    )
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'Two anchors'] })).toContain(
      'clue 6 contains the answer "anchors"',
    )
  })

  it('allows the answer inside a longer word', () => {
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'Anchorage nearby'] })).toEqual([])
    const king = { answer: 'King', acceptedAnswers: ['king', 'kings'], clues: ['Royal title', 'May wear a crown', 'Part of a dynasty', 'May live in a palace', 'Male monarch', 'Can rule a kingdom'] }
    expect(validatePuzzle(king)).toEqual([])
  })

  it('requires six unique clues in production', () => {
    expect(validatePuzzle({ ...good, clues: [...good.clues.slice(0, 5), 'heavy'] })).toContain('clue 6 duplicates another clue')
  })

  it('shows clues in title case without touching acronyms', () => {
    expect(clueTitleCase('May wear a crown')).toBe('May Wear a Crown')
    expect(clueTitleCase('Pocket-sized')).toBe('Pocket-Sized')
    expect(clueTitleCase("Can't fly")).toBe("Can't Fly")
    expect(clueTitleCase('Shows TV')).toBe('Shows TV')
    expect(clueTitleCase('A place to live in')).toBe('A Place to Live In')
  })

  it('does not flag short answers inside unrelated words', () => {
    const key = { answer: 'Ant', acceptedAnswers: ['ants'], clues: ['Tiny', 'Giant colony', 'Six legs', 'Picnic pest', 'Very strong', 'Has a queen'] }
    expect(validatePuzzle(key)).toEqual([])
  })

  it('requires a guessable answer: plain letters, at least 3 of them', () => {
    expect(validatePuzzle({ ...good, answer: 'ox' })).toContain('answer must have at least 3 letters')
    expect(validatePuzzle({ ...good, answer: 'r2d2' })).toContain('answer must be plain letters')
    expect(validatePuzzle({ ...good, answer: '' })).toContain('missing answer')
  })
})

describe('validatePreviewPuzzle (preview exports only)', () => {
  const good = {
    answer: 'Mushroom',
    acceptedAnswers: ['mushroom', 'mushrooms'],
    clues: ['Has a stem', 'Has a cap', '', '', '', ''],
  }

  it('allows trailing empty clues, which production rejects', () => {
    expect(validatePreviewPuzzle(good)).toEqual([])
    expect(validatePreviewPuzzle({ ...good, clues: ['', '', '', '', '', ''] })).toEqual([])
    expect(validatePuzzle(good)).toContain('clue 3 is empty')
  })

  it('requires exactly six strings with empties last', () => {
    expect(validatePreviewPuzzle({ ...good, clues: ['Has a stem', ''] })).toContain('expected exactly 6 strings')
    expect(validatePreviewPuzzle({ ...good, clues: ['Has a stem', '', 'Has a cap', '', '', ''] })).toContain('empty clues must come last')
    expect(validatePreviewPuzzle({ ...good, clues: ['Has a stem', ' ', '', '', '', ''] })).toContain('blank clues must be empty strings')
  })

  it('rejects multi-word answers and accepted answers', () => {
    expect(validatePreviewPuzzle({ ...good, answer: 'Ice Cream' })).toContain('answer must be a single word of letters A-Z')
    expect(validatePreviewPuzzle({ ...good, acceptedAnswers: ['mushroom', 'button-mushroom'] })[0]).toMatch(/not a normalized single word/)
  })

  it('checks populated clues: under the length limit, unique, and free of the answer', () => {
    const clue = (c: string) => ({ ...good, clues: ['Has a stem', c, '', '', '', ''] })
    expect(validatePreviewPuzzle(clue('x'.repeat(MAX_CLUE_LENGTH)))).toContain(`clue 2 is not under ${MAX_CLUE_LENGTH} characters`)
    expect(validatePreviewPuzzle(clue('has a STEM'))).toContain('clue 2 duplicates another clue')
    expect(validatePreviewPuzzle(clue('Wild mushrooms'))).toContain('clue 2 contains the answer "mushrooms"')
  })
})

describe('rankGuesses', () => {
  it('orders guesses hottest first, newest first within a temperature, unrated last', () => {
    const ranked = rankGuesses({
      guesses: ['desert', 'garden', 'forest', 'farm', 'rock', 'field'],
      ratings: ['cold', 'hot', 'cool', 'warm', null, 'warm'],
      status: 'playing',
    })
    expect(ranked.map((r) => r.guess)).toEqual(['garden', 'field', 'farm', 'forest', 'desert', 'rock'])
    expect(ranked[1]?.index).toBe(5)
  })

  it('puts the winning guess on top', () => {
    const ranked = rankGuesses({ guesses: ['farm', 'garden', 'barn'], ratings: ['warm', 'hot', 'correct'], status: 'won' })
    expect(ranked.map((r) => [r.guess, r.winning])).toEqual([['barn', true], ['garden', false], ['farm', false]])
  })
})
