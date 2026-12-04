// Princeton WordNet 3.1, read locally from the wordnet-db package (no network).
// Provides senses, glosses, lexicographer categories ("noun.body"), and relations
// (hypernyms, parts, substances, derivations) used to estimate clue relationships.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const DICT = join(dirname(require.resolve("wordnet-db/package.json")), "dict");

export type Pos = "noun" | "verb" | "adj" | "adv";
const POS_LIST: Pos[] = ["noun", "verb", "adj", "adv"];
const POS_BY_LETTER: Record<string, Pos> = { n: "noun", v: "verb", a: "adj", s: "adj", r: "adv" };

/** WordNet lexicographer files, by number (lexnames). */
const LEXNAMES = [
  "adj.all", "adj.pert", "adv.all", "noun.Tops", "noun.act", "noun.animal", "noun.artifact",
  "noun.attribute", "noun.body", "noun.cognition", "noun.communication", "noun.event",
  "noun.feeling", "noun.food", "noun.group", "noun.location", "noun.motive", "noun.object",
  "noun.person", "noun.phenomenon", "noun.plant", "noun.possession", "noun.process",
  "noun.quantity", "noun.relation", "noun.shape", "noun.state", "noun.substance", "noun.time",
  "verb.body", "verb.change", "verb.cognition", "verb.communication", "verb.competition",
  "verb.consumption", "verb.contact", "verb.creation", "verb.emotion", "verb.motion",
  "verb.perception", "verb.possession", "verb.social", "verb.stative", "verb.weather", "adj.ppl",
];

export interface Sense {
  id: string;
  pos: Pos;
  /** Higher = more common (tagged senses first, then WordNet's listed order). */
  rank: number;
}

export interface Pointer {
  symbol: string;
  id: string;
}

export interface Synset {
  id: string;
  pos: Pos;
  lexname: string;
  words: string[];
  pointers: Pointer[];
  gloss: string;
}

export class WordNet {
  private readonly index = new Map<string, Sense[]>();
  private readonly data = new Map<Pos, Buffer>();
  private readonly synsets = new Map<string, Synset>();

  constructor() {
    for (const pos of POS_LIST) {
      this.data.set(pos, readFileSync(join(DICT, `data.${pos}`)));
      for (const line of readFileSync(join(DICT, `index.${pos}`), "utf8").split("\n")) {
        if (line === "" || line.startsWith(" ")) continue;
        const parts = line.trim().split(" ");
        const lemma = (parts[0] ?? "").replace(/_/g, " ");
        const synsetCount = Number(parts[2]);
        const pointerCount = Number(parts[3]);
        const tagged = Number(parts[5 + pointerCount]);
        const offsets = parts.slice(6 + pointerCount, 6 + pointerCount + synsetCount);
        const senses = this.index.get(lemma) ?? [];
        offsets.forEach((offset, i) =>
          senses.push({
            id: `${pos}:${Number(offset)}`,
            pos,
            rank: (i < tagged ? 100 : 0) + (synsetCount - i) / synsetCount,
          }),
        );
        this.index.set(lemma, senses);
      }
    }
  }

  has(lemma: string): boolean {
    return this.index.has(lemma);
  }

  /** Senses of an exact lemma, most common first. */
  senses(lemma: string, pos?: Pos): Sense[] {
    const senses = this.index.get(lemma) ?? [];
    return senses.filter((sense) => !pos || sense.pos === pos).sort((a, b) => b.rank - a.rank);
  }

  synset(id: string): Synset {
    const cached = this.synsets.get(id);
    if (cached) return cached;

    const [posName, offsetText] = id.split(":") as [Pos, string];
    const buffer = this.data.get(posName);
    if (!buffer) throw new Error(`Unknown synset ${id}`);
    const offset = Number(offsetText);
    const line = buffer.toString("latin1", offset, buffer.indexOf(10, offset));
    const [head = "", glossPart = ""] = line.split(" | ");
    const fields = head.trim().split(" ");

    const wordCount = parseInt(fields[3] ?? "0", 16);
    const words: string[] = [];
    for (let i = 0; i < wordCount; i++) {
      words.push((fields[4 + i * 2] ?? "").replace(/_/g, " ").replace(/\(.*\)$/, "").toLowerCase());
    }
    let cursor = 4 + wordCount * 2;
    const pointerCount = Number(fields[cursor]);
    cursor++;
    const pointers: Pointer[] = [];
    for (let i = 0; i < pointerCount; i++) {
      const symbol = fields[cursor] ?? "";
      const targetOffset = Number(fields[cursor + 1]);
      const targetPos = POS_BY_LETTER[fields[cursor + 2] ?? "n"] ?? "noun";
      pointers.push({ symbol, id: `${targetPos}:${targetOffset}` });
      cursor += 4;
    }

    const synset: Synset = {
      id,
      pos: posName,
      lexname: LEXNAMES[Number(fields[1])] ?? "unknown",
      words,
      pointers,
      // Drop quoted example sentences: keep the definition only.
      gloss: (glossPart.split(/;\s*"/)[0] ?? "").trim(),
    };
    this.synsets.set(id, synset);
    return synset;
  }

  /** Synsets reached by following `symbols` up to `depth` steps (excluding the start). */
  closure(start: string, symbols: readonly string[], depth: number): Set<string> {
    const seen = new Set<string>();
    let frontier = [start];
    for (let level = 0; level < depth && frontier.length > 0; level++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const pointer of this.synset(id).pointers) {
          if (symbols.includes(pointer.symbol) && !seen.has(pointer.id) && pointer.id !== start) {
            seen.add(pointer.id);
            next.push(pointer.id);
          }
        }
      }
      frontier = next;
    }
    return seen;
  }

  /** Targets of one pointer type from a synset. */
  related(id: string, symbol: string): string[] {
    return this.synset(id).pointers.filter((pointer) => pointer.symbol === symbol).map((pointer) => pointer.id);
  }

  /**
   * Domain tags of a synset: topic (";c", e.g. zoology), region (";r", e.g. Britain), and
   * usage (";u", e.g. archaism), as the domain synsets' words.
   */
  domains(id: string): { topics: string[]; regions: string[]; usages: string[] } {
    const wordsOf = (symbol: string) => this.related(id, symbol).flatMap((target) => this.synset(target).words);
    return { topics: wordsOf(";c"), regions: wordsOf(";r"), usages: wordsOf(";u") };
  }
}

/** WordNet relations of an answer's intended sense, used to classify clue relationships. */
export interface AnswerRelations {
  ancestors: Set<string>;
  parts: Set<string>;
  substances: Set<string>;
  subtypes: Set<string>;
  siblings: Set<string>;
  wholes: Set<string>;
}

export function answerRelations(wordnet: WordNet, synsetId: string): AnswerRelations {
  const ancestors = wordnet.closure(synsetId, ["@", "@i"], 6);
  const lineage = [synsetId, ...ancestors].slice(0, 5);

  const parts = new Set<string>();
  const substances = new Set<string>();
  for (const id of lineage) {
    // Parts of the answer and of its near ancestors (a duck inherits a bird's wings).
    for (const part of wordnet.related(id, "%p")) {
      // Meat is listed as a "part" of animals ("bird" -> its flesh); it is not a feature.
      if (wordnet.synset(part).lexname === "noun.food") continue;
      parts.add(part);
      for (const sub of wordnet.closure(part, ["~"], 1)) parts.add(sub);
    }
    for (const substance of wordnet.related(id, "%s")) substances.add(substance);
  }

  const siblings = new Set<string>();
  for (const parent of wordnet.related(synsetId, "@")) {
    for (const sibling of wordnet.related(parent, "~")) if (sibling !== synsetId) siblings.add(sibling);
  }

  return {
    ancestors,
    parts,
    substances,
    subtypes: wordnet.closure(synsetId, ["~", "~i"], 2),
    siblings,
    wholes: new Set(wordnet.related(synsetId, "#p")),
  };
}
