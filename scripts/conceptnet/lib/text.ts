// Deterministic text handling for ConceptNet clues: recovering the contributor's wording
// from an edge's surface text, formatting a clue for a relation, and the cheap word-level
// filters (characters, pronouns). Negations and comparisons are allowed. No paraphrasing: a clue is the ConceptNet label
// plus a fixed relation frame ("Can ...", "Used for ...") and grammatical normalization.
import type { Edge } from "./edges.ts";

const DETERMINERS = new Set(["a", "an", "the", "my", "your", "his", "her", "its", "their", "our", "some", "one's", "own"]);
const PRONOUNS = new Set(["i", "me", "my", "you", "your", "yours", "it", "its", "he", "him", "his", "she", "her", "they", "them", "their", "we", "us", "our", "someone", "something", "somebody", "anyone", "anything", "everyone", "everything", "people", "person", "thing", "things", "stuff"]);
const NEGATIONS = new Set(["not", "no", "never", "nothing", "none", "cannot", "can't", "don't", "doesn't", "isn't", "won't"]);
/** Comparison and reference words ("larger than a cat"). */
const REFERENCES = new Set(["than", "like", "unlike", "same", "similar", "other", "another", "example", "kind", "type", "sort"]);
/**
 * Negation and comparison words. Allowed in clues, but a clue needs at least one other
 * content word to be meaningful ("Can't fly" yes, "Not" no).
 */
export const QUALIFIER_WORDS: ReadonlySet<string> = new Set([...NEGATIONS, ...REFERENCES]);

export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z' -]/g, " ").split(/[\s-]+/).filter(Boolean);
}

/** Leading prepositions inside a span ("at hotel", "to eat rice") and trailing ones ("swim in"). */
const PREPOSITIONS = new Set(["to", "at", "in", "on", "inside", "into", "from", "with", "of", "for"]);

function stripDeterminer(span: string): string {
  const words = span.trim().replace(/\s+/g, " ").split(" ");
  const strip = (set: Set<string>) => {
    while (words.length > 1 && set.has((words[0] ?? "").toLowerCase())) words.shift();
  };
  strip(PREPOSITIONS);
  strip(DETERMINERS);
  while (words.length > 1 && PREPOSITIONS.has((words.at(-1) ?? "").toLowerCase())) words.pop();
  return words.join(" ");
}

/**
 * The contributor's own wording for a node ("answer to its master" for answer_to_master):
 * the [[bracketed]] span of the surface text whose words cover the node label. Falls back
 * to the label when no span matches.
 */
export function wordingOf(edge: Edge, side: "start" | "end"): { text: string; span: string } {
  const label = side === "start" ? edge.start : edge.end;
  const labelWords = tokens(label);
  for (const match of edge.surfaceText.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const span = (match[1] ?? "").trim();
    const spanWords = tokens(span);
    if (labelWords.every((word) => spanWords.includes(word))) return { text: stripDeterminer(span).toLowerCase(), span };
  }
  return { text: label, span: label };
}

export interface WordCheck {
  ok: boolean;
  reason?: string;
}

/** Word-level rejections that need no data: pronouns, negation, comparisons, odd characters. */
export function checkWords(text: string): WordCheck {
  if (!/^[a-z][a-z' -]*$/.test(text)) return { ok: false, reason: "characters" };
  const words = tokens(text);
  if (words.some((w) => PRONOUNS.has(w))) return { ok: false, reason: "pronoun" };
  return { ok: true };
}

/**
 * Approved clue relationships, all outgoing (the answer is the start node): parts, uses,
 * abilities, and properties. No per-relationship limits or diversity requirement.
 */
export const CLUE_RELATIONS = ["HasA", "HasProperty", "CapableOf", "UsedFor"] as const;
export type ClueRelation = (typeof CLUE_RELATIONS)[number];

const IRREGULAR: Readonly<Record<string, string>> = { be: "is", have: "has", do: "does", go: "goes" };

/** Third-person singular of a base verb: "coat" -> "coats", "carry" -> "carries", "brush" -> "brushes". */
export function thirdPerson(verb: string): string {
  if (IRREGULAR[verb]) return IRREGULAR[verb];
  if (/(s|sh|ch|x|z|o)$/.test(verb)) return `${verb}es`;
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ies`;
  return `${verb}s`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The displayed clue: the ConceptNet label itself ("Four legs", "Companionship"). A lone verb
 * reads as a noun ("Bark"), so it keeps "Can" or "Used to". A verb phrase describes the
 * answer rather than instructing the player: its base verb takes the third person ("Coat
 * surfaces" -> "Coats surfaces"). Otherwise the label is never shortened or rewritten.
 */
export function naturalClue(relation: ClueRelation, label: string, isVerb: (word: string) => boolean): string {
  // A negated ability: "not fly" / "cannot fly" -> "Can't fly".
  const negated = relation === "CapableOf" ? /^(?:not|cannot|can't) (.+)$/.exec(label) : null;
  if (negated) return `Can't ${negated[1]}`;
  const lone = !label.includes(" ");
  if (relation === "CapableOf" && lone) return `Can ${label}`;
  if (relation === "UsedFor" && lone && !label.endsWith("ing") && isVerb(label)) return `Used to ${label}`;
  const [first = "", ...rest] = label.split(" ");
  if ((relation === "CapableOf" || relation === "UsedFor") && !lone && !first.endsWith("ing") && isVerb(first)) {
    return capitalize([thirdPerson(first), ...rest].join(" "));
  }
  return capitalize(label);
}
