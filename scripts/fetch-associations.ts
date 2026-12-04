/**
 * `npm run fetch:associations`: the only pipeline step that uses the network.
 *
 * For each answer in scripts/words.json, requests every Datamuse query that candidate
 * assembly needs (associations, relations, means-like, definition-word lookups,
 * collocations, reverse lookups, plural attestation) and stores the raw responses in
 * scripts/cache/datamuse.json. Already-cached queries are never requested again, so
 * adding an answer only fetches what that answer needs.
 *
 * No definitions are requested (no Datamuse `md=d`): definitions come from local WordNet.
 * Set DATAMUSE_API_KEY to send an API key (see scripts/lib/datamuse.ts). Datamuse asks to
 * be contacted before use in customer-facing applications; see THIRD_PARTY_NOTICES.md.
 */
import { PATHS, SOURCING } from "./config.ts";
import { answerList, assembleCandidates } from "./lib/candidates.ts";
import { loadWordList, readJSON } from "./lib/common.ts";
import { Datamuse } from "./lib/datamuse.ts";
import { WordNet } from "./lib/wordnet.ts";

async function main(): Promise<void> {
  const started = performance.now();
  const answers = answerList(await readJSON<unknown>(PATHS.words, null), await readJSON<unknown>(PATHS.definitions, null), PATHS.words, PATHS.definitions);
  const datamuse = await Datamuse.open(PATHS.datamuseCache, { offline: false });
  const context = { datamuse, wordnet: new WordNet(), dictionary: await loadWordList(PATHS.dictionary), fetchReverse: true };
  const lookups = { queries: 0, uncached: 0, skipped: 0 };
  console.log(`Description evidence: ${SOURCING.descriptionEvidence}`);

  try {
    for (const [index, { word, definition, description, candidates }] of answers.entries()) {
      const before = datamuse.requests;
      const result = await assembleCandidates(word, definition, context, description, candidates);
      const own = result.descriptionLookups;
      lookups.queries += own.queries;
      lookups.uncached += own.uncached;
      lookups.skipped += own.skipped;
      console.log(
        `[${index + 1}/${answers.length}] ${word.padEnd(11)} ${String(result.candidates.length).padStart(4)} candidates  ` +
          `${String(datamuse.requests - before).padStart(4)} new requests  ` +
          `(description-only lookups: ${own.queries}, ${own.uncached} uncached, ${own.skipped} skipped)`,
      );
    }
  } finally {
    await datamuse.save();
  }

  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`\nDatamuse requests: ${datamuse.requests}  cache hits: ${datamuse.hits}  cached responses: ${datamuse.size}  (${seconds} s)`);
  console.log(
    `Description-only lookups: ${lookups.queries} (${lookups.uncached} not cached` +
      `${lookups.skipped > 0 ? `, ${lookups.skipped} skipped: no request made` : ""})`,
  );
  console.log(`Cache: ${PATHS.datamuseCache}\nNext: npm run validate:associations`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
