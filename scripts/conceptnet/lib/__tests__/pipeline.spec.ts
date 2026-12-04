import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCORE_CORRECT, SCORE_NONE } from "../../../../src/constants/relatedness.ts";
import { ratingFromCode } from "../../../../src/logic/relatedness.ts";
import { SETTINGS, TEMPERATURE } from "../../config.ts";
import type { Edge } from "../edges.ts";
import { LeakageChecker, splitCompound, type Morphology } from "../leakage.ts";
import { CLUE_SOURCES } from "../../config.ts";
import { clueSourceFilter } from "../edges.ts";
import {
  acceptedAnswers, addToIndex, confirmingContributors, duplicateOf, indexGames,
  isOutgoingClueEdge, type FormEdge,
} from "../rules.ts";
import { overlaps, padClues, selectClues, type Selectable, type SelectionRules } from "../select.ts";
import { isUnsuitableAnswer, unsuitableReason } from "../family.ts";
import { answerPriority, answerRejection, isCategoryStatement, isMixed, traverseCategories, type AnswerFacts, type AnswerRules } from "../discovery.ts";
import { ABSTRACT_SENSES, CONFLICTING_KINDS, NON_CATEGORY_WORDS, SENSE_KINDS } from "../../config.ts";
import { appTemperature, buildRatings, conceptNetTemperature, normalizeSimilarity } from "../temperature.ts";
import { checkWords, naturalClue, thirdPerson, wordingOf, type ClueRelation } from "../text.ts";

// A small stand-in for the ConceptNet morphology (FormOf/DerivedFrom and known terms).
const ROOTS: Record<string, string[]> = { octopi: ["octopus"], backpacking: ["backpack"], teeth: ["tooth"] };
const TERMS = new Set(["light", "house", "tea", "pot", "cup", "back", "pack", "car", "pet", "cat", "log", "eight", "arm", "butter", "fly"]);
const morphology: Morphology = { rootsOf: (w) => ROOTS[w] ?? [], isTerm: (w) => TERMS.has(w) };
const leaks = (answer: string, clue: string, forms: string[] = []) => new LeakageChecker(answer, morphology, forms).leak(clue) !== null;

describe("answer leakage", () => {
  it("rejects exact matches, plurals, and irregular plurals", () => {
    expect(leaks("cat", "Cat")).toBe(true);
    expect(leaks("cat", "Cats")).toBe(true);
    expect(leaks("octopus", "Octopi")).toBe(true);
    expect(leaks("mouse", "Mice", ["mouse", "mice"])).toBe(true);
  });

  it("rejects the whole candidate when any word leaks, never salvaging the rest", () => {
    expect(leaks("honey", "honey cake")).toBe(true);
    expect(leaks("octopus", "giant octopus")).toBe(true);
    expect(leaks("butterfly", "butterfly wings")).toBe(true);
    expect(leaks("teapot", "tea kettle")).toBe(true);
    expect(leaks("lighthouse", "light tower")).toBe(true);
  });

  it("rejects compound components and clue words containing them", () => {
    for (const clue of ["Pot", "Brews tea", "Teacup"]) expect(leaks("teapot", clue)).toBe(true);
    for (const clue of ["Light", "House"]) expect(leaks("lighthouse", clue)).toBe(true);
    for (const clue of ["Back", "Pack", "Backpacking"]) expect(leaks("backpack", clue)).toBe(true);
  });

  it("does not reject unrelated words that merely contain the same letters", () => {
    expect(leaks("cat", "Catalog")).toBe(false);
    expect(leaks("arm", "Charm")).toBe(false);
    expect(leaks("teapot", "Spout")).toBe(false);
  });

  it("splits closed compounds only into known terms", () => {
    expect(splitCompound("lighthouse", morphology)).toEqual(["light", "house"]);
    expect(splitCompound("catalog", morphology)).toEqual([]);
  });
});

const edge = (over: Partial<Edge>): Edge => ({
  relation: "HasA", startUri: "/c/en/dog", endUri: "/c/en/four_legs", start: "dog", end: "four legs",
  startPos: "", endPos: "", weight: 1, license: "cc:by/4.0", dataset: "/d/conceptnet/4/en", surfaceText: "", sources: "[]", ...over,
});

describe("relationship direction", () => {
  it("accepts only approved outgoing edges whose start node is exactly the answer", () => {
    expect(isOutgoingClueEdge(edge({}), "dog")).toBe(true);
    // Incoming: the answer is the end node.
    expect(isOutgoingClueEdge(edge({ start: "cat", end: "dog" }), "dog")).toBe(false);
    // A compound that merely contains the answer.
    expect(isOutgoingClueEdge(edge({ start: "honey cake", end: "cake" }), "honey")).toBe(false);
    // Reverse PartOf, similarity, and morphology relations are not clue sources.
    for (const relation of ["PartOf", "RelatedTo", "Synonym", "FormOf", "DerivedFrom", "NotHasProperty"]) {
      expect(isOutgoingClueEdge(edge({ relation }), "dog")).toBe(false);
    }
    // Another sense of the word (verb).
    expect(isOutgoingClueEdge(edge({ startPos: "v" }), "dog")).toBe(false);
  });
});

describe("clue text", () => {
  it("recovers the contributor's wording from the surface text", () => {
    expect(wordingOf(edge({ end: "dog house", surfaceText: "You are likely to find [[a dog]] in [[a dog house]]" }), "end")).toEqual({ text: "dog house", span: "a dog house" });
    expect(wordingOf(edge({ end: "hotel", surfaceText: "Somewhere [[a dog]] can be is [[at hotel]]" }), "end").text).toBe("hotel");
  });

  it("uses the bare label, keeping a wrapper only for a lone verb", () => {
    const isVerb = (w: string) => ["bark", "cut", "swim", "catch"].includes(w);
    expect(naturalClue("HasA", "four legs", isVerb)).toBe("Four legs");
    expect(naturalClue("UsedFor", "companionship", isVerb)).toBe("Companionship");
    expect(naturalClue("CapableOf", "catch a mouse", isVerb)).toBe("Catches a mouse");
    expect(naturalClue("UsedFor", "cut paper", isVerb)).toBe("Cuts paper");
    expect(naturalClue("UsedFor", "water-skiing", isVerb)).toBe("Water-skiing");
    expect(naturalClue("CapableOf", "bark", isVerb)).toBe("Can bark");
    expect(naturalClue("UsedFor", "cut", isVerb)).toBe("Used to cut");
  });

  it("rejects pronouns but allows negations and comparisons", () => {
    expect(checkWords("answer to its master").ok).toBe(false);
    expect(checkWords("not fly").ok).toBe(true);
    expect(checkWords("larger than a cat").ok).toBe(true);
    expect(checkWords("four legs").ok).toBe(true);
  });

  it("phrases a negated ability as Can't", () => {
    expect(naturalClue("CapableOf", "not fly", () => true)).toBe("Can't fly");
    expect(naturalClue("CapableOf", "cannot swim", () => true)).toBe("Can't swim");
    expect(naturalClue("HasProperty", "not alive", () => true)).toBe("Not alive");
  });
});

describe("answer and source rules", () => {
  const form = (f: string, dataset: string, formPos = "", lemmaPos = ""): FormEdge => ({ form: f, lemma: "knife", formPos, lemmaPos, dataset });

  it("accepts noun forms attested in two Wiktionary editions, never invented plurals", () => {
    const forms = [
      form("knives", "/d/wiktionary/en", "n"),
      form("knives", "/d/wiktionary/de", "", "n"),
      form("knifes", "/d/wiktionary/en", "n"), // one edition only
      form("knifed", "/d/wiktionary/en", "v"), // verb form
      form("knifed", "/d/wiktionary/fr", "v"),
    ];
    expect(acceptedAnswers("knife", forms)).toEqual(["knife", "knives"]);
    expect(acceptedAnswers("knife", [])).toEqual(["knife"]);
  });

  it("counts confirmation only on the exact answer, relationship, and clue", () => {
    const sources = (...names: string[]) => JSON.stringify(names.map((n) => ({ contributor: `/s/contributor/omcs/${n}` })));
    const edges = [
      edge({ sources: sources("ann") }),
      edge({ start: "cat", sources: sources("bob", "cy") }), // another concept sharing "four legs"
      edge({ relation: "UsedFor", end: "four legs", sources: sources("dee") }), // another relationship
      edge({ startUri: "/c/en/dog/n", sources: sources("ann", "eve") }), // same assertion, noun-tagged node
    ];
    expect(confirmingContributors(edges, "dog", "HasA", "four legs")).toBe(2);
    expect(confirmingContributors(edges.slice(0, 3), "dog", "HasA", "four legs")).toBe(1);
  });

  it("takes clues only from crowd-sourced HasA, UsedFor, CapableOf, and HasProperty edges", () => {
    const cols = (dataset: string, license: string) => ["/c/en/dog", "/c/en/x", "1", license, dataset];
    expect(clueSourceFilter("HasA", CLUE_SOURCES)(cols("/d/conceptnet/4/en", "cc:by/4.0"))).toBe(true);
    for (const relation of ["UsedFor", "CapableOf", "HasProperty"]) expect(clueSourceFilter(relation, CLUE_SOURCES)(cols("/d/conceptnet/4/en", "cc:by/4.0"))).toBe(true);
    for (const relation of ["IsA", "AtLocation", "MadeOf", "PartOf"]) expect(clueSourceFilter(relation, CLUE_SOURCES)(cols("/d/conceptnet/4/en", "cc:by/4.0"))).toBe(false);
    expect(clueSourceFilter("IsA", CLUE_SOURCES)(cols("/d/wordnet/3.1", "cc:by/4.0"))).toBe(false);
    expect(clueSourceFilter("UsedFor", CLUE_SOURCES)(cols("/d/wordnet/3.1", "cc:by/4.0"))).toBe(false);
    expect(clueSourceFilter("IsA", CLUE_SOURCES)(cols("/d/dbpedia/en", "cc:by-sa/4.0"))).toBe(false);
    expect(clueSourceFilter("IsA", CLUE_SOURCES)(cols("/d/wiktionary/en", "cc:by-sa/4.0"))).toBe(false);
    expect(clueSourceFilter("IsA", CLUE_SOURCES)(cols("/d/opencyc", "cc:by/4.0"))).toBe(false);
  });

});

describe("production duplicate prevention (games.json is the only source of existing answers)", () => {
  const production = [
    { id: "piano", answer: "Piano", acceptedAnswers: ["piano", "pianos"] },
    { id: "ice-cream", answer: "Ice Cream", acceptedAnswers: [] },
  ];

  it("rejects repeated ids, answers, and normalized accepted answers", () => {
    const index = indexGames(production);
    expect(duplicateOf({ id: "piano", answer: "Grand Piano", acceptedAnswers: [] }, index)).toBe("duplicate id");
    expect(duplicateOf({ id: "piano-2", answer: " PIANO ", acceptedAnswers: [] }, index)).toBe("duplicate answer");
    expect(duplicateOf({ id: "keyboard", answer: "Keyboard", acceptedAnswers: ["Pianos"] }, index)).toBe("duplicate accepted answer");
    expect(duplicateOf({ id: "icecream", answer: "ice  cream", acceptedAnswers: [] }, index)).toBe("duplicate answer");
    expect(duplicateOf({ id: "violin", answer: "Violin", acceptedAnswers: ["violins"] }, index)).toBeNull();
  });

  it("catches duplicates within a batch once a game is added", () => {
    const index = indexGames(production);
    addToIndex(index, { id: "violin", answer: "Violin", acceptedAnswers: ["violin", "violins"] });
    expect(duplicateOf({ id: "fiddle", answer: "Fiddle", acceptedAnswers: ["violins"] }, index)).toBe("duplicate accepted answer");
  });

  it("does not depend on clue-provenance.json for existing answers", () => {
    const source = readFileSync(join(__dirname, "..", "..", "validate.ts"), "utf8") + readFileSync(join(__dirname, "..", "..", "generate.ts"), "utf8");
    expect(source).not.toMatch(/readFileSync\([^)]*clue-provenance/);
    expect(source).toMatch(/indexGames\(JSON\.parse\(readFileSync\(PRODUCTION_GAMES/);
  });
});

const RULES: SelectionRules = SETTINGS;
const clue = (text: string, relation: ClueRelation, fanIn: number, contributors = 1, synonyms: string[] = []): Selectable => ({
  text, relation, label: text.toLowerCase(), contributors, fanIn, stems: text.toLowerCase().split(" "), synonyms,
});

describe("clue selection", () => {
  const pool = [
    clue("Can bark", "CapableOf", 3, 16),
    clue("Four legs", "HasA", 8, 5),
    clue("Companionship", "UsedFor", 20, 6),
    clue("Fleas", "HasA", 4, 4),
    clue("Wag its tail", "CapableOf", 12, 3),
    clue("Loyal", "HasProperty", 9, 2),
    clue("Guarding a house", "UsedFor", 40, 1),
  ];

  it("picks six distinct clues: a recognizable moderate opener and a strong defining final clue", () => {
    const picked = selectClues(pool, RULES);
    expect(picked).toHaveLength(6);
    expect(picked[5]?.text).toBe("Can bark"); // confirmed, rarest
    expect(picked[0]?.text).toBe("Four legs"); // confirmed, fan-in 2-15, most contributors left
    expect(picked.map((c) => c.text)).not.toContain("Guarding a house"); // weakest clue left out
  });

  it("ranks the final clue by confirmation before rarity", () => {
    const picked = selectClues([...pool, clue("Wet nose", "HasA", 1, 1)], RULES);
    expect(picked[5]?.text).toBe("Can bark");
  });

  it("allows all six clues from one relationship, with no limits or diversity requirement", () => {
    const parts = ["Fur", "Tail", "Paws", "Collar", "Whiskers", "Snout"].map((t, i) => clue(t, "HasA", 3 + i, 2));
    const picked = selectClues([...parts, clue("Weak extra", "UsedFor", 50, 1)], RULES);
    expect(picked.every((c) => c.relation === "HasA")).toBe(true);
  });

  it("rejects exact, root, and synonym duplicates", () => {
    expect(overlaps(clue("Lid", "HasA", 3), clue("lid", "UsedFor", 3))).toBe(true);
    expect(overlaps(clue("Has teeth", "HasA", 3), clue("Sharp teeth", "HasA", 3))).toBe(true);
    expect(overlaps(clue("Used to sleep", "UsedFor", 3, 1, ["rest"]), clue("Used to rest", "UsedFor", 3))).toBe(true);
    expect(overlaps(clue("Fleas", "HasA", 3), clue("Fur", "HasA", 3))).toBe(false);
    const sleepy = [clue("Used to sleep", "UsedFor", 3, 3, ["rest"]), clue("Used to rest", "UsedFor", 4, 3), ...["Lobby", "Pool", "Bar", "Gym"].map((t) => clue(t, "HasA", 5))];
    const chosen = selectClues(sleepy, RULES).map((c) => c.text);
    expect(chosen).toHaveLength(5); // never filled with the duplicate
    expect(chosen.filter((t) => t.startsWith("Used to"))).toHaveLength(1);
  });

  it("ranks generic (widely shared) clues last instead of rejecting them", () => {
    const parts = ["Fur", "Tail", "Paws", "Collar", "Whiskers"].map((t, i) => clue(t, "HasA", 3 + i, 2));
    const picked = selectClues([clue("Breathes air", "CapableOf", 300, 9), ...parts], RULES).map((c) => c.text);
    expect(picked).toHaveLength(6); // still used when needed
    expect(picked[0]).not.toBe("Breathes air");
    expect(picked[5]).not.toBe("Breathes air");
  });

  it("treats agreement and specificity as preferences: unconfirmed, widely shared pools still fill", () => {
    const pool = ["Fur", "Tail", "Paws", "Collar", "Whiskers", "Snout"].map((t) => clue(t, "HasA", 25, 1));
    expect(selectClues(pool, RULES)).toHaveLength(6);
  });

  it("returns fewer than six clues for a thin pool and none for an empty one", () => {
    expect(selectClues([clue("Fur", "HasA", 30), clue("Bark", "CapableOf", 3)], RULES)).toHaveLength(2);
    expect(selectClues([], RULES)).toEqual([]);
  });

  it("pads a preview tuple with empty strings at the end", () => {
    expect(padClues(["A", "B"])).toEqual(["A", "B", "", "", "", ""]);
    expect(padClues([])).toEqual(["", "", "", "", "", ""]);
  });
});

describe("descriptive phrasing", () => {
  it("conjugates verbs in the third person", () => {
    expect(thirdPerson("coat")).toBe("coats");
    expect(thirdPerson("catch")).toBe("catches");
    expect(thirdPerson("carry")).toBe("carries");
    expect(thirdPerson("have")).toBe("has");
    expect(thirdPerson("go")).toBe("goes");
  });
});

describe("family-friendly filter", () => {
  it("matches words, plurals, prefixes, and phrases, not innocent substrings", () => {
    expect(unsuitableReason("making love")).not.toBeNull();
    expect(unsuitableReason("sexual pleasure")).not.toBeNull();
    expect(unsuitableReason("drinking beers")).not.toBeNull();
    expect(unsuitableReason("impress a date")).not.toBeNull();
    expect(unsuitableReason("writing letters")).toBeNull();
    expect(unsuitableReason("class")).toBeNull(); // contains "ass"
    expect(unsuitableReason("button")).toBeNull(); // contains "butt"
  });

  it("rejects unsuitable answers by root without catching unrelated words", () => {
    expect(isUnsuitableAnswer("rifle", ["rifle"])).toBe(true);
    expect(isUnsuitableAnswer("rifles", ["rifle"])).toBe(true);
    expect(isUnsuitableAnswer("rum", ["rum"])).toBe(true);
    expect(isUnsuitableAnswer("rumble", ["rum"])).toBe(false);
  });
});

describe("answer discovery", () => {
  const seeds = { animal: { kind: "living" as const, terms: ["animal"] }, tool: { kind: "artifact" as const, terms: ["tool"] } };
  const links = [
    { child: "mammal", parent: "animal" },
    { child: "bat", parent: "mammal", childSense: "animal" },
    { child: "bat", parent: "tool", childSense: "artifact" },
    { child: "bat", parent: "animal", childSense: "artifact" }, // other meaning: not followed from animal
    { child: "hammer", parent: "tool" },
  ];

  it("traverses IsA hierarchies downward and discovers subcategories", () => {
    const h = traverseCategories(links, seeds, SENSE_KINDS, 6);
    expect(h.members.get("bat")?.seeds.get("animal")).toBe(2);
    expect(h.members.get("hammer")?.seeds.get("tool")).toBe(1);
    expect(h.subcategories.has("mammal")).toBe(true);
  });

  it("detects words with conflicting meanings", () => {
    expect(isMixed(["living", "artifact"], CONFLICTING_KINDS)).toBe(true);
    expect(isMixed(["artifact"], CONFLICTING_KINDS)).toBe(false);
  });

  const facts = (over: Partial<AnswerFacts>): AnswerFacts => ({
    term: "hammer", inDictionary: true, senseCounts: { artifact: 24, act: 5 }, mythical: false, inflected: false, fragment: false,
    pos: { n: 70, v: 28, a: 0, r: 0 }, capitalized: { upper: 0, lower: 3 }, isa: { total: 4, abstract: 0, person: 0, proper: 0 },
    physical: { total: 85, physical: 11 }, unsuitable: false, ...over,
  });
  const rules: AnswerRules = {
    senseKinds: SENSE_KINDS, abstractSenses: ABSTRACT_SENSES, properNounShare: 0.5, verbShare: 1.5,
    crowdConsensusShare: 0.5, crowdMinStatements: 2, physicalMinShare: 0.03, physicalMinStatements: 5,
  };
  const reject = (over: Partial<AnswerFacts>) => answerRejection(facts(over), rules);

  it("counts only actual category statements as category evidence", () => {
    expect(isCategoryStatement("hoofed mammal", NON_CATEGORY_WORDS)).toBe(true);
    expect(isCategoryStatement("building", NON_CATEGORY_WORDS)).toBe(true);
    expect(isCategoryStatement("bigger than person", NON_CATEGORY_WORDS)).toBe(false);
    expect(isCategoryStatement("growling at man", NON_CATEGORY_WORDS)).toBe(false);
    expect(isCategoryStatement("common name for h2o", NON_CATEGORY_WORDS)).toBe(false);
  });

  it("keeps familiar concrete nouns that also have verb or other uses", () => {
    expect(reject({})).toBeNull();
    expect(reject({ term: "book", senseCounts: { artifact: 16, communication: 32 }, pos: { n: 561, v: 34, a: 0, r: 0 }, physical: { total: 462, physical: 102 } })).toBeNull();
    expect(reject({ term: "building", senseCounts: { artifact: 78, act: 1 }, pos: { n: 226, v: 2, a: 0, r: 0 } })).toBeNull();
    expect(reject({ term: "school", senseCounts: { group: 38, artifact: 6, cognition: 2, time: 4 }, pos: { n: 95, v: 16, a: 0, r: 0 } })).toBeNull();
    expect(reject({ term: "fire", senseCounts: { process: 8, act: 32, event: 12, artifact: 2, substance: 2 }, pos: { n: 115, v: 63, a: 3, r: 0 }, physical: { total: 145, physical: 9 } })).toBeNull();
  });

  it("never rejects on a single crowd-sourced classification", () => {
    expect(reject({ term: "horse", senseCounts: { animal: 36 }, isa: { total: 8, abstract: 0, person: 1, proper: 0 } })).toBeNull();
    expect(reject({ term: "water", senseCounts: { substance: 21, food: 7 }, isa: { total: 8, abstract: 0, person: 0, proper: 1 } })).toBeNull();
  });

  it("lowers the ranking for conflicting or questionable evidence instead", () => {
    const clean = answerPriority(100, facts({}), rules);
    expect(answerPriority(100, facts({ isa: { total: 4, abstract: 0, person: 1, proper: 0 } }), rules)).toBeLessThan(clean);
    expect(answerPriority(100, facts({ senseCounts: { artifact: 24, act: 50 } }), rules)).toBeLessThan(clean);
  });

  it("rejects abstract concepts, emotions, traits, and luck even inside a category", () => {
    const inCategory = { membership: { seeds: new Map([["decorative objects", 4]]), kinds: new Map([["artifact" as const, 0.2]]) } };
    expect(reject({ term: "fun", senseCounts: { communication: 7, act: 4, attribute: 1 }, ...inCategory })).toMatch(/abstract/);
    expect(reject({ term: "kindness", senseCounts: { act: 8, attribute: 6 }, ...inCategory })).toMatch(/abstract/);
    expect(reject({ term: "luck", senseCounts: { phenomenon: 7, state: 1 }, physical: { total: 9, physical: 0 }, ...inCategory })).toMatch(/physical/);
    expect(reject({ term: "patience", senseCounts: {}, isa: { total: 3, abstract: 2, person: 0, proper: 0 }, ...inCategory })).toMatch(/consensus/);
  });

  it("rejects human classifications, actions, descriptive words, and fragments", () => {
    expect(reject({ term: "lovers", inflected: true })).toMatch(/inflected/);
    expect(reject({ term: "partner", senseCounts: { person: 5 } })).toMatch(/person/);
    expect(reject({ term: "teacher", senseCounts: {}, isa: { total: 3, abstract: 0, person: 3, proper: 0 } })).toMatch(/person/);
    expect(reject({ term: "unicorn", senseCounts: { person: 1 }, mythical: true, physical: { total: 6, physical: 1 }, membership: { seeds: new Map([["mythical creatures", 1]]), kinds: new Map() } })).toBeNull();
    expect(reject({ term: "jog", senseCounts: { act: 5, shape: 1 }, pos: { n: 9, v: 25, a: 0, r: 0 } })).toMatch(/verb/);
    expect(reject({ term: "broken", senseCounts: {}, pos: { n: 11, v: 1, a: 68, r: 0 } })).toMatch(/adjective/);
    expect(reject({ term: "these", fragment: true })).toBe("grammatical fragment");
  });

  it("rejects proper nouns, inflected forms, and non-words", () => {
    expect(reject({ term: "paris", capitalized: { upper: 9, lower: 1 } })).toBe("proper noun");
    expect(reject({ term: "hammers", inflected: true })).toMatch(/inflected/);
    expect(reject({ term: "ice cream" })).toMatch(/single word/);
    expect(reject({ inDictionary: false })).toMatch(/dictionary/);
  });


});

describe("temperature from ConceptNet relatedness", () => {
  const t = TEMPERATURE.thresholds;

  it("applies fixed thresholds to clamped scores, without per-answer rescaling", () => {
    expect(normalizeSimilarity(-0.3)).toBe(0);
    expect(normalizeSimilarity(1.4)).toBe(1);
    expect(conceptNetTemperature(0.1, t)).toBe("cold");
    expect(conceptNetTemperature(0.25, t)).toBe("cool");
    expect(conceptNetTemperature(0.45, t)).toBe("warm");
    expect(conceptNetTemperature(0.7, t)).toBe("hot");
  });

  it("maps onto the app's temperature scale without changing the temperature", () => {
    for (const score of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1]) expect(appTemperature(score, t)).toBe(conceptNetTemperature(score, t));
  });

  it("marks accepted answers correct and leaves unknown guesses unscored (not cold)", () => {
    const ratings = buildRatings(["bee", "honey", "honeys", "piano", "wax"], [{ term: "bee", weight: 0.7 }, { term: "wax", weight: 0.3 }], ["honey", "honeys"], t);
    expect(ratingFromCode(ratings[0])).toBe("hot");
    expect(ratings[1]).toBe(SCORE_CORRECT);
    expect(ratings[2]).toBe(SCORE_CORRECT);
    expect(ratings[3]).toBe(SCORE_NONE);
    expect(ratingFromCode(ratings[3])).toBeNull();
    expect(ratingFromCode(ratings[4])).toBe("cool");
  });
});

describe("offline gameplay", () => {
  it("never calls the ConceptNet API from the app", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|vue)$/.test(name)) files.push(path);
      }
    };
    walk(join(__dirname, "..", "..", "..", "..", "src"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(readFileSync(file, "utf8")).not.toMatch(/conceptnet\.io/);
  });
});
