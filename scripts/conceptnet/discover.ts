// Stage 2a of 4: answer discovery (offline; reads only the extracted cache).
//
// Separate from clue generation. Candidates are every single-word English term in the cache,
// as the start or end node of any relationship (incoming or outgoing), from any source. IsA
// hierarchies are followed down from the seed categories (config.ts) to find specific nouns,
// assign each a meaning (kind), and discover subcategories. A term qualifies as an answer
// when it is a concrete noun (lib/discovery.ts answerRejection: WordNet sense labels,
// part-of-speech tags, physical crowd-sourced statements, and crowd consensus from category
// statements); there is no minimum number of relationships, occurrences, contributors, or
// clues. Only IsA statements naming an actual category ("hoofed mammal", not "bigger than
// person") count as category evidence. Qualified answers are ranked by familiarity, lowered
// by conflicting or questionable classification evidence (answerPriority).
//
// Writes build/<batch>/answers.json. Nothing here is ever used as a clue.
//
//   npm run conceptnet:discover [-- --batch=conceptnet]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ABSTRACT_ISA_HEADS, ABSTRACT_SENSES, CONFLICTING_KINDS, FRAGMENT_WORDS, NON_CATEGORY_WORDS, PERSON_HEADS, PROPER_NOUN_CATEGORIES, SEED_CATEGORIES, SENSE_KINDS, SETTINGS,
  UNSUITABLE_ANSWER_ROOTS, type Kind,
} from "./config.ts";
import { answerPriority, answerRejection, countCapitalization, isCategoryStatement, isMixed, primaryKind, primarySeed, traverseCategories, type AnswerRules, type IsaLink } from "./lib/discovery.ts";
import { OMCS_DATASET, posOf, readRelation, termOf } from "./lib/edges.ts";
import { isUnsuitableAnswer } from "./lib/family.ts";
import { BUILD_DIR, DICTIONARY, EXTRACT_META } from "./lib/paths.ts";
import { acceptedAnswers, type FormEdge } from "./lib/rules.ts";

const BATCH = process.argv.find((arg) => arg.startsWith("--batch="))?.slice(8) ?? "conceptnet";

export interface DiscoveredAnswer {
  answer: string;
  acceptedAnswers: string[];
  familiarity: number;
  /** The main meaning (category and sibling checks). */
  kind: Kind | null;
  /** Several meanings of conflicting kinds ("bat"): clues for any of them are kept. */
  mixed: boolean;
  /** Closest seed category, or "other" (outside the seeds). */
  category: string;
  /** Seed categories within three IsA steps. */
  categories: string[];
}

/** Category facts for any term (answers and the concepts sharing their clues). */
export interface TermCategory {
  kind: Kind | null;
  category: string | null;
  categories: string[];
}

const SENSE_URI = /^\/c\/en\/[^/]+\/n\/wn\/([a-z_]+)/;
/** Crowd-sourced relations that describe a physical thing: where it is, what it is made of, its parts. */
const PHYSICAL_OUT = ["AtLocation", "MadeOf", "PartOf", "LocatedNear", "HasA"];
const PHYSICAL_IN = ["AtLocation", "MadeOf", "PartOf"];
/** Crowd-sourced relations counted as the evidence base for the physical share. */
const EVIDENCE_RELATIONS = new Set([...PHYSICAL_OUT, "IsA", "HasProperty", "UsedFor", "CapableOf", "Desires", "Causes", "HasSubevent", "MotivatedByGoal", "CausesDesire"]);

async function main(): Promise<void> {
  const started = Date.now();
  const meta = JSON.parse(readFileSync(EXTRACT_META, "utf8")) as { relations: Record<string, number> };
  const dictionary = new Set(readFileSync(DICTIONARY, "utf8").split(/\r?\n/).filter(Boolean));

  // One pass over every relationship (both directions, every source).
  const candidates = new Set<string>();
  const familiarity = new Map<string, number>();
  const capitals = new Map<string, { upper: number; lower: number }>();
  const senseLabels = new Map<string, Map<string, number>>();
  const posCounts = new Map<string, { n: number; v: number; a: number; r: number }>();
  const isaCounts = new Map<string, { total: number; abstract: number; person: number; proper: number }>();
  const physicalCounts = new Map<string, { total: number; physical: number }>();
  const seedTerms = new Set(Object.values(SEED_CATEGORIES).flatMap((s) => s.terms));
  const isaLinks: IsaLink[] = [];
  const formsByLemma = new Map<string, FormEdge[]>();
  const inflected = new Set<string>();
  let edgesRead = 0;
  for (const relation of Object.keys(meta.relations)) {
    await readRelation(relation, (cols) => {
      edgesRead++;
      const [startUri = "", endUri = "", , , dataset = "", surfaceText = ""] = cols;
      const start = termOf(startUri);
      const end = termOf(endUri);
      for (const [term, uri] of [[start, startUri], [end, endUri]] as const) {
        const sense = SENSE_URI.exec(uri)?.[1];
        if (sense) {
          const counts = senseLabels.get(term) ?? new Map<string, number>();
          counts.set(sense, (counts.get(sense) ?? 0) + 1);
          senseLabels.set(term, counts);
        }
        if (!/^[a-z]+$/.test(term)) continue;
        candidates.add(term);
        const pos = posOf(uri);
        if (pos === "n" || pos === "v" || pos === "a" || pos === "r") {
          const counts = posCounts.get(term) ?? { n: 0, v: 0, a: 0, r: 0 };
          counts[pos]++;
          posCounts.set(term, counts);
        }
      }
      if (dataset === OMCS_DATASET) {
        for (const term of [start, end]) familiarity.set(term, (familiarity.get(term) ?? 0) + 1);
        countCapitalization(surfaceText, (word, upper) => {
          const c = capitals.get(word) ?? { upper: 0, lower: 0 };
          if (upper) c.upper++;
          else c.lower++;
          capitals.set(word, c);
        });
        if (EVIDENCE_RELATIONS.has(relation)) {
          const add = (term: string, physical: boolean) => {
            const p = physicalCounts.get(term) ?? { total: 0, physical: 0 };
            p.total++;
            if (physical) p.physical++;
            physicalCounts.set(term, p);
          };
          add(start, PHYSICAL_OUT.includes(relation));
          add(end, PHYSICAL_IN.includes(relation));
        }
      }
      // Only statements naming an actual category are category evidence ("bigger than person" is not).
      if (relation === "IsA" && (seedTerms.has(end) || isCategoryStatement(end, NON_CATEGORY_WORDS))) {
        if (posOf(startUri) === "" || posOf(startUri) === "n") isaLinks.push({ child: start, parent: end, childSense: SENSE_URI.exec(startUri)?.[1] });
        if (dataset === OMCS_DATASET) {
          const head = end.split(" ").at(-1) ?? "";
          const isa = isaCounts.get(start) ?? { total: 0, abstract: 0, person: 0, proper: 0 };
          isa.total++;
          if (ABSTRACT_ISA_HEADS.includes(head)) isa.abstract++;
          if (PERSON_HEADS.includes(head)) isa.person++;
          if (PROPER_NOUN_CATEGORIES.includes(head)) isa.proper++;
          isaCounts.set(start, isa);
        }
      }
      if (relation === "FormOf" && start !== end && !start.includes(" ")) {
        const form: FormEdge = { form: start, lemma: end, formPos: posOf(startUri), lemmaPos: posOf(endUri), dataset };
        const forms = formsByLemma.get(end);
        if (forms) forms.push(form);
        else formsByLemma.set(end, [form]);
      }
      return false;
    });
  }
  // A plural or other inflected noun form of another dictionary word is never an answer ("cats").
  for (const [lemma, forms] of formsByLemma) {
    if (!dictionary.has(lemma)) continue;
    for (const form of acceptedAnswers(lemma, forms).slice(1)) inflected.add(form);
  }
  // Regular plurals whose singular is a dictionary noun ("lovers", "fireworks"): the singular is the answer form.
  const isNoun = (word: string) => dictionary.has(word) && ((posCounts.get(word)?.n ?? 0) > 0 || senseLabels.has(word));
  for (const term of candidates) {
    if (!term.endsWith("s") || /(ss|us|is)$/.test(term)) continue;
    const singulars = [term.slice(0, -1), ...(term.endsWith("es") ? [term.slice(0, -2)] : []), ...(term.endsWith("ies") ? [`${term.slice(0, -3)}y`] : [])];
    if (singulars.some((s) => s.length >= 3 && isNoun(s))) inflected.add(term);
  }

  const hierarchy = traverseCategories(isaLinks, SEED_CATEGORIES, SENSE_KINDS, SETTINGS.discoveryMaxDepth);
  const kindsOfSenses = (term: string): Kind[] => [...(senseLabels.get(term)?.keys() ?? [])].map((label) => SENSE_KINDS[label]).filter((k): k is Kind => k !== undefined);
  const categoryOf = (term: string): TermCategory => {
    const membership = hierarchy.members.get(term);
    const kind = primaryKind(membership, kindsOfSenses(term)) ?? null;
    const shallow = [...(membership?.seeds ?? new Map<string, number>())].filter(([, depth]) => depth <= 3).map(([label]) => label).sort();
    return { kind, category: primarySeed(membership, kind ?? undefined, SEED_CATEGORIES) ?? null, categories: shallow };
  };

  const answerRules: AnswerRules = { senseKinds: SENSE_KINDS, abstractSenses: ABSTRACT_SENSES, ...SETTINGS };
  const senseCountsOf = (term: string) => Object.fromEntries(senseLabels.get(term) ?? []);
  const posOf2 = (term: string) => posCounts.get(term) ?? { n: 0, v: 0, a: 0, r: 0 };
  const isaOf = (term: string) => isaCounts.get(term) ?? { total: 0, abstract: 0, person: 0, proper: 0 };
  // Mythical creatures: within three IsA steps of a mythical seed (distant links are noise).
  const isMythical = (term: string) => categoryOf(term).categories.some((label) => SEED_CATEGORIES[label]?.kind === "mythical");
  const rejected: Record<string, number> = {};
  const rejectedExamples: Record<string, string[]> = {};
  const suitable: DiscoveredAnswer[] = [];
  for (const term of candidates) {
    const reason = answerRejection(
      {
        term,
        inDictionary: dictionary.has(term),
        senseCounts: senseCountsOf(term),
        membership: hierarchy.members.get(term),
        mythical: isMythical(term),
        inflected: inflected.has(term),
        fragment: FRAGMENT_WORDS.has(term),
        pos: posOf2(term),
        isa: isaOf(term),
        physical: physicalCounts.get(term) ?? { total: 0, physical: 0 },
        capitalized: capitals.get(term) ?? { upper: 0, lower: 0 },
        unsuitable: isUnsuitableAnswer(term, UNSUITABLE_ANSWER_ROOTS),
      },
      answerRules,
    );
    if (reason) {
      rejected[reason] = (rejected[reason] ?? 0) + 1;
      if ((familiarity.get(term) ?? 0) >= 200) (rejectedExamples[reason] ??= []).push(term);
      continue;
    }
    const { kind, category, categories } = categoryOf(term);
    const kinds = new Set<Kind>([...(hierarchy.members.get(term)?.kinds.keys() ?? []), ...kindsOfSenses(term)]);
    suitable.push({
      answer: term,
      acceptedAnswers: acceptedAnswers(term, formsByLemma.get(term) ?? []).filter((form) => /^[a-z]+$/.test(form)),
      familiarity: familiarity.get(term) ?? 0,
      kind,
      mixed: isMixed(kinds, CONFLICTING_KINDS),
      category: category ?? "other",
      categories,
    });
  }
  // Familiar, recognizable concrete nouns first: familiarity lowered by conflicting or
  // questionable classification evidence (lib/discovery.ts answerPriority). Ties: closer to a
  // seed category, then alphabetical.
  const depthOf = (term: string) => Math.min(...(hierarchy.members.get(term)?.seeds.values() ?? []), 99);
  const priorities = new Map(suitable.map((a) => [a.answer, answerPriority(a.familiarity, { senseCounts: senseCountsOf(a.answer), pos: posOf2(a.answer), isa: isaOf(a.answer) }, answerRules)]));
  const rank = (a: DiscoveredAnswer) => priorities.get(a.answer) ?? 0;
  suitable.sort((a, b) => rank(b) - rank(a) || depthOf(a.answer) - depthOf(b.answer) || a.answer.localeCompare(b.answer));

  // Category facts for every term within three steps of a seed (clue co-owner checks).
  const categories: Record<string, TermCategory> = {};
  for (const [term, membership] of hierarchy.members) {
    if (Math.min(...membership.seeds.values()) <= 3) categories[term] = categoryOf(term);
  }
  for (const a of suitable) categories[a.answer] = { kind: a.kind, category: a.category, categories: a.categories };

  const stats = {
    edgesRead,
    candidates: candidates.size,
    suitable: suitable.length,
    rejected,
    rejectedExamples: Object.fromEntries(Object.entries(rejectedExamples).map(([reason, list]) => [reason, list.sort((x, y) => (familiarity.get(y) ?? 0) - (familiarity.get(x) ?? 0)).slice(0, 15)])),
    hierarchyMembers: hierarchy.members.size,
    subcategories: hierarchy.subcategories.size,
    seedCategories: Object.keys(SEED_CATEGORIES).length,
    mixed: suitable.filter((a) => a.mixed).length,
    outsideSeeds: suitable.filter((a) => a.category === "other").length,
    seconds: (Date.now() - started) / 1000,
  };
  mkdirSync(BUILD_DIR(BATCH), { recursive: true });
  const out = join(BUILD_DIR(BATCH), "answers.json");
  writeFileSync(out, `${JSON.stringify({ generated: new Date().toISOString(), stats, answers: suitable, categories })}\n`);
  console.log(`Candidates: ${stats.candidates.toLocaleString()} single-word terms from ${edgesRead.toLocaleString()} edges; suitable answers: ${suitable.length.toLocaleString()}`);
  console.log(`Rejected: ${Object.entries(rejected).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toLocaleString()}`).join(", ")}`);
  console.log(`Hierarchy: ${stats.hierarchyMembers.toLocaleString()} terms under ${stats.seedCategories} seeds, ${stats.subcategories.toLocaleString()} subcategories discovered`);
  console.log(`Output: ${out}  (${stats.seconds.toFixed(1)} s, 0 network requests)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
