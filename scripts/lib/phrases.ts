// Grammar-aware phrase extraction from definitions and enriched descriptions, using only
// WordNet parts of speech, the existing morphology helper, and closed-class word lists.
// No NLP dependency: a small rule-based tagger is enough for short descriptive prose.
//
// Patterns kept:
//   adjective + noun           "webbed feet", "eight arms", "thick stem"
//   noun + noun compound       "shoulder straps", "metal head" (singular modifier)
//   verb + bare object         "stores water", "guides ships", "drive nails" -> "drives nails"
//   verb + your + object       "supports your head"
//   prevent/stop ... from Ving "prevents drifting"
//
// Rejected: anything crossing punctuation, a conjunction, or a relative pronoun ("down foam",
// "neck while"); subject + verb pairs ("astronomers point", "needle balances", "zippers open");
// verb + determiner objects ("open its compartment"); participles after a noun ("arms covered").
import { SOURCING } from "../config.ts";
import { normalize } from "./common.ts";
import { STOPWORDS, type Morphology } from "./morphology.ts";
import type { WordNet } from "./wordnet.ts";

const DETERMINERS = new Set([
  "a", "an", "the", "its", "their", "his", "her", "your", "our", "my", "this", "these", "those",
  "each", "every", "some", "any", "no", "another", "both", "all", "many", "most", "several",
]);
/** Determiners that require a singular noun: a following -s form in the same chunk is a verb. */
const SINGULAR_DETERMINERS = new Set(["a", "an", "each", "every", "this", "another"]);
const PRONOUNS = new Set(["it", "they", "them", "he", "him", "she", "we", "us", "you", "me", "i", "itself", "themselves", "one", "ones", "others", "anyone", "everyone", "someone"]);
const PREPOSITIONS = new Set([
  "in", "on", "at", "of", "to", "from", "with", "without", "by", "for", "into", "onto", "over", "under",
  "through", "across", "along", "around", "about", "above", "below", "beneath", "beside", "between",
  "behind", "toward", "towards", "against", "among", "inside", "outside", "within", "near", "like",
  "via", "per", "upon", "throughout", "instead", "up", "down", "off", "out", "back", "away", "together",
]);
const CONJUNCTIONS = new Set([
  "and", "or", "but", "nor", "so", "yet", "while", "when", "whenever", "whereas", "because", "although",
  "though", "if", "unless", "until", "since", "as", "than", "then", "where", "wherever", "before",
  "after", "once", "even", "either", "neither", "whether",
]);
const RELATIVES = new Set(["that", "which", "who", "whose", "whom"]);
/** Words after which the next content word is a verb in its base form. */
const BASE_VERB_TRIGGERS = new Set(["to", "can", "could", "will", "would", "shall", "should", "may", "might", "must", "does", "do", "did"]);
const AUXILIARIES = new Set(["is", "are", "was", "were", "be", "been", "being", "am", "has", "have", "had", "having", "not", "also", "often", "usually", "sometimes", "always", "never", "only", "just", "too", "very", "more", "less", "much"]);

type Tag = "det" | "pron" | "prep" | "conj" | "rel" | "trigger" | "aux" | "adv" | "content";

interface Token {
  text: string;
  tag: Tag;
  verb: boolean;
  /** A passive participle after its noun ("traps called", "arms covered"): takes no object. */
  passive: boolean;
}

export interface PhraseTools {
  wordnet: WordNet;
  morphology: Morphology;
}

/** Splits text into clauses at punctuation (hyphens inside words are kept). */
function clauses(text: string): string[][] {
  return normalize(text)
    .split(/[.,;:!?()"—–]+|\s-\s/)
    .map((part) => part.replace(/[^a-z' -]/g, " ").split(/\s+/).filter(Boolean))
    .filter((tokens) => tokens.length > 0);
}

function sensesOf(token: string, tools: PhraseTools) {
  const exact = tools.wordnet.senses(token);
  if (exact.length > 0 || /(ed|ing)$/.test(token)) return exact;
  return tools.wordnet.senses(tools.morphology.lemma(token));
}

const hasPos = (token: string, pos: string, tools: PhraseTools) => sensesOf(token, tools).some((sense) => sense.pos === pos);
/** Senses of a part of speech tagged in WordNet's corpus (rank >= 100): a rough usage count. */
const tagged = (token: string, pos: string, tools: PhraseTools) => sensesOf(token, tools).filter((sense) => sense.pos === pos && sense.rank >= 100).length;
/**
 * The word is used mainly as a noun: its first WordNet sense is a noun and it has at least as
 * many tagged noun senses as adjective or adverb senses ("high" and "small" are not heads).
 */
const isNounHead = (token: string, tools: PhraseTools) => {
  if (sensesOf(token, tools)[0]?.pos !== "noun") return false;
  const noun = tagged(token, "noun", tools);
  return noun >= tagged(token, "adj", tools) && noun >= tagged(token, "adv", tools);
};
/** An -s form whose base is used more as a verb than a noun ("presses", "flows"; not "straps"). */
const isVerbForm = (token: string, tools: PhraseTools) => {
  if (!/[^s]s$/.test(token)) return false;
  const base = tools.morphology.lemma(token);
  return tools.wordnet.senses(base, "verb").filter((s) => s.rank >= 100).length > tools.wordnet.senses(base, "noun").filter((s) => s.rank >= 100).length;
};
/** The word can modify a noun: it has an adjective or noun sense (numbers are nouns). */
const isModifier = (token: string, tools: PhraseTools) => sensesOf(token, tools).some((sense) => sense.pos === "adj" || sense.pos === "noun");

/** A verb sense for the token or for its base form (stores -> store, drifting -> drift). */
function verbBase(token: string, tools: PhraseTools): string | null {
  const forms = [token];
  if (token.endsWith("ies")) forms.push(`${token.slice(0, -3)}y`);
  if (token.endsWith("es")) forms.push(token.slice(0, -2));
  if (token.endsWith("s")) forms.push(token.slice(0, -1));
  if (token.endsWith("ing")) forms.push(token.slice(0, -3), `${token.slice(0, -3)}e`, token.slice(0, -4));
  if (token.endsWith("ied")) forms.push(`${token.slice(0, -3)}y`);
  if (token.endsWith("ed")) forms.push(token.slice(0, -2), token.slice(0, -1), token.slice(0, -3));
  return forms.find((form) => form.length >= 2 && tools.wordnet.senses(form, "verb").length > 0) ?? null;
}

/** Third-person singular of a base verb (drive -> drives, carry -> carries, push -> pushes). */
export function thirdPerson(base: string): string {
  if (/(s|x|z|ch|sh|o)$/.test(base)) return `${base}es`;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
  return `${base}s`;
}

const isPluralForm = (token: string, tools: PhraseTools) => /[^s]s$/.test(token) && tools.morphology.lemma(token) !== token;

function tagOf(text: string, tools: PhraseTools): Tag {
  if (DETERMINERS.has(text)) return "det";
  if (PRONOUNS.has(text)) return "pron";
  if (BASE_VERB_TRIGGERS.has(text)) return "trigger";
  if (PREPOSITIONS.has(text)) return "prep";
  if (CONJUNCTIONS.has(text)) return "conj";
  if (RELATIVES.has(text)) return "rel";
  if (AUXILIARIES.has(text) || STOPWORDS.has(text)) return "aux";
  const senses = sensesOf(text, tools);
  if (text.endsWith("ly") && (senses.length === 0 || senses[0]?.pos === "adv")) return "adv";
  return "content";
}

/** Tags one clause and marks content words that act as verbs from their context. */
function tagClause(words: string[], tools: PhraseTools): Token[] {
  const tokens: Token[] = words.map((text) => ({ text, tag: tagOf(text, tools), verb: false, passive: false }));
  let chunkStart = -1;
  let singularContext = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] as Token;
    const previous = tokens[i - 1];
    const next = tokens[i + 1];
    if (token.tag !== "content") {
      chunkStart = -1;
      continue;
    }
    if (chunkStart === -1) {
      chunkStart = i;
      singularContext = previous !== undefined && SINGULAR_DETERMINERS.has(previous.text);
    }
    if (verbBase(token.text, tools) === null) continue;
    const firstInChunk = chunkStart === i;
    // After a noun that cannot be an adjective or number ("arms covered"; not "two padded").
    const afterNounHead =
      !firstInChunk && previous !== undefined && previous.tag === "content" && !previous.verb && isNounHead(previous.text, tools) && !hasPos(previous.text, "adj", tools);
    token.verb =
      // After "to", a modal, a relative pronoun, a subject pronoun, or an adverb: "used to drive", "that stores".
      (firstInChunk && previous !== undefined && ["trigger", "rel", "pron", "adv"].includes(previous.tag)) ||
      // Directly before a determiner or pronoun: "open its", "point it", "follow their".
      (next !== undefined && (next.tag === "det" || next.tag === "pron")) ||
      // An -s form after a singular determiner's noun: "a needle balances".
      (singularContext && !firstInChunk && isPluralForm(token.text, tools)) ||
      // A participle after a noun: "arms covered", "post standing".
      (afterNounHead && /(ed|ing)$/.test(token.text)) ||
      // A 3rd-person verb form after a plain noun: "player presses", "stream flows" (not "rotting logs").
      (afterNounHead && !/(ing|ed)$/.test(previous?.text ?? "") && isVerbForm(token.text, tools));
    token.passive = token.verb && afterNounHead && token.text.endsWith("ed");
  }
  return tokens;
}

const usable = (text: string, answer: string) => text.length >= 3 && !STOPWORDS.has(text) && text !== answer;

/** Noun-phrase pairs in a run of non-verb content words (modifier + head, outer pairs only). */
function nounPairs(run: string[], answer: string, tools: PhraseTools): string[] {
  const isPair = (i: number) => {
    const [modifier, head] = [run[i] ?? "", run[i + 1] ?? ""];
    if (i + 1 >= run.length || !usable(modifier, answer) || !usable(head, answer)) return false;
    if (!isNounHead(head, tools) || !isModifier(modifier, tools)) return false;
    // Modifiers are never plural ("shoulder straps"); a plural first word is a subject ("builders use").
    if (isPluralForm(modifier, tools)) return false;
    // After a plain noun, a verb-like -s head is a verb ("stream flows"); participles modify ("rotting logs").
    if (!hasPos(modifier, "adj", tools) && !/(ing|ed)$/.test(modifier) && isVerbForm(head, tools)) return false;
    return true;
  };
  const pairs: string[] = [];
  for (let i = 0; i + 1 < run.length; i++) {
    // Skip inner pairs whose head modifies the next word ("broad flat" in "broad flat bill").
    if (isPair(i) && !isPair(i + 1)) pairs.push(`${run[i]} ${run[i + 1]}`);
  }
  return pairs;
}

/** Content words, noun phrases, and verb phrases from a definition or description. */
export function extractPhrases(text: string, answer: string, tools: PhraseTools): string[] {
  const phrases: string[] = [];
  const maxWords = SOURCING.maxClueWords;
  for (const words of clauses(text)) {
    const tokens = tagClause(words, tools);

    // Noun phrases: runs of content words that are not verbs.
    let run: string[] = [];
    for (const token of [...tokens, null]) {
      if (token && token.tag === "content" && !token.verb) {
        run.push(token.text);
        continue;
      }
      if (run.length >= 2) phrases.push(...nounPairs(run, answer, tools));
      run = [];
    }

    // Verb phrases.
    tokens.forEach((token, i) => {
      if (!token.verb || token.passive || !usable(token.text, answer)) return;
      const base = verbBase(token.text, tools);
      if (!base) return;
      const previous = tokens[i - 1];
      const surface = previous && previous.tag === "trigger" && previous.text !== "does" ? thirdPerson(base) : token.text;

      // prevent/stop ... from <gerund>: "prevent a boat from drifting" -> "prevents drifting".
      if (SOURCING.phrases.preventionVerbs.includes(base)) {
        const from = tokens.findIndex((other, j) => j > i && other.text === "from");
        const gerund = from === -1 ? undefined : tokens[from + 1];
        if (gerund && gerund.tag === "content" && gerund.text.endsWith("ing") && verbBase(gerund.text, tools)) {
          phrases.push(`${thirdPerson(base)} ${gerund.text}`);
          return;
        }
      }

      // Verb + object: a bare noun phrase, or "your" + noun ("supports your head").
      let j = i + 1;
      const determiner = tokens[j]?.tag === "det" ? tokens[j]?.text : undefined;
      if (determiner !== undefined && determiner !== "your") return;
      if (determiner) j++;
      const object: string[] = [];
      for (let next = tokens[j]; next && next.tag === "content" && !next.verb; next = tokens[++j]) object.push(next.text);
      if (object.length === 0) return;
      const head = object.at(-1) as string;
      if (!usable(head, answer) || !isNounHead(head, tools)) return;
      // Keep the head with at most one modifier when that still forms a noun pair.
      const pair = object.length >= 2 ? nounPairs(object.slice(-2), answer, tools)[0] : undefined;
      const parts = [surface, ...(determiner ? [determiner] : []), ...(pair ? pair.split(" ") : [head])];
      const shortest = [surface, ...(determiner ? [determiner] : []), head];
      phrases.push((parts.length <= maxWords ? parts : shortest).join(" "));
    });
  }
  return [...new Set(phrases)].filter((phrase) => phrase.split(" ").length <= maxWords && !phrase.split(" ").includes(answer));
}
