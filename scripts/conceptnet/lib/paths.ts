// File locations for the ConceptNet pipeline. raw/ and cache/ are local only (gitignored).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const PIPELINE_DIR = join(ROOT, "scripts", "conceptnet");
export const DATASET_URL = "https://s3.amazonaws.com/conceptnet/downloads/2019/edges/conceptnet-assertions-5.7.0.csv.gz";
export const RAW_FILE = join(PIPELINE_DIR, "raw", "conceptnet-assertions-5.7.0.csv.gz");
export const CACHE_DIR = join(PIPELINE_DIR, "cache", "en");
export const DEGREE_FILE = join(CACHE_DIR, "_degree.tsv.gz");
export const EXTRACT_META = join(CACHE_DIR, "_extract.json");
export const edgeFile = (relation: string) => join(CACHE_DIR, `${relation.replace(/\//g, "_")}.tsv.gz`);

/** Batch outputs (committed): preview games, clue provenance, reports. */
export function batchDir(batch: string): string {
  return join(ROOT, "scripts", "batches", batch);
}
export const BUILD_DIR = (batch: string) => join(ROOT, "scripts", "build", batch);
export const PRODUCTION_GAMES = join(ROOT, "src", "data", "games.json");
/** The game's guess dictionary (clue spelling check). */
export const DICTIONARY = join(ROOT, "src", "data", "dictionary", "words.txt");
