# Pinpoint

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
```

## Clue pipeline

Three explicitly run steps turn `scripts/words.json` (answers) and
`scripts/word-definitions.json` (their intended meanings) into preview games:

```sh
npm run fetch:associations     # network: Datamuse responses -> scripts/cache/datamuse.json
npm run validate:associations  # offline: assemble + score candidates -> scripts/build/
                               # (embeds new texts; downloads the model on first use)
npm run generate:games         # offline, ~1 s: six clues per answer -> scripts/games-preview.json
```

Only `fetch:associations` uses the network, and it skips anything already cached, so adding
answers fetches only what they need. `generate:games` never makes requests or loads the
embedding model; if something is missing it says which command to run. Settings live in
`scripts/config.ts`. Caches and build outputs are git-ignored; preview games are never
copied into `src/data/games.json` automatically. Set `DATAMUSE_API_KEY` to send an API key
(required by Datamuse from 2027-02-01). See `THIRD_PARTY_NOTICES.md` for data sources,
licenses, and open questions.

Options (pass the same ones to all three steps, after `--`):

- `--batch=<name>` reads `scripts/batches/<name>/{words,word-definitions}.json` and writes
  that batch's own preview and build files.
- `--description-evidence=fetch|cached|withheld` sets how much Datamuse evidence candidates
  found only in an enriched description get: `fetch` requests lookups for them, `cached`
  uses only responses already cached, `withheld` uses none (no description-related
  requests). Given explicitly, outputs go to `build/description-<mode>/` and
  `games-preview.description-<mode>.json`.

`generate:games` refuses validated data built from different inputs (word list,
definitions, descriptions, validation settings, or schema version): rerun
`validate:associations` after editing any of them.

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
- `scripts/`: the clue pipeline (`fetch-associations.ts`, `validate-associations.ts`,
  `generate-games.ts`, `config.ts`, and shared code in `scripts/lib/`)
- `public/licenses/`: credits page and third-party license files shipped with every build
