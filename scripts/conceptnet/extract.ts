// Stage 1 of 3: extraction (the only stage that touches the raw dataset).
//
// Streams the ConceptNet 5.7 assertions file (gzip, ~500 MB; ~10 GB uncompressed) line by
// line and keeps English-to-English edges, one gzip TSV per relation under cache/en/, plus
// a degree table (English edges per term, used as a familiarity signal). Nothing else is
// held in memory, and later stages read only this cache, so changing validation or
// generation rules never requires downloading or reprocessing the dataset.
//
//   npm run conceptnet:extract            (downloads raw/ first if it is missing)
import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, writeFileSync, type WriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { createGunzip, createGzip, type Gzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { CACHE_DIR, DATASET_URL, RAW_FILE, edgeFile, DEGREE_FILE, EXTRACT_META } from "./lib/paths.ts";


/** Raw edge fields kept per line: start URI, end URI, weight, license, dataset, surface text, sources. */
function cleanField(value: string): string {
  return value.replace(/[\t\r\n]+/g, " ");
}

async function download(): Promise<void> {
  console.log(`Downloading ${DATASET_URL}`);
  const response = await fetch(DATASET_URL);
  if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status}`);
  await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(RAW_FILE));
}

async function main(): Promise<void> {
  const started = Date.now();
  if (!existsSync(RAW_FILE)) await download();
  mkdirSync(CACHE_DIR, { recursive: true });

  const writers = new Map<string, { gzip: Gzip; out: WriteStream; count: number }>();
  const writerFor = (relation: string) => {
    let writer = writers.get(relation);
    if (!writer) {
      const gzip = createGzip({ level: 6 });
      const out = createWriteStream(edgeFile(relation));
      gzip.pipe(out);
      writer = { gzip, out, count: 0 };
      writers.set(relation, writer);
    }
    return writer;
  };
  const degree = new Map<string, number>();
  const termOf = (uri: string) => uri.split("/")[3] ?? "";
  const licenses = new Map<string, number>();

  const lines = createInterface({ input: createReadStream(RAW_FILE).pipe(createGunzip()), crlfDelay: Infinity });
  let total = 0;
  let kept = 0;
  for await (const line of lines) {
    total++;
    if (total % 5_000_000 === 0) console.log(`  ${(total / 1e6).toFixed(0)}M lines, ${kept.toLocaleString()} English edges`);
    // Cheap test first: both nodes English (columns: uri, relation, start, end, json).
    const cols = line.split("\t");
    const [, relationUri, start, end, json] = cols;
    if (!relationUri || !start?.startsWith("/c/en/") || !end?.startsWith("/c/en/") || !json) continue;
    const info = JSON.parse(json) as { weight?: number; license?: string; dataset?: string; surfaceText?: string | null; sources?: unknown };
    const relation = relationUri.slice(3).replace(/\/$/, ""); // "/r/IsA" -> "IsA", "/r/dbpedia/genre" -> "dbpedia/genre"
    const license = info.license ?? "";
    licenses.set(license, (licenses.get(license) ?? 0) + 1);
    const writer = writerFor(relation);
    const row = [start, end, String(info.weight ?? 1), license, info.dataset ?? "", cleanField(info.surfaceText ?? ""), JSON.stringify(info.sources ?? [])].join("\t");
    if (!writer.gzip.write(`${row}\n`)) await new Promise((resolve) => writer.gzip.once("drain", resolve));
    writer.count++;
    kept++;
    for (const term of [termOf(start), termOf(end)]) degree.set(term, (degree.get(term) ?? 0) + 1);
  }

  await Promise.all([...writers.values()].map(({ gzip, out }) => new Promise<void>((resolve) => { out.on("close", () => resolve()); gzip.end(); })));
  const degreeGzip = createGzip();
  const degreeOut = createWriteStream(DEGREE_FILE);
  degreeGzip.pipe(degreeOut);
  for (const [term, count] of degree) degreeGzip.write(`${term}\t${count}\n`);
  await new Promise<void>((resolve) => { degreeOut.on("close", () => resolve()); degreeGzip.end(); });

  const seconds = (Date.now() - started) / 1000;
  const relations = Object.fromEntries([...writers].sort((a, b) => b[1].count - a[1].count).map(([relation, w]) => [relation, w.count]));
  writeFileSync(EXTRACT_META, `${JSON.stringify({ source: DATASET_URL, rawBytes: statSync(RAW_FILE).size, lines: total, englishEdges: kept, terms: degree.size, licenses: Object.fromEntries(licenses), relations, seconds }, null, 2)}\n`);
  console.log(`Read ${total.toLocaleString()} lines; kept ${kept.toLocaleString()} English edges in ${writers.size} relations (${seconds.toFixed(0)} s).`);
  console.log(`Licenses: ${[...licenses].map(([l, n]) => `${l} ${n.toLocaleString()}`).join(", ")}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
