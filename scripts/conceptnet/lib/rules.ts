// Pure, data-independent rules of the ConceptNet pipeline (unit-tested in __tests__).
import { normalizeGuess } from "../../../src/logic/puzzleRules.ts";
import type { Edge } from "./edges.ts";
import { CLUE_RELATIONS, type ClueRelation } from "./text.ts";

/**
 * A clue source: an approved relationship whose start node is exactly the answer, in its
 * noun or unspecified sense. Incoming edges (the answer as end node), compounds that merely
 * contain the answer ("honey cake" -> ...), and unapproved relationships are rejected.
 */
export function isOutgoingClueEdge(edge: Edge, answer: string): edge is Edge & { relation: ClueRelation } {
  return (CLUE_RELATIONS as readonly string[]).includes(edge.relation) && edge.start === answer && (edge.startPos === "" || edge.startPos === "n");
}

export interface FormEdge {
  form: string;
  lemma: string;
  /** Part of speech on the form and lemma nodes ("n", "v", or "" when untagged). */
  formPos: string;
  lemmaPos: string;
  /** Wiktionary edition ("/d/wiktionary/en", "/d/wiktionary/de", ...). */
  dataset: string;
}

/**
 * Accepted answers: the canonical answer plus noun forms of it (FormOf, "knives", "mice")
 * attested in at least two Wiktionary editions, which drops one-off entries ("knifes").
 * Nothing is invented: with no attested form, only the canonical answer is accepted.
 */
export function acceptedAnswers(answer: string, forms: readonly FormEdge[]): string[] {
  const editions = new Map<string, Set<string>>();
  for (const { form, lemma, formPos, lemmaPos, dataset } of forms) {
    if (lemma !== answer || form === answer || !/^[a-z]+( [a-z]+)*$/.test(form)) continue;
    // English-edition edges tag the form ("knives/n"); other editions tag the lemma ("knife/n").
    const noun = formPos === "n" || (formPos === "" && lemmaPos === "n");
    if (!noun) continue;
    if (!editions.has(form)) editions.set(form, new Set());
    editions.get(form)?.add(dataset);
  }
  const attested = [...editions].filter(([, set]) => set.size >= 2).map(([form]) => form).sort();
  return [answer, ...attested];
}

/**
 * Distinct contributors (assertions and votes) behind one clue: only edges with exactly this
 * answer as start node, this relationship, and this end concept count. Another concept
 * sharing the clue ("cat HasA four legs" for dog) never confirms it.
 */
export function confirmingContributors(edges: readonly Edge[], answer: string, relation: string, end: string): number {
  const contributors = new Set<string>();
  for (const edge of edges) {
    if (edge.start !== answer || edge.relation !== relation || edge.end !== end) continue;
    for (const source of JSON.parse(edge.sources) as { contributor?: string }[]) if (source.contributor) contributors.add(source.contributor);
  }
  return contributors.size;
}

export interface ExistingGame {
  /** Numeric in games files (string ids are legacy). */
  id: string | number;
  answer: string;
  acceptedAnswers: readonly string[];
}

/** Ids and normalized answer forms (answers and accepted answers) already in use. */
export interface AnswerIndex {
  ids: Set<string>;
  forms: Set<string>;
}

/** Builds the index from production games.json records (the only source of existing answers). */
export function indexGames(games: readonly ExistingGame[]): AnswerIndex {
  const index: AnswerIndex = { ids: new Set(), forms: new Set() };
  for (const game of games) addToIndex(index, game);
  return index;
}

export function addToIndex(index: AnswerIndex, game: ExistingGame): void {
  index.ids.add(String(game.id).toLowerCase());
  for (const form of [game.answer, ...game.acceptedAnswers]) index.forms.add(normalizeGuess(form));
}

/** Why a new game duplicates an existing one (id, answer, or any accepted form), or null. */
export function duplicateOf(game: ExistingGame, index: AnswerIndex, options: { checkId?: boolean } = {}): string | null {
  if ((options.checkId ?? true) && index.ids.has(String(game.id).toLowerCase())) return "duplicate id";
  if (index.forms.has(normalizeGuess(game.answer))) return "duplicate answer";
  if (game.acceptedAnswers.some((form) => index.forms.has(normalizeGuess(form)))) return "duplicate accepted answer";
  return null;
}
