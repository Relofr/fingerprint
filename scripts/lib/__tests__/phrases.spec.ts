import { beforeAll, describe, expect, it } from "vitest";
import { definitionPhrases } from "../candidates.ts";
import { validationInputHash } from "../inputHash.ts";
import { Morphology } from "../morphology.ts";
import { extractPhrases, thirdPerson, type PhraseTools } from "../phrases.ts";
import { WordNet } from "../wordnet.ts";

let tools: PhraseTools;
beforeAll(() => {
  const wordnet = new WordNet();
  tools = { wordnet, morphology: new Morphology(wordnet, new Set()) };
});

const phrasesOf = (text: string, answer: string) => extractPhrases(text, answer, tools);

// Sentences from scripts/word-definitions.json; the expected phrases are not listed anywhere
// in the extraction logic.
describe("extractPhrases keeps meaningful phrases", () => {
  it.each([
    ["A waterbird with a broad flat bill and webbed feet.", "duck", "webbed feet"],
    ["A handheld tool with a heavy metal head fixed to the end of a wooden or fiberglass handle.", "hammer", "metal head"],
    ["A sea creature with eight arms covered in suckers.", "octopus", "eight arms"],
    ["A spiny desert plant that stores water in its thick stem.", "cactus", "stores water"],
    ["A navigation instrument with a magnetic needle that points north.", "compass", "points north"],
    ["A handheld tool used to drive nails.", "hammer", "drives nails"],
    ["A heavy object used to prevent a boat from drifting.", "anchor", "prevents drifting"],
    ["A soft cushion that supports your head in bed.", "pillow", "supports your head"],
    ["A coastal tower with a bright light that guides ships.", "lighthouse", "guides ships"],
    ["A bag carried on the back with shoulder straps.", "backpack", "shoulder straps"],
    ["rising from damp soil, rotting logs or forest leaf litter", "mushroom", "rotting logs"],
  ])("%s -> %s", (text, answer, phrase) => {
    expect(phrasesOf(text, answer)).toContain(phrase);
  });
});

describe("extractPhrases rejects fragments", () => {
  it.each([
    // Across a conjunction.
    ["It supports the head and neck while a person sleeps.", "pillow", "neck while"],
    // Across commas in a list.
    ["filled with feathers, down, foam or fiber", "pillow", "down foam"],
    // Subject + verb, detected from the following pronoun or determiner.
    ["Astronomers point it at the night sky.", "telescope", "astronomers point"],
    ["Zippers open its main compartment and smaller pockets.", "backpack", "zippers open"],
    // Subject + verb, detected from agreement with a singular determiner.
    ["a lightweight magnetized needle balances on a pivot", "compass", "needle balances"],
    // Plural first word: a subject, not a modifier.
    ["Gardeners, farmers and builders use one daily.", "wheelbarrow", "builders use"],
    // Passive participle with no object.
    ["Fishermen catch it in baited traps called pots.", "lobster", "called pots"],
  ])("%s -> not %s", (text, answer, fragment) => {
    expect(phrasesOf(text, answer)).not.toContain(fragment);
  });

  it("never crosses punctuation", () => {
    const phrases = phrasesOf("filled with feathers, down, foam or fiber and covered with a removable fabric case", "pillow");
    expect(phrases).toEqual(["fabric case"]);
  });
});

describe("thirdPerson", () => {
  it.each([
    ["drive", "drives"],
    ["push", "pushes"],
    ["carry", "carries"],
    ["play", "plays"],
  ])("%s -> %s", (base, form) => expect(thirdPerson(base)).toBe(form));
});

describe("validationInputHash", () => {
  const answers = [{ word: "duck", definition: "A waterbird.", description: "A plump waterbird." }];
  it("is stable for the same inputs", () => {
    expect(validationInputHash(answers)).toBe(validationInputHash(structuredClone(answers)));
  });
  it("changes when a description, definition, or word changes", () => {
    const base = validationInputHash(answers);
    expect(validationInputHash([{ ...answers[0]!, description: "A small waterbird." }])).not.toBe(base);
    expect(validationInputHash([{ ...answers[0]!, definition: "A bird." }])).not.toBe(base);
    expect(validationInputHash([...answers, { word: "goose", definition: "A bird.", description: null }])).not.toBe(base);
  });
});

describe("definitionPhrases", () => {
  it("splits content words on whitespace", () => {
    expect(definitionPhrases("A flying insect with a slender body, fluttering through gardens.", "butterfly").words).toEqual([
      "flying", "insect", "slender", "body", "fluttering", "through", "gardens",
    ]);
  });
});
