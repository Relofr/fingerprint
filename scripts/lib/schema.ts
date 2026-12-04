// Runtime checks for the pipeline's intermediate JSON files. Each step writes a file
// the next step reads; when a step's output format changes, files written by an older
// version must be regenerated, not silently read with missing fields.

/** Bump when a file's required fields change. Written into each entry as `schemaVersion`. */
export const SCHEMA_VERSIONS = {
  /** v7: scores.descriptive. v6: inputHash (stale-input check). v5: unified scores.strength + strengthSource. v4: describesAnswer. */
  validated: 7,
} as const;

export interface ShapeSpec {
  /** File being checked (for messages). */
  file: string;
  /** Command that regenerates the file. */
  remedy: string;
  /** Fields every entry must have. */
  entryFields: readonly string[];
  /** Name of the per-entry array of items, and the fields every item must have. */
  itemsKey: string;
  itemFields: readonly string[];
}

export class SchemaError extends Error {}

const describe = (fields: Set<string>) => [...fields].sort().join(", ");

/**
 * Throws a SchemaError naming the file, the missing fields, and the command to run
 * when `data` is not an array of entries with the required fields (presence only:
 * a field may be null). Checks every entry and every item.
 */
export function assertShape(data: unknown, spec: ShapeSpec): void {
  const fail = (problem: string): never => {
    throw new SchemaError(`${spec.file}: ${problem}\n  Fix: run ${spec.remedy} to regenerate it.`);
  };

  if (!Array.isArray(data)) fail("expected a JSON array of entries.");
  const entries = data as unknown[];
  if (entries.length === 0) fail("the file has no entries.");

  const missingEntryFields = new Set<string>();
  const missingItemFields = new Set<string>();
  let badEntries = 0;
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) {
      badEntries++;
      continue;
    }
    for (const field of spec.entryFields) if (!(field in entry)) missingEntryFields.add(field);
    const items = (entry as Record<string, unknown>)[spec.itemsKey];
    if (!Array.isArray(items)) {
      missingEntryFields.add(spec.itemsKey);
      continue;
    }
    for (const item of items) {
      if (typeof item !== "object" || item === null) {
        badEntries++;
        continue;
      }
      for (const field of spec.itemFields) if (!(field in item)) missingItemFields.add(field);
    }
  }

  if (badEntries > 0) fail(`${badEntries} entries or items are not objects.`);
  if (missingEntryFields.size > 0 || missingItemFields.size > 0) {
    const parts = [
      missingEntryFields.size > 0 ? `entries are missing: ${describe(missingEntryFields)}` : "",
      missingItemFields.size > 0 ? `${spec.itemsKey} are missing: ${describe(missingItemFields)}` : "",
    ].filter(Boolean);
    fail(`written by an older version of the pipeline (${parts.join("; ")}).`);
  }
}
