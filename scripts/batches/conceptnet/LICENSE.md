# License for this folder's ConceptNet-derived data

The files in this folder (`games-preview.json`, `clue-provenance.json`, and `candidate-answers.json`, the eligible answer pool with its validated ConceptNet clue candidates)
are kept separate from Pinpoint's application code and existing game data.

## games-preview.json and clue-provenance.json

Puzzles 1-46 are editor-reviewed puzzles (earlier AI-edited and reviewed text, copied from
`editorial/games-preview-polished.json`). They are not ConceptNet output and are marked
`"source": "editorial"` in `clue-provenance.json`. Every other puzzle is marked
`"source": "conceptnet"` and is described below.

ConceptNet answers and clues were selected from ConceptNet 5.7 assertions in the Open Mind Common
Sense dataset (`/d/conceptnet/4/en`; HasA, UsedFor, CapableOf, HasProperty), recorded in
ConceptNet with the license `cc:by/4.0` (Creative Commons Attribution 4.0,
<https://creativecommons.org/licenses/by/4.0/>). Edges of every relationship and dataset were used only to discover
answers, and WordNet/Wiktionary Synonym, SimilarTo, IsA, MannerOf and RelatedTo edges only to
reject duplicate clues; none of them appears in output.
Clues are the ConceptNet end-node labels, with "Can" / "Used to" kept only before a lone verb,
and grammatical normalization only (leading articles and possessives dropped, a leading verb
put in the third person: "coat surfaces" -> "Coats surfaces"). Missing clues are empty strings.
`clue-provenance.json` lists, for every clue, its outgoing ConceptNet edges: URI, start and
end nodes, weight, original label, surface text, dataset version, dataset, license, and
contributor sources.

ConceptNet as a whole is distributed under CC BY-SA 4.0. Credit text suggested by the
ConceptNet project (from `DATA-CREDITS.md`, copied to `public/licenses/CONCEPTNET-DATA-CREDITS.md`):

```text
This work includes data from ConceptNet 5, which was compiled by the
Commonsense Computing Initiative. ConceptNet 5 is freely available under
the Creative Commons Attribution-ShareAlike license (CC-By-SA 4.0) from
http://conceptnet.io.

The included data was created by contributors to Commonsense Computing
projects, contributors to Wikimedia projects, Games with a Purpose,
Princeton University's WordNet, DBPedia, Unicode, Jim Breen, MDBG, and
Cycorp's OpenCyc.
```

Only Open Mind Common Sense contributions are used for answers and clues. Wiktionary-derived FormOf and DerivedFrom edges (CC BY-SA) were used to reject clues
that leak the answer, and FormOf to list accepted plural forms ("knives", "mice") that two
Wiktionary editions agree on. Those forms are the only Wiktionary-derived content here. ConceptNet sense
labels in node URIs (WordNet-derived) were used only to check that answers are concrete.

Changes: edges were filtered and selected, labels formatted as described above, and six
clues ordered per answer. This is not an endorsement by the ConceptNet project.

## relatedness-conceptnet/ (when built)

Temperature files from ConceptNet's /related API, which is based on ConceptNet Numberbatch.
Numberbatch is licensed CC BY-SA 4.0 ("if you distribute a transformed or modified version
of these vectors, you must release them under a compatible Share-Alike license and give due
credit to Luminoso"). Files derived from it must be distributed under CC BY-SA 4.0 with the
credit: "This data contains semantic vectors from ConceptNet Numberbatch, by Luminoso
Technologies, Inc. You may redistribute or modify the data under the terms of the CC-By-SA
4.0 license." None have been built or published yet.

## Temperatures

This preview has no temperature files. The legacy MiniLM + WordNet files previously here were
deleted, because retired data sources must not rate new ConceptNet puzzles.
