import { describe, expect, it } from "vitest";
import { CHARACTERISTIC_TYPES, DESCRIPTIVE_TYPES, SELECTION, type RelationshipType } from "../../config.ts";
import { cumulativeStrength, isDefinitionOnly, selectGame, type SelectableClue, type SelectionSettings } from "../selection.ts";

const settings: SelectionSettings = { ...SELECTION, characteristicTypes: CHARACTERISTIC_TYPES, descriptiveTypes: DESCRIPTIVE_TYPES };

function clue(word: string, type: RelationshipType, strength: number, extra: Partial<SelectableClue> = {}): SelectableClue {
  return {
    word,
    relationshipType: type,
    describesAnswer: true,
    endpoints: ["rel_trg"],
    partsOfSpeech: ["n"],
    roots: [word.replace(/s$/, "")],
    quality: 0.8,
    strength,
    familiarity: 0.8,
    relevance: 0.8,
    ...extra,
  };
}

/** Unrelated words are dissimilar; only exact matches are "the same". */
const similarity = (a: SelectableClue, b: SelectableClue) => (a.word === b.word ? 1 : 0.1);

describe("definition-clue limit", () => {
  it("counts only clues sourced exclusively from the definition", () => {
    expect(isDefinitionOnly(clue("magnetic", "physical_feature", 0.3, { endpoints: ["rel_trg", "definition"] }))).toBe(false);
    expect(isDefinitionOnly(clue("points north", "function", 0.2, { endpoints: ["definition"] }))).toBe(true);
  });

  it("allows several definition-corroborated words (magnetic, needle, north, wick)", () => {
    const corroborated = ["magnetic", "needle", "north", "wick"].map((word, i) =>
      clue(word, i % 2 ? "function" : "physical_feature", 0.1 + i * 0.05, { endpoints: ["rel_trg", "definition"] }),
    );
    const pool = [
      ...corroborated,
      clue("orientation", "context", 0.05),
      clue("bearing", "habitat", 0.25),
      clue("instrument", "category", 0.1),
    ];
    const result = selectGame(pool, similarity, settings);
    expect(result.failure).toBeNull();
    const chosen = result.picks.map((pick) => pick.clue.word);
    expect(chosen.filter((word) => ["magnetic", "needle", "north", "wick"].includes(word)).length).toBeGreaterThanOrEqual(3);
  });
});

describe("selection sequence", () => {
  const pool = [
    // The best-quality opener shares a root with every possible final clue (umbrella's "canopy").
    clue("canopy", "category", 0.1, { quality: 0.95, roots: ["canopi"] }),
    clue("folding canopy", "function", 0.3, { roots: ["fold", "canopi"] }),
    clue("collapsible canopy", "physical_feature", 0.28, { roots: ["collaps", "canopi"] }),
    clue("rain", "habitat", 0.1),
    clue("handle", "physical_feature", 0.12),
    clue("shelter", "function", 0.14),
    clue("parasol", "synonym", 0.12),
    clue("spokes", "physical_feature", 0.08),
  ];

  it("reserves the final clue first, so a conflicting first clue cannot sink the game", () => {
    const result = selectGame(pool, similarity, settings);
    expect(result.failure).toBeNull();
    expect(result.picks.at(-1)?.clue.word).toMatch(/canopy/);
    expect(result.picks[0]?.clue.word).not.toBe("canopy");
  });

  it("retries with the next final clue when the first one cannot be completed", () => {
    // The strongest final clue conflicts with every other descriptive clue; the next one works.
    const blocked = [...pool, clue("rain canopy", "physical_feature", 0.5, { roots: ["rain", "handl", "shelter", "spoke", "fold", "collaps"] })];
    const result = selectGame(blocked, similarity, settings);
    expect(result.failure).toBeNull();
    expect(result.attempts).toBeGreaterThan(1);
  });

  it("puts the final clue last, the first clue first, and orders the middle by strength", () => {
    const result = selectGame(pool, similarity, settings);
    const middle = result.picks.slice(1, -1).map((pick) => pick.clue.strength);
    expect(result.picks[0]?.role).toBe("opener");
    expect(result.picks.at(-1)?.role).toBe("closer");
    expect(middle).toEqual([...middle].sort((a, b) => a - b));
    expect(result.picks[0]!.clue.strength).toBeLessThan(result.picks.at(-1)!.clue.strength);
  });

  it("does not let unknown or similar-entity clues satisfy the descriptive quota", () => {
    const weak = [
      clue("closer", "physical_feature", 0.4),
      clue("opener", "physical_feature", 0.1),
      ...["a", "b", "c", "d"].map((w) => clue(`unknown ${w}`, "unknown", 0.1, { roots: [w] })),
      clue("other bird", "physical_feature", 0.1, { describesAnswer: false, roots: ["other"] }),
    ];
    const result = selectGame(weak, similarity, settings);
    expect(result.failure).toMatch(/descriptive|characteristic/);
  });

  it("skips rather than forcing a game when no final clue is strong enough", () => {
    const result = selectGame(pool.map((c) => ({ ...c, strength: 0.05 })), similarity, settings);
    expect(result.failure).toMatch(/diagnostic enough to finish/);
  });

  it("lets an accurate descriptive clue finish without association evidence, ordered last", () => {
    const weak = pool.map((c) => ({ ...c, strength: Math.min(c.strength, 0.15) }));
    const descriptive = { ...weak.find((c) => c.relationshipType === "physical_feature")!, descriptive: 0.45 };
    const result = selectGame(weak.map((c) => (c.word === descriptive.word ? descriptive : c)), similarity, settings);
    expect(result.failure).toBeNull();
    expect(result.picks.at(-1)?.clue.word).toBe(descriptive.word);
  });
});

describe("cumulative strength", () => {
  it("increases with each clue and discounts redundant clues", () => {
    const a = clue("a", "physical_feature", 0.3);
    const b = clue("b", "function", 0.3);
    const distinct = cumulativeStrength([a, b], () => 0, 0.8);
    const redundant = cumulativeStrength([a, b], () => 1, 0.8);
    expect(distinct[1]).toBeGreaterThan(distinct[0] ?? 0);
    expect(redundant[1]).toBeLessThan(distinct[1] ?? 0);
  });
});

describe("rare-sense handling", () => {
  it("is a validation penalty, never a game-pool exclusion (cap, ink, quack)", () => {
    expect(SELECTION.excludeReasons).not.toContain("secondary_sense");
  });
});
