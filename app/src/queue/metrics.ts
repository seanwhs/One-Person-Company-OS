import type { Breaker, BreakerState } from './breaker.js';
import type { QueueStore } from './claim.js';

/**
 * The four numbers.
 *
 * Doctor's visit, queue edition: you do not measure forty things when four vitals decide
 * whether the patient is stable. Kai wrote them on the whiteboard the night after
 * FlashMart, and they are the same four the Lumen Grid HUD shows (§12 of the spec):
 *
 *   1. depth            — pending + in-flight tickets. > 5,000 engages the shutter.
 *   2. oldest-ticket age — ms since the oldest due ticket was created. > 90 s alerts.
 *   3. dead-letter count — tickets parked for a human. > 25 means review *today*.
 *   4. breaker state    — closed / open / half_open. Anything but closed is news.
 *
 * Everything else in the queue module exists to keep these four numbers boring.
 */

/** ECOSYSTEM-SPEC §13.1: console alert when the oldest due ticket waits more than 90 s. */
export const OLDEST_AGE_ALERT_MS = 90_000;

/** ECOSYSTEM-SPEC §13.1: more than 25 dead letters is a same-day human review. */
export const DLQ_REVIEW_THRESHOLD = 25;

/** ECOSYSTEM-SPEC §13.1: shutter depth threshold (restated here for the report payload). */
export const DEPTH_ALERT_THRESHOLD = 5_000;

export interface QueueMetrics {
  /** pending + in_flight: every promise not yet kept. */
  depth: number;
  /** ms the oldest *due* pending ticket has been waiting; 0 when the queue is empty. */
  oldestAgeMs: number;
  /** tickets in state `dead` — the finite, reviewable list a human reads. */
  deadLetterCount: number;
  /** what the breaker currently believes about the provider. */
  breaker: BreakerState;
  /** ISO-8601 UTC instant these numbers were taken at. */
  observedAt: string;
  /** shed tickets, kept alongside so "polite refusal" pressure is visible too. */
  shedCount: number;
}

export type MetricAlert =
  | 'DEPTH_OVER_SHUTTER_THRESHOLD'
  | 'OLDEST_TICKET_OVER_90S'
  | 'DLQ_OVER_REVIEW_THRESHOLD'
  | 'BREAKER_NOT_CLOSED';

/**
 * Read the four numbers from any `QueueStore` (Postgres or the in-memory fake) plus the
 * caller's breaker — the breaker lives in a worker process, not in a row, so it is passed
 * in rather than fetched. `breaker` may be a live `Breaker` or a bare state string.
 */
export async function queueMetrics(
  db: QueueStore,
  breaker: Breaker | BreakerState = 'closed',
): Promise<QueueMetrics> {
  const now = db.now().toISOString();
  const counters = await db.counters(now);
  const state: BreakerState = typeof breaker === 'string' ? breaker : breaker.state();
  return {
    depth: counters.pending + counters.inFlight,
    oldestAgeMs: counters.oldestPendingAgeMs,
    deadLetterCount: counters.dead,
    breaker: state,
    observedAt: now,
    shedCount: counters.shed,
  };
}

/**
 * Which thresholds the numbers currently break. The console turns each of these into a
 * chip on the HUD; `lumen queue metrics --json` prints the list. An empty array means the
 * queue is boring, which is the goal.
 */
export function alertsFor(metrics: QueueMetrics): MetricAlert[] {
  const alerts: MetricAlert[] = [];
  if (metrics.depth > DEPTH_ALERT_THRESHOLD) alerts.push('DEPTH_OVER_SHUTTER_THRESHOLD');
  if (metrics.oldestAgeMs > OLDEST_AGE_ALERT_MS) alerts.push('OLDEST_TICKET_OVER_90S');
  if (metrics.deadLetterCount > DLQ_REVIEW_THRESHOLD) alerts.push('DLQ_OVER_REVIEW_THRESHOLD');
  if (metrics.breaker !== 'closed') alerts.push('BREAKER_NOT_CLOSED');
  return alerts;
}

/** One-plain-English-line summary, for `lumen queue metrics` without `--json`. */
export function formatQueueMetrics(metrics: QueueMetrics): string {
  const oldestSeconds = (metrics.oldestAgeMs / 1000).toFixed(1);
  const alerts = alertsFor(metrics);
  const mood = alerts.length === 0 ? 'boring (good)' : `alerts: ${alerts.join(', ')}`;
  return [
    `depth=${metrics.depth}  oldest_age=${oldestSeconds}s  dlq=${metrics.deadLetterCount}  breaker=${metrics.breaker}`,
    `shed=${metrics.shedCount}  observed_at=${metrics.observedAt}`,
    `status: ${mood}`,
  ].join('\n');
}
