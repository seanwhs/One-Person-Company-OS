import { AppError } from '../errors.js';
import {
  type ClaimedTicket,
  type NewTicket,
  type QueueStore,
  type QueueTicket,
} from './claim.js';

/**
 * The shutter is the hawker stall's "please wait outside" sign, not the closed door.
 *
 * When the queue passes the depth threshold (ECOSYSTEM-SPEC §13.1: depth > **5,000** →
 * shutter engages), taking more tickets would only lengthen everyone's wait and hide the
 * problem. But a silent drop is worse than an honest refusal: the customer believes an
 * order was placed and it was not. So the shutter *sheds* — it refuses new work with a
 * clear retry signal: a machine code, an HTTP status, a `retry_after_ms` number, and a
 * ticket row in state `shed` so the refusal itself is auditable.
 *
 * Siti's rebuilt app said, in large calm letters: "The queue is long. We are still here.
 * Please take a paper ticket." That sentence — not the exception — is the product.
 */

/** Part-06 addition to the machine-code registry in `src/errors.ts` (§4.1 wire shape). */
export const QUEUE_SHED = 'QUEUE_SHED';

/** ECOSYSTEM-SPEC §13.1: shutter engages when queue depth exceeds 5,000. */
export const SHUTTER_DEPTH_THRESHOLD = 5_000;

/** A shed ticket should come back in ~30 s at the edge; deeper queues wait longer. */
export const SHUTTER_BASE_RETRY_AFTER_MS = 30_000;

/** Never ask a client to wait longer than 5 minutes; past that, a human must act. */
export const SHUTTER_MAX_RETRY_AFTER_MS = 300_000;

/** Any value with a `depth` is enough to decide; `QueueMetrics` (metrics.ts) supplies it. */
export interface DepthLike {
  depth: number;
}

export interface ShutterAssessment {
  engaged: boolean;
  depth: number;
  threshold: number;
  retryAfterMs: number;
  /** One honest sentence for logs, API bodies and the console. */
  signal: string;
}

/** The machine-readable refusal. `ticket_state` mirrors `queue_ticket.state = 'shed'`. */
export interface ShedSignal {
  code: 'QUEUE_SHED';
  http_status: 429;
  retry_after_ms: number;
  message: string;
  ticket_state: 'shed';
  depth: number;
  threshold: number;
}

/**
 * The §13.4 predicate: engage the shutter at depth > 5,000 (not >= — 5,000 exactly is
 * still workable; the alert that matters is the breach).
 */
export function shouldShutter(metrics: DepthLike, threshold: number = SHUTTER_DEPTH_THRESHOLD): boolean {
  if (!Number.isFinite(metrics.depth) || metrics.depth < 0) {
    throw new RangeError('shutter decisions need a non-finite-free depth number');
  }
  return metrics.depth > threshold;
}

/** How long a shed client should wait: base × how many thresholds deep, capped at 5 min. */
export function shedRetryAfterMs(depth: number, threshold: number = SHUTTER_DEPTH_THRESHOLD): number {
  const over = depth <= threshold ? 1 : Math.ceil(depth / threshold);
  return Math.min(SHUTTER_MAX_RETRY_AFTER_MS, SHUTTER_BASE_RETRY_AFTER_MS * over);
}

/** Full assessment for one metrics snapshot; the single place the numbers are combined. */
export function assessShutter(metrics: DepthLike, threshold: number = SHUTTER_DEPTH_THRESHOLD): ShutterAssessment {
  const engaged = shouldShutter(metrics, threshold);
  const retryAfterMs = shedRetryAfterMs(metrics.depth, threshold);
  const signal = engaged
    ? `Queue is long (${metrics.depth} tickets, ceiling ${threshold}). Nothing was lost and nothing was accepted: retry after ${retryAfterMs} ms, or take a paper ticket.`
    : `Queue is healthy (${metrics.depth} of ${threshold}). Admitting.`;
  return { engaged, depth: metrics.depth, threshold, retryAfterMs, signal };
}

/** Turn an assessment into the §4 error-contract refusal. HTTP 429, machine code QUEUE_SHED. */
export function shedAppError(assessment: ShutterAssessment): AppError {
  return new AppError(
    QUEUE_SHED,
    assessment.signal,
    429,
    shedSignalPayload(assessment),
  );
}

/** The same refusal as a plain object, for a ticket's `last_error` details or HTTP body. */
export function shedSignalPayload(assessment: ShutterAssessment): ShedSignal & { details: Record<string, unknown> } {
  return {
    code: 'QUEUE_SHED',
    http_status: 429,
    retry_after_ms: assessment.retryAfterMs,
    message: assessment.signal,
    ticket_state: 'shed',
    depth: assessment.depth,
    threshold: assessment.threshold,
    details: {
      depth: assessment.depth,
      threshold: assessment.threshold,
      retry_after_ms: assessment.retryAfterMs,
    },
  };
}

/** Outcome of asking to admit one ticket through the shutter. */
export interface AdmissionResult {
  admitted: boolean;
  ticket: QueueTicket | ClaimedTicket | null;
  assessment: ShutterAssessment;
  /** Present exactly when `admitted` is false. */
  shed?: ShedSignal;
}

/**
 * Admit-or-shed one new ticket against the *current* depth.
 *
 * The shed ticket is still written to the store — in state `shed`, with the retry signal
 * as its `last_error` — because a refusal you cannot count is a silent drop wearing a
 * mask. Counted sheds are how the console learns the queue is being pressured.
 */
export async function admitThroughShutter(
  store: QueueStore,
  input: NewTicket,
  metrics: DepthLike,
  threshold: number = SHUTTER_DEPTH_THRESHOLD,
): Promise<AdmissionResult> {
  const assessment = assessShutter(metrics, threshold);
  if (!assessment.engaged) {
    const ticket = await store.insertTicket(input);
    return { admitted: true, ticket, assessment };
  }
  const shedTicket = await store.insertTicket({ ...input, notBefore: new Date(store.now().getTime() + assessment.retryAfterMs) });
  const updated: QueueTicket = {
    ...shedTicket,
    state: 'shed',
    updatedAt: store.now().toISOString(),
    lastError: `shed: ${assessment.signal}`,
    nextRetryAt: new Date(store.now().getTime() + assessment.retryAfterMs).toISOString(),
  };
  await store.saveTicket(updated);
  return { admitted: false, ticket: updated, assessment, shed: shedSignalPayload(assessment) };
}

/** True when `error` is the shutter's §4 refusal. */
export function isShedError(error: unknown): boolean {
  return error instanceof AppError && error.code === QUEUE_SHED;
}
