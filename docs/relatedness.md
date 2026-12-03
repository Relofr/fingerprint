# Hot-and-cold guess feedback

Every incorrect guess shows a **temperature**: how close in meaning it is to the answer,
for example "moss (warm)".

The generator scores six levels (Freezing, Cold, Cool, Warm, Hot, Burning) and stores all
six. Players see four, defined in `src/constants/relatedness.ts` (`chipTemperature`):

| Shown | Scored levels | Guide text | Colour token |
| --- | --- | --- | --- |
| cold | Freezing, Cold | Unrelated | `--fp-cold` #648DBE |
| cool | Cool | Loosely related | `--fp-cool` #489D9C |
| warm | Warm | Related | `--fp-warm` #C59A38 |
| hot | Hot, Burning | Closely related | `--fp-hot` #D76C39 |

The winning guess uses `--fp-correct` (#459B69). Chips use the tone at 12.5% for the
background and 25% for the border. The text uses a `-ink` shade of the same hue, tuned per
theme for at least 4.5:1 contrast (in light mode the raw palette would be only 2.3–2.9:1).
Guess chips and the How to play guide share `GuessChip.vue`.

The copied result colours each guess the same way: 🟦 cold, 🟪 cool (emoji have no teal), 🟨 warm,
🟧 hot, 🟩 the winning guess, ⬛ an incorrect guess with no rating, ⬜ unused (`SHARE_SQUARES`). Guesses with no precomputed rating (multi-word guesses,
or anything missing from the data) show no temperature. They are never shown as cold
just because data is missing.

Ratings are **precomputed**. During play the game downloads one small file for the current
puzzle and looks guesses up in it. No model runs in the browser, and there are no network
calls besides that file.

## Files

| Path | What it is |
| --- | --- |
| `public/relatedness/<id>.bin` | One rating file per puzzle (gzip-compressed binary, see "Storage format"). Committed. |
| `scripts/relatedness/manifest.json` | Settings and puzzle fingerprints each file was built with. Lets builds skip up-to-date files. Committed. |
| `scripts/relatedness/relatedness.ts` | The generator CLI (`npm run relatedness -- <command>`). |
| `scripts/relatedness/embed.ts` | Model loading, the text recipe, and the embedding cache. |
| `scripts/relatedness/wordnet.ts` | WordNet definitions used as embedding context. |
| `scripts/relatedness/calibrate.ts` | Similarity-to-temperature calibration. |
| `scripts/relatedness/validation.json` | Hand-written test guesses for 20 sample answers. |
| `scripts/relatedness/validation-report.md` | Latest output of `sample`. |
| `scripts/relatedness/cache/` | Embedding cache (~210 MB, float16). Not committed; rebuilt by `embed`. |
| `src/constants/relatedness.ts` | Temperature names, labels, byte codes, file format constants. |
| `src/logic/relatedness.ts` | Shared by the game and the generator: word indexing, dictionary hash, encode/decode, lookup. |
| `src/data/relatedness.ts` | Fetches, gunzips, and caches the current puzzle's file. |

## Commands

```sh
npm run relatedness -- embed          # embed every dictionary word (resumable, cached)
npm run relatedness -- sample         # rate the validation set; writes validation-report.md
npm run relatedness -- build          # write/refresh every puzzle's rating file (resumable)
npm run relatedness -- build 0050     # just these puzzle ids
npm run relatedness -- build --force  # rebuild everything
npm run relatedness -- status         # what is cached and built, total size
npm run relatedness -- near <text>    # debugging: nearest dictionary words to any text
```

`build` runs `embed` first if words are missing, so `build` alone is enough.

## Adding puzzles or changing the dictionary

After adding puzzles to `src/data/puzzles.json` (or editing a puzzle's answer, accepted
answers, clues, or category):

```sh
npm run relatedness -- build
```

It only builds files for new or changed puzzles (about 0.1 s each once the cache is warm) and
deletes files for puzzles that no longer exist.

If `src/data/dictionary/words.txt` changes (`npm run puzzles -- dictionary`), word indexes shift.
`build` notices the new dictionary hash, embeds only the new words, and rebuilds every file
(about 1–2 minutes). Until then the game ignores the stale files (the hash in each file no
longer matches), so guesses just show no temperature. They never show a wrong one.

Changing the model, recipe, `ALPHA`/`ANSWER_ALPHA`, or calibration (bump
`CALIBRATION_VERSION` in `calibrate.ts`) also triggers a full rebuild. Run `sample` first and
review `validation-report.md`.

## Model

[`Xenova/all-MiniLM-L6-v2`](https://huggingface.co/Xenova/all-MiniLM-L6-v2) through
Transformers.js (`@huggingface/transformers`, a dev dependency), run locally in Node. It needs
no API key or paid service. The model (~90 MB) downloads from the Hugging Face hub on first
use and is cached in `node_modules/@huggingface/transformers/.cache`. Embeddings use mean
pooling and are normalized, and relatedness is cosine similarity. The model never reaches the
production bundle: only `scripts/` import it.

## How a word becomes a vector

MiniLM is a sentence model. On a bare single word it partly matches spelling, because
words that share subword tokens look alike ("bat" and "battery", "mole" and "molest"). To
base relatedness on meaning, each word's vector mixes two embeddings:

- **bare**: `embed("word")`
- **gloss**: a weighted mean of `embed("<definition>")` over the word's top three WordNet 3.1
  senses (weights 1, 0.5, 0.3). The word itself is left out of the definition text, so
  spelling only enters through the bare part. Inflected and derived forms with no entry
  of their own borrow their stem's definitions ("mushrooms" → "mushroom",
  "joyousness" → "joyous").

Guess vector = `normalize(ALPHA · bare + (1 − ALPHA) · gloss)` with `ALPHA = 0.4`. Words without
any definition (about 16% of the dictionary, mostly rare words and proper nouns) use bare
alone.

**Answers** get the same mix with `ANSWER_ALPHA = 0.25`, and their senses (up to eight) are
weighted by how well each definition matches the puzzle's category and clues. So "seal" in an
animals puzzle means the marine mammal, and "mouse" in a technology puzzle means the device.
The clue text only picks among the answer's own definitions. It isn't mixed into the vector.

## Scoring (calibration)

For each answer, the generator computes the cosine similarity to **every** dictionary word
(141,199) and calibrates against that answer's own distribution, not a universal cosine
cut-off. Raw cosines aren't comparable across answers: some words sit close to everything,
others far from everything.

Relative to the answer's distribution (its own forms excluded):

- `z = (s − median) / spread`, where spread is the standard deviation of the middle 98%
- `excess = s − median`
- `rank` among all dictionary words

A level is granted only when **both** `z` and `excess` clear its bar:

| Level (scored) | min z | min excess |
| --- | --- | --- |
| Freezing | — | — |
| Cold | 0.6 | 0.03 |
| Cool | 1.7 | 0.10 |
| Warm | 2.7 | 0.17 |
| Hot | 3.9 | 0.26 |
| Burning | 5.2 | 0.36 |

**Burning** also requires a top rank (the top 25 words, or 0.03% of the dictionary,
whichever is larger), so it stays rare.

The `excess` bar handles weak distributions. When nothing in the dictionary is truly close
to an answer, the top-ranked words still have high z-scores, but their excess over the
baseline is small. They stay cool or warm instead of becoming hot just because they rank
first.

## Storage format

Each `public/relatedness/<id>.bin` is gzip-compressed:

| Bytes | Content |
| --- | --- |
| 0–3 | Magic `FPR1` |
| 4 | Format version (1) |
| 5–7 | Reserved |
| 8–11 | Dictionary word count (uint32 LE) |
| 12–15 | Dictionary hash (FNV-1a over the word list, uint32 LE) |
| 16– | One uint8 per dictionary word, in `words.txt` order |

Byte codes: 0 = no rating, 1–6 = Freezing…Burning, 7 = correct (answer and accepted forms).

The shared dictionary is `src/data/dictionary/words.txt`, which the game already loads to
validate guesses. A word's index is its position in that file (trimmed, lowercased, first
occurrence; `dictionaryWords()` in `src/logic/relatedness.ts`). The game and the generator
both use that function, and the hash in each file guards against index drift.

The game fetches only the current puzzle's file, after the puzzle is on screen, so play never
waits for it. It decompresses the file with the browser's `DecompressionStream` and keeps the
last four in memory. Guesses made before it arrives get their temperature as soon as it does.
Once it has loaded, each lookup is a `Map` lookup plus one array read.

**Size:** 1,000 files, 23.0 MB total, about 23.6 KB each (gzip; 141 KB uncompressed). A player
downloads one file per puzzle. The embedding cache is about 210 MB and is not committed.

**Generation time** (24-core CPU, no GPU): embedding the 141,199 dictionary words takes about
5.5 minutes (~440 words/s; once, then cached). Building all 1,000 puzzle files takes about
6 minutes. `sample` takes about 10 seconds with a warm cache.

## Validation

`npm run relatedness -- sample` rates hand-picked guesses for 20 sample answers. They cover
concrete objects (mushroom, piano, umbrella, bicycle, volcano, knife), animals (penguin,
shark, butterfly, seal), abstract concepts (joy, freedom, democracy, gravity, jealousy), and
words with several meanings (bank, mole, cricket, mouse, spring). Each guess belongs to a
group with an allowed range (`validation.json`). The full table, with each guess's cosine,
z, excess, and rank, is in `validation-report.md`. Current results (scored levels):

| Group | Allowed | Pass |
| --- | --- | --- |
| Unrelated (mushroom/airplane) | freezing, cold | 79/80 (99%) |
| Loose (piano/concert) | cold – hot | 68/75 (91%) |
| Strong (shark/dolphin) | warm – burning | 80/84 (95%) |
| Synonym (joy/delight) | hot, burning | 19/21 (90%) |
| Similar spelling, different meaning (mole/molten) | freezing – cool | 55/57 (96%) |
| Derived forms (jealousy/jealous) | warm – burning | 6/6 (100%) |
| Other sense of the answer (bank/river) | cold – hot | 16/18 (89%) |
| Accepted answers | correct | all |

Across the sample answers, 71.5% of dictionary words score Freezing and 20.8% Cold (92% show
as cold), 5.7% Cool, 1.6% Warm, 0.4% Hot, and 0.03% Burning.

The spec's mushroom examples, in scored levels: airplane freezing, computer freezing, rock
cool, tree cool, moss cool, fungus burning, toadstool burning (4 of 7 exact, all within one
level). As displayed: cold, cold, cool, cool, cool, hot, hot.

How the calibration got here: the first version embedded definitions as `"word: definition"`.
That reintroduced spelling similarity: "molest" was Burning for mole, and "springe" for
spring. Removing the headword from the definition text, adding derivational stems, and using
a lower bare weight for answers fixed most lookalike and wrong-sense errors. The thresholds
were then lowered slightly, so clearly related guesses ranked in the top ~1,000 (seal/walrus)
reach Warm.

## Limitations

- **MiniLM is a small sentence model, not a word-association model.** Single words carry
  little context, so some associations people find obvious score low: shark/ray (it reads
  "ray" as a ray of light), mole/tunnel, mushroom/moss (cool, where Warm was expected).
- **Shared words in definitions** can create false links: knife/tuba is Warm because both
  definitions contain "instrument".
- **Spelling still leaks** for words without a WordNet definition (~16% of the dictionary).
  Those rely on the bare embedding alone, which partly matches subword tokens (butterfly/fly
  is Hot, democracy/bureaucracy Hot).
- **One meaning per answer.** Answers lean on the sense their puzzle is about, so guesses
  aimed at another sense run colder (mole/molecule, bank/slope).
- **Multi-word guesses** ("sea lion") have no rating and show no temperature.
- **Rating files are tied to the dictionary.** Any change to `words.txt` needs a rebuild
  (the game safely ignores stale files until then).
