import { AppError, ErrorCodes } from '../errors.js';
import { canonicalJson, sha256Hex } from '../ledger/chain.js';
import {
  IDEMPOTENCY_RETENTION_MS,
  type JsonishObject,
  type QueueStore,
} from './claim.js';

/**
 * "Never cook the same order twice." (sent-0005, owner Maya Tan.)
 *
 * An idempotency record is the kitchen ticket that says: this order was already cooked,
 * here is the plate. A retry does not start a new order; a retry asks the system to
 * *remember*. This module owns the key, the stored result, and the one error that fires
 * when someone reuses a key for a genuinely different order (`IDEMPOTENCY_CONFLICT`).
 */

/** Lifecycle of one key inside the 24 h retention window (`IDEMPOTENCY_RETENTION_MS`). */
export type IdempotencyRecordState = 'in_progress' | 'completed' | 'failed';

/** The stored plate. `value` is whatever the completed call returned, as JSON. */
export interface StoredResult {
  value: unknown;
}

/**
 * Row shape behind `QueueStore.fetchIdempotencyRecord` / `putIdempotencyRecord`
 * (see `claim.ts` — the same table serves Postgres and the in-memory fake).
 */
export interface IdempotencyRecord {
  key: string;
  role: string;
  action: string;
  /** sha256 of the canonical JSON of the payload that first used this key. */
  requestHash: string;
  state: IdempotencyRecordState;
  result: StoredResult | null;
  /** ISO-8601 UTC, when the key was first seen. */
  createdAt: string;
  /** ISO-8601 UTC, when the result was stored; null until the call completes. */
  storedAt: string | null;
  /** ISO-8601 UTC, `storedAt + 24h` once completed (ECOSYSTEM-SPEC §13.1). */
  expiresAt: string;
}

/** The full description of an intent: who, doing what, to what payload. */
export interface IdempotencyRequest {
  /** e.g. `rol-1`, `queue_ticket`, `tool:stripe:charge`. Part of the key material. */
  role: string;
  /** e.g. `notify`, `charge`. Part of the key material. */
  action: string;
  /** The canonical payload. Its hash — not its key order or whitespace — decides conflicts. */
  payload: JsonishObject;
  /**
   * Optional caller-chosen identity. When present it *is* the key, so the same key can
   * be replayed with a new payload — which is exactly when `IDEMPOTENCY_CONFLICT` fires.
   * When absent, the key is content-addressed (below) and "same key, different payload"
   * is mathematically impossible: a different payload simply *is* a different key.
   */
  key?: string;
}

/** What `withIdempotency` normalises either input shape into. */
interface NormalisedRequest {
  key: string;
  role: string;
  action: string;
  requestHash: string;
}

/** Role recorded for string-key callers that do not name one. */
const DIRECT_ROLE = 'direct';

/** Action recorded for string-key callers that do not name one. */
const DIRECT_ACTION = 'caller-provided-key';

/**
 * Part-06 addition to the machine-code registry in `src/errors.ts` (a shared file this
 * part must not edit): "another worker holds the in-flight claim". Until the registry
 * lands the constant, the wire contract is unchanged because AppError takes the code as
 * a string — SCREAMING_SNAKE_CASE, per §4.1.
 */
export const IDEMPOTENCY_IN_PROGRESS = 'IDEMPOTENCY_IN_PROGRESS';

/** A caller-provided key we can safely store and compare. */
const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Canonical JSON, re-exported through the queue's front door so every module hashes the
 * same way — one encoder for the whole system (see the header note in `ledger/chain.ts`).
 */
export function canonicalPayload(payload: unknown): string {
  return canonicalJson(payload ?? {});
}

/** sha256 of the canonical payload alone. This is the "did the order change?" fingerprint. */
export function requestFingerprint(payload: JsonishObject | undefined): string {
  return sha256Hex(canonicalJson(payload ?? {}));
}

/**
 * The canonical content-addressed key: `sha256(role|action|canonicalJson(payload))`.
 *
 * The pipe characters matter: without a separator, ("ab", "c") and ("a", "bc") would
 * hash the same. The canonical JSON matters: `{"a":1,"b":2}` and `{"b":2,"a":1}` mean
 * one payload and must produce one key, while `{"a":1}` and `{"a":2}` never may.
 */
export function computeIdempotencyKey(
  role: string,
  action: string,
  payload: JsonishObject | undefined,
): string {
  return sha256Hex(`${role}|${action}|${canonicalJson(payload ?? {})}`);
}

function normalise(input: string | IdempotencyRequest): NormalisedRequest {
  if (typeof input === 'string') {
    const key = input.trim();
    if (!KEY_PATTERN.test(key)) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        `Idempotency key must match ${KEY_PATTERN.source}.`,
        400,
        { idempotency_key: key },
      );
    }
    return { key, role: DIRECT_ROLE, action: DIRECT_ACTION, requestHash: sha256Hex(canonicalJson({ key })) };
  }
  const { role, action, payload } = input;
  if (!role || !action) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      'An idempotency request needs both a role and an action.',
      400,
      { role, action },
    );
  }
  const explicit = input.key?.trim();
  if (explicit !== undefined && !KEY_PATTERN.test(explicit)) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      `Idempotency key must match ${KEY_PATTERN.source}.`,
      400,
      { idempotency_key: explicit },
    );
  }
  const requestHash = requestFingerprint(payload);
  return {
    key: explicit ?? computeIdempotencyKey(role, action, payload),
    role,
    action,
    requestHash,
  };
}

function expiryFrom(nowMs: number): string {
  return new Date(nowMs + IDEMPOTENCY_RETENTION_MS).toISOString();
}

function msUntil(iso: string, nowMs: number): number {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? Math.max(0, at - nowMs) : 0;
}

/**
 * Run `fn` at most once per key — retry included.
 *
 * The rules, in the order the code applies them:
 *  1. An expired record (older than the 24 h result retention) is deleted; the key is free again.
 *  2. Same key, different payload fingerprint ⇒ `IDEMPOTENCY_CONFLICT` (HTTP 409). The caller
 *     is reusing a ticket for a different order. That is not a retry; that is a bug or an attack.
 *  3. Same key, same payload, already `completed` ⇒ return the stored result. `fn` is never
 *     called again. The customer was charged once; the third retry just asks for a receipt.
 *  4. Same key, same payload, `in_progress` elsewhere ⇒ `IDEMPOTENCY_IN_PROGRESS`. Two workers
 *     must never cook one ticket at the same time. The other worker's failure (or its eventual
 *     completion) releases the claim; the ticket's own retry policy handles the wait.
 *  5. Same key, same payload, `failed` (or new) ⇒ take the claim, run `fn`, store the result
 *     (or the failure) before anything else happens.
 *
 * `fn` throwing does *not* destroy the ticket: the record goes to `failed` so a retry may
 * re-run it, and the attempt budget (`worker.ts`) decides when it becomes a dead letter.
 */
export async function withIdempotency<T>(
  db: QueueStore,
  key: string | IdempotencyRequest,
  fn: (key: string) => Promise<T>,
): Promise<T> {
  const request = normalise(key);
  const now = db.now();
  const nowIso = now.toISOString();

  let record = await db.fetchIdempotencyRecord(request.key);

  if (record && msUntil(record.expiresAt, now.getTime()) === 0) {
    await db.deleteIdempotencyRecord(request.key);
    record = null;
  }

  if (record) {
    if (record.requestHash !== request.requestHash) {
      throw new AppError(
        ErrorCodes.IDEMPOTENCY_CONFLICT,
        `Idempotency key already exists with a different payload. A retry must repeat the original request exactly; this one does not.`,
        409,
        {
          idempotency_key: request.key,
          stored: { role: record.role, action: record.action },
          attempted: { role: request.role, action: request.action },
        },
      );
    }
    if (record.state === 'completed') {
      return (record.result?.value ?? null) as T;
    }
    if (record.state === 'in_progress') {
      throw new AppError(
        IDEMPOTENCY_IN_PROGRESS,
        'Another worker is still running this request. Retry after it finishes or its claim goes stale.',
        409,
        { idempotency_key: request.key, claimed_at: record.createdAt },
      );
    }
  }

  const claimed: IdempotencyRecord = {
    key: request.key,
    role: request.role,
    action: request.action,
    requestHash: request.requestHash,
    state: 'in_progress',
    result: null,
    createdAt: record?.createdAt ?? nowIso,
    storedAt: null,
    expiresAt: expiryFrom(now.getTime()),
  };
  await db.putIdempotencyRecord(claimed);

  let value: T;
  try {
    value = await fn(request.key);
  } catch (error) {
    const failed: IdempotencyRecord = { ...claimed, state: 'failed', storedAt: nowIso };
    await db.putIdempotencyRecord(failed).catch(() => undefined);
    throw error;
  }

  let serialisable: unknown;
  try {
    serialisable = JSON.parse(JSON.stringify(value ?? null));
  } catch {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      'An idempotent result must be JSON, because a stored result is the whole point of idempotency.',
      500,
      { idempotency_key: request.key },
    );
  }

  const completed: IdempotencyRecord = {
    ...claimed,
    state: 'completed',
    result: { value: serialisable },
    storedAt: nowIso,
    expiresAt: expiryFrom(now.getTime()),
  };
  await db.putIdempotencyRecord(completed);
  return value;
}

/** True when `error` is the §4 error contract's `IDEMPOTENCY_CONFLICT`. */
export function isIdempotencyConflict(error: unknown): boolean {
  return error instanceof AppError && error.code === ErrorCodes.IDEMPOTENCY_CONFLICT;
}

/** True when another worker holds the in-flight claim for the same key. */
export function isIdempotencyInProgress(error: unknown): boolean {
  return error instanceof AppError && error.code === IDEMPOTENCY_IN_PROGRESS;
}
