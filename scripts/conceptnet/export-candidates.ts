// Export of the eligible candidate-answer pool (offline; reads existing build outputs only).
//
// Writes scripts/batches/conceptnet/candidate-answers.json: every answer that passed discovery,
// in ranking order, with its familiarity, categories, and the valid clue candidates validate.ts
// already built. Answers rejected by discovery can be recovered with --recover=word[,word];
// they are flagged with the rejection reason and their conflicting evidence, and have no
// validated clues. Changes no filters and regenerates nothing.
//
//   npx tsx scripts/conceptnet/export-candidates.ts [-- --batch=conceptnet --recover=computer]
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SENSE_KINDS, ABSTRACT_SENSES } from "./config.ts";
import type { TermCategory } from "./discover.ts";
import { OMCS_DATASET, readRelation, termOf } from "./lib/edges.ts";
import { BUILD_DIR, EXTRACT_META, batchDir } from "./lib/paths.ts";
import type { ValidatedAnswer } from "./validate.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const BATCH = arg("batch") ?? "conceptnet";
const RECOVER = (arg("recover") ?? "").split(",").filter(Boolean);
const SENSE_URI = /^\/c\/en\/([^/]+)\/n\/wn\/([a-z_]+)/;

async function main(): Promise<void> {
  const validated = JSON.parse(readFileSync(join(BUILD_DIR(BATCH), "validated.json"), "utf8")) as { answers: ValidatedAnswer[] };
  const discovery = JSON.parse(readFileSync(join(BUILD_DIR(BATCH), "answers.json"), "utf8")) as { categories: Record<string, TermCategory> };
  const preview = JSON.parse(readFileSync(join(batchDir(BATCH), "games-preview.json"), "utf8")) as { id: number; answer: string }[];
  const previewId = new Map(preview.map((g) => [g.answer.toLowerCase(), g.id]));

  const candidates: Record<string, unknown>[] = validated.answers.map((a, i) => ({
    rank: i + 1,
    word: a.answer,
    acceptedAnswers: a.acceptedAnswers,
    familiarity: a.familiarity,
    kind: a.kind,
    mixedMeanings: a.mixed,
    category: a.category,
    categories: a.categories,
    previewId: previewId.get(a.answer) ?? null,
    clues: a.clues.map((c) => ({ text: c.text, relation: c.relation, contributors: c.contributors, fanIn: c.fanIn })),
  }));

  // Recovered rejected candidates: familiarity and WordNet sense evidence from the cache.
  const recovered: string[] = [];
  const known = new Set(validated.answers.map((a) => a.answer));
  const wanted = new Set(RECOVER.filter((w) => !known.has(w)));
  if (wanted.size > 0) {
    const meta = JSON.parse(readFileSync(EXTRACT_META, "utf8")) as { relations: Record<string, number> };
    const familiarity = new Map<string, number>();
    const senses = new Map<string, Record<string, number>>();
    for (const relation of Object.keys(meta.relations)) {
      await readRelation(relation, (cols) => {
        for (const uri of [cols[0] ?? "", cols[1] ?? ""]) {
          const term = termOf(uri);
          if (!wanted.has(term)) continue;
          if (cols[4] === OMCS_DATASET) familiarity.set(term, (familiarity.get(term) ?? 0) + 1);
          const sense = SENSE_URI.exec(uri)?.[2];
          if (sense) {
            const counts = senses.get(term) ?? {};
            counts[sense] = (counts[sense] ?? 0) + 1;
            senses.set(term, counts);
          }
        }
        return false;
      });
    }
    for (const word of wanted) {
      const counts = senses.get(word) ?? {};
      const concrete = Object.keys(counts).filter((l) => SENSE_KINDS[l] !== undefined);
      const abstract = Object.keys(counts).filter((l) => ABSTRACT_SENSES.includes(l));
      const category = discovery.categories[word];
      candidates.push({
        rank: null,
        word,
        acceptedAnswers: [word],
        familiarity: familiarity.get(word) ?? 0,
        kind: category?.kind ?? null,
        mixedMeanings: null,
        category: category?.category ?? "other",
        categories: category?.categories ?? [],
        previewId: null,
        clues: [],
        recovered: {
          note: "Rejected by discovery; recovered for review. Clue candidates were never validated for it.",
          conflictingClassification: {
            rejectedAs: counts.person ? "person, profession, or human classification" : "see discovery rules",
            wordnetSenseLabels: counts,
            concreteSenseLabels: concrete,
            abstractSenseLabels: abstract,
            neutralSenseLabels: Object.keys(counts).filter((l) => !concrete.includes(l) && !abstract.includes(l)),
            categoryEvidence: category ?? null,
          },
        },
      });
      recovered.push(word);
    }
  }

  const out = join(batchDir(BATCH), "candidate-answers.json");
  writeFileSync(out, `${JSON.stringify({
    generated: new Date().toISOString(),
    source: "ConceptNet 5.7.0 (conceptnet.io), Open Mind Common Sense /d/conceptnet/4/en, CC BY 4.0; see LICENSE.md in this folder",
    note: "Preview and editorial use only. Eligible answers in ranking order; clues are validated candidates (not selected or ordered). Recovered entries were rejected by discovery.",
    eligible: validated.answers.length,
    recovered,
    candidates,
  }, null, 1)}\n`);
  const withClues = validated.answers.filter((a) => a.clues.length > 0).length;
  console.log(`Exported ${validated.answers.length} eligible candidates (${withClues} with clue candidates)${recovered.length > 0 ? ` + recovered: ${recovered.join(", ")}` : ""}`);
  console.log(`Output: ${out}  (0 network requests)`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
