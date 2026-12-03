// Vocabulary familiarity helpers: Glasgow Norms ratings (CC BY 4.0; see
// scripts/data/glasgow-norms/SOURCE.md) and Wiktionary sense labels that mark
// specialist, archaic, or regional usage.
import fs from "node:fs/promises";

export interface Norm {
  /** Mean familiarity rating, 1 (unfamiliar) to 7 (very familiar). */
  familiarity: number;
  /** Mean age-of-acquisition rating, 1 (learned age 0-2) to 7 (age 13+). */
  ageOfAcquisition: number;
}

/**
 * Loads the Glasgow Norms CSV (two header rows; columns: word, length, then mean/SD/N
 * for nine scales, of which FAM and AOA are used). Ambiguous words appear as
 * "word (sense)"; the word keeps its most familiar sense's ratings.
 */
export async function loadGlasgowNorms(file: string): Promise<Map<string, Norm>> {
  const text = await fs.readFile(file, "utf8");
  const [headerLine = ""] = text.split(/\r?\n/);
  const header = headerLine.split(",");
  const familiarityColumn = header.indexOf("FAM");
  const ageColumn = header.indexOf("AOA");
  if (familiarityColumn < 0 || ageColumn < 0) throw new Error(`Unexpected Glasgow Norms header in ${file}`);

  const norms = new Map<string, Norm>();
  for (const line of text.split(/\r?\n/).slice(2)) {
    const fields = line.split(",");
    const word = (fields[0] ?? "").replace(/\s*\(.*\)\s*$/, "").trim().toLowerCase();
    const familiarity = Number(fields[familiarityColumn]);
    const ageOfAcquisition = Number(fields[ageColumn]);
    if (!word || !Number.isFinite(familiarity) || !Number.isFinite(ageOfAcquisition)) continue;
    const existing = norms.get(word);
    if (!existing || familiarity > existing.familiarity) norms.set(word, { familiarity, ageOfAcquisition });
  }
  return norms;
}

/** Labels that mark a sense as specialist, dated, or regional (general, not answer-specific). */
const LABELS: Record<"specialist" | "dated" | "regional", RegExp> = {
  specialist:
    /\b(zoology|botany|anatomy|biology|entomology|ornithology|ichthyology|mycology|pathology|medicine|medical|chemistry|physics|geology|mineralogy|astronomy|nautical|heraldry|architecture|mathematics|geometry|law|legal|military|printing|textiles|sewing|engineering|mechanics|linguistics|grammar|taxonomy|physiology|surgery|pharmacology|metallurgy|mining|carpentry|masonry|agriculture|horticulture|biochemistry|genetics|meteorology|finance|theology|organic compound|cladistics)\b/i,
  dated: /\b(archaic|obsolete|dated|historical|rare|poetic|literary)\b/i,
  regional:
    /\b(British|UK|Scotland|Scottish|Ireland|Irish|Australia|Australian|New Zealand|Canada|Canadian|India|Indian|South Africa|dialect|dialectal|regional|Northern England|Cockney|Geordie)\b/i,
};

export type SenseLabel = keyof typeof LABELS;

/** Labels found in a Wiktionary sense's leading parenthesis ("(zoology, rare) ..."). */
export function senseLabels(sense: string): SenseLabel[] {
  const match = /^\(([^)]*)\)/.exec(sense.trim());
  if (!match) return [];
  const label = match[1] ?? "";
  return (Object.keys(LABELS) as SenseLabel[]).filter((key) => LABELS[key].test(label));
}

/** A sense's text without its leading label, for embedding. */
export function senseText(sense: string): string {
  return sense.trim().replace(/^\([^)]*\)\s*/, "");
}
