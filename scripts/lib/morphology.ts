// Word normalization for spotting duplicate concepts and answer leakage:
// spelling variants (harbour -> harbor), lemmas (geese -> goose, strings -> string),
// and Porter stems (eruption -> erupt). Stem matches are only candidates for merging;
// callers confirm them semantically so unrelated words that share a stem stay apart.
import { stemmer } from "stemmer";
import type { WordNet } from "./wordnet.ts";

/** General English irregular forms (not answer-specific). wordnet-db lacks the .exc files. */
const IRREGULAR: Record<string, string> = {
  geese: "goose", mice: "mouse", lice: "louse", men: "man", women: "woman", children: "child",
  teeth: "tooth", feet: "foot", oxen: "ox", people: "person", dice: "die",
  fungi: "fungus", cacti: "cactus", octopi: "octopus", radii: "radius", nuclei: "nucleus",
  stimuli: "stimulus", alumni: "alumnus", larvae: "larva", antennae: "antenna",
  algae: "alga", vertebrae: "vertebra", criteria: "criterion", phenomena: "phenomenon",
  bacteria: "bacterium", strata: "stratum", leaves: "leaf", wolves: "wolf", knives: "knife",
  lives: "life", halves: "half", shelves: "shelf", thieves: "thief", loaves: "loaf",
  calves: "calf", hooves: "hoof", wives: "wife", scarves: "scarf", elves: "elf",
  flew: "fly", flown: "fly", swam: "swim", swum: "swim", ran: "run", sang: "sing", sung: "sing",
  spun: "spin", struck: "strike", wove: "weave", woven: "weave", built: "build", caught: "catch",
  bitten: "bite", dug: "dig", hung: "hang", rang: "ring", grew: "grow", grown: "grow",
  blew: "blow", blown: "blow", froze: "freeze", frozen: "freeze", fallen: "fall", drove: "drive",
  driven: "drive", rode: "ride", ridden: "ride", wrote: "write", written: "write", shone: "shine",
  burnt: "burn", lit: "light", melted: "melt", molten: "melt", sank: "sink", sunk: "sink",
  stung: "sting", clung: "cling", swung: "swing", slept: "sleep", wept: "weep", crept: "creep",
  knelt: "kneel", sought: "seek", taught: "teach", thought: "think", brought: "bring",
  bought: "buy", fought: "fight", hid: "hide", hidden: "hide", shook: "shake", shaken: "shake",
  stole: "steal", stolen: "steal", tore: "tear", torn: "tear", wore: "wear", worn: "wear",
  bore: "bear", borne: "bear", born: "bear", laid: "lay", led: "lead", fled: "flee",
};

/** Words whose plural-looking form is its own concept. */
const NO_LEMMA = new Set([
  "news", "glasses", "species", "series", "means", "physics", "mathematics", "politics",
  "scissors", "pants", "trousers", "clothes", "arms", "goods", "remains", "outskirts",
  "lens", "bus", "gas", "chaos", "canvas", "atlas", "iris", "bias", "crisis", "always",
]);

/** British -> American spellings not covered by the rules below. */
const SPELLING: Record<string, string> = {
  grey: "gray", mould: "mold", plough: "plow", jewellery: "jewelry", aluminium: "aluminum",
  tyre: "tire", kerb: "curb", pyjamas: "pajamas", moustache: "mustache", sceptic: "skeptic",
  cheque: "check", draught: "draft", storey: "story", manoeuvre: "maneuver", artefact: "artifact",
};

const SPELLING_RULES: [RegExp, string][] = [
  [/our(s?)$/, "or$1"],
  [/our(ed|ing|ful|ite|ites)$/, "or$1"],
  [/tre(s?)$/, "ter$1"],
  [/ise(s|d)?$/, "ize$1"],
  [/ising$/, "izing"],
  [/isation(s?)$/, "ization$1"],
  [/yse(s|d)?$/, "yze$1"],
  [/ogue(s?)$/, "og$1"],
  [/ence$/, "ense"],
  [/oeu/, "eu"],
];

/** Suffix rules from WordNet's morphy: inflected form -> candidate base forms. */
const MORPHY: [string, string][] = [
  ["ies", "y"], ["ves", "f"], ["ses", "s"], ["xes", "x"], ["zes", "z"], ["ches", "ch"], ["shes", "sh"],
  ["men", "man"], ["s", ""],
  ["ied", "y"], ["ed", "e"], ["ed", ""], ["ing", "e"], ["ing", ""], ["es", "e"], ["es", ""],
  ["er", ""], ["est", ""], ["er", "e"], ["est", "e"],
];

export const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "by", "for", "from", "with", "without",
  "as", "is", "are", "be", "it", "its", "that", "this", "which", "who", "you", "your", "some", "any",
  "used", "use", "uses", "kind", "kinds", "type", "types", "thing", "things", "something", "one",
  "made", "make", "has", "have", "having", "can", "may", "such", "very", "into", "over", "under",
  "where", "when", "than", "them", "they", "their", "people", "person",
]);

export class Morphology {
  private readonly wordnet: WordNet;
  private readonly dictionary: Set<string>;
  private readonly lemmaCache = new Map<string, string>();

  constructor(wordnet: WordNet, dictionary: Set<string>) {
    this.wordnet = wordnet;
    this.dictionary = dictionary;
  }

  isKnown(word: string): boolean {
    return this.wordnet.has(word) || this.dictionary.has(word);
  }

  /** American spelling when the converted word is a known word. */
  spelling(token: string): string {
    const mapped = SPELLING[token];
    if (mapped) return mapped;
    for (const [pattern, replacement] of SPELLING_RULES) {
      if (!pattern.test(token)) continue;
      const converted = token.replace(pattern, replacement);
      if (converted !== token && token.length >= 5 && this.isKnown(converted)) return converted;
    }
    return token;
  }

  /** Base form of one token (geese -> goose, strings -> string, erupted -> erupt). */
  lemma(raw: string): string {
    const cached = this.lemmaCache.get(raw);
    if (cached !== undefined) return cached;

    const token = this.spelling(raw);
    let result = IRREGULAR[token] ?? token;
    if (result === token && !NO_LEMMA.has(token)) {
      for (const [suffix, replacement] of MORPHY) {
        if (!token.endsWith(suffix) || token.length - suffix.length < 3) continue;
        if (suffix === "s" && /(ss|us|is)$/.test(token)) continue;
        const base = token.slice(0, -suffix.length) + replacement;
        if (this.wordnet.has(base)) {
          result = base;
          break;
        }
        // Doubled final consonant: swimming -> swim, trapped -> trap.
        if ((suffix === "ing" || suffix === "ed" || suffix === "er" || suffix === "est") && replacement === "") {
          const undoubled = base.replace(/([bdgklmnprt])\1$/, "$1");
          if (undoubled !== base && this.wordnet.has(undoubled)) {
            result = undoubled;
            break;
          }
        }
      }
    }
    this.lemmaCache.set(raw, result);
    return result;
  }

  /** Content tokens of a clue (stopwords removed, unless that leaves nothing). */
  tokens(phrase: string): string[] {
    const all = phrase.toLowerCase().split(/[\s-]+/).filter(Boolean);
    const content = all.filter((token) => !STOPWORDS.has(token));
    return content.length > 0 ? content : all;
  }

  /** Lemma key of a phrase: lemmas of its content tokens, sorted. */
  lemmaKey(phrase: string): string {
    return [...new Set(this.tokens(phrase).map((token) => this.lemma(token)))].sort().join("+");
  }

  /** Stem key of one token (lemma, then Porter stem). */
  stemOf(token: string): string {
    return stemmer(this.lemma(token));
  }

  /** Stem key of a phrase. */
  stemKey(phrase: string): string {
    return [...new Set(this.tokens(phrase).map((token) => this.stemOf(token)))].sort().join("+");
  }

  /** Lemmas linked to `lemma` by WordNet derivation pointers (erupt <-> eruption). */
  derivations(lemma: string): Set<string> {
    const related = new Set<string>();
    for (const sense of this.wordnet.senses(lemma)) {
      for (const id of this.wordnet.related(sense.id, "+")) {
        for (const word of this.wordnet.synset(id).words) related.add(word);
      }
    }
    return related;
  }
}

/**
 * Candidate plural forms of a noun from English inflection rules, including
 * alternatives (volcanoes/volcanos, cacti/cactuses, octopuses/octopi). Not every
 * candidate is a real word: callers keep those the dictionary or a corpus attests.
 */
export function pluralCandidates(word: string): string[] {
  const forms: string[] = [];
  const add = (form: string) => forms.push(form);
  const stem = (suffix: string) => word.slice(0, -suffix.length);

  for (const [plural, singular] of Object.entries(IRREGULAR)) {
    // Only noun plurals; IRREGULAR also maps verb forms (flew -> fly).
    if (singular === word && /(ee|ice|en|i|ae|a|ves)$/.test(plural)) add(plural);
  }
  if (/man$/.test(word)) return [...new Set([...forms, `${stem("man")}men`])];
  if (/[^aeiou]y$/.test(word)) add(`${stem("y")}ies`);
  else if (/[aeiou]y$/.test(word)) add(`${word}s`);
  if (/us$/.test(word)) {
    add(`${stem("us")}i`);
    add(`${word}es`);
  } else if (/um$/.test(word)) {
    add(`${stem("um")}a`);
    add(`${word}s`);
  } else if (/is$/.test(word)) {
    add(`${stem("is")}es`);
  } else if (/(ex|ix)$/.test(word)) {
    add(`${stem("x").slice(0, -1)}ices`);
    add(`${word}es`);
  } else if (/fe$/.test(word)) {
    add(`${stem("fe")}ves`);
    add(`${word}s`);
  } else if (/[^f]f$/.test(word)) {
    add(`${stem("f")}ves`);
    add(`${word}s`);
  } else if (/[^aeiou]o$/.test(word)) {
    add(`${word}es`);
    add(`${word}s`);
  } else if (/(s|x|z|ch|sh)$/.test(word)) {
    add(`${word}es`);
  } else if (!/y$/.test(word)) {
    add(`${word}s`);
  }
  return [...new Set(forms)].filter((form) => form !== word);
}

/** Every candidate plural (for leakage checks, where over-including is safe). */
export const pluralForms = pluralCandidates;
