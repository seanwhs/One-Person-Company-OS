import { AppError } from '../errors.js';

/**
 * The breaker is the hand that stops you from hammering a provider that is already
 * choking. FlashMart's worst Friday (Book 1 ch. 8, `inc-0001`): the provider throttled
 * at 4,000 requests/minute, the retry loop kept calling anyway, and every extra call
 * made the outage longer and the duplicate charges more likely.
 *
 * States, in the plain words first and then the jargon:
 *   - `closed`   — normal. Calls go through. We count *consecutive* failures.
 *   - `open`     — three consecutive failures happened; stop calling entirely for 30 s.
 *                  Every caller is rejected immediately with `BREAKER_OPEN`, which costs
 *                  the provider nothing. "Hammering a choking provider only chokes it
 *                  harder" — Uncle Seng Huat would say the same about a stalled wok.
 *   - `half_open`— the cool-off expired. Exactly ONE ticket is allowed through as a
 *                  probe. Probe succeeds → closed. Probe fails → open again, fresh 30 s.
 *
 * Canonical numbers (ECOSYSTEM-SPEC §13.1): trips after **3** consecutive failures,
 * cools **30 s**, half-open probe **1** ticket.
 */

/** The three states, exactly as stored in `queue_ticket.breaker_state` and the telemetry HUD. */
export type BreakerState = 'closed' | 'open' | 'half_open';

/** Part-06 addition to the machine-code registry in `src/errors.ts` (§4.1 wire shape). */
export const BREAKER_OPEN = 'BREAKER_OPEN';

/** ECOSYSTEM-SPEC §13.1: breaker trips after 3 consecutive failures. */
export const BREAKER_FAILURE_THRESHOLD = 3;

/** ECOSYSTEM-SPEC §13.1: cool-off is 30 seconds. */
export const BREAKER_COOL_OFF_MS = 30_000;

/** ECOSYSTEM-SPEC §13.1: the half-open probe is exactly 1 ticket. */
export const BREAKER_HALF_OPEN_PROBES = 1;

export interface BreakerOptions {
  /** Consecutive failures before tripping. Default 3; an incident review may lower it (never raise it casually). */
  failureThreshold?: number;
  /** How long to stay open. Default 30 000 ms. */
  coolOffMs?: number;
  /** Simultaneous probes allowed while half-open. Default 1. */
  halfOpenProbes?: number;
  /** Injectable clock so tests can move time instead of waiting for it. */
  now?: () => Date;
  /** Observed transitions, for the ledger and the console. Called after each change. */
  onStateChange?: (event: BreakerTransition) => void;
}

export interface BreakerTransition {
  from: BreakerState;
  to: BreakerState;
  at: string;
  consecutiveFailures: number;
  /** The failure message that tipped the transition, when there was one. */
  cause: string | null;
}

export interface BreakerSnapshot {
  state: BreakerState;
  consecutiveFailures: number;
  openedAt: string | null;
  /** ms until the open window ends (0 when not open). */
  coolOffRemainingMs: number;
  probesInFlight: number;
  totals: { succeeded: number; failed: number; rejected: number };
}

/**
 * A counting circuit breaker with an injectable clock. One instance per outbound
 * dependency (one for the notify provider, one for the payment provider). It holds no
 * database connections and no hidden timers: the clock is consulted when state is asked
 * for, which is what makes the 30-second rule testable in a millisecond.
 */
export class Breaker {
  private readonly failureThreshold: number;
  private readonly coolOffMs: number;
  private readonly halfOpenProbes: number;
  private readonly clock: () => Date;
  private readonly onStateChange?: (event: BreakerTransition) => void;

  private consecutiveFailures = 0;
  private openedAtMs: number | null = null;
  private probesInFlight = 0;
  private lastCause: string | null = null;
  private observed: BreakerState = 'closed';
  private totals = { succeeded: 0, failed: 0, rejected: 0 };

  constructor(options: BreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? BREAKER_FAILURE_THRESHOLD;
    this.coolOffMs = options.coolOffMs ?? BREAKER_COOL_OFF_MS;
    this.halfOpenProbes = options.halfOpenProbes ?? BREAKER_HALF_OPEN_PROBES;
    this.clock = options.now ?? (() => new Date());
    this.onStateChange = options.onStateChange;
    if (!Number.isInteger(this.failureThreshold) || this.failureThreshold < 1) {
      throw new RangeError('failureThreshold must be a positive integer');
    }
    if (this.coolOffMs < 0) throw new RangeError('coolOffMs cannot be negative');
    if (!Number.isInteger(this.halfOpenProbes) || this.halfOpenProbes < 1) {
      throw new RangeError('halfOpenProbes must be a positive integer');
    }
  }

  /** The wall-clock time this breaker believes it is. Hooks that stamp tickets use it too. */
  now(): Date {
    return this.clock();
  }

  /**
   * Current state, derived — not stored. `open` becomes `half_open` the instant the
   * cool-off elapses, without any timer callback anywhere. That is the whole trick that
   * keeps this class free of setTimeout.
   */
  state(): BreakerState {
    if (this.openedAtMs === null) return 'closed';
    const elapsed = this.clock().getTime() - this.openedAtMs;
    if (elapsed < this.coolOffMs) return 'open';
    return 'half_open';
  }

  /** Would a request starting right now be allowed to touch the provider? */
  canRequest(): boolean {
    const s = this.state();
    if (s === 'closed') return true;
    if (s === 'half_open') return this.probesInFlight < this.halfOpenProbes;
    return false;
  }

  /**
   * Run `fn` under breaker supervision.
   *
   * - While `open`: `fn` is never called; throws `BREAKER_OPEN` with `retry_after_ms` so
   *   the caller (the worker) can re-arm the ticket without burning an attempt against the
   *   provider.
   * - While `half_open`: the first caller through runs as the probe; anyone else is
   *   rejected until the probe reports.
   * - Any thrown value counts as a failure for the consecutive counter (it still propagates).
   * - A success always returns the breaker to `closed` and zeroes the counter.
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    // Consult the clock first: an expired cool-off silently becomes `half_open`,
    // and the transition observer should see that happen exactly once.
    this.observed = this.state();
    if (!this.canRequest()) {
      const rejection = this.rejectionError();
      this.totals.rejected += 1;
      throw rejection;
    }

    const wasHalfOpen = this.state() === 'half_open';
    if (wasHalfOpen) this.probesInFlight += 1;

    try {
      const value = await fn();
      this.recordSuccess();
      return value;
    } catch (error) {
      this.recordFailure(error);
      throw error;
    } finally {
      if (wasHalfOpen) this.probesInFlight = Math.max(0, this.probesInFlight - 1);
    }
  }

  /** Feed a success seen outside `execute` (e.g. a probe answered out of band). */
  recordSuccess(): void {
    const before = this.observed;
    this.totals.succeeded += 1;
    this.consecutiveFailures = 0;
    this.lastCause = null;
    this.openedAtMs = null;
    const after = this.state();
    this.observed = after;
    if (after !== before) this.emit(before, after, null);
  }

  /** Feed a failure seen outside `execute`. Trips at the threshold, like `execute` does. */
  recordFailure(error?: unknown): void {
    const before = this.observed;
    this.totals.failed += 1;
    this.consecutiveFailures += 1;
    this.lastCause = describeFailure(error);
    if (this.consecutiveFailures >= this.failureThreshold && this.openedAtMs === null) {
      this.openedAtMs = this.clock().getTime();
    } else if (this.consecutiveFailures >= this.failureThreshold && before !== 'open') {
      // A failed half-open probe: re-open with a fresh cool-off window.
      this.openedAtMs = this.clock().getTime();
    }
    const after = this.state();
    this.observed = after;
    if (after !== before) this.emit(before, after, this.lastCause);
  }

  /** Machine-readable view for `GET /api/v1/queue/metrics` and the HUD. */
  snapshot(): BreakerSnapshot {
    const state = this.state();
    const coolOffRemainingMs =
      state === 'open' && this.openedAtMs !== null
        ? Math.max(0, this.openedAtMs + this.coolOffMs - this.clock().getTime())
        : 0;
    return {
      state,
      consecutiveFailures: this.consecutiveFailures,
      openedAt: this.openedAtMs === null ? null : new Date(this.openedAtMs).toISOString(),
      coolOffRemainingMs,
      probesInFlight: this.probesInFlight,
      totals: { ...this.totals },
    };
  }

  private rejectionError(): AppError {
    const snap = this.snapshot();
    const retryAfter = Math.max(snap.coolOffRemainingMs, Math.min(this.coolOffMs, 1_000));
    const noun = snap.state === 'half_open' ? 'a probe is already checking the provider' : 'the provider was failing';
    return new AppError(
      BREAKER_OPEN,
      `Breaker is ${snap.state}: not calling the provider (${noun}). Retry after ${retryAfter} ms.`,
      503,
      {
        breaker_state: snap.state,
        retry_after_ms: retryAfter,
        consecutive_failures: snap.consecutiveFailures,
        opened_at: snap.openedAt,
      },
    );
  }

  private emit(from: BreakerState, to: BreakerState, cause: string | null): void {
    if (!this.onStateChange) return;
    this.onStateChange({
      from,
      to,
      at: this.clock().toISOString(),
      consecutiveFailures: this.consecutiveFailures,
      cause,
    });
  }
}

function describeFailure(error: unknown): string | null {
  if (error === undefined || error === null) return null;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}
