# Third-party notices

This file records where Pinpoint's data comes from, the license of each source,
and the attribution each one requires. It distinguishes material **shipped with the
game** (notices must travel with every distributed copy) from material used only by
the **offline tooling** in `scripts/` (never sent to players).

Licenses and terms below were checked on 2026-12-03 against the license files in
`node_modules/` and the sources' own pages, as noted per entry. Re-check them before a
public or commercial release.

## Summary

| Source | Used for | Shipped in game | License | Attribution |
| --- | --- | --- | --- | --- |
| ConceptNet 5.7, Open Mind Common Sense edges | Answers and clues of the games in `src/data/games.json` and the preview in `scripts/batches/conceptnet/` | Yes (games) | Edges CC BY 4.0; ConceptNet as a whole CC BY-SA 4.0 | Done: credits page, `public/licenses/CONCEPTNET-DATA-CREDITS.md`, batch `LICENSE.md`, per-clue `clue-provenance.json` |
| Princeton WordNet 3.1 (`wordnet-db` 3.1.14) | Guess dictionary; temperature tool glosses | Yes (word list) | WordNet License | Done: `public/licenses/WORDNET-LICENSE.txt` and credits page |
| SCOWL, levels 10–70 (formerly via `wordlist-english` 1.2.1) | Guess dictionary (inflected forms) | Yes (word list) | SCOWL notices (permissive) | Done: `public/licenses/SCOWL-COPYRIGHT.txt` and credits page |
| Google Sans (`@fontsource-variable/google-sans` 5.3.2) | UI font | Yes | SIL OFL 1.1 | Done: `public/licenses/GOOGLE-SANS-OFL.txt` |
| Pridi (`@fontsource/pridi` 5.3.0) | Display font | Yes | SIL OFL 1.1 | Done: `public/licenses/PRIDI-OFL.txt` |
| Datamuse API | Former pipeline (retired); no current game comes from it | No | Datamuse terms of use; no license stated for output | Not needed while no game derives from it; see history below |
| all-MiniLM-L6-v2 (Xenova ONNX conversion) | Temperature embeddings | No | Apache-2.0 | Only if redistributed |

Removed from the pipeline on 2026-12-03: **Wiktionary** (via Datamuse `md=d`) and the
**Glasgow Norms**. See "Removed sources" below.

The credits page (`public/licenses/index.html`, linked from the How to play dialog) and the
license files in `public/licenses/` are copied by Vite into every production build
(`dist/licenses/`).

---

## Shipped with the game

### Guess dictionary: `src/data/dictionary/words.txt`

Built by the former puzzle tooling (`scripts/puzzles/puzzles.ts`, removed in the current
working tree; see git history at commit `31600a7`). The tooling combined:

1. every single-word, lowercase lemma in WordNet's `index.noun`, `index.verb`, `index.adj`,
   and `index.adv` (from `wordnet-db` 3.1.14);
2. every lowercase single word in SCOWL size levels 10, 20, 35, 40, 50, 55, 60, and 70,
   in the `english`, `american`, and `british` variants (from `wordlist-english` 1.2.1, since
   removed from the dependencies: no current script rebuilds the list);
3. the words "a" and "i", plus the answers and accepted forms of the puzzles at the time.

The word list ships in the production build, so the WordNet and SCOWL notices below must
accompany distributed copies of the game. They do: `public/licenses/WORDNET-LICENSE.txt` and
`public/licenses/SCOWL-COPYRIGHT.txt` (verbatim copies of the package files) are copied into
`dist/licenses/`, and the credits page summarizes them.

#### WordNet

Source: `node_modules/wordnet-db/LICENSE`, reproduced verbatim. The package contains
WordNet 3.1 data; its license file carries the WordNet 3.0 notice, which Princeton uses
for the 3.x releases. (The `wordnet-db` package's own metadata says MIT; that covers the
packaging, not the WordNet database.)

```text
WordNet Release 3.0

This software and database is being provided to you, the LICENSEE, by
Princeton University under the following license.  By obtaining, using
and/or copying this software and database, you agree that you have
read, understood, and will comply with these terms and conditions.:

Permission to use, copy, modify and distribute this software and
database and its documentation for any purpose and without fee or
royalty is hereby granted, provided that you agree to comply with
the following copyright notice and statements, including the disclaimer,
and that the same appear on ALL copies of the software, database and
documentation, including modifications that you make for internal
use or for distribution.

WordNet 3.0 Copyright 2006 by Princeton University.  All rights reserved.

THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR
IMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, PRINCETON
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT-
ABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE
OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT
INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR
OTHER RIGHTS.

The name of Princeton University or Princeton may not be used in
advertising or publicity pertaining to distribution of the software
and/or database.  Title to copyright in this software, database and
any associated documentation shall at all times remain with
Princeton University and LICENSEE agrees to preserve same.
```

#### SCOWL (Spell Checker Oriented Word Lists)

Source: `node_modules/wordlist-english/Copyright`. Only levels 10–70 were used, so the
level-80+ sources with extra conditions (ENABLE, UK Advanced Cryptics Dictionary) are
**not** included. The components of levels 10–70 are public domain (Moby Words II,
Brian Kelk's UK English Wordlist, Alan Beale's 12Dicts and Supplement lists, Jargon File
lists, 1990 US Census names) except for the following notices, reproduced verbatim:

```text
The collective work is Copyright 2000-2016 by Kevin Atkinson as well
as any of the copyrights mentioned below:

  Copyright 2000-2016 by Kevin Atkinson

  Permission to use, copy, modify, distribute and sell these word
  lists, the associated scripts, the output created from the scripts,
  and its documentation for any purpose is hereby granted without fee,
  provided that the above copyright notice appears in all copies and
  that both that copyright notice and this permission notice appear in
  supporting documentation. Kevin Atkinson makes no representations
  about the suitability of this array for any purpose. It is provided
  "as is" without express or implied warranty.
```

The American and British variants were produced with VarCon:

```text
  Copyright 2000-2016 by Kevin Atkinson

  Permission to use, copy, modify, distribute and sell this array, the
  associated software, and its documentation for any purpose is hereby
  granted without fee, provided that the above copyright notice appears
  in all copies and that both that copyright notice and this permission
  notice appear in supporting documentation. Kevin Atkinson makes no
  representations about the suitability of this array for any
  purpose. It is provided "as is" without express or implied warranty.

  Copyright 2016 by Benjamin Titze

  Permission to use, copy, modify, distribute and sell this array, the
  associated software, and its documentation for any purpose is hereby
  granted without fee, provided that the above copyright notice appears
  in all copies and that both that copyright notice and this permission
  notice appear in supporting documentation. Benjamin Titze makes no
  representations about the suitability of this array for any
  purpose. It is provided "as is" without express or implied warranty.

  Since the original words lists come from the Ispell distribution:

  Copyright 1993, Geoff Kuenning, Granada Hills, CA
  All rights reserved.

  Redistribution and use in source and binary forms, with or without
  modification, are permitted provided that the following conditions
  are met:

  1. Redistributions of source code must retain the above copyright
     notice, this list of conditions and the following disclaimer.
  2. Redistributions in binary form must reproduce the above copyright
     notice, this list of conditions and the following disclaimer in the
     documentation and/or other materials provided with the distribution.
  3. All modifications to the source code must be clearly marked as
     such.  Binary redistributions based on modified source code
     must be clearly marked as modified versions in the documentation
     and/or other materials provided with the distribution.
  (clause 4 removed with permission from Geoff Kuenning)
  5. The name of Geoff Kuenning may not be used to endorse or promote
     products derived from this software without specific prior
     written permission.

  THIS SOFTWARE IS PROVIDED BY GEOFF KUENNING AND CONTRIBUTORS ``AS IS'' AND
  ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
  IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
  ARE DISCLAIMED.  IN NO EVENT SHALL GEOFF KUENNING OR CONTRIBUTORS BE LIABLE
  FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
  DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
  OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
  HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
  LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
  OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
  SUCH DAMAGE.
```

SCOWL's inflection data was built with WordNet 1.6, which carries the same Princeton
license as above with the notice "WordNet 1.6 Copyright 1997 by Princeton University.
All rights reserved."

Under the Ispell clause 3, `words.txt` is a modified (filtered and merged) derivative of
these lists.

### Fonts

Bundled into the production build by Vite from the Fontsource packages. The OFL requires
the copyright notice and license to accompany redistributed font files; both license
files ship in `dist/licenses/`.

- **Google Sans**: Copyright 2017 Google, Inc. All Rights Reserved. SIL Open Font License 1.1
  (`public/licenses/GOOGLE-SANS-OFL.txt`, copied from the package's LICENSE).
- **Pridi**: Copyright (c) 2015, Cadson Demak (info@cadsondemak.com). SIL Open Font License 1.1
  (`public/licenses/PRIDI-OFL.txt`, copied from the package's LICENSE).

If either font package is upgraded, copy its LICENSE file over the one in `public/licenses/`.

---

## Offline tooling (not shipped)

### ConceptNet clue pipeline (active since 2026-12-03)

```text
npm run conceptnet:extract   network once: ConceptNet 5.7 assertions -> scripts/conceptnet/raw/
                             (498 MB), streamed into scripts/conceptnet/cache/en/ (English edges)
npm run conceptnet:discover  offline: answer discovery -> scripts/build/conceptnet/answers.json
npm run conceptnet:validate  offline: clue filtering -> scripts/build/conceptnet/validated.json
npm run conceptnet:generate  offline: -> scripts/batches/conceptnet/{games-preview,clue-provenance}.json
npm run conceptnet:temperature -- fetch|calibrate|build   ConceptNet /related API (cached)
```

**ConceptNet 5.7** (<https://conceptnet.io>), downloaded from
<https://s3.amazonaws.com/conceptnet/downloads/2019/edges/conceptnet-assertions-5.7.0.csv.gz>.
Checked 2026-12-03 against `DATA-CREDITS.md` (copied verbatim to
`public/licenses/CONCEPTNET-DATA-CREDITS.md`) and the API wiki:

- "The complete data in ConceptNet is available under the Creative Commons
  Attribution-ShareAlike 4.0 license."
- Each edge records its own license (`cc:by/4.0` or `cc:by-sa/4.0`). The API wiki notes that
  some edges are available without ShareAlike, "but you have to follow the ShareAlike
  requirement to re-use ConceptNet as a whole."
- Of 3,423,004 English-to-English edges, 694,279 are `cc:by/4.0` and 2,728,725 are
  `cc:by-sa/4.0`.

How the pipeline uses it:

| Data | Dataset (license) | Use | In output |
| --- | --- | --- | --- |
| HasA, HasProperty, CapableOf, UsedFor | Open Mind Common Sense, `/d/conceptnet/4/en` (CC BY 4.0) | Clues (preview) | Yes, as formatted labels |
| All relationships, both directions (IsA hierarchies, term occurrences, capitalization in OMCS sentences) | All English edges, every dataset | Answer discovery only (which words qualify; their meaning and category) | No (answer words only) |
| Synonym, SimilarTo, IsA, MannerOf, RelatedTo | WordNet, Wiktionary via ConceptNet | Rejecting semantic duplicates between clues | No |
| FormOf, DerivedFrom | Wiktionary (CC BY-SA) | Rejecting leaking clues; accepted plural forms (FormOf, agreed by two editions) | Plural forms only |
| Sense labels in node URIs (`/n/wn/artifact`) | WordNet via ConceptNet | Checking that answers are concrete | No |
| Edge counts per term | All English edges | Familiarity signal | No |

Preview ids 1-46 are editor-reviewed puzzles (earlier AI-edited and reviewed text),
kept unchanged and marked `"source": "editorial"` in `clue-provenance.json` with no ConceptNet
edges. Only entries marked `"source": "conceptnet"` carry ConceptNet clues.

The preview games and their provenance (`clue-provenance.json`: outgoing edge URIs, nodes,
weights, original labels, dataset version, dataset, license, contributor sources) live in `scripts/batches/conceptnet/` with their own
`LICENSE.md`, separate from application code and `src/data/games.json`. The raw file and
cache are git-ignored and stay local. The credits page carries ConceptNet's suggested credit text.

### Temperature tool: `scripts/relatedness/` (legacy)

**Legacy, kept temporarily for the existing playable games only.** The 55 rating files in
`public/relatedness/` (shipped) were built with this tool from the retired MiniLM + WordNet
gloss recipe; its embedding cache was restored from a private archive of the retired
pipeline. It must not be used for new ConceptNet puzzles, which have no temperature files
until the ConceptNet temperature step can run (the preview's earlier MiniLM files were
deleted). Each file holds one score byte per guess-dictionary word and no third-party text.

- **all-MiniLM-L6-v2** (`Xenova/all-MiniLM-L6-v2`, ONNX conversion of
  `sentence-transformers/all-MiniLM-L6-v2`): Apache-2.0. Run locally through
  `@huggingface/transformers` (Apache-2.0); not redistributed.
- **Princeton WordNet 3.1** (`wordnet-db`): glosses as embedding context, cached in
  `scripts/relatedness/cache/` (git-ignored). Same license as the dictionary section above.

ConceptNet was investigated as a replacement (2026-12-03) and not adopted. The graph links
only 74% of strongly related validation pairs directly, links 72% of wrong-sense guesses,
and cannot grade four levels.

**ConceptNet /related temperatures (prepared, not yet built).** `scripts/conceptnet/temperature.ts`
fetches /related and /relatedness from api.conceptnet.io (cached per answer, rate-limited).
On 2026-12-03 every API endpoint returned HTTP 502, so no ConceptNet temperature data exists
and the embedding-based files above remain in use. These endpoints serve ConceptNet
Numberbatch similarities. Numberbatch is licensed **CC BY-SA 4.0**: per its README, "if you
distribute a transformed or modified version of these vectors, you must release them under a
compatible Share-Alike license and give due credit to Luminoso". Rating files derived from it
would therefore have to ship under CC BY-SA 4.0 with the suggested credit ("This data contains
semantic vectors from ConceptNet Numberbatch, by Luminoso Technologies, Inc. ..."). Resolve
this before publishing any.

### Retired: Datamuse clue pipeline (removed 2026-12-03)

The former pipeline (`fetch:associations`, `validate:associations`, `generate:games`) is
archived in git (commit `7f2240c`, tag `archive/association-pipeline`). Games selected from its Datamuse results were
replaced in `src/data/games.json` by ConceptNet games on 2026-12-03 and are no longer
distributed (they remain in git history). Its local caches (`scripts/cache/`, including
Datamuse responses, and `scripts/baselines/`) were moved out of the project on 2026-12-04 to
the private archive (`fingerprint-private-archive/retired-association-caches-2026-12-04/`).
`scripts/build/` now holds only ConceptNet pipeline outputs; it stays git-ignored.

#### Datamuse API

<https://www.datamuse.com/api/>. Terms, quoted from the API page (checked 2026-12-03):

- "Until Feburary 1, 2027, you can use this service without restriction and without an
  API key for up to 100,000 requests per day." (spelling as on the page)
- "If you'd like to use this in a customer-facing application, or if you need a custom
  vocabulary, or if you plan to make more than 100,000 requests per day, please describe
  your application (and a traffic estimate) in a message to us."
- "If you use the API within a publicly available app, kindly acknowledge the Datamuse API
  within your app's documentation."

No license for the returned data is stated.

### Pipeline libraries

- `stemmer` 2.0.1 (Porter stemmer): MIT.
- `tsx`: MIT.
- Removed 2026-12-03: `wordlist-english` (SCOWL; no longer used by any script).

---

## Removed sources

### Wiktionary (removed 2026-12-03)

Previously, definitions with usage labels arrived through Datamuse `md=d` and were used to
list the answers' other meanings and to flag specialist or secondary-sense clues. That role
now comes from WordNet's own senses, domain tags, and sense ranks.

Clean-up performed:

- 3,100 cached `md=d` responses were removed from the active Datamuse cache. The remaining
  2,683 responses, merged with the 1,289 legacy reverse lookups and the 20 original
  association lists (3,992 in total), contain no definition text.
- 275 embeddings of Wiktionary definition text were removed from the embedding cache.
- All intermediate files containing Wiktionary text (`candidates-expanded.json`,
  `associations-validated.json`, `validation-report.json`, generation reports) were deleted
  from the working tree and rebuilt without it.

Remaining obligations, **not** resolved by removing the source: the private archive
`C:\Users\Kyle\fingerprint-private-archive\clue-pipeline-data-2026-12-03.tar.gz` still
contains Wiktionary text (CC BY-SA 4.0 / GFDL under Wikimedia's terms; not re-verified).
Keep it private, or attribute and share-alike if it is ever distributed. Earlier preview
games (`scripts/games-preview.v1.json`) were selected with help from Wiktionary-derived
signals, though they contain only words.

### Glasgow Norms (removed 2026-12-03)

Scott, G. G., Keitel, A., Becirspahic, M., Yao, B., & Sereno, S. C. (2019). The Glasgow
Norms: Ratings of 5,500 words on nine scales. *Behavior Research Methods*, 51(3),
1258–1270. <https://doi.org/10.3758/s13428-018-1099-3>. CC BY 4.0.

Used briefly for familiarity scores; removed from the pipeline and the working tree. A copy
remains in the private archive above. No current output depends on it.

### Considered and not used

| Source | Reason |
| --- | --- |
| Small World of Words, English (SWOW-EN18) | CC BY-NC-ND 3.0 (no commercial use, no derivatives); declined 2026-12-03 because ads are a possible future feature. |
| Word prevalence norms (Brysbaert et al., 2019) | No license for the data could be verified. |
| USF Free Association Norms; Edinburgh Associative Thesaurus | Official pages could not be reached to verify terms. |

---

## Outstanding licensing concerns

- **Numberbatch ShareAlike.** ConceptNet /related temperature files, if built, derive from CC BY-SA 4.0 vectors and must ship under CC BY-SA 4.0 with Luminoso credit. Not built or published yet.
- **Accepted plural forms** come from Wiktionary FormOf (CC BY-SA). They are single inflected words (facts), but are recorded here.

0. **ConceptNet ShareAlike scope.** Clues use only edges recorded as CC BY 4.0, but ConceptNet
   states that re-using ConceptNet as a whole requires CC BY-SA. Pinpoint ships a small selection
   of individual facts, not the database, which is likely outside the ShareAlike requirement.
   This is not confirmed. Before release, decide whether to also offer the ConceptNet-derived
   files under CC BY-SA 4.0 (they are already kept separate), or confirm with the ConceptNet
   maintainers.
1. **Datamuse commercial use and output rights (historical).** No shipped game derives from Datamuse since 2026-12-03; this applies again only if those games return. Datamuse asks to be contacted
   before use in customer-facing applications and states no license for its output. The
   game's clues were selected from Datamuse results. Contact Datamuse (via the OneLook
   feedback form linked from the API page) describing Pinpoint before any public or
   commercial release, and record the answer here.
2. **Datamuse's upstream sources.** Datamuse builds on Google Books Ngrams, word2vec, the
   Paraphrase Database, and others, whose terms the API page does not state. Whether they
   affect use of the API's output is part of question 1.
3. **API key mechanism.** The parameter name is a placeholder until Datamuse documents it.
4. **Private archive.** Contains Wiktionary text and raw caches; it must stay private.
5. **Re-check before release.** All terms were last checked on 2026-12-03.
