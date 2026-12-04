// Fingerprint of everything validate:associations depends on besides the caches: the answer
// list, definitions and descriptions, validation settings, and the validated schema version.
// Validation writes it into each entry; generate:games recomputes it from the current files
// and refuses to build games from validated data whose inputs have since changed.
import { createHash } from "node:crypto";
import { CHARACTERISTIC_TYPES, DESCRIPTIVE_TYPES, RELATIONSHIP_TYPES, SCORING, SOURCING } from "../config.ts";
import { SCHEMA_VERSIONS } from "./schema.ts";

export interface HashedAnswer {
  word: string;
  definition: string;
  description: string | null;
  candidates?: readonly string[];
}

export function validationInputHash(answers: readonly HashedAnswer[]): string {
  const payload = {
    schemaVersion: SCHEMA_VERSIONS.validated,
    answers: answers.map(({ word, definition, description, candidates }) => ({ word, definition, description, candidates: candidates ?? [] })),
    settings: { SOURCING, SCORING, RELATIONSHIP_TYPES, CHARACTERISTIC_TYPES, DESCRIPTIVE_TYPES },
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}
