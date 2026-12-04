# Third-party notices

This file records where Pinpoint's data comes from, the license of each source,
and the attribution each one requires. It distinguishes material **shipped with the
game** (notices must travel with every distributed copy) from material used only by
the **offline clue pipeline** in `scripts/` (never sent to players).

Licenses and terms below were checked on 2026-12-03 against the license files in
`node_modules/` and the sources' own pages, as noted per entry. Re-check them before a
public or commercial release.

## Summary

| Source | Used for | Shipped in game | License | Attribution |
| --- | --- | --- | --- | --- |
| Princeton WordNet 3.1 (`wordnet-db` 3.1.14) | Guess dictionary; pipeline senses, glosses, domains, relations | Yes (word list) | WordNet License | Done: `public/licenses/WORDNET-LICENSE.txt` and credits page |
| SCOWL, levels 10–70 (formerly via `wordlist-english` 1.2.1) | Guess dictionary (inflected forms) | Yes (word list) | SCOWL notices (permissive) | Done: `public/licenses/SCOWL-COPYRIGHT.txt` and credits page |
| Google Sans (`@fontsource-variable/google-sans` 5.3.2) | UI font | Yes | SIL OFL 1.1 | Done: `public/licenses/GOOGLE-SANS-OFL.txt` |
| Pridi (`@fontsource/pridi` 5.3.0) | Display font | Yes | SIL OFL 1.1 | Done: `public/licenses/PRIDI-OFL.txt` |
| Datamuse API | Clue candidates, corpus frequencies, reverse associations | No (offline research only) | Datamuse terms of use; no license stated for output | Done: acknowledged on the credits page. **Commercial use unresolved** (below) |
| all-MiniLM-L6-v2 (Xenova ONNX conversion) | Offline embeddings | No | Apache-2.0 | Only if redistributed |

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

## Offline clue pipeline only (not shipped)

```text
npm run fetch:associations     network: Datamuse -> scripts/cache/datamuse.json
npm run validate:associations  offline: WordNet + cache -> scripts/build/associations-validated.json
                               (downloads the embedding model on first use)
npm run generate:games         offline: -> scripts/games-preview.json (words only)
```

The generated games contain only answer words, accepted plural forms, and single-word or
short-phrase clues: no definition text, scores, or embeddings from these sources.

The caches and build outputs **do** contain third-party material and stay local. They are
excluded from git by `.gitignore`:

| Path | Contains |
| --- | --- |
| `scripts/cache/datamuse.json` | Raw Datamuse responses (words, scores, part-of-speech and frequency tags; no definitions) |
| `scripts/cache/embeddings.{json,bin}` | Model embeddings of words, WordNet glosses, and our own definitions |
| `scripts/build/*.json` | Scored candidates and reports, including WordNet gloss text and Datamuse scores |

### Datamuse API

<https://www.datamuse.com/api/>. Only `scripts/fetch-associations.ts` makes requests;
validation and generation read the cache. Requested metadata is limited to parts of speech
and corpus frequency (`md=p`, `md=f`, `md=pf`); definitions (`md=d`) are no longer requested.

Terms, quoted from the API page (checked 2026-12-03):

- "Until Feburary 1, 2027, you can use this service without restriction and without an
  API key for up to 100,000 requests per day." (spelling as on the page)
- "starting February 1, 2027, an API key will be required in all requests, and access will
  be limited to 100,000 requests per day per API key."
- "If you'd like to use this in a customer-facing application, or if you need a custom
  vocabulary, or if you plan to make more than 100,000 requests per day, please describe
  your application (and a traffic estimate) in a message to us."
- "If you use the API within a publicly available app, kindly acknowledge the Datamuse API
  within your app's documentation."

Not stated on the page: how an API key is passed, any pricing, any license for or ownership
of the returned data, and any terms on caching it. The page lists its underlying sources
(CMU Pronouncing Dictionary, Google Books Ngrams, WordNet 3.0, Wiktionary and WordNet
definitions, word2vec, Paraphrase Database, OneLook dictionaries) without their licenses.

**API key:** set `DATAMUSE_API_KEY` in the shell environment (or a git-ignored `.env`).
It is read only by Node scripts, never by Vite (no `VITE_` prefix), and is never written
to caches or logs. Because Datamuse has not documented the mechanism, it is sent as a
query parameter named by `DATAMUSE_API_KEY_PARAM` (default `key`); adjust once Datamuse
issues keys.

### Princeton WordNet 3.1 (pipeline use)

`scripts/lib/wordnet.ts` reads `wordnet-db` locally for senses, glosses, domain tags,
lexicographer categories, hypernyms, part/substance relations, and derivations. Same license
and notice as in the dictionary section above.

### Sentence embedding model

- `Xenova/all-MiniLM-L6-v2` (<https://huggingface.co/Xenova/all-MiniLM-L6-v2>), an ONNX
  conversion of `sentence-transformers/all-MiniLM-L6-v2`. Both model cards list Apache-2.0.
- Downloaded by `@huggingface/transformers` only when `validate:associations` needs new
  embeddings. Not redistributed.

### Pipeline libraries

- `@huggingface/transformers` 4.3.2: Apache-2.0.
- `stemmer` 2.0.1 (Porter stemmer): MIT.
- `tsx`: MIT.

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

1. **Datamuse commercial use and output rights (unresolved).** Datamuse asks to be contacted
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
