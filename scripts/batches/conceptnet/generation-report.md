# ConceptNet preview: generation report (2026-12-04)

**1000 puzzles** in `scripts/batches/conceptnet/games-preview.json` (ids 1-1000): 46 editor-reviewed + 954 from ConceptNet. Target reached. Preview only: incomplete puzzles must never be published.

## Answer discovery

| Measure | Count |
| --- | --- |
| Edges read (all relationships, both directions, all sources) | 3,423,004 |
| Discovered candidate answers (single-word terms) | 678,241 |
| Rejected for answer-quality reasons | 652,289 |
| Suitable single-word answers before clue filtering | 25,952 |
| Suitable answers with at least six valid candidate clues | 698 |
| Terms reached by IsA traversal from 101 seed categories | 93,171 |
| Subcategories discovered automatically | 17,009 |
| Suitable answers with conflicting meanings (clues for every meaning kept) | 9,588 |
| Suitable answers outside the seed categories | 8,435 |

Answer-quality rejections:

- not in the guess dictionary: 538,492
- not concrete (no concrete sense or category): 40,025
- inflected form of another word: 24,957 (most familiar: humans, children, dogs)
- descriptive word (mostly an adjective or adverb): 16,593 (most familiar: entertaining)
- abstract (act, feeling, trait, idea, or state): 16,113 (most familiar: people, fun, exercise, writing, driving, buying, learning, traveling, music, sleep, one, eating, thinking, kissing)
- person, profession, or human classification: 8,374 (most familiar: child, computer, student, cook)
- action (mostly a verb): 4,892 (most familiar: eat, learn, think, relax)
- action or activity: 632
- proper noun: 626
- not a single word of 3+ letters A-Z: 609 (most familiar: we)
- unsuitable for a family game: 607 (most familiar: kill)
- abstract (no physical evidence): 278 (most familiar: person, celebrating, relaxing)
- grammatical fragment: 66
- proper noun (crowd consensus): 11
- abstract (crowd consensus): 9
- person or human classification (crowd consensus): 5

Skipped while filling the preview:

- editorial: not a single word (excluded): 4 (Department Store, Bass Drum, Office Building, Apartment Building)
- duplicate answer (production or earlier preview puzzle): 96 (dog, cat, desk, drawer, garage, shop, bed, refrigerator, table, kitchen, knife, wood, ...)
- preview validation: clue 4 contains a form of the answer: 1 (mine)
- preview validation: clue 2 contains a form of the answer: 1 (male)

## Clues

| Populated clues | Puzzles |
| --- | --- |
| 0 | 92 |
| 1 | 115 |
| 2 | 152 |
| 3 | 108 |
| 4 | 102 |
| 5 | 115 |
| 6 | 316 |

Complete puzzles: 316 (46 editorial). Incomplete: 684. Empty clue slots: 2,378.
ConceptNet puzzles whose answer had at least six valid candidates: 578 of 954.

Relationship bias check. Relationship type is not part of the ranking, so a selected share well above the candidate pool share would mean the ranking signals (contributors, fan-in) favour that relationship:

| Relationship | Selected clues | Selected share | Candidate pool share |
| --- | --- | --- | --- |
| UsedFor | 2121 | 63.4% | 67.0% |
| CapableOf | 601 | 18.0% | 20.3% |
| HasA | 254 | 7.6% | 4.8% |
| HasProperty | 370 | 11.1% | 7.9% |

Inappropriate candidate clues rejected by the family filter (all suitable answers): 384.

Candidate clue rejections (all suitable answers): pronoun 1,876 · leakage 913 · too long 830 · malformed 458 · inappropriate 384 · characters 175 · proper noun 119 · generic 46

ConceptNet puzzles by closest seed category: machinery 166 · architecture 62 · buildings 59 · containers 42 · packaging 39 · furniture 33 · infrastructure 32 · natural substances 32 · other 29 · foods 28 · musical instruments 26 · geography 22 · transportation 20 · commercial places 20 · clothing 20 · materials 20 · hand tools 17 · sports equipment 14 · decorative objects 13 · animals 13 · accessories 13 · electronics 13 · safety equipment 11 · lighting 10 · textiles 9 · beverages 9 · personal care 9 · plumbing 9 · toys 9 · bodies of water 8 · mammals 7 · hardware 7 · currency 6 · construction 6 · birds 6 · kitchenware 6 · travel accessories 6 · insects 6 · natural formations 6 · anatomy 5 · plants 5 · geology 5 · weather 5 · electrical components 5 · fruits 4 · ingredients 4 · herbs 4 · patterns 4 · public spaces 3 · waste and recycling 3 · landmarks 3 · spices 3 · vehicle components 3 · communication 2 · astronomy 2 · art supplies 2 · cleaning supplies 2 · entertainment objects 2 · medical equipment 2 · scientific equipment 2 · household objects 2 · mythical creatures 2 · fungi 1 · reptiles 1 · grasses 1 · flowers 1 · trees 1 · heating and cooling 1 · gardening 1 · photography 1 · fish 1 · crafts 1 · plant anatomy 1 · animal anatomy 1 · shrubs 1 · school supplies 1 · crustaceans 1 · succulents 1 · minerals 1

## Validation

- PASS: unique sequential numeric ids
- PASS: unique answers and accepted answers
- PASS: single-word answers and acceptedAnswers
- PASS: exactly six strings per clues array (empties last)
- PASS: clue lengths under 30 characters
- PASS: no duplicate non-empty clues
- PASS: no answer leakage

## Execution

Discovery 22.1 s, validation 22.6 s, export 2.1 s. Network requests: 0. One generation run; no thresholds adjusted. No temperature data generated.

## Known unresolved issues

- Incomplete puzzles need editorial review to fill empty clues before any production use.
- Crowd-sourced clue wording varies; grammar, ordering, and difficulty are left to editorial review.
- Clues may mix meanings of one word, may name things of the same category, and are not spell-checked against the guess dictionary; these are resolved in editorial review.
- Familiarity is estimated from crowd-sourced mention counts, which favour everyday objects and can rank some odd words highly.
- Semantic duplicates are caught only where ConceptNet links the words (synonyms, WordNet hypernyms and manners, Wiktionary related terms).
## Known issues observed after the run (not fixed; run not repeated)

- **Now eligible:** Book, Building, Horse, Water, School, House, Dog, Car, Food, Fire, Wind and Rain. Book, Building, Horse, Water and School are in the preview.
- **Now rejected:** Fun, Luck, Kindness, Lovers, Working, Captain, Partner, Loser, Sleep and Exercise.
- **Person words still present.** Human, Chef, Doctor, Kid and Agent get through because WordNet gives them a concrete sense or no person label.
- **Wrongly rejected as a person:** Computer. Its only labels are a domain label (computer_science) and one "person" sense.
- **Proper nouns still present.** Istanbul, Terry and Mercury, plus Earth, which is borderline. Their capitalization evidence is too thin to reject them.
- **Borderline abstract answers still present:** Space, Line, Orbit, Support, Diet and Stigma. These have concrete WordNet senses and some physical crowd statements.
- **Clue spelling, grammar, mixed meanings and missing clues** are left for editorial review, as instructed.
