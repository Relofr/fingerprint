import { describe, expect, it } from "vitest";
import { SCORING } from "../../config.ts";
import { clueStrength, evidenceStrength, fitStrengthModel, type StrengthFeatures } from "../strength.ts";

const settings = SCORING.strength;

const features = (overrides: Partial<StrengthFeatures> = {}): StrengthFeatures => ({
  relevance: 0.5,
  specificity: 0.5,
  familiarity: 0.6,
  descriptive: 1,
  phrase: 0,
  definition: 0,
  crossAnswers: 0,
  ...overrides,
});

/** Training data where evidence rises with relevance (what the cached data shows). */
const samples = Array.from({ length: 200 }, (_, i) => {
  const relevance = (i % 20) / 20;
  return { features: features({ relevance }), reverse: { strength: relevance * 0.6, share: relevance * 0.15 } };
});
const model = fitStrengthModel(samples, settings);

describe("unified clue strength", () => {
  it("is calibrated on clues with reverse evidence", () => {
    const low = model.predict(features({ relevance: 0.1 }));
    const high = model.predict(features({ relevance: 0.9 }));
    expect(high).toBeGreaterThan(low);
    expect(high).toBeCloseTo(evidenceStrength({ strength: 0.54, share: 0.135 }, settings), 1);
  });

  it("treats missing reverse evidence as missing, not as a fixed value", () => {
    const weakPhrase = clueStrength(features({ relevance: 0.3, phrase: 1, definition: 1 }), null, model, settings);
    const strongPhrase = clueStrength(features({ relevance: 0.9, phrase: 1, definition: 1 }), null, model, settings);
    expect(weakPhrase.source).toBe("estimate");
    expect(strongPhrase.value).toBeGreaterThan(weakPhrase.value);
    expect(weakPhrase.value).not.toBeCloseTo(0.29, 2);
  });

  it("ranks a word with strong reverse evidence above a mediocre phrase (quack vs short legs)", () => {
    const quack = clueStrength(features({ relevance: 0.9 }), { strength: 0.6, share: 0.1 }, model, settings);
    const shortLegs = clueStrength(features({ relevance: 0.6, phrase: 1, definition: 1 }), null, model, settings);
    expect(quack.source).toBe("evidence");
    expect(quack.value).toBeGreaterThan(shortLegs.value);
  });

  it("weakens clues shared with other answers", () => {
    const alone = clueStrength(features({ crossAnswers: 0 }), null, model, settings).value;
    const shared = clueStrength(features({ crossAnswers: 2 }), null, model, settings).value;
    expect(shared).toBeLessThan(alone);
  });
});
