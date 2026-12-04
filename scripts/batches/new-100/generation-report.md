# new-100 generation report (2026-12-03)

**Result:** 36 of 100 games generated; 64 skipped.

## Skip reasons
| Count | Reason |
| --- | --- |
| 14 | only 5 clues fit the constraints |
| 11 | no meaningful but challenging first clue |
| 11 | no clue diagnostic enough to finish |
| 12 | only 3–4 clues fit the constraints |
| 5 | fewer than 3 descriptive clues |
| 8 | only 2–5 suitable candidates |
| 3 | other (no valid first and final clue pair) |

## Corrective iterations (general rules only)
1. Single Datamuse-only words that a reverse lookup does not connect to the answer, and that have a low descriptive score, are now rejected as `unsupported` (examples: Zone, Main, Ground, Depiction). A clue counts as "another organism" if any of its common senses is one, which catches Leopard, Plantain and Maize. Authored structured candidates keep their best descriptive type.
2. Datamuse-only clues with an `unknown` type are excluded from game pools (examples: Elf, Truck, Desktop).

## Remaining quality issues
- Some siblings still get through:
  - WordNet-sanctioned ones: Toad, Porpoise, Hatchet, Missile;
  - prototype-typed artifacts: Tongs, Motorcycle, Drums, Spear;
  - mis-typed words: Wore, Membrane, Beam, Breather.
- Several authored candidate lists are mostly loose single words, so their answers failed the requirement for descriptive clues.

## Cost
| Stage | Requests and time |
| --- | --- |
| fetch | 5,158 Datamuse requests in 1,617 s; 941 description lookups skipped |
| validate | about 15 s, embeddings cached; first run about 40 s |
| generate | 0 requests, about 0.5 s |
| relatedness build | 0 requests, about 13 s |

## Outputs
- `games-preview.json`: the 36 games.
- `relatedness/`: 36 rating files plus a manifest, 2.9 MB in total.
