// app/src/errors.ts
// One error type for the whole system, shaped exactly like the wire contract in
// ECOSYSTEM-SPEC §4.1: every failing API response and every CLI policy block
// renders as { "error": { "code", "message", "details" } } with a
// SCREAMING_SNAKE_CASE code. Nothing else may improvise that shape.
//
// A "policy block" is a refusal by design — SENTENCE_UNOWNED, GATE_FAILED,
// TOOL_NOT_GRANTED, IDEMPOTENCY_CONFLICT, SPEND_CEILING_REACHED, MEMORY_UNCITED.
// The system worked by saying no. A crash (INTERNAL, DB_UNAVAILABLE) means the
// system failed. Exit codes and alert levels differ between the two, so AppError
// records the difference in one place: `isPolicyBlock`.

/** Every machine-readable code Lumen may emit. Add here first, never inline. */
export const ErrorCodes = {
  // Platform
  VALIDATION_FAILED: "VALIDATION_FAILED",
  CONFIG_INVALID: "CONFIG_INVALID",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  DB_UNAVAILABLE: "DB_UNAVAILABLE",
  INTERNAL: "INTERNAL",
  // Own the Sentence (Part 03)
  SENTENCE_UNOWNED: "SENTENCE_UNOWNED",
  SENTENCE_INVALID: "SENTENCE_INVALID",
  SENTENCE_EXPIRED: "SENTENCE_EXPIRED",
  SENTENCE_QUARANTINED: "SENTENCE_QUARANTINED",
  // Conduct the Vibe (Part 04)
  GATE_FAILED: "GATE_FAILED",
  GATE_SPEC_INVALID: "GATE_SPEC_INVALID",
  GATE_NOT_FOUND: "GATE_NOT_FOUND",
  // Least privilege (Part 05)
  TOOL_NOT_GRANTED: "TOOL_NOT_GRANTED",
  TOOL_UNKNOWN: "TOOL_UNKNOWN",
  RED_BUTTON_HUMAN_ONLY: "RED_BUTTON_HUMAN_ONLY",
  ROPE_DENIED: "ROPE_DENIED",
  // Remember the Queue (Part 06)
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  // Cage the Memory (Part 07)
  MEMORY_UNCITED: "MEMORY_UNCITED",
  // Cost ceiling (Part 08)
  SPEND_CEILING_REACHED: "SPEND_CEILING_REACHED",
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/** The fields every rendered Lumen error carries (spec §4.1). */
export interface ErrorBody {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

/**
 * The one throwable that means anything in Lumen. Positional constructor:
 * `new AppError(code, message, status, details)` — code first, because the code
 * is what callers branch on; the message is what humans and customers read.
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 500,
    details: object = {},
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    // `object` in, Record out: callers may pass typed interfaces, which TypeScript
    // will not assign to a Record index signature directly. Normalise once, here.
    this.details = details as Record<string, unknown>;
  }

  /**
   * A refusal that was designed to happen (403/409/422/429), as opposed to an
   * accident (5xx and unknown throws). The CLI exits 1 on this, 2 otherwise;
   * logs mark it `block`, not `fail`.
   */
  get isPolicyBlock(): boolean {
    return this.status === 403 || this.status === 409 || this.status === 422 || this.status === 429;
  }
}

/** Narrow `unknown` (anything may be thrown) to our AppError. */
export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/**
 * Turn any thrown value into an AppError, without losing one we already have.
 * Unknown throws become INTERNAL honestly: the original message goes into
 * `details.cause` for the logs, never into the customer-visible sentence.
 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  // Sentence-module errors carry the same triple (see sentence/sentenceError.ts)
  // but do not import this class, so re-wrap by structural check.
  if (err instanceof Error && typeof (err as { code?: unknown }).code === "string") {
    const e = err as Error & { code: string; status?: number; details?: Record<string, unknown> };
    return new AppError(e.code, e.message, e.status ?? 500, e.details ?? {});
  }
  const message = err instanceof Error ? err.message : String(err);
  return new AppError(ErrorCodes.INTERNAL, "unexpected internal error", 500, { cause: message });
}

/** The §4.1 wire body for any thrown value. Routes and CLI both render through this. */
export function renderErrorBody(err: unknown): { error: ErrorBody } {
  const e = toAppError(err);
  return { error: { code: e.code, message: e.message, details: e.details } };
}

// ---------- named constructor helpers (spec §13.4) ----------
// Each policy block gets a factory so the code, status and default sentence are
// written once. Call sites read like English: `throw unownedSentence()`.

/** 403 — behaviour was shipped without a named human owning a sentence. */
export function unownedSentence(
  message = "this sentence has no named owner; pasted text is data until a human signs it",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.SENTENCE_UNOWNED, message, 403, details);
}

/**
 * 403 — the deterministic gate blocked the change. The gate does not bend.
 *
 * Single source of truth for the status of a gate refusal: `GateBlockedError` in
 * `gate/engine.ts` carries the same 403, and §13.5 renders a blocked `POST /api/v1/gates/:key/run`
 * as 403 (a designed refusal, not a malformed request — 422 would read as "fix your body and
 * retry", which is exactly the negotiation the gate exists to refuse). CLI maps it to exit 1.
 */
export function gateFailed(
  message = "the gate blocked this change (policy block, not a validation error to retry)",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.GATE_FAILED, message, 403, details);
}

/** 403 — role asked for a tool it was never granted (red buttons included). */
export function toolNotGranted(
  message = "tool not granted to this role",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.TOOL_NOT_GRANTED, message, 403, details);
}

/** 409 — the same promise arrived twice and we refuse to cook it twice. */
export function idempotencyConflict(
  message = "an operation with this idempotency key already exists with a different payload",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.IDEMPOTENCY_CONFLICT, message, 409, details);
}

/** 429 — today's model spend reached the ceiling; a human must widen it. */
export function spendCeilingReached(
  message = "daily spend ceiling reached; a human must raise the ceiling before spending more",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.SPEND_CEILING_REACHED, message, 429, details);
}

/** 403 — the answer cited no hash-backed document, so the answer is refused. */
export function memoryUncited(
  message = "answer refused: no citation backed by an approved document hash",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.MEMORY_UNCITED, message, 403, details);
}

/** 500 — the database did not answer. Never a policy block; page the human. */
export function dbUnavailable(
  message = "database unavailable",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.DB_UNAVAILABLE, message, 500, details);
}
