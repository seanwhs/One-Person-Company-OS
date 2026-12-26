import { AppError } from '../errors.js';
import type { Breaker } from './breaker.js';
import { isIdempotencyConflict, isIdempotencyInProgress, withIdempotency } from './idempotency.js';
import {
  DEFAULT_CLAIM_BATCH,
  DEFAULT_MAX_ATTEMPTS,
  type ClaimedTicket,
  type QueueStore,
  type QueueTicket,
} from './claim.js';

/**
 * The worker is the line cook between the ticket rail and the pass.
 *
 * Its whole job is one loop with a hard shape:
 *   claim (atomically, bounded) → honour the breaker → honour idempotency →
 *   run the handler → record the outcome honestly (done / retry / dead).
 *
 * Retry policy, exactly as ECOSYSTEM-SPEC §13.1:
 *   `max_attempts = 5`, one wait per failed attempt of
 *   `min(30 s, 500 ms × 2^attempt)` plus jitter of at most 250 ms, and the fifth
 *   failure parks the ticket in the dead-letter with one human-readable reason.
 *   ("attempt" below is the number of failures already suffered when this wait
 *   starts, 0-based: first failure waits ~half a second, second ~one second, …)
 *
 * The jitter is not decoration: without it, every ticket of a burst retries in the
 * same millisecond and the recovering provider gets stampeded a second time — the
 * hawker queue does not send two hundred people to the counter at once; they trickle.
 *
 * Jargon, defined once, here: a *dead-letter* queue is the small table where tickets
 * that refused to succeed go to be read by a human, with a reason, instead of
 * retrying forever. Maya's wall note: "a message that fails forever deserves a human,
 * not another retry."
 */

/** ECOSYSTEM-SPEC §13.1: the wait cap. */
export const RETRY_DELAY_CAP_MS = 30_000;

/** ECOSYSTEM-SPEC §13.1: the exponential base. */
export const RETRY_DELAY_BASE_MS = 500;

/** ECOSYSTEM-SPEC §13.1: jitter adds up to, but never more than, 250 ms. */
export const RETRY_JITTER_MAX_MS = 250;

/** How long a breaker-deferred ticket waits before the next claim. */
export const BREAKER_DEFER_FALLBACK_MS = 1_000;

/** How long an in-progress-clash ticket waits before the next claim. */
export const IN_PROGRESS_DEFER_MS = 2_000;

/** A worker's one real dependency outside the store: do the thing the ticket promises. */
export type TicketHandler = (ticket: ClaimedTicket) => Promise<unknown>;

export interface WorkerDeps {
  store: QueueStore;
  workerId: string;
  handler: TicketHandler;
  /** Per-provider breaker (§13.1 numbers). Tests drive it with an injected clock. */
  breaker?: Breaker;
  /** Tickets per claim. Default 25; hard maximum 100 (claim.ts clamps nothing — we do). */
  batch?: number;
  /** Deterministic jitter in tests: inject `() => 0` (or any fixed fraction). */
  random?: () => number;
}

/** What happened to one ticket during one processing pass. */
export type TicketOutcome =
  | 'done'
  | 'retry'
  | 'dead'
  | 'breaker_defer'
  | 'in_progress_defer';

export interface WorkerTickReport {
  claimed: number;
  done: number;
  retried: number;
  dead: number;
  breakerDeferred: number;
  inProgressDeferred: number;
  /** `ticketId → outcome`, for tests and the CLI's human mode. The full reason always
   *  lives on the ticket row itself (`last_error`); the report stays cheap to read. */
  outcomes: Array<{ ticketId: string; outcome: TicketOutcome }>;
}

/**
 * The §13.1 schedule as one pure function, testable to the millisecond.
 *
 * @param attempt the count of failures already suffered (0 for the first failure)
 * @param random  in [0,1); multiplied by ≤250 ms and floored, so jitter ∈ [0,250]
 */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  if (!Number.isInteger(attempt) || attempt < 0) {
    throw new RangeError(`retryDelayMs: attempt must be a non-negative integer, got ${attempt}`);
  }
  let fraction = random();
  if (!Number.isFinite(fraction) || fraction < 0 || fraction >= 1) fraction = 0;
  const backoff = Math.min(RETRY_DELAY_CAP_MS, RETRY_DELAY_BASE_MS * 2 ** attempt);
  const jitter = Math.floor(fraction * (RETRY_JITTER_MAX_MS + 1));
  return backoff + Math.min(RETRY_JITTER_MAX_MS, jitter);
}

/** Take at most `limit` due tickets, marking them in-flight atomically. */
export async function claimNextTicket(
  db: QueueStore,
  workerId: string,
  limit: number = 1,
): Promise<ClaimedTicket[]> {
  const clamp = Math.max(1, Math.min(limit, DEFAULT_CLAIM_BATCH * 4));
  const nowIso = db.now().toISOString();
  const tickets = await db.claimPending(nowIso, clamp);
  return tickets.map((ticket) => ({ ...ticket, claimedBy: workerId }));
}

/**
 * The dead-letter write. `reason` is a *sentence*, not a stack dump: it has to be
 * readable by a tired human at 2 a.m., because reading it is what a review is.
 */
export async function moveToDeadLetter(
  db: QueueStore,
  ticket: QueueTicket,
  reason: string,
): Promise<QueueTicket> {
  const dead: QueueTicket = {
    ...ticket,
    state: 'dead',
    updatedAt: db.now().toISOString(),
    lastError: reason,
  };
  await db.saveTicket(dead);
  return dead;
}

/** The canonical dead-letter sentence at attempt 5 (or whenever the budget runs out). */
export function deadLetterReason(attempts: number, maxAttempts: number, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (
    `attempt ${attempts} of ${maxAttempts} failed: ${message}. ` +
    'Parked for human review — read it kindly, fix the cause, then replay it.'
  );
}

/**
 * Replay one dead ticket after a human fixed the cause (`lumen queue replay`).
 * Resets the attempt budget on purpose: the ticket failed five times against the
 * *old* world. What matters is that the replay goes through the same
 * `withIdempotency` gate — a customer who was already charged is not charged again
 * by the replay. (The completed record may itself have expired after 24 h; the
 * downstream provider keeps its own copy of the same key, which is why the key is
 * forwarded as well as stored.)
 */
export async function replayDeadLetter(db: QueueStore, ticket: QueueTicket): Promise<QueueTicket> {
  if (ticket.state !== 'dead') {
    throw new AppError(
      'VALIDATION_FAILED',
      `Only dead tickets can be replayed; ${ticket.id} is in state ${ticket.state}.`,
      400,
      { ticket_id: ticket.id, state: ticket.state },
    );
  }
  const revived: QueueTicket = {
    ...ticket,
    state: 'pending',
    attempts: 0,
    nextRetryAt: db.now().toISOString(),
    updatedAt: db.now().toISOString(),
    lastError: null,
  };
  await db.saveTicket(revived);
  return revived;
}

/** Process one already-claimed ticket. Never throws; every failure path writes the row. */
export async function processTicket(deps: WorkerDeps, ticket: ClaimedTicket): Promise<TicketOutcome> {
  const store = deps.store;
  const breaker = deps.breaker;
  const random = deps.random ?? Math.random;
  const priorFailures = ticket.attempts;
  const now = store.now();

  // Breaker open? The provider is choking; do not burn this ticket's attempt on a
  // refusal that never left the building. Push the due time to the end of the
  // cool-off and return it to the rail untouched in attempts.
  if (breaker && !breaker.canRequest()) {
    const snap = breaker.snapshot();
    const deferMs = snap.coolOffRemainingMs > 0 ? snap.coolOffRemainingMs : BREAKER_DEFER_FALLBACK_MS;
    await store.saveTicket({
      ...ticket,
      state: 'pending',
      attempts: priorFailures,
      breakerState: snap.state,
      nextRetryAt: new Date(now.getTime() + deferMs).toISOString(),
      updatedAt: now.toISOString(),
      lastError: `deferred: breaker ${snap.state}, retry after ${deferMs} ms`,
    });
    return 'breaker_defer';
  }

  const attempts = priorFailures + 1;
  const inFlight: QueueTicket = {
    ...ticket,
    attempts,
    maxAttempts: ticket.maxAttempts || DEFAULT_MAX_ATTEMPTS,
    breakerState: breaker ? breaker.state() : ticket.breakerState,
    updatedAt: now.toISOString(),
  };
  const claimed: QueueTicket = inFlight;

  try {
    const run = async (): Promise<unknown> =>
      withIdempotency(
        store,
        {
          role: `queue:${ticket.kind}`,
          action: ticket.kind,
          payload: ticket.payload,
          key: ticket.idempotencyKey,
        },
        () => deps.handler(ticket),
      );
    const value = breaker ? await breaker.execute(run) : await run();
    await store.saveTicket({
      ...claimed,
      state: 'done',
      lastError: null,
      nextRetryAt: now.toISOString(),
      breakerState: breaker ? breaker.state() : claimed.breakerState,
      updatedAt: store.now().toISOString(),
    });
    return 'done';
  } catch (error) {
    const at = store.now().toISOString();

    if (isIdempotencyConflict(error)) {
      // A key reused with a different payload can never succeed by itself. It is a
      // caller bug or an attack, and both deserve a human, not another retry.
      await moveToDeadLetter(store, { ...claimed, attempts: priorFailures }, reasonForConflict(ticket, error));
      return 'dead';
    }

    if (isIdempotencyInProgress(error)) {
      await store.saveTicket({
        ...claimed,
        state: 'pending',
        attempts: priorFailures,
        nextRetryAt: new Date(store.now().getTime() + IN_PROGRESS_DEFER_MS).toISOString(),
        updatedAt: at,
        lastError: `deferred: another worker holds this key (ticket ${ticket.id})`,
      });
      return 'in_progress_defer';
    }

    const maxAttempts = inFlight.maxAttempts;
    const breakerRejection = isBreakerRejection(error);
    const failureCount = breakerRejection ? priorFailures : attempts;
    const reason = breakerRejection
      ? (error as AppError).message
      : deadLetterReason(attempts, maxAttempts, error);

    if (failureCount >= maxAttempts) {
      await moveToDeadLetter(store, { ...claimed, attempts: failureCount }, reason);
      return 'dead';
    }

    const waitMs = retryDelayMs(Math.max(0, failureCount - 1), random);
    await store.saveTicket({
      ...claimed,
      attempts: failureCount,
      state: 'pending',
      nextRetryAt: new Date(store.now().getTime() + waitMs).toISOString(),
      updatedAt: at,
      lastError: `failure ${failureCount} of ${maxAttempts}: ${errMessage(error)}. next retry in ${waitMs} ms`,
    });
    return 'retry';
  }
}

function reasonForConflict(ticket: QueueTicket, error: unknown): string {
  const detail = error instanceof AppError ? JSON.stringify(error.details) : String(error);
  return (
    `idempotency conflict on ticket ${ticket.id}: the same key arrived with a different payload ` +
    `(${detail}). Retrying cannot fix this; a human decides which payload is true.`
  );
}

function isBreakerRejection(error: unknown): boolean {
  return error instanceof AppError && error.code === 'BREAKER_OPEN';
}

function errMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One honest pass: claim a bounded batch, process it, report. */
export async function runWorkerTick(deps: WorkerDeps): Promise<WorkerTickReport> {
  const batch = deps.batch ?? DEFAULT_CLAIM_BATCH;
  const claimed = await claimNextTicket(deps.store, deps.workerId, batch);
  const report: WorkerTickReport = {
    claimed: claimed.length,
    done: 0,
    retried: 0,
    dead: 0,
    breakerDeferred: 0,
    inProgressDeferred: 0,
    outcomes: [],
  };
  for (const ticket of claimed) {
    const outcome = await processTicket(deps, ticket);
    report.outcomes.push({ ticketId: ticket.id, outcome });
    if (outcome === 'done') report.done += 1;
    else if (outcome === 'retry') report.retried += 1;
    else if (outcome === 'dead') report.dead += 1;
    else if (outcome === 'breaker_defer') report.breakerDeferred += 1;
    else report.inProgressDeferred += 1;
  }
  return report;
}

export interface DrainOptions {
  /** Stop after this many tickets total. Default 10_000. */
  maxTickets?: number;
  /** Stop after this many ticks no matter what. Default 500. */
  maxTicks?: number;
  /** Called after every tick; return false to stop early (e.g. tests on wall clocks). */
  onTick?: (tick: WorkerTickReport) => boolean | Promise<boolean>;
}

export interface DrainReport {
  ticks: number;
  processed: number;
  done: number;
  retried: number;
  dead: number;
  breakerDeferred: number;
  inProgressDeferred: number;
  /** Ticks that claimed nothing: either the queue is empty or everything left is deferring. */
  idleTicks: number;
  stoppedBy: 'empty' | 'maxTickets' | 'maxTicks' | 'observer';
}

/**
 * `lumen queue drain`: run worker ticks until the due queue is empty or a limit bites.
 * Because every wait is expressed as `next_retry_at` on the row, "waiting" here is just
 * "claiming finds nothing due yet" — no timers, no scheduler service, no Redis.
 */
export async function drainQueue(deps: WorkerDeps, options: DrainOptions = {}): Promise<DrainReport> {
  const maxTickets = options.maxTickets ?? 10_000;
  const maxTicks = options.maxTicks ?? 500;
  const report: DrainReport = {
    ticks: 0,
    processed: 0,
    done: 0,
    retried: 0,
    dead: 0,
    breakerDeferred: 0,
    inProgressDeferred: 0,
    idleTicks: 0,
    stoppedBy: 'empty',
  };
  while (report.ticks < maxTicks && report.processed < maxTickets) {
    const tick = await runWorkerTick(deps);
    report.ticks += 1;
    report.done += tick.done;
    report.retried += tick.retried;
    report.dead += tick.dead;
    report.breakerDeferred += tick.breakerDeferred;
    report.inProgressDeferred += tick.inProgressDeferred;
    if (tick.claimed === 0) {
      report.idleTicks += 1;
      report.stoppedBy = 'empty';
      break;
    }
    report.processed += tick.claimed;
    if (report.processed >= maxTickets) report.stoppedBy = 'maxTickets';
    if (options.onTick) {
      const keepGoing = await options.onTick(tick);
      if (!keepGoing) {
        report.stoppedBy = 'observer';
        break;
      }
    }
  }
  if (report.ticks >= maxTicks && report.stoppedBy !== 'empty') report.stoppedBy = 'maxTicks';
  return report;
}
