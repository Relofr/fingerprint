import { describe, expect, it } from "vitest";
import { loadWordList } from "../common.ts";
import { Morphology } from "../morphology.ts";
import { isFeaturePhrase, isVerbObjectPhrase, SenseTypes } from "../relations.ts";
import { WordNet, type Synset } from "../wordnet.ts";

const wordnet = new WordNet();
const morphology = new Morphology(wordnet, await loadWordList("src/data/dictionary/words.txt"));
const types = new SenseTypes(wordnet);

/** A noun sense of `lemma` whose gloss contains `glossIncludes`. */
function sense(lemma: string, glossIncludes: string): Synset {
  const found = wordnet
    .senses(lemma, "noun")
    .map((s) => wordnet.synset(s.id))
    .find((s) => s.gloss.includes(glossIncludes));
  if (!found) throw new Error(`no sense of ${lemma} with "${glossIncludes}"`);
  return found;
}

describe("organisms, parts, and life stages", () => {
  it("treats anatomical parts as parts, not competing animals (webbed feet, tentacle)", () => {
    for (const part of [sense("foot", "vertebrates"), sense("tentacle", "prehensile"), sense("wing", "flying")]) {
      expect(types.isPart(part)).toBe(true);
      expect(types.isOrganism(part)).toBe(false);
    }
  });

  it("treats whole animals as organisms (gull for penguin)", () => {
    expect(types.isOrganism(sense("goose", "web-footed"))).toBe(true);
  });

  it("recognizes life stages (caterpillar)", () => {
    expect(types.isLifeStage(sense("caterpillar", "larva"))).toBe(true);
  });
});

describe("definition phrases", () => {
  const cactus = ["A spiny desert plant that stores water in its thick stem."];
  const compass = ["A navigation instrument with a magnetic needle that points north."];
  const lighthouse = ["A coastal tower with a bright light that guides ships."];
  const hammer = ["A handheld tool used to drive nails."];
  const duck = ["A waterbird with a broad flat bill and webbed feet."];
  const backpack = ["A bag carried on the back with shoulder straps."];

  it("classifies verb-object phrases as actions (stores water, points north, guides ships, drive nails)", () => {
    expect(isVerbObjectPhrase("stores water", cactus, wordnet, morphology)).toBe(true);
    expect(isVerbObjectPhrase("points north", compass, wordnet, morphology)).toBe(true);
    expect(isVerbObjectPhrase("guides ships", lighthouse, wordnet, morphology)).toBe(true);
    expect(isVerbObjectPhrase("drive nails", hammer, wordnet, morphology)).toBe(true);
  });

  it("does not treat descriptive noun phrases as actions", () => {
    expect(isVerbObjectPhrase("webbed feet", duck, wordnet, morphology)).toBe(false);
    expect(isVerbObjectPhrase("shoulder straps", backpack, wordnet, morphology)).toBe(false);
    expect(isVerbObjectPhrase("thick stem", cactus, wordnet, morphology)).toBe(false);
    expect(isVerbObjectPhrase("desert plant", cactus, wordnet, morphology)).toBe(false);
  });

  it("recognizes features introduced by 'with' (webbed feet, shoulder straps)", () => {
    expect(isFeaturePhrase("webbed feet", duck)).toBe(true);
    expect(isFeaturePhrase("shoulder straps", backpack)).toBe(true);
    expect(isFeaturePhrase("magnetic needle", compass)).toBe(true);
    expect(isFeaturePhrase("stores water", cactus)).toBe(false);
  });
});
