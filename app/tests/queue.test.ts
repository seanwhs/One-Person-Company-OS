import { describe, expect, it } from 'vitest';
import { buildClaimSql, DEFAULT_MAX_ATTEMPTS, type ClaimedTicket } from '../src/queue/claim.js';
import { createFakeQueueStore } from '../src/queue/fake.js';
import { computeIdempotencyKey, withIdempotency, isIdempotencyConflict } from '../src/queue/idempotency.js';
import { Breaker, BREAKER_OPEN, BREAKER_COOL_OFF_MS } from '../src/queue/breaker.js';
import { admitThroughShutter, shouldShutter, assessShutter, QUEUE_SHED } from '../src/queue/shutter.js';
import { queueMetrics, alertsFor, DLQ_REVIEW_THRESHOLD, OLDEST_AGE_ALERT_MS } from '../src/queue/metrics.js';
import { claimNextTicket, drainQueue, moveToDeadLetter, replayDeadLetter, retryDelayMs, deadLetterReason } from '../src/queue/worker.js';
import { AppError } from '../src/errors.js';

/**
 * The whole queue, no Postgres.
 *
 * The numbers: ECOSYSTEM-SPEC §13.1, replayed in miniature. FlashMart queued 200,000
 * notifications against a provider throttled at 4,000 requests/minute, and one customer
 * got charged 3 times because every retry looked like a new order. A unit test does not
 * need two hundred thousand tickets to prove the sentence fails and the fixed sentence
 * holds — it needs ONE ticket retried, plus an 80-submission burst that must collapse to
 * one execution ("the 200,000-shaped burst reduced to a representative set").
 *
 * Time is a variable here, not a wall: the fake store and the breaker share one mutable
 * `now`, so a 30-second cool-off passes when the test says so, in zero real milliseconds.
 */

let clockMs = 0;
const BASE = Date.UTC(2026, 0, 9, 3, 10, 0);
const now = (): Date => new Date(BASE + clockMs);
const advance = (ms: number): void => {
  clockMs += ms;
};

function freshStore(): ReturnType<typeof createFakeQueueStore> {
  clockMs = 0;
  return createFakeQueueStore({ now });
}

interface DrainTally {
  done: number;
  retried: number;
  dead: number;
  breakerDeferred: number;
  rounds: number;
}

/**
 * Drains with the fake clock marching forward. Each outer round lets backoff timers
 * expire; no real sleeping, no flakes. Stops when nothing PENDING is due.
 */
async function drainWithClock(
  store: ReturnType<typeof createFakeQueueStore>,
  handler: (t: ClaimedTicket) => Promise<unknown>,
  breaker?: Breaker,
): Promise<DrainTally> {
  const tally: DrainTally = { done: 0, retried: 0, dead: 0, breakerDeferred: 0, rounds: 0 };
  for (let guard = 0; guard < 40; guard += 1) {
    const report = await drainQueue({ store, workerId: 'test-1', handler, breaker, random: () => 0 }, { maxTicks: 2 });
    tally.done += report.done;
    tally.retried += report.retried;
    tally.dead += report.dead;
    tally.breakerDeferred += report.breakerDeferred;
    tally.rounds += 1;
    const open = store.allTickets().some((t) => t.state === 'pending' || t.state === 'in_flight');
    if (!open) return tally; // settled: every ticket is done, dead, or shed
    advance(15_000); // march the clock past every scheduled next_retry_at
  }
  throw new Error('drainWithClock: a ticket can never become due — the test asked the impossible');
}

describe('claiming: bounded, ordered, deadline-aware', () => {
  it('builds a FOR UPDATE SKIP LOCKED statement with an ordered, bounded claim', () => {
    const { sql, params } = buildClaimSql('2026-01-09T03:10:00.000Z', 25);
    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
    expect(sql).toContain("state = 'pending'");
    expect(sql).toContain('next_retry_at <= $1');
    expect(sql).toContain('ORDER BY next_retry_at ASC, created_at ASC, id ASC');
    expect(sql).toContain('LIMIT $2');
    expect(params).toEqual(['2026-01-09T03:10:00.000Z', 25]);
    expect(() => buildClaimSql('2026-01-09T03:10:00.000Z', 101)).toThrow(RangeError);
  });

  it('skips tickets that are not due yet and never hands one ticket twice', async () => {
    const store = freshStore();
    await store.insertTicket({ kind: 'notify:email', payload: { to: 'a' } });
    await store.insertTicket({ kind: 'notify:email', payload: { to: 'b' } });
    await store.insertTicket({ kind: 'notify:sms', payload: { to: 'c' }, notBefore: new Date(BASE + 60_000) });

    const first = await claimNextTicket(store, 'w-1', 10);
    expect(first.map((t) => t.payload['to']).sort()).toEqual(['a', 'b']);
    expect(first.every((t) => t.claimedBy === 'w-1')).toBe(true);

    const second = await claimNextTicket(store, 'w-2', 10);
    expect(second).toHaveLength(0); // an in_flight row is invisible to every other worker

    const counters = await store.counters(now().toISOString());
    expect(counters.inFlight).toBe(2);
    expect(counters.pending).toBe(1); // 'c' waits for its next_retry_at, honoured by claim
  });
});

describe('idempotency: never cook the same order twice', () => {
  it('keys are content-addressed and whitespace/key-order agnostic', () => {
    const k1 = computeIdempotencyKey('rol-1', 'charge', { a: 1, b: [1, 2], c: 'x' });
    const k2 = computeIdempotencyKey('rol-1', 'charge', { c: 'x', b: [1, 2], a: 1 });
    const k3 = computeIdempotencyKey('rol-1', 'charge', { a: 2, b: [1, 2], c: 'x' });
    expect(k1).toBe(k2); // re-serialised same payload → same key
    expect(k1).not.toBe(k3); // one different digit → a different order, visibly
    expect(k1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a replay of the same key returns the stored result without a second execution', async () => {
    const store = freshStore();
    let runs = 0;
    const req = { role: 'rol-1', action: 'charge', payload: { order: '8842', amount: 39.9 } };
    const first = await withIdempotency(store, req, async () => {
      runs += 1;
      return { charged: 39.9, receipt: 'rc-1' };
    });
    const second = await withIdempotency(store, req, async () => {
      runs += 1;
      return { charged: 999, receipt: 'rc-FRAUD' };
    });
    expect(runs).toBe(1);
    expect(second).toEqual(first);
    expect((second as { charged: number }).charged).toBe(39.9);
  });

  it('the same EXPLICIT key with a different payload raises IDEMPOTENCY_CONFLICT, not a refund', async () => {
    const store = freshStore();
    await withIdempotency(
      store,
      { role: 'rol-1', action: 'charge', payload: { order: 1 }, key: 'flashmart-order-0001' },
      async () => 'ok-1',
    );
    let caught: unknown;
    try {
      await withIdempotency(
        store,
        { role: 'rol-1', action: 'charge', payload: { order: 2 }, key: 'flashmart-order-0001' },
        async () => 'ok-2',
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(isIdempotencyConflict(caught)).toBe(true);
    expect((caught as AppError).status).toBe(409);
    expect((caught as AppError).message).toContain('different payload');
  });

  it('results are kept for 24 h — then forgotten, and the key is free again', async () => {
    const store = freshStore();
    let runs = 0;
    const req = { role: 'r', action: 'a', payload: { x: 1 } };
    await withIdempotency(store, req, async () => (runs += 1));
    const replay = await withIdempotency(store, req, async () => (runs += 1));
    expect(runs).toBe(1);
    expect(replay).toBe(1);
    clockMs = 24 * 60 * 60 * 1000 + 1;
    const after = await withIdempotency(store, req, async () => (runs += 1));
    expect(runs).toBe(2); // the retention window closed; a second execution is honest now
    expect(after).toBe(2);
    const kept = store.idempotencyRecords()[0];
    expect(kept?.state).toBe('completed');
    expect(kept?.expiresAt, 'result stored at the re-run instant, held another 24 h (§13.1)')
      .toBe(new Date(BASE + (24 * 60 * 60 * 1000 + 1) + 24 * 60 * 60 * 1000).toISOString());
  });
});

/** A third-party provider whose money moves BEFORE its response can be lost. */
class Provider {
  charges = 0;
  calls = 0;
  private readonly receipts = new Map<string, { receipt: string }>();
  /** @param lostCalls the call indices whose TRANSPORT fails after the charge already landed */
  constructor(private readonly lostCalls: readonly number[], private readonly forwardKey: boolean) {}
  async call(canonicalKey: string, perAttemptKey: string): Promise<{ receipt: string }> {
    this.calls += 1;
    const dedupeKey = this.forwardKey ? canonicalKey : perAttemptKey;
    const known = this.receipts.get(dedupeKey);
    if (!known) {
      this.charges += 1; // the money happens HERE — a lost response cannot un-happen
      this.receipts.set(dedupeKey, { receipt: `rc-${this.calls}` });
    }
    if (this.lostCalls.includes(this.calls)) {
      throw new Error('502 provider throttled (response lost, money may already be moved)');
    }
    return this.receipts.get(dedupeKey) as { receipt: string };
  }
}

describe('FlashMart, replayed in miniature (inc-0001)', () => {
  it('the OLD system charges one customer 3 times: retries with no key forward the damage', async () => {
    const store = freshStore();
    const gw = new Provider([1, 2], false); // no key forwarded → the §13.1 root cause, verbatim
    await store.insertTicket({ kind: 'notify:charge', payload: { customer: 'C-8842', amount: 39.9 }, role: 'rol-1', action: 'charge' });
    const handler = async (t: ClaimedTicket) => gw.call(t.idempotencyKey, `attempt-${t.attempts}-at-${clockMs}`);
    const tally = await drainWithClock(store, handler);
    expect(tally.done).toBe(1);
    expect(tally.retried).toBe(2); // failed twice, succeeded on the third attempt
    expect(gw.charges, 'reproducing §13.1 exactly: charged 3 times').toBe(3);
  });

  it('the SAME ticket flow with one content-addressed key charges exactly once', async () => {
    const store = freshStore();
    const gw = new Provider([1, 2, 3], true); // transport stays flaky for three retries
    await store.insertTicket({ kind: 'notify:charge', payload: { customer: 'C-8842', amount: 39.9 }, role: 'rol-1', action: 'charge' });
    const handler = async (t: ClaimedTicket) => gw.call(t.idempotencyKey, 'ignored-because-forwarded');
    const tally = await drainWithClock(store, handler);
    expect(gw.calls).toBe(4); // first call + 3 provider retries
    expect(gw.charges, 'the sentence that ends the incident: exactly one charge').toBe(1);
    expect(tally.done).toBe(1);
    expect(store.ticketsInState('done')[0].attempts).toBe(4);
  });

  it('an 80-submission burst of ONE order collapses to one provider execution', async () => {
    const store = freshStore();
    const gw = new Provider([], true); // healthy provider; the burst itself is the test
    const burst = { kind: 'notify:charge', payload: { customer: 'C-8842', amount: 39.9 }, role: 'rol-1', action: 'charge' };
    const dupes = 80;
    for (let i = 0; i < dupes; i += 1) {
      await store.insertTicket(burst);
    }
    const keys = new Set(store.allTickets().map((t) => t.idempotencyKey));
    expect(keys.size, 'content addressing: 80 submissions of one order are ONE key (×2,500 for 200,000)').toBe(1);

    const handler = async (t: ClaimedTicket) => gw.call(t.idempotencyKey, 'x');
    const tally = await drainWithClock(store, handler);
    expect(gw.charges).toBe(1);
    expect(gw.calls, 'only the first ticket ever reaches the provider').toBe(1);
    expect(store.ticketsInState('done')).toHaveLength(dupes);
    expect(tally.done).toBe(dupes);
    const records = store.idempotencyRecords();
    expect(records).toHaveLength(1);
    expect(records[0]?.state).toBe('completed');
  });
});

describe('the breaker: stop hammering a choking provider', () => {
  it('trips after 3 consecutive failures, blocks without calling, probes once after 30 s, closes on a good probe', async () => {
    const breaker = new Breaker({ now });
    let calls = 0;
    const failing = async (): Promise<never> => {
      calls += 1;
      throw new Error('provider 502');
    };
    for (let i = 0; i < 3; i += 1) {
      await expect(breaker.execute(failing)).rejects.toThrow('provider 502');
    }
    expect(breaker.state()).toBe('open');
    await expect(breaker.execute(async () => 'never runs')).rejects.toThrow(/^Breaker is open/);
    let rejection: unknown;
    try {
      await breaker.execute(async () => 'x');
    } catch (error) {
      rejection = error;
    }
    expect(rejection).toBeInstanceOf(AppError);
    expect((rejection as AppError).code).toBe(BREAKER_OPEN);
    expect(calls, 'while open, the provider must not receive a single extra call (4,000 rpm courtesy)').toBe(3);

    advance(BREAKER_COOL_OFF_MS + 1);
    expect(breaker.state()).toBe('half_open');
    await expect(breaker.execute(async () => 'probe ok')).resolves.toBe('probe ok');
    expect(breaker.state()).toBe('closed');
    expect(breaker.snapshot().consecutiveFailures).toBe(0);
  });

  it('a failed half-open probe re-opens the 30-second window; one ms early is still open', async () => {
    const breaker = new Breaker({ now });
    const boom = async (): Promise<never> => {
      throw new Error('still down');
    };
    for (let i = 0; i < 3; i += 1) await breaker.execute(boom).catch(() => 'expected');
    expect(breaker.state()).toBe('open');
    advance(BREAKER_COOL_OFF_MS + 1);
    expect(breaker.state()).toBe('half_open');
    await expect(breaker.execute(boom)).rejects.toThrow('still down');
    expect(breaker.state()).toBe('open');
    advance(BREAKER_COOL_OFF_MS - 1);
    expect(breaker.state()).toBe('open');
    advance(2);
    expect(breaker.state()).toBe('half_open');
  });
});

describe('the shutter: shed loudly, never silently drop', () => {
  it('engages above 5,000 depth (not at 5,000) and scales the retry signal with pressure', () => {
    expect(shouldShutter({ depth: 5_000 })).toBe(false);
    expect(shouldShutter({ depth: 5_001 })).toBe(true);
    expect(assessShutter({ depth: 5_001 }).retryAfterMs).toBe(60_000); // just over → two windows
    expect(assessShutter({ depth: 50_000 }).retryAfterMs).toBe(300_000); // 10× deep → capped at 5 min
  });

  it('sheds a NEW ticket in state shed with the signal written down — nothing lost quietly', async () => {
    const store = freshStore();
    for (let i = 0; i < 5_001; i += 1) {
      await store.insertTicket({ kind: 'notify:email', payload: { n: i } });
    }
    const metrics = await queueMetrics(store);
    expect(metrics.depth).toBe(5_001);
    const admission = await admitThroughShutter(store, { kind: 'notify:email', payload: { n: 'new, after the breach' } }, { depth: metrics.depth });
    expect(admission.admitted).toBe(false);
    expect(admission.ticket?.state).toBe('shed');
    expect(admission.ticket?.lastError).toContain('shed:');
    expect(admission.ticket?.lastError).toContain('retry after');
    expect(admission.shed?.code).toBe(QUEUE_SHED);
    expect(admission.shed?.http_status).toBe(429);
    expect(admission.shed?.retry_after_ms).toBeGreaterThan(0);
    // and the shed pressure itself is counted, never swallowed:
    const counters = await store.counters(now().toISOString());
    expect(counters.shed).toBe(1);
  });
});

describe('dead-lettering: five failures makes a human, not a sixth retry', () => {
  it('a permanently failing ticket goes dead after attempt 5 with a readable sentence', async () => {
    const store = freshStore();
    await store.insertTicket({ kind: 'notify:email', payload: { to: 'never' } });
    const tally = await drainWithClock(store, async () => {
      throw new Error('provider unreachable');
    });
    expect(tally.dead).toBe(1);
    const dead = store.ticketsInState('dead')[0];
    expect(dead?.attempts).toBe(DEFAULT_MAX_ATTEMPTS);
    expect(dead?.lastError).toMatch(/^attempt 5 of 5 failed: provider unreachable/);
    expect(dead?.lastError).toContain('human review');
    const metrics = await queueMetrics(store, 'closed');
    expect(metrics.deadLetterCount).toBe(1);
    expect(alertsFor({ ...metrics, deadLetterCount: DLQ_REVIEW_THRESHOLD + 1 })).toContain('DLQ_OVER_REVIEW_THRESHOLD');
    expect(alertsFor({ ...metrics, oldestAgeMs: OLDEST_AGE_ALERT_MS + 1 })).toContain('OLDEST_TICKET_OVER_90S');
    expect(alertsFor(metrics).length, 'one dead letter is a list, not an alarm yet').toBeLessThanOrEqual(1);
  });

  it('moveToDeadLetter writes the reason; replay re-queues, and the stored result still holds the line', async () => {
    const store = freshStore();
    const ticket = await store.insertTicket({ kind: 'notify:charge', payload: { order: '7' } });
    await moveToDeadLetter(store, ticket, deadLetterReason(5, 5, new Error('provider timeout')));
    const dead = store.ticketById(ticket.id);
    expect(dead?.state).toBe('dead');
    expect(dead?.lastError).toContain('attempt 5 of 5 failed: provider timeout');
    await replayDeadLetter(store, dead!);
    expect(store.ticketById(ticket.id)?.state).toBe('pending');

    // the first post-mortem pass SUCCEEDS; a naive replay loop calls again; the gate answers with the receipt
    let runs = 0;
    const req = { role: 'queue:notify:charge', action: 'notify:charge', payload: { order: '7' }, key: ticket.idempotencyKey };
    const first = await withIdempotency(store, req, async () => {
      runs += 1;
      return 'charged-once';
    });
    const again = await withIdempotency(store, req, async () => {
      runs += 1;
      return 'charged-twice-if-this-ever-runs';
    });
    expect(runs).toBe(1);
    expect(again).toBe(first);
  });
});
