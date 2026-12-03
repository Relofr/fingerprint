# Third-party notices

This file records where Fingerprint's data comes from, the license of each source,
and the attribution each one requires. It distinguishes material **shipped with the
game** (notices must travel with every distributed copy) from material used only by
the **offline clue pipeline** in `scripts/` (never sent to players).

Licenses and terms below were checked on 2026-12-03 against the license files in
`node_modules/` and the sources' own pages, as noted per entry. Re-check them before a
public or commercial release.

## Summary

| Source | Used for | Shipped in game | License | Attribution required |
| --- | --- | --- | --- | --- |
| Princeton WordNet 3.1 (`wordnet-db` 3.1.14) | Guess dictionary; pipeline senses and relations | Yes (word list) | WordNet License | Yes: copyright notice and license text on all copies |
| SCOWL, levels 10–70 (`wordlist-english` 1.2.1) | Guess dictionary (inflected forms) | Yes (word list) | SCOWL notices (permissive) | Yes: notices below in supporting documentation |
| Google Sans (`@fontsource-variable/google-sans` 5.3.2) | UI font | Yes | SIL OFL 1.1 | Yes: copyright and license with the font files |
| Pridi (`@fontsource/pridi` 5.3.0) | Display font | Yes | SIL OFL 1.1 | Yes: copyright and license with the font files |
| Datamuse API | Clue candidates, definitions, frequencies | No | Datamuse terms of use (no formal license) | Requested: acknowledge in app documentation |
| Wiktionary (via Datamuse `md=d`) | Sense labels and definitions in pipeline caches | No | CC BY-SA 4.0 / GFDL | Yes, if the cache files are redistributed |
| Glasgow Norms (Scott et al., 2019) | Vocabulary familiarity scores | No | CC BY 4.0 | Yes: citation and license link |
| all-MiniLM-L6-v2 (Xenova ONNX conversion) | Offline embeddings | No | Apache-2.0 | Only if redistributed |

---

## Shipped with the game

### Guess dictionary: `src/data/dictionary/words.txt`

Built by the former puzzle tooling (`scripts/puzzles/puzzles.ts`, removed in the current
working tree; see git history at commit `31600a7`). The tooling combined:

1. every single-word, lowercase lemma in WordNet's `index.noun`, `index.verb`, `index.adj`,
   and `index.adv` (from `wordnet-db` 3.1.14);
2. every lowercase single word in SCOWL size levels 10, 20, 35, 40, 50, 55, 60, and 70,
   in the `english`, `american`, and `british` variants (from `wordlist-english` 1.2.1);
3. the words "a" and "i", plus the answers and accepted forms of the puzzles at the time.

The word list ships in the production build, so the WordNet and SCOWL notices below must
accompany distributed copies of the game. A credits or about page that includes or links
to this file meets that requirement.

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

Bundled into the production build by Vite from the Fontsource packages.

- **Google Sans**: Copyright 2017 Google, Inc. All Rights Reserved. SIL Open Font License 1.1.
  License text: `node_modules/@fontsource-variable/google-sans/LICENSE`.
- **Pridi**: Copyright (c) 2015, Cadson Demak (info@cadsondemak.com). SIL Open Font License 1.1.
  License text: `node_modules/@fontsource/pridi/LICENSE`.

The OFL requires the copyright notice and license to accompany the font files when they
are redistributed. The build currently emits the font files without them; add the two
LICENSE files to the deployed site (or a credits page) before release.

---

## Offline clue pipeline only (not shipped)

These sources feed `scripts/` (`expand-candidates.ts`, `validate-associations.ts`,
`generate-games.ts`). The generated games (`scripts/games-preview.json`) contain only
answer words, accepted plural forms, and single-word or short-phrase clues. They contain
no definition text, ratings, or embeddings from these sources.

The intermediate files **do** contain third-party material. Keep that in mind before
committing them to a public repository or sharing them:

| File | Contains |
| --- | --- |
| `scripts/datamuse-cache.json`, `scripts/reverse-cache.json`, `scripts/associations.json`, `scripts/enriched-associations.json` | Raw Datamuse responses, including Wiktionary and WordNet definition text |
| `scripts/candidates-expanded.json`, `scripts/associations-validated.json`, `scripts/validation-report.json`, `scripts/game-generation-report*.json` | Wiktionary and WordNet sense text, Datamuse scores, Glasgow-derived familiarity values |
| `scripts/embedding-cache.json` | Model embeddings of words and definition text |
| `scripts/data/glasgow-norms/download/` | The unmodified Glasgow Norms supplementary files |

### Datamuse API

<https://www.datamuse.com/api/>, queried by `scripts/fetch-associations.ts`,
`scripts/enrich-associations.ts`, `scripts/expand-candidates.ts`, and
`scripts/generate-games.ts`. Responses are cached so repeated runs make no new requests.

Terms, quoted from the API page:

- "Until Feburary 1, 2027, you can use this service without restriction and without an
  API key for up to 100,000 requests per day." (spelling as on the page)
- "starting February 1, 2027, an API key will be required in all requests, and access will
  be limited to 100,000 requests per day per API key."
- "If you use the API within a publicly available app, kindly acknowledge the Datamuse API
  within your app's documentation."

The page states no formal license for the API's output. It names its underlying sources:
the CMU Pronouncing Dictionary, Google Books Ngrams (language model and `md=f`
frequencies), WordNet 3.0 (lexical relations), Wiktionary and WordNet (definitions,
`md=d`), word2vec (`topics` reranking and `ml` backfill), and the Paraphrase Database.
The page gives no license for these individual sources.

**Action:** the pipeline makes unauthenticated requests. After 2027-02-01 it needs an
API key for any uncached query.

### Wiktionary (via Datamuse)

Definitions with usage labels (for example "(zoology)", "(archaic)") arrive through
Datamuse's `md=d` metadata. The pipeline uses them to detect specialist, dated, regional,
and secondary-sense vocabulary, and to list the answers' alternative meanings. Wiktionary
text is licensed CC BY-SA 4.0 (and GFDL for most content) under the Wikimedia Foundation's
terms; this was not re-verified on 2026-12-03. Redistributing the cache or report files
listed above would require attribution to Wiktionary contributors and share-alike
licensing of those files.

### Princeton WordNet 3.1 (pipeline use)

`scripts/lib/wordnet.ts` reads `wordnet-db` locally for senses, glosses, lexicographer
categories, hypernyms, part/substance relations, and derivations. Same license and notice
as in the dictionary section above.

### Glasgow Norms

Scott, G. G., Keitel, A., Becirspahic, M., Yao, B., & Sereno, S. C. (2019). The Glasgow
Norms: Ratings of 5,500 words on nine scales. *Behavior Research Methods*, 51(3),
1258–1270. <https://doi.org/10.3758/s13428-018-1099-3>

- License: Creative Commons Attribution 4.0 International,
  <https://creativecommons.org/licenses/by/4.0/>, as stated on the open-access article
  (PMC6538586; Europe PMC metadata: open access, "cc by").
- Obtained: 2026-12-03 from Europe PMC's supplementary files service,
  <https://www.ebi.ac.uk/europepmc/webservices/rest/PMC6538586/supplementaryFiles>,
  stored unmodified in `scripts/data/glasgow-norms/download/` (see `SOURCE.md` there).
- Used: familiarity (FAM) and age-of-acquisition (AOA) means only, in
  `scripts/lib/familiarity.ts`, to compute familiarity scores. Changes: none to the data
  file; the scores are derived values.

### Sentence embedding model

- `Xenova/all-MiniLM-L6-v2` (<https://huggingface.co/Xenova/all-MiniLM-L6-v2>), an ONNX
  conversion of `sentence-transformers/all-MiniLM-L6-v2`
  (<https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2>). Both model cards list
  the license as Apache-2.0.
- Downloaded at run time by `@huggingface/transformers` into its local cache. It runs only
  offline in the pipeline and is not redistributed.

### Pipeline libraries

- `@huggingface/transformers` 4.3.2: Apache-2.0.
- `stemmer` 2.0.1 (Porter stemmer): MIT.
- `tsx`: MIT.

---

## Considered and not used

| Source | Status | Reason |
| --- | --- | --- |
| Small World of Words, English (SWOW-EN18) | Not downloaded or used | CC BY-NC-ND 3.0 (no commercial use, no derivatives). Declined by the product owner on 2026-12-03 because ads are a possible future feature. |
| Word prevalence norms (Brysbaert et al., 2019) | Not downloaded | Article not open access; no license for the data could be verified. |
| USF Free Association Norms; Edinburgh Associative Thesaurus | Not used | Official pages could not be reached to verify terms. |

---

## Suggested credits text

For a credits or about page in the game:

> Fingerprint's word list is built from Princeton WordNet (WordNet 3.0 Copyright 2006 by
> Princeton University; all rights reserved) and SCOWL by Kevin Atkinson
> (Copyright 2000-2016 Kevin Atkinson; VarCon Copyright 2016 Benjamin Titze; Ispell
> word lists Copyright 1993 Geoff Kuenning). Full notices: THIRD_PARTY_NOTICES.md.
> Clue research used the Datamuse API, Wiktionary, and the Glasgow Norms
> (Scott et al., 2019, CC BY 4.0). Fonts: Google Sans and Pridi (SIL Open Font License 1.1).
