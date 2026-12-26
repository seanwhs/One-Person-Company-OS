# Chapter 8 — Remember the Queue: Idempotency Under Pressure

At 09:12 on the worst Friday of FlashMart's year, two hundred thousand notifications were sitting in one queue and the provider was answering at 4,000 requests per minute. Maya Tan had built the retry loop herself, six months earlier, and it was doing exactly what she had asked: when a call failed, it called again. Nobody had told it that *calling again* is how a charge happens twice. By noon one customer had been charged **3 times**, a screenshot of the double charge had been shared **4,000 times** in eighteen hours, and containment had taken **3 h 10 min**. The postmortem row is `inc-0001`, severity `sev1`, and its root cause is two clauses: *retry without an idempotency key*, and *no dead-letter review*. Kai wrote one word on the whiteboard — idempotency — and Mei Tan added the sentence that became `sent-0005`, owned by Maya, approved by Kai. The machinery behind those five words is what lets a company of one make promises at all: promises that survive a restart, a throttle, and your own worst day.

> **Never cook the same order twice.**

Figure 8-1 is the whole route a promise takes: ticket, dedup, retry ladder, breaker, shutter, dead-letter.

![The queue lifecycle: a ticket is inserted, deduplicated by key, claimed under a lock, retried with backoff or shed, and parked in the dead-letter with a sentence.](../assets/figures/fig-07-queue-lifecycle.png)

## The Four Questions

### What it is

A **durable queue** is a table of promises: each piece of work is a row that exists before any process picks it up and survives after that process dies. In Lumen the table is `queue_ticket` and each row is a **ticket** — `qkt-####` — carrying a `kind`, a JSON `payload`, a `state`, an attempt counter, a `next_retry_at` instant and an `idempotency_key`. **Idempotency** means the same request submitted twice changes the world once: the key fingerprints *what was asked*, as sha256 over role, action and canonical JSON, and completed results are retained **24 h**. Three valves sit around it: a **retry ladder** with backoff and jitter up to `max_attempts = 5`, a **circuit breaker** that stops calling a failing provider, and a **shutter** that refuses new tickets above depth **5,000** with a visible answer rather than dropping them quietly. Anything out of budget lands in the **dead-letter** — a queue with `state = 'dead'`, not a file nobody opens.

### Why it matters

Because the alternative is work that exists only in memory, and memory does not survive a deploy, a laptop lid, or a 503 five seconds before you close the terminal. A row can be retried by a process that was never running when the promise was made, it can be counted, and it can be *proven* — which is what Vera Lin asks for on an audit call, because a transcript is a memory and a memory is not evidence.

Idempotency matters because retries without it turn a transient fault into a permanent bill, and the breaker and shutter exist to protect the *other* side — the provider, and the customers still waiting — from the reasonable instinct to keep pushing.

### When to use it — and when not to

Queue anything a customer was promised that a machine may not finish now: fan-out, invoices, refunds prepared for a human hand, imports, exports, nightly reports. If *I'll email you when it's done* is true, a row must stand behind it.

Do not queue what only makes sense in the current request — a page render, an autocomplete keystroke — because a ticket nobody is waiting on is a backlog with extra steps. Do not use a dead-letter as an archive; it is a work queue for humans, which is why more than 25 entries means a review the same day. And do not add a second stateful service out of habit: Lumen deliberately avoids Redis and Kafka, running the queue on the same PostgreSQL as everything else, so there is one backup story, one place an auditor looks, and one thing that can be down. If you later need fan-out or ordered streaming across partitions, that is a decision for `docs/DECISIONS.md`, not a dependency installed at 2 a.m.

### How it works in practice

`POST /api/v1/queue/tickets` inserts through the shutter. A worker calls `claimNextTicket(db, workerId)`, whose statement is `SELECT … FOR UPDATE SKIP LOCKED`: pick due rows, lock them for this transaction, and let any other worker walk past the locked ones rather than queue behind them. The handler runs inside `withIdempotency`, so a second delivery of one key returns the stored receipt instead of doing the thing twice. Failure writes the row back to `pending` with a new `next_retry_at`; the fifth failure writes it to `dead` with one readable sentence. `GET /api/v1/queue/metrics` returns the four numbers. `lumen queue drain` runs ticks until due work is empty, and `POST /api/v1/queue/tickets/:id/replay` puts a fixed ticket back on the rail.

::: callout title="Four numbers, one glance" type="tip"
Put depth, oldest-ticket age, dead-letter count and breaker state on one screen, at the top of it. Every other metric here is a detail whose only job is to keep those four boring.
:::

## A ticket is a row, not a memory

Listing 8-1 is the claim statement, built as data so it can be asserted against without a database — which is also how you learn to trust a query you cannot see.

::: listing file="app/src/queue/claim.ts" lang="ts" caption="Listing 8-1. One statement reads a due row, marks it in-flight and reserves it; SKIP LOCKED is what lets several workers share one table without a coordination service."
/** Oldest promise first, then by arrival, then by id, so two claims never disagree. */
const CLAIM_ORDER = 'ORDER BY next_retry_at ASC, created_at ASC, id ASC';

/**
 * The claim statement, built as data so it can be asserted on without a database. This is the
 * whole reason a queue can live in Postgres: one statement reads a row, marks it, and reserves
 * it, and `SKIP LOCKED` means a second worker walking the same page skips the rows already
 * taken instead of queuing up behind them.
 */
export function buildClaimSql(nowIso: string, limit: number, kinds?: string[]): { sql: string; params: unknown[] } {
  if (!Number.isInteger(limit) || limit <= 0 || limit > MAX_CLAIM_BATCH) {
    throw new RangeError(`claim limit must be an integer in 1..${MAX_CLAIM_BATCH}`);
  }
  const params: unknown[] = [nowIso];
  const where = ["state = 'pending'", 'next_retry_at <= $1'];
  if (kinds && kinds.length > 0) {
    params.push(kinds);
    where.push(`kind = ANY($${params.length})`);
  }
  params.push(limit);
  return {
    sql: [
      'WITH picked AS (',
      '  SELECT id FROM queue_ticket',
      `  WHERE ${where.join(' AND ')}`,
      `  ${CLAIM_ORDER}`,
      `  LIMIT $${params.length}`,
      '  FOR UPDATE SKIP LOCKED',
      ')',
      'UPDATE queue_ticket AS t',
      "   SET state = 'in_flight', updated_at = now()",
      '    FROM picked',
      '   WHERE t.id = picked.id',
      '  RETURNING t.*',
    ].join('\n'),
    params,
  };
}
:::

Four decisions sit in that SQL. The ordering — `next_retry_at`, then `created_at`, then `id` — means two claims never disagree about who is next, so no ticket starves at the head. The batch is bounded at 25, clamped at 100, so one greedy worker cannot take the queue and crash holding it. `FOR UPDATE` reserves the rows, and `SKIP LOCKED` is the part that surprises people: instead of waiting on a locked row, a second worker steps over it. That is the entire coordination mechanism, in the database you already had.

Table 8-1. The `queue_ticket` row.

| Column | Holds | Why it is there |
|---|---|---|
| `qkt_key`, `id` | stable key and `qkt-####` identity | quotable in a log, a ticket and an apology |
| `kind` | e.g. `notify:email` | picks the handler |
| `payload` | JSONB | the promise, not the worker's notes |
| `state` | `pending`, `in_flight`, `done`, `dead`, `shed` | one field answers “where is it?” |
| `attempts`, `max_attempts` | 5 by default | a finite budget, not infinite hope |
| `next_retry_at` | ISO-8601 UTC | waiting is a column |
| `idempotency_key` | 64-char hex | what makes retry safe |
| `breaker_state` | `closed`, `open`, `half_open` | the provider belief applied |
| `last_error` | one sentence | what a human reads in the dead-letter |

Note the absent worker column: the claiming worker lands in the log line, never in the ticket. A worker does not get to edit a customer's promise, and the rule is worth encoding, because the tempting edit is always the small one.

## Never cook the same order twice

The key is where the whole incident lives, so it is worth being fussy about how it is built.

::: listing file="app/src/queue/idempotency.ts" lang="ts" caption="Listing 8-2. Canonical payload, request fingerprint, and the content-addressed key: sha256 over role, action and canonical JSON."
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
:::

The pipe characters matter: without a separator, `("ab","c")` and `("a","bc")` would hash alike. **Canonical JSON** — keys sorted, arrays ordered, whitespace gone, UTF-8 — is what makes `{"a":1,"b":2}` and `{"b":2,"a":1}` one payload while `{"a":1}` and `{"a":2}` are never one payload. That is why the same fingerprint in `requestFingerprint` is stored beside the record: the key says *which order*, the hash says *did the order change*.

Rules 2 and 3 of `withIdempotency` are the pair that ends incidents. A completed key with the same payload returns the stored result and the handler never runs — the third retry is asking for a receipt, not for a second charge. A key reused with a **different** payload throws `IDEMPOTENCY_CONFLICT` at HTTP 409, because that is not a retry; it is a bug or an attack, and both deserve a human. A key another worker is holding throws `IDEMPOTENCY_IN_PROGRESS` and the ticket's own retry policy handles the wait. Expired records — past **24 h** — are deleted and the key is free again, which is the honest limit of the trick: idempotency protects a window, and the window is a decision you must size deliberately.

![A fingerprint stamp collapsing a duplicate order into one ticket: the second request is not refused, it is answered with the receipt.](../assets/cartoons/idempotency-stamp.png)

Figure 8-2 is the stamp on the order docket. The subtle point the drawing makes is that the duplicate is *not* rejected — the customer gets an answer, which is why `withIdempotency` returns a value rather than a boolean.

## Retry like a person, not a fan

The ladder is one pure function, so it can be tested to the millisecond instead of waited for. Listing 8-3 is the whole schedule.

::: listing file="app/src/queue/worker.ts" lang="ts" caption="Listing 8-3. The retry ladder: a 500 ms base doubling under a 30-second cap, plus at most 250 ms of jitter."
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
:::

`min(30s, 500ms × 2^attempt)` plus jitter of at most 250 ms means the first four waits are roughly 0.5, 1, 2 and 4 seconds — a total under ten seconds of sleeping, which is the right scale for a provider blip and absurd for an outage. That is not a bug: the fifth failure sends the ticket to a human, and outages are a person's decision, not a loop's. The jitter exists because identical delays from a thousand workers produce a wave that arrives at the provider all at once, which is how a recovery becomes a second outage.

## The breaker stops the hammering

A retry loop with no memory of the last failure is what turns an outage into a bill. The breaker is that memory, and Listing 8-4 is its contract.

::: listing file="app/src/queue/breaker.ts" lang="ts" caption="Listing 8-4. Breaker states and the §13.1 numbers: trip after 3 consecutive failures, cool for 30 seconds, probe with exactly one ticket."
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
:::

**Closed** means normal, **open** means refusing to call and throwing `BREAKER_OPEN` locally, **half_open** means one probe is allowed after the 30-second cool-off; a good probe closes the circuit and a failed one re-opens the window. Three numbers, and one behaviour worth reading twice in `worker.ts`: when the breaker is open the ticket is returned to `pending` with its attempt count *unchanged*, because a refusal that never left your process must not consume the customer's retry budget. A seat that is down is not the ticket's fault.

## The shutter says no out loud

Above a depth you cannot serve, the kindest answer is a refusal a client can act on. Listing 8-5 is that decision, and its sentence.

::: listing file="app/src/queue/shutter.ts" lang="ts" caption="Listing 8-5. Shutter at depth above 5,000, with a retry-after that scales with pressure and a signal sentence a customer could be shown."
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
:::

The distinction the whole module defends is between *shed* and *lost*. Above depth 5,000 the shutter engages — strictly above, because 5,000 exactly is still workable — and new work is refused with `QUEUE_SHED` at HTTP 429, a `retryAfterMs` that scales with how far over the line you are, capped at 5 minutes. Beyond five minutes a wait is not a wait, it is an incident, which is why the cap exists. Rejected tickets land in state `shed` with the signal written into `last_error`, so the pressure is visible in the same table as the work. A silent drop is the one failure mode you cannot recover from later, because you do not know what you are missing.

## The four numbers

Doctor's visit, queue edition: four vitals decide whether the patient is stable. Listing 8-6 is the report that carries them.

::: listing file="app/src/queue/metrics.ts" lang="ts" caption="Listing 8-6. The four vitals and their thresholds, as the report carries them; `breaker` is passed in because it lives in a worker, not a row."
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
:::

An empty array is the goal, and the one-line summary exists so a human reads it rather than charts it: *depth, oldest age, dead letters, breaker* — boring is the correct state for a queue.

![A hawker stall queue with handwritten paper tickets: the ticket is the promise, and the promise outlives the shift.](../assets/cartoons/hawker-queue.png)

Figure 8-3 is the reason those four are the right four. Uncle Seng Huat never had a queue dashboard; he had a ladle, a shout, a memory for faces, and a stack of paper tickets he numbered himself — and when the app built with love lost the queue on a public holiday, the paper did not. His tickets are exactly `queue_ticket`: durable (a slip of paper outlives a shift), ordered (he called numbers, not whoever shouted loudest), idempotent (one ticket, one plate, and a duplicate ask got the same answer), and they had a dead-letter path (an order nobody came back for went into a bowl on the counter where someone would eventually see it). He never silently dropped a ticket either. He handed the customer a number. The lesson for an agent-native company is that a **list forgets and a queue remembers, retries and accounts**, and that a queue you cannot see is a queue you will discover at noon on Friday.

::: callout title="A dashboard with no numbers on it is a rumour" type="warning"
Depth alone is not a signal: 4,800 tickets draining and 4,800 tickets with the breaker open are different mornings. Read all four together, oldest age first, because that is the number that reaches a customer.
:::

## FlashMart, replayed in miniature

`inc-0001` is reproducible without a flash sale, which is the point of having a test suite. The miniature below is the whole root cause in eleven lines: transport that fails twice, a handler with no key forwarded.

::: listing file="app/tests/queue.test.ts" lang="ts" caption="Listing 8-7. The incident reproduced: retries with no key forward the damage, so one customer is charged three times."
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
:::

Run it and `gw.charges` is **3** — §13.1's number, reproduced. The sibling test keeps the identical ticket flow and the identical flaky transport, forwards one content-addressed key, and lands at exactly one charge across four provider calls. A third test submits one order **80** times and expects a single key — the flash sale in miniature, since 200,000 notifications of one repeated shape collapse to the same deduplication. Containment, `3 h 10 min`, is also a design input: the reason `last_error` holds a sentence rather than a stack dump, and the reason a dead-letter above 25 rows is same-day work.

::: callout title="Do not merge a queue without a dead-letter review" type="danger"
The second clause of `inc-0001`'s root cause is *no dead-letter review*. A parked pile nobody opens is a silent drop with better handwriting: an explicit `dead` state plus no reviewer is how two hundred thousand promises stop being promises. Ship the review ritual before the ladder.
:::

::: panel title="Write your own queue rules down"
- [ ] List every promise your company makes that outlives the conversation: an email you owe, a refund you will settle, a file you will send.
- [ ] Mark which of those survive your laptop losing power mid-sentence.
- [ ] For each survivor, write the sentence that would appear in `last_error` when it fails five times.
- [ ] Choose the four numbers you will look at daily, and the threshold that turns each one into an action.
- [ ] Book the dead-letter review in a calendar, with your name on it, before you ship the retry loop.
- [ ] Test one replay: take a ticket you already completed, replay it, and confirm nobody was charged twice.
:::

## Common failure modes

1. **Symptom:** a customer charged three times, and every log line says the payment succeeded. **Cause:** a retry loop with no stored key. **Fix:** `sha256(role|action|canonicalJson(payload))`, forwarded to the provider, results kept for the 24-hour window.
2. **Symptom:** the queue empties on a restart and nobody can say what was in it. **Cause:** work held in process memory. **Fix:** insert the row before you accept the promise, and have workers claim with `SKIP LOCKED`.
3. **Symptom:** retries kept hammering a provider that was already throttling you. **Cause:** no breaker, and determination that reads like diligence. **Fix:** trip at 3 consecutive failures, wait 30 seconds, probe with 1 ticket, and do not charge the ticket's budget for a refusal.
4. **Symptom:** `IDEMPOTENCY_CONFLICT` on a busy morning. **Cause:** one key reused for a different payload. **Fix:** treat it as a finding. Re-keying per attempt destroys the protection; the payload changed, and only a human can say which one is true.
5. **Symptom:** the dead-letter pile is 400 rows deep and unread. **Cause:** parking without review, plus reasons written for machines. **Fix:** the DLQ count is one of the four numbers, the threshold is 25 for same-day review, and a reason is a sentence: *attempt 5 of 5 failed: connection reset. Parked for human review — read it kindly, fix the cause, then replay it.*
6. **Symptom:** the queue drops submissions under load and reconciles nothing. **Cause:** a limiter that returns nothing. **Fix:** shed loudly — `QUEUE_SHED`, `retry_after`, and a `shed` row that shows up in the metrics.

## Deep Dive & Reference

**Throughput against honesty.** Refusing work you cannot do lets you promise more for *accepted* work, which feels like lost volume and is really honest reporting. **Key material against convenience.** Content-addressed keys are less flexible than a caller-supplied string, and that is the benefit: two orders cannot accidentally share a fingerprint, whereas a key you hand a client can be reused wrongly by their retry loop. **24 hours against forever.** Longer catches a customer who clicks three days later; shorter keeps the table small and the semantics defensible. It is a trade, so write the number down. **One table against extra services.** One database, one backup, one page an auditor reads — at the cost of fan-out and cross-partition ordering, which is a decision record, not a surprise dependency.

Table 8-2. Every code this module can raise.

| Code | HTTP | Fires when | What `details` carries |
|---|---|---|---|
| `IDEMPOTENCY_CONFLICT` | 409 | same key, different payload fingerprint | stored and attempted `role`/`action` |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | another worker holds the claim | `idempotency_key`, `claimed_at` |
| `BREAKER_OPEN` | 503 | a call is attempted while the circuit is open | remaining cool-off, consecutive failures |
| `QUEUE_SHED` | 429 | depth above 5,000 admits no new ticket | `depth`, `threshold`, `retry_after_ms` |
| `VALIDATION_FAILED` | 400 | malformed `kind`, key shape, or non-JSON result | the offending field |

Table 8-3. Numbers, identifiers and surface, as one reference.

| Item | Canonical value |
|---|---|
| Key | sha256 over role, action and canonical JSON · results retained **24 h** |
| Retry | `max_attempts = 5`, wait `min(30s, 500ms × 2^attempt)` + jitter ≤ 250 ms |
| Breaker | trip after **3** consecutive failures · cool **30 s** · **1** half-open probe |
| Shutter | engages above depth **5,000** · retry-after 30 s to 300 s |
| Alerts | oldest due ticket > **90 s** · dead-letter > **25** means review today |
| Claim | batch default 25, clamp 100 · order by `next_retry_at`, `created_at`, `id` |
| States | `pending` → `in_flight` → `done`, or `dead`, or `shed` at the door |
| Surfaces | `lumen queue add|drain|metrics|replay` · `POST /api/v1/queue/tickets` · `GET /api/v1/queue/metrics` · `POST /api/v1/queue/tickets/:id/replay` |

## Do This Before the Next Chapter

1. Write down every promise your company makes to a customer in one sentence each — including the ones that live in a person's memory — and mark which would survive your laptop losing power.
2. Take the three promises that would not, and give each a `kind`, a payload shape and a content-addressed key. Compute one key by hand so you can say what its inputs were.
3. Set your four numbers on paper with thresholds you can defend today: depth, oldest age, dead-letter count, breaker state. Put them somewhere you will look before lunch.
4. Write the dead-letter reason as a sentence a tired human could act on, then read it aloud. If it needs a stack trace to make sense, rewrite it.
5. Schedule the review the postmortem asked for: a standing slot, a named person, and a replay step that runs the ticket back through the same idempotency gate — so a customer already charged is not charged again by your goodwill.

::: callout title="Key Concept" type="key"
- A promise to a customer is a row: `qkt-####`, with a state, an attempt budget, and a due instant. Waiting lives in a column, so a queue survives losing every process that was reading it.
- The key `sha256(role|action|canonicalJson(payload))` is what makes a retry safe. The same key with a different payload is not a retry, it is `IDEMPOTENCY_CONFLICT`, and only a human can settle which payload is true.
- Pressure valves fail politely and loudly: a ladder of 0.5 to 30 seconds with jitter, a breaker of 3 failures and 30 seconds and one probe, a shutter that sheds above 5,000 with a retry-after it can state.
- Five failures is a person's job. A dead-letter is a work queue with a review threshold of 25 and a reason written to be read at 2 a.m.
- Depth, oldest age, dead-letter count and breaker state are the four vitals. Anything that does not move one of those four is decoration on a Friday.
:::
