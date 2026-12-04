// Reads the extracted English edge cache (cache/en/<Relation>.tsv.gz, written by extract.ts).
import { createReadStream, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";
import { edgeFile } from "./paths.ts";

export interface Edge {
  relation: string;
  /** Full node URIs ("/c/en/four_legs/n"), kept for provenance. */
  startUri: string;
  endUri: string;
  /** Term labels with spaces ("four legs"). */
  start: string;
  end: string;
  /** Part of speech from the URI ("n", "v", "a", ...), or "" when unspecified. */
  startPos: string;
  endPos: string;
  weight: number;
  license: string;
  dataset: string;
  surfaceText: string;
  /** Raw ConceptNet sources JSON (contributors and processes). */
  sources: string;
}

/** ConceptNet's own crowd-sourced English assertions (Open Mind Common Sense), CC BY 4.0. */
export const OMCS_DATASET = "/d/conceptnet/4/en";

export function termOf(uri: string): string {
  return (uri.split("/")[3] ?? "").replace(/_/g, " ");
}

export function posOf(uri: string): string {
  return uri.split("/")[4] ?? "";
}

/** ConceptNet's edge URI, rebuilt from its relation and nodes. */
export function edgeUri(edge: Edge): string {
  return `/a/[/r/${edge.relation}/,${edge.startUri}/,${edge.endUri}/]`;
}

/** Streams one relation's edges, keeping those that pass `keep` (applied before object creation). */
export async function readRelation(relation: string, keep: (cols: string[]) => boolean = () => true): Promise<Edge[]> {
  const file = edgeFile(relation);
  if (!existsSync(file)) throw new Error(`Missing ${file}. Run: npm run conceptnet:extract`);
  const edges: Edge[] = [];
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const line of lines) {
    const cols = line.split("\t");
    if (!keep(cols)) continue;
    const [startUri = "", endUri = "", weight = "1", license = "", dataset = "", surfaceText = "", sources = "[]"] = cols;
    edges.push({
      relation,
      startUri,
      endUri,
      start: termOf(startUri),
      end: termOf(endUri),
      startPos: posOf(startUri),
      endPos: posOf(endUri),
      weight: Number(weight),
      license,
      dataset,
      surfaceText,
      sources,
    });
  }
  return edges;
}

/** Cheap column filter: edges of one relation from an allowed source (dataset, license, relation). */
export function clueSourceFilter(relation: string, sources: readonly { dataset: string; license: string; relations: readonly string[] }[]): (cols: string[]) => boolean {
  const allowed = sources.filter((s) => s.relations.includes(relation));
  return (cols) => allowed.some((s) => cols[4] === s.dataset && cols[3] === s.license);
}
