# Fingerprint

## Product Vision

Fingerprint is a small, daily word guessing game. The player is shown progressively
revealing clues and has six attempts to identify one secret word. The experience
must feel quick, readable, accessible, and easy to share.

Primary objectives:

- Understand the game in less than 10 seconds.
- Complete a puzzle in 1-3 minutes.
- Focus on gameplay polish before backend services or automated puzzle generation.
- Keep no-account progress in LocalStorage.

## Phase 1 Scope

Build a polished, functional prototype with:

- A curated local set of 20-30 puzzles.
- One visible clue when play begins.
- One additional clue after each incorrect guess.
- Six guesses maximum.
- Correct and incorrect guess feedback.
- Duplicate, empty, and non-word guesses that do not consume attempts.
- Case-insensitive answer matching.
- Alternative accepted answers.
- A complete reveal on win or loss.
- One daily puzzle, the same for everyone on a given local date. Puzzles are
  played in a seeded shuffled order (reshuffled each full cycle) starting from
  `DAILY_EPOCH`; the public number is the day count, never the puzzle id.
  The next puzzle loads at local midnight. For testing, `ALLOW_SKIP_TO_NEXT_PUZZLE`
  shows a "Next puzzle" button after finishing; turn it off before launch.
- Responsive clue cards, keyboard submission, and light/dark styling.
- A basic, spoiler-free result copy action.

Defer streak/long-term statistics, authentication,
Firebase, automated puzzle generation, ads, timers, currencies,
leaderboards, and other future integrations unless the implementation phase
is explicitly expanded.

## Core Rules

- A puzzle has exactly one primary answer and a tuple of exactly six clues.
- `Puzzle.acceptedAnswers` includes normalized accepted forms, not necessarily
  the primary answer.
- Play starts with one revealed clue.
- An incorrect, nonempty, nonduplicate guess consumes one attempt and reveals
  one clue.
- Duplicate guesses and empty submissions are ignored and do not alter attempts
  or revealed clues.
- Guesses need at least 3 letters (spaces and hyphens not counted); shorter
  guesses are rejected without consuming an attempt.
- Guesses must be real words. Each word is checked against the bundled word list
  first, then the Datamuse API (exact match with a definition required). Non-words
  are rejected without consuming an attempt. Puzzle answers and accepted forms
  are always valid. If Datamuse is unreachable, the word is allowed.
- Guess matching is trimmed and case-insensitive.
- A guess is a win when it matches the primary answer or an accepted answer.
- A win immediately ends play and reveals all remaining clues.
- Loss occurs after the sixth incorrect guess and reveals all clues.
- Scoring is the number of tries taken (lower is better):

  | Successful guess | Score |
  | --- | --- |
  | 1st | 1/6 |
  | 2nd | 2/6 |
  | 3rd | 3/6 |
  | 4th | 4/6 |
  | 5th | 5/6 |
  | 6th | 6/6 |
  | Unsolved | X/6 |

- Scoring values and attempt limits come from centralized constants.

## Proposed Architecture

```text
src/
  components/
  composables/
  constants/
  data/
  logic/
  storage/
  types/
  views/
  router/
  App.vue
  main.ts
```

Responsibilities:

- `types/`: Puzzle, game state, status, statistics, and result types.
- `constants/`: attempt limits, initial clue count, storage keys, and scoring.
- `data/puzzles.ts`: manually curated puzzles and accepted answers.
- `logic/game.ts`: pure guess validation, reveal calculation, win/loss checks,
  score calculation, and normalized guess matching.
- `storage/`: LocalStorage reads/writes and serialized state versioning.
- `composables/`: UI-facing state orchestration for the active puzzle.
- `components/`: reusable clue cards, guess input/history, status, and share UI.
- `views/`: main game screen and any future route-level views.

Keep game rules independent of Vue components. The UI may render state, but it
must not calculate authoritative rule outcomes.

## State Model

Use a strongly typed state close to:

```ts
interface GameState {
  puzzleId: string
  guesses: string[]
  revealedClues: number
  status: 'playing' | 'won' | 'lost'
}
```

Daily state is saved per local date. Persistence should be
added through the same storage module rather than embedded in components.

## Puzzle Data

Use familiar everyday answers and six clues ordered from least to most
revealing. Clue 1 (the only one visible at start) should plausibly fit many
answers. Clues 2-3 narrow the category, clue 4 is a specific property, and
clues 5-6 are near-giveaways. Never put a strong association (a famous
character, a defining feature) before a weaker one. Keep clues to about 18
characters so each fits on one line.

Avoid clue words that are spelling derivatives or direct variants of the answer
when that would eliminate the challenge.

## UI and Accessibility

- Mobile-first layout.
- Six clue cards: a single column on mobile, a two-column, three-row grid on
  wider screens.
- Locked cards communicate state by text and icon, not color alone.
- Enter submits a guess.
- Input remains usable by keyboard and has a descriptive label.
- Maintain visible focus indicators.
- Provide sufficient text contrast in both themes.
- Theme follows the system setting until the player picks one with the
  sun/moon toggle; the choice is saved in LocalStorage.
- Use restrained motion and keep clue reveal animations optional with reduced
  motion support.
- Avoid modals unless a clear accessibility benefit outweighs their disruption.

## Technical Guidelines

- Vue 3 with TypeScript, Composition API, and `<script setup>`.
- Strict TypeScript; do not use `any`.
- Use Vue Router only if route separation becomes necessary.
- Tailwind CSS is planned, but its package/config is not yet in this template.
- Vitest is planned for pure game logic tests.
- Use the Vue and TypeScript ecosystem already selected by the project.
- Add dependencies only when implementation requires them.
- Keep components readable and separate presentational concerns from game logic.
- Prefer pure functions and immutable updates for state transitions.
- Run targeted tests and type checks after significant changes.

## Phase 1 Implementation Plan

1. Establish the dependency and build foundation.
   - Confirm Tailwind CSS and Vitest setup compatible with Vite.
   - Replace template metadata and remove the starter screen.

2. Define types and centralized constants.
   - Add puzzle, game state, status, and result types.
   - Centralize attempt count, initial revealed clue count, score mapping,
     storage key conventions, and normalized comparison behavior.

3. Add puzzle data.
   - Create 20-30 manually curated puzzles.
   - Validate that every puzzle has six clues and at least one accepted answer.

4. Implement pure game logic.
   - Normalize and validate guesses.
   - Reject empty and duplicate submissions.
   - Return an updated state for incorrect guesses and correct guesses.
   - Implement loss and score rules.

5. Build the main gameplay screen.
   - Render the active puzzle and clue cards.
   - Support guess submission and keyboard focus.
   - Show remaining attempts, guess history, feedback, and completion state.
   - Load the next daily puzzle at local midnight (testing: Next puzzle button).

6. Add initial persistence.
   - Persist active in-progress and completed daily state if required for
     prototype refresh recovery.
   - Isolate storage behind a typed module.

7. Add focused logic tests.
   - Initial clue count.
   - Empty and duplicate guesses.
   - Case-insensitive/accepted-answer matching.
   - Clue reveal and loss behavior.
   - Score mapping.

8. Polish and verify.
   - Check mobile and desktop layouts.
   - Verify keyboard and reduced-motion behavior.
   - Run type checks, tests, and the production build.

## Requirements to Confirm

The following details are not fully specified and may materially affect the
prototype:

1. Resolved: daily mode replaced practice mode (one shuffled puzzle per day).
2. For a win before all six guesses, all remaining clue cards should become
   visible immediately, including the initially hidden clues.
3. Resolved: today's game (in progress or completed) is persisted per date.
4. The share sheet format is a Phase 2 feature; Phase 1 should only include a
   simple copy-result action once that is unambiguous.
5. The project template currently lacks Tailwind CSS and Vitest, even though
   they are listed in the target stack.

Do not begin implementation until the product owner approves this plan and the
open requirements are resolved.
