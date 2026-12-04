// SCOWL size levels (via the wordlist-english package): the smallest SCOWL list a word
// appears in, from 10 (most common) to 70 (largest list shipped by the package). SCOWL's
// levels come from frequency classes and dictionary agreement, so they work as a soft
// familiarity signal for words that are recognizable but rare in corpora ("tentacle" is
// level 35) and for technical words ("extravasation" is level 70). Same source and
// license as the bundled guess dictionary (see THIRD_PARTY_NOTICES.md).
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const LEVELS = [10, 20, 35, 40, 50, 55, 60, 70];
const VARIANTS = ["english", "american", "british"];

/** word -> smallest SCOWL level it appears at. Words absent from every list are not included. */
export function loadScowlLevels(): Map<string, number> {
  const require = createRequire(import.meta.url);
  const directory = dirname(require.resolve("wordlist-english/package.json"));
  const levels = new Map<string, number>();
  for (const level of LEVELS) {
    for (const variant of VARIANTS) {
      const file = join(directory, `${variant}-words-${level}.json`);
      if (!existsSync(file)) continue;
      for (const word of JSON.parse(readFileSync(file, "utf8")) as string[]) {
        const key = word.toLowerCase();
        if (!levels.has(key)) levels.set(key, level);
      }
    }
  }
  return levels;
}
