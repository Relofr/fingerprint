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

## Clue pipeline (ConceptNet)

Puzzles are discovered and built from ConceptNet 5.7, in separate stages:

```sh
npm run conceptnet:extract   # network once: download the assertions file (~500 MB) to
                             # scripts/conceptnet/raw/, stream it, and keep English edges
                             # per relation in scripts/conceptnet/cache/en/ (~40 MB, ~3.5 min)
npm run conceptnet:discover  # offline, ~15 s: answer discovery over every relationship
                             # (both directions, IsA hierarchies down from seed categories)
                             # -> scripts/build/conceptnet/answers.json
npm run conceptnet:validate  # offline, ~15 s: filter candidate clues for every answer
                             # -> scripts/build/conceptnet/validated.json
npm run conceptnet:generate  # offline, <1 s: editor-reviewed puzzles, then up to six clues
                             # per ConceptNet answer ("" for missing ones) until --target (1000)
                             # -> scripts/batches/conceptnet/{games-preview,clue-provenance}.json
npm run conceptnet:temperature -- fetch|calibrate|build
                             # ConceptNet /related temperatures (API, cached per answer;
                             # build is offline) -> scripts/batches/conceptnet/relatedness-conceptnet/
```

Only `conceptnet:extract` touches the network, and only when `raw/` is missing; changing
settings in `scripts/conceptnet/config.ts` needs only the offline steps. Discovery may use
any relationship and dataset, but only to find answers; clues
come from ConceptNet's crowd-sourced English assertions (`/d/conceptnet/4/en`, CC BY 4.0),
HasA, UsedFor, CapableOf and HasProperty only; every clue's source edges (URI, direction, weight, original label, dataset version, contributors, license) are recorded in `clue-provenance.json`.
Wiktionary-derived FormOf/DerivedFrom edges are used only to reject answer leakage and never
appear in output. New ConceptNet puzzles get no temperature files yet: the legacy
`scripts/relatedness/` tool (MiniLM + WordNet glosses) serves only the existing production
games and must not be used for new ones. Options: `--batch=<name>` (both offline stages) and `--target=<n>`
(generate). Preview ids are sequential numbers 1-N. Ids 1-46 are the editor-reviewed single-word
puzzles from `scripts/batches/conceptnet/editorial/`, kept unchanged with no ConceptNet
provenance. Incomplete preview puzzles (empty clues) are for editorial review only. Preview games are never copied into `src/data/games.json` automatically. See
`THIRD_PARTY_NOTICES.md` for licensing.

> **Windows note:** run tests from a path with an uppercase drive letter (`C:\...`).
> Vitest fails with `Cannot read properties of undefined (reading 'config')` when the
> working directory is `c:\...` (lowercase), because the runner module gets loaded twice.

## Analytics

Analytics loads only when an ID is set at build time, in `.env.production` (git-ignored):

```sh
VITE_GTM_ID=GTM-XXXXXXX               # Google Tag Manager (used if set)
VITE_GA_MEASUREMENT_ID=G-XXXXXXXXXX   # or Google Analytics 4 directly
```

Dev servers and tests send nothing. The game sends `level_start`, `guess`,
`guess_rejected`, `level_end`, `share`, `next_puzzle`, `puzzle_load_error`,
`tutorial_begin` and `theme_change` (see `src/analytics/` and
`src/composables/useGame.ts`). With Tag Manager they are pushed to the dataLayer as
`{ event, ...params }`; GA4 is configured inside the container (a Google tag on all
pages, plus a GA4 event tag with `{{Event}}` as the name, fired by a custom-event trigger).
Register the parameters (`puzzle_id`, `answer`, `word`, `guess_number`, `temperature`, ...)
as custom dimensions in GA to report on them.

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
- `scripts/conceptnet/`: the clue pipeline (`extract.ts`, `validate.ts`, `generate.ts`, `config.ts`, `lib/`)
- `scripts/relatedness/`: builds the per-puzzle temperature files
- `public/licenses/`: credits page and third-party license files shipped with every build
