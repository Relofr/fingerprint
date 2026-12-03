# Fingerprint

A small word guessing game. One clue is visible at the start, each wrong guess unlocks
another, and you have six tries to name the secret word.

Puzzles are loaded from `src/data/games.json`. Each page load (and each "Next puzzle") picks
one at random, skipping recently played answers. Guesses are checked against a bundled
dictionary of ~140,000 words. The game makes no network calls to dictionaries or AI services.

## Scripts

```sh
npm install
npm run dev         # dev server
npm test            # Vitest: game logic, puzzle loading, dictionary, storage
npm run type-check  # vue-tsc
npm run build       # type-check + production build (static files, deploy anywhere)
npm run fetch:associations    # fetch Datamuse associations for scripts/words.json
npm run enrich:associations   # score associations as clue candidates
```

> **Windows note:** run tests from a path with an uppercase drive letter (`C:\...`).
> Vitest fails with `Cannot read properties of undefined (reading 'config')` when the
> working directory is `c:\...` (lowercase), because the runner module gets loaded twice.

## Games file

`src/data/games.json` is an array of puzzles:

```json
[{ "id": "anchor", "answer": "Anchor", "acceptedAnswers": ["anchors"], "clues": ["...", "...", "...", "...", "...", "..."] }]
```

Each record needs six clues; records that break the rules in `src/logic/puzzleRules.ts` are skipped.

## Layout

- `src/logic/game.ts`: pure rules (guessing, reveals, scoring, share text)
- `src/logic/puzzleRules.ts`: text normalization and puzzle validation
- `src/data/games.json`, `src/data/puzzleDatabase.ts`: the games file and its loader/picker
- `src/data/dictionary/`: the bundled guess dictionary
- `src/storage/`: LocalStorage access (theme, recent answers, instructions seen)
- `src/composables/useGame.ts`: UI-facing state orchestration (loading, guessing, next puzzle)
- `src/components/`, `src/views/`: presentation only
- `scripts/`: word list and Datamuse association tooling for generating games
