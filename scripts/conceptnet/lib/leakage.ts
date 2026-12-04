// Answer-leakage detection. A clue leaks when any of its words shares a meaningful root
// with the answer: the answer itself, its inflections (including irregular forms from
// ConceptNet FormOf, "octopi"), words derived from it (DerivedFrom), alternate spellings
// that stem alike, and the components of a compound answer ("light" and "house" for
// lighthouse; "tea" rejects "teacup" for teapot). Roots are compared as whole stems, never
// as substrings, so "cat" does not reject "catalog".
//
// FormOf/DerivedFrom come from Wiktionary (CC BY-SA). They are used only to reject clues
// and never appear in generated output.
import { stemmer } from "stemmer";
import { tokens } from "./text.ts";

export interface Morphology {
  /** Lemma(s) a word is a form of (FormOf), and words it derives from (DerivedFrom). */
  rootsOf(word: string): readonly string[];
  /** Whether a word is a known English term (for splitting closed compounds). */
  isTerm(word: string): boolean;
}

const MIN_COMPONENT = 3;

/** "lighthouse" -> ["light", "house"] when both halves are known terms (longest left half first). */
export function splitCompound(word: string, morphology: Morphology): string[] {
  if (word.includes(" ")) return word.split(" ");
  for (let i = word.length - MIN_COMPONENT; i >= MIN_COMPONENT; i--) {
    const left = word.slice(0, i);
    const right = word.slice(i);
    if (morphology.isTerm(left) && morphology.isTerm(right)) return [left, right];
  }
  return [];
}

/** Every stem a word stands for: itself, its FormOf/DerivedFrom roots, and their stems. */
function stemsOf(word: string, morphology: Morphology): Set<string> {
  const stems = new Set<string>([word, stemmer(word)]);
  for (const root of morphology.rootsOf(word)) {
    for (const part of root.split(" ")) {
      stems.add(part);
      stems.add(stemmer(part));
    }
  }
  return stems;
}

export class LeakageChecker {
  private readonly forbidden: Set<string>;
  private readonly morphology: Morphology;
  private readonly components: string[];

  /** `forms`: accepted answers (irregular plurals and other variants) also forbidden. */
  constructor(answer: string, morphology: Morphology, forms: readonly string[] = []) {
    this.morphology = morphology;
    const words = answer.toLowerCase().split(" ");
    this.components = words.length > 1 ? words : splitCompound(words[0] ?? "", morphology);
    this.forbidden = new Set<string>();
    const formWords = forms.flatMap((form) => form.toLowerCase().split(" "));
    for (const word of [...words, answer.toLowerCase().replace(/ /g, ""), ...this.components, ...formWords]) {
      for (const stem of stemsOf(word, morphology)) this.forbidden.add(stem);
    }
  }

  /** The offending word, or null when the clue is clean. */
  leak(clue: string): string | null {
    for (const word of tokens(clue)) {
      const stems = stemsOf(word, this.morphology);
      // A clue word that is itself a compound containing an answer component ("teacup").
      const parts = word.length >= 2 * MIN_COMPONENT ? splitCompound(word, this.morphology) : [];
      const sharesComponent = parts.length > 0 && parts.some((part) => this.components.includes(part) || this.forbidden.has(stemmer(part)));
      if (sharesComponent || [...stems].some((stem) => this.forbidden.has(stem))) return word;
    }
    return null;
  }
}
