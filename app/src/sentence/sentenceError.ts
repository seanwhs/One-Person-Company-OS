// app/src/sentence/sentenceError.ts
// One tiny error class shared by the four sentence modules.
//
// Why this file exists: ECOSYSTEM-SPEC §4.1 fixes the failure shape every API response
// and every thrown policy block must render as — `{ code, message, details }` with a
// `SCREAMING_SNAKE_CASE` code. `src/errors.ts` owns the generic `AppError`, but the
// sentence module is the first code in the tree to run (Part 03 has no database, no
// server and no logger), so its guard clauses declare the triple locally and stay
// structurally compatible: anything that renders `AppError` renders this too, and
// `src/routes/*.ts` may re-wrap it without changing a field name.
//
// Codes used here (spec §4.1 naming convention, `SENTENCE_*` family):
//   SENTENCE_UNOWNED    no named human has signed a contract for this behaviour
//   SENTENCE_INVALID    the contract does not validate, or its body no longer matches
//                       the hash its approval signed (tamper)
//   SENTENCE_EXPIRED    signed, but the clock has passed `expires_at`
//   SENTENCE_QUARANTINED the text was frozen as evidence; it is not policy

/** Machine-readable error codes owned by the sentence module. */
export const SENTENCE_CODES = {
  UNOWNED: "SENTENCE_UNOWNED",
  INVALID: "SENTENCE_INVALID",
  EXPIRED: "SENTENCE_EXPIRED",
  QUARANTINED: "SENTENCE_QUARANTINED",
} as const;

export type SentenceErrorCode = (typeof SENTENCE_CODES)[keyof typeof SENTENCE_CODES];

/**
 * A policy block from the sentence module. `code`, `status` and `details` are the
 * §4.1 triple; `name` is stable so `catch` blocks can branch without `instanceof`
 * acrobatics across module reloads.
 */
export class SentenceError extends Error {
  readonly code: SentenceErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: SentenceErrorCode, message: string, status = 403, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "SentenceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** Narrow `unknown` to a thrown value that carries the §4.1 triple. */
export function isSentenceError(err: unknown): err is SentenceError {
  if (!(err instanceof Error)) return false;
  const code = (err as unknown as { code?: unknown }).code;
  return typeof code === "string" && code.startsWith("SENTENCE_");
}
