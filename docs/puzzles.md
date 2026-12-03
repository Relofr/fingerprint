# Fingerprint puzzle database

The game plays from a pre-generated puzzle database in `src/data/puzzles.json`.

**Current state:** 200 puzzles (batches 001–004, 1,200 clues). They passed the automated
checks but were saved with `--unreviewed`: the separate quality review hasn't been run yet.
`npm run puzzles -- status` lists unreviewed batches. The target is 1,000.
Nothing is generated or looked up during play: puzzles and the guess dictionary are bundled
with the app.

This document is the source of truth for **how puzzles are written and reviewed**, and the
step-by-step workflow for adding more. The writing and review guides below are also the
exact briefs given to the AI that generates and reviews puzzles.

## Files

| Path | What it is |
| --- | --- |
| `src/data/puzzles.json` | The database the game loads. Built from the saved batches; don't edit by hand (see "Editing a puzzle"). |
| `scripts/puzzles/batches/batch-NNN.json` | Saved, reviewed batches of 50 puzzles. **The source of truth.** |
| `scripts/puzzles/candidates.json` | Ranked pool of answer words from WordNet, with category and meaning. |
| `scripts/puzzles/rejected.json` | Words skipped as unsuitable (with the reason); never offered again. |
| `scripts/puzzles/work/` | Working files for batches in progress (inputs, drafts, reviews). Not committed. |
| `src/data/dictionary/words.txt` | Guess dictionary: WordNet lemmas + SCOWL word forms + every answer. |
| `scripts/puzzles/puzzles.ts` | The tooling (`npm run puzzles -- <command>`). |

## Where the words come from

Answers come from **Princeton WordNet 3.1** (`wordnet-db` package). The `candidates` command
keeps single-word nouns whose most common meaning is a noun, skips proper nouns, plurals, verb
forms ("building"), very ambiguous words, and a blocklist, then ranks them by familiarity using
the SCOWL word-frequency levels. Each candidate carries its WordNet category and the gloss
(definition) of its primary meaning, which every clue must describe.

Answers are spread across 14 categories with fixed quotas (animals 120, food 120, objects 190,
plants, nature, science, materials, body, emotions, activities, concepts, places, people,
culture; see `CATEGORIES` in `scripts/puzzles/puzzles.ts`). Each batch is filled from the
categories furthest behind their quota, so every batch is mixed.

The guess dictionary is separate and much larger (~120,000 words): any real word is a valid
guess, not just the 1,000 answers.

## Writing guide (for the generator)

Each puzzle is a word's "fingerprint": six clues that, taken together, identify one word.

**Answer.** Use the word exactly as given (lowercase). If the word is too generic to clue
("type", "kind", "thing"), obscure, offensive, a word whose given meaning (the gloss) is not
how most people know it, or otherwise a poor puzzle, **skip it** and record it in `skipped`
with a short reason. Spares are provided.

**Meaning.** Every clue must describe the meaning in the word's `gloss`. Don't mix senses
(no "bat" clue about cricket when the gloss is the animal).

**Six clues, ordered least to most revealing** (this is the established game rule):

1. **Clue 1** is the only clue visible at the start. It must be true and meaningful, but fit
   many different answers: a broad property, a metaphor, or wordplay. It must not point to the
   answer on its own.
2. **Clues 2–3** stay ambiguous. They narrow the field without naming the category outright.
3. **Clue 4** is a specific, distinguishing property.
4. **Clues 5–6** are strong associations. After clue 6, a player who has read all six should be
   able to name the answer.

Never put a strong association (a famous character, a defining feature) before a weaker one.

**Every clue:**

- is at most **30 characters**, including spaces, and fits on one line (aim for under 22)
- starts with a capital letter, sentence case, no trailing period
- never contains the answer, part of it, or any form of it (plural, compound, derived word),
  and never contains an accepted answer
- is factually accurate
- describes a **different aspect** than the other clues: appearance, behavior or use, where it's
  found, what it's made of, how it feels, history, culture, wordplay
- is not a synonym, and not a paraphrase of the dictionary definition

The clues should work **together**: early clues should make more sense in hindsight, and the
combination should identify the answer better than any single clue. Hard, not unfair:
misleading or false clues are not allowed.

**Accepted answers** (`acceptedAnswers`): lowercase alternative forms a player might type for
the same thing. Include the real plural if the word has one ("teeth" for tooth, "leaves" for
leaf); add an alternate spelling or a very close everyday synonym (e.g. "brolly" for umbrella).
Never invent forms ("sheeps", "angers"), and never add loose associations or abbreviations.
The list must not be empty (a project rule): if the word has no real alternative, list the
answer itself, e.g. `["anger"]`.

**Examples** of the intended difficulty:

| Answer | Clues 1 → 6 |
| --- | --- |
| anchor | Heavy · Keeps you grounded · Reads the news · On a chain · Sailor tattoo · Dropped at sea |
| umbrella | Lives by the door · Has ribs · Often borrowed · Snaps shut · Wind is its enemy · Up when it pours |
| lighthouse | Stands alone · Has a keeper · Round and tall · Spiral stairs · Turns all night · Warns ships |
| key | Easy to lose · Has teeth · Major or minor · Can be copied · Under the doormat · Turns in a lock |
| jealousy | Comes in shades · Can be petty · Grows in comparison · Third wheel's companion · The green-eyed monster · Wants what you have |

**Draft file format** (`scripts/puzzles/work/batch-NNN.draft.json`):

```json
{
  "batch": 1,
  "puzzles": [
    {
      "answer": "anchor",
      "category": "objects",
      "acceptedAnswers": ["anchors"],
      "clues": ["Heavy", "Keeps you grounded", "Reads the news", "On a chain", "Sailor tattoo", "Dropped at sea"]
    }
  ],
  "skipped": [{ "word": "type", "reason": "too generic to clue" }]
}
```

`category` must be copied from the input. The draft must contain exactly the batch `size`.

## Review guide (for the separate reviewer)

The reviewer has not written the puzzles. For every puzzle, check:

1. Exactly six unique clues, ordered least to most revealing (clue 1 fits many answers; clue 6
   is the strongest).
2. Clue 1 or 2 doesn't give the answer away on its own.
3. No clue contains the answer or an obvious variation of it.
4. No two clues say essentially the same thing.
5. Every clue is factually accurate.
6. Every clue fits the same meaning (the gloss).
7. Early clues are vague but meaningful, not arbitrary.
8. Later clues add useful distinguishing information.
9. All six together make the answer reasonably identifiable (a strong player gets it).
10. Not just synonyms or a dictionary definition; reads naturally; within 30 characters.
11. Accepted answers are sensible (plural included where one exists; no loose associations).

Mark `fail` for anything **too obvious, too ambiguous, misleading, repetitive, factually wrong,
or inconsistent** with these rules, and say which clue and why. Be strict: a failed puzzle is
rewritten and reviewed again.

**Review file format** (`scripts/puzzles/work/batch-NNN.review.json`):

```json
{
  "batch": 1,
  "reviews": [
    { "answer": "anchor", "verdict": "pass" },
    { "answer": "candle", "verdict": "fail", "problems": ["clue 2 'Has a wick' gives it away"] }
  ]
}
```

## Adding puzzles (workflow)

Run from the project root. The workflow is resumable: everything is saved to files, and saved
batches are never redone.

1. `npm run puzzles -- candidates` (once, or after changing the category rules).
2. `npm run puzzles -- next` writes `work/batch-NNN.input.json`: the batch size plus spare
   words, each with its category and gloss. Run it again to prepare more batches in parallel;
   in-progress batches never share words.
3. **Generate:** write `work/batch-NNN.draft.json` following the writing guide. (The initial
   database was written by Claude agents in Claude Code; any careful writer, human or AI, can do
   this step. No paid API is involved.)
4. `npm run puzzles -- check scripts/puzzles/work/batch-NNN.draft.json` runs the automated
   checks (length, answer forms, duplicates, near-duplicate clues, plurals, categories). Fix
   anything it reports.
5. **Review:** someone other than the writer reviews the draft against the review guide and
   writes `work/batch-NNN.review.json`.
6. Rewrite every failed puzzle (or replace its word with a spare), re-run the check, and have
   the reviewer re-review the rewritten ones (update their entries in the review file).
7. `npm run puzzles -- accept NNN` saves `batches/batch-NNN.json`, but only if every puzzle
   passed both the automated checks and the review, and the count matches the batch size.
   Skipped words go into `rejected.json`. `accept NNN --unreviewed` skips the review step
   (automated checks still apply) and marks the batch `"reviewed": false`.
8. Repeat from step 2. `npm run puzzles -- status` shows progress per category.
9. `npm run puzzles -- build` writes `src/data/puzzles.json` (re-validating everything), then
   `npm run puzzles -- dictionary` refreshes the guess dictionary so new answers are valid
   guesses.
10. `npm run relatedness -- build` writes the hot-and-cold rating files for new or changed
    puzzles (see [relatedness.md](relatedness.md)).
11. `npm test` validates the whole database again (`src/data/__tests__/puzzleDatabase.spec.ts`).

To grow past 1,000, raise `TARGET_TOTAL` (and the category quotas) in
`scripts/puzzles/puzzles.ts`, then continue from step 2.

## Reviewing an unreviewed batch

Copy the saved batch's puzzles into a `work/batch-NNN.draft.json` (same format), run the
review step (step 5) on it, fix failures in the saved batch file, set `"reviewed": true`,
then rebuild (step 9).

## Editing a puzzle

Edit the puzzle in its `scripts/puzzles/batches/batch-NNN.json`, then run
`npm run puzzles -- build`, `npm run relatedness -- build`, and `npm test`. The build and the tests re-check every puzzle
against the rules. Puzzle ids are assigned in order by `build`, so removing a puzzle renumbers
the ones after it (ids are only used within a game session, so this is safe).
