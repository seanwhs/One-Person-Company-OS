# Part 06 — Remember the Queue: Idempotency, Breaker, Dead-Letter

Status: Completed [Part 05] | Active: [Part 06] | Next: [Part 07]

**Book anchor:** Part 06 of *The One-Person Company OS* builds Chapter 8 of Book 1
(*Remember the Queue — Idempotency Under Pressure*, `books/src/main-book/08-remember-the-queue-idempotency-under-pressure.md`)
and Lab 7 of Book 2 (*Survive the flash sale*). It is Practice 3 of the Six Practices:
every promise made to a customer is a durable, idempotent, retryable ticket with a dead-letter path.
**Time budget:** ~120 minutes — seven files in `app/src/queue/`, one migration, one command module,
fifteen tests, and one deliberately broken Friday.
**Prerequisites:** Parts [01](./part-01-scaffold-and-docker.md) (running app, `AppError`, pino logger),
[02](./part-02-schema-and-migrations.md) (migrations, `lumen db`, the `queue_ticket` table) and
[05](./part-05-agent-bench-and-tool-registry.md) (tool grants, so you know why an agent may *prepare*
a refund and never *press* it). Nothing in this part needs a live Postgres: the queue is written against
a data port (a data port is an interface that says "these are the nine questions anyone may ask the
storage", so the same rules run against a database *or* a `Map`), and the tests run against the `Map`.
**Previous:** [Part 05](./part-05-agent-bench-and-tool-registry.md) · **Next:** [Part 07](./part-07-caged-memory-hash-ledger.md)

> Uncle Seng Huat never had a queue dashboard. He had a ladle, a shout, a memory for faces, and a
> stack of paper tickets he numbered himself. When the app built with love lost the queue on a public
> holiday, the paper did not: *a queue is not a list. A list forgets. A queue remembers, retries, and
> accounts.* Everything in this file exists so that your company's promises are written on something
> that cannot forget, and so that when the machine fails the promise does not fail with it.

On the worst Friday of FlashMart's year, two hundred thousand notifications were queued against a
provider throttled at 4,000 requests per minute. The provider choked. The retry loop kept calling
anyway, because a retry loop with no memory looks exactly like determination. One customer was charged
**3 times**; the screenshot was shared **4,000 times** in eighteen hours; containment took
**3 h 10 min**; the root cause was a retry without an idempotency key and a dead-letter pile nobody
reviewed (`inc-0001`, ECOSYSTEM-SPEC §13.1). Maya Tan sat on her office floor with her back against the
desk and said *I don't know how to fix it*, and Kai wrote one word on the whiteboard in red:
**idempotency**. That word is this part.

One architecture decision belongs up front, because it surprises people. **There is no Redis and no
Kafka in Lumen — we deliberately avoided a second stateful service.** The queue lives in the same
PostgreSQL that holds every other table, and a worker takes tickets with
`SELECT … FOR UPDATE SKIP LOCKED` (read the precise meaning below, in Step 6.1). One database means
one backup story, one place for Vera Lin's eyes, one thing that can be down. If your queue ever needs
a real message bus — fan-out, cross-service streaming, ordering guarantees across partitions — you add
that as a decision recorded in `docs/DECISIONS.md`, not as a surprise dependency installed at 2 a.m.

Four files carry the four ideas, and one number set carries all four (ECOSYSTEM-SPEC §13.1, quoted
unchanged throughout): the **idempotency key** is `sha256(role|action|canonical payload)` with results
kept **24 h**; the **breaker** trips after **3** consecutive failures, cools for **30 s**, and lets
**1** half-open probe through; the **shutter** engages above depth **5,000** and refuses loudly instead
of dropping quietly; the **retry policy** is `max_attempts = 5` with waits of
`min(30 s, 500 ms × 2^attempt)` plus at most 250 ms of jitter, and the fifth failure parks the ticket in
the dead-letter with one human-readable sentence. Maya wrote the last rule on her wall a year before
the incident, and it is still the kindest line in this book: *a message that fails forever deserves a
human, not another retry.*


## Step 6.1 — Give Every Promise a Ticket That Outlives the Process

### The Target

One order becomes one row in `queue_ticket`, handed to exactly one worker at a time, and the row
survives a crash, a restart, and a second worker asking for work at the same instant. At the end of
this step you can print the single SQL statement that makes that true, and you can run the whole queue
on a laptop with no database at all.

### The Concept

**What it is.** A *ticket* is a written promise the company made to a customer: notify, charge, refund,
export. In the database it is one row of `queue_ticket` (`qkt-####`) carrying a `kind`, a JSON `payload`,
a `state` (`pending` → `in_flight` → `done`, or `dead`, or `shed`), an `attempts` counter with a
`max_attempts` budget, a `next_retry_at` instant, an `idempotency_key`, a `breaker_state`, and
`last_error`. *Durable* means the promise is on disk, not in a variable: if the process dies mid-cook,
the row is still there.

**Why it matters.** An in-memory job list is a list, and lists forget. Auntie Lim's cake shop keeps a
whiteboard; when the cleaner wipes it at 9 p.m. the four unfrosted cakes do not vanish from the world,
they vanish from the *record* — which is worse, because now nobody knows the customer was promised
anything. A row is the whiteboard that cannot be wiped by accident.

**When to use it — and when not to.** Queue anything that (a) a customer is waiting on, (b) can fail
transiently, or (c) crosses a boundary you do not control (a provider, a bank, a printer). Do **not**
queue a call whose failure the user must see immediately, and do not queue a *decision*: the decision
belongs in a sentence with a named owner (Part 03) and, if it involves `send`, `delete` or `pay`, in a
human hand (Part 05). A queue carries the *doing*, never the *authorising*.

**How it works.** Read the rail in the order the promise was made, take a bounded handful, and mark
them yours — in **one statement**:

```text
   worker A                worker B               queue_ticket (Postgres)
       │                      │   WITH picked AS (
       ├─ claim(25) ──────────┤     SELECT id … WHERE state='pending'
       │                      │                AND next_retry_at <= now()
       │                      │        ORDER BY next_retry_at, created_at, id
       │                      │        LIMIT 25
       │                      │        FOR UPDATE SKIP LOCKED )   ← the whole trick
       │  rows 1..25 (mine)   │   UPDATE … SET state='in_flight' FROM picked RETURNING *
       └──────────────────────┘
              "SKIP LOCKED": a row another worker has already locked is stepped over,
               not waited for. Two workers never cook one ticket; nobody queues behind
               anybody; and there is no second service to run.
```

`FOR UPDATE` locks the rows the statement reads; `SKIP LOCKED` tells Postgres that a locked row is
*not on the menu for me today* rather than "wait until the other fellow finishes". That single clause is
what lets four CLI processes or eight worker loops drain one queue without a coordinator, a lease
service, or a Redis instance. The second idea hides in `next_retry_at`: it is the **visibility timer**.
A ticket that failed and must wait 4 seconds is simply `pending` with a due time 4 seconds in the
future, so a claim ignores it until then. Waiting needs no scheduler, no timers, no extra daemon —
"later" is a column.

Three further decisions, stated because they are all debatable:

* **The claim is bounded.** `DEFAULT_CLAIM_BATCH` is 25 and `MAX_CLAIM_BATCH` is 100; asking for 101 is
  a `RangeError`, not a warning. An unbounded claim lets one greedy worker starve the head of the queue
  and turns a retry storm into a memory explosion.
* **Order is part of correctness.** Oldest-due first, then by arrival, then by id
  (`ORDER BY next_retry_at ASC, created_at ASC, id ASC`) — otherwise two claims disagree about which
  tickets are "the next 25", and a flaky test starts to look like a flaky queue.
* **The worker's identity is not a column.** `claimedBy` lives on the TypeScript shape but not in the
  table, and it is deliberately absent from every UPDATE. A worker does not get to edit the promise a
  customer was given; who processed it belongs in the log line and the ledger, not in the payload.

Finally: `QueueStore` is the port (nine methods), `createPostgresQueueStore` speaks SQL, and
`createFakeQueueStore` keeps the same semantics in two `Map`s. The fake file is a mouthful of words for
"the same rules, with no database", and it is also the reference: where the two implementations ever
disagree about what `claimPending` means, the Map is right and the SQL is the bug. The fake additionally
hands back *copies* of its rows. That looks fussy until you remember why: the Postgres store cannot
return a live pointer into a table, so any code that treated a returned ticket as writable would pass in
memory and corrupt state in production.

### The Implementation

**File:** `app/src/queue/claim.ts`

```typescript
import { AppError, ErrorCodes } from '../errors.js';
import type { IdempotencyRecord } from './idempotency.js';
import { computeIdempotencyKey } from './idempotency.js';
import type { BreakerState } from './breaker.js';

/**
 * The ticket, the store port, and the one SQL statement that makes the queue safe to run
 * with more than one worker. Everything else in `src/queue/` talks to the port, never to a
 * database driver, which is why the whole queue is testable without Postgres running.
 */

/** `queue_ticket.state` in ECOSYSTEM-SPEC §5. */
export type TicketState = 'pending' | 'in_flight' | 'done' | 'dead' | 'shed';

/** Any JSON object; a ticket payload is customer data, so it stays open-ended. */
export type JsonishObject = { [key: string]: unknown };

/** `queue_ticket` in ECOSYSTEM-SPEC §5, camelCased for TypeScript. */
export interface QueueTicket {
  /** `qkt-####` */
  id: string;
  qktKey: string;
  kind: string;
  payload: JsonishObject;
  state: TicketState;
  attempts: number;
  maxAttempts: number;
  /** ISO-8601 UTC. A ticket is invisible to workers until `now >= next_retry_at`. */
  nextRetryAt: string;
  /** sha256(role|action|canonicalJson(payload)) — see `idempotency.ts`. */
  idempotencyKey: string;
  breakerState: BreakerState | null;
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
}

/** What a caller supplies when making a promise. The store fills in the rest of the ticket. */
export interface NewTicket {
  kind: string;
  payload: JsonishObject;
  role?: string;
  action?: string;
  idempotencyKey?: string;
  maxAttempts?: number;
  /** Hold the ticket until this instant. Used for scheduled reminders, not for retries. */
  notBefore?: Date;
}

/**
 * A ticket handed to a worker. `claimedBy` is deliberately *not* a column: a worker does not
 * get to edit the promise a customer was given, so the claim is stamped in the log line, not
 * in the payload.
 */
export interface ClaimedTicket extends QueueTicket {
  claimedBy: string;
}

/** Aggregates behind "the four numbers" (`metrics.ts`). */
export interface QueueCounters {
  pending: number;
  inFlight: number;
  done: number;
  dead: number;
  shed: number;
  /** Age in ms of the oldest pending ticket that is due now; 0 when nothing is waiting. */
  oldestPendingAgeMs: number;
}

/**
 * The data port. `fake.ts` implements it with maps (tests, `lumen --dev`);
 * `createPostgresQueueStore` implements it with SQL. A new storage engine is nine methods of
 * code and zero changes to the queue logic.
 */
export interface QueueStore {
  readonly engine: 'memory' | 'postgres';
  /** Injectable clock, so tests can move time instead of sleeping. */
  now(): Date;
  insertTicket(input: NewTicket): Promise<QueueTicket>;
  /** Claim at most `limit` due tickets, atomically. Postgres: `FOR UPDATE SKIP LOCKED`. */
  claimPending(nowIso: string, limit: number): Promise<ClaimedTicket[]>;
  saveTicket(ticket: QueueTicket): Promise<void>;
  counters(nowIso: string): Promise<QueueCounters>;
  fetchIdempotencyRecord(key: string): Promise<IdempotencyRecord | null>;
  putIdempotencyRecord(record: IdempotencyRecord): Promise<void>;
  deleteIdempotencyRecord(key: string): Promise<void>;
  /** Drop stored results older than the retention window. Returns how many went. */
  purgeExpiredIdempotencyRecords(nowIso: string): Promise<number>;
}

/** ECOSYSTEM-SPEC §13.1: `max_attempts = 5`. */
export const DEFAULT_MAX_ATTEMPTS = 5;

/** ECOSYSTEM-SPEC §13.1: idempotency results are retained 24 h. */
export const IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

/** How many tickets one claim may take. A bounded claim cannot starve the queue head. */
export const DEFAULT_CLAIM_BATCH = 25;

/** A worker asking for more than this is misconfigured; clamp instead of trusting it. */
export const MAX_CLAIM_BATCH = 100;

const KIND_PATTERN = /^[a-z0-9][a-z0-9._:-]{1,63}$/;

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

/** The client shape a Postgres queue store needs. `postgres.js` satisfies it through `unsafe`. */
export interface SqlClient {
  unsafe(sql: string, params?: readonly unknown[]): Promise<unknown>;
}

/**
 * Accepts a raw `postgres.js` client, a `Db` from `src/db/index.ts` that wraps one, or anything
 * exposing a two-argument `query`. `null` means "no SQL client found", which the CLI reports as a
 * sentence instead of a stack trace.
 */
export function asSqlClient(candidate: unknown): SqlClient | null {
  const c = candidate as Record<string, unknown> | null | undefined;
  if (!c) return null;
  const containers = [c, c['$client'], c['client']];
  for (const box of containers) {
    if (!box || typeof box !== 'object') continue;
    const bag = box as Record<string, unknown>;
    const fn = typeof bag['unsafe'] === 'function' ? bag['unsafe'] : bag['query'];
    if (typeof fn !== 'function') continue;
    const call = fn as (sql: string, params?: readonly unknown[]) => unknown;
    return { unsafe: async (sql, params) => call(sql, params ?? []) };
  }
  return null;
}

/** `postgres.js` answers with an array; `node-postgres` answers with `{ rows }`. Accept both. */
export function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === 'object') {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value ?? '');
}

/** Row → ticket. snake_case at the boundary, camelCase inside the process. */
export function ticketFromRow(row: Record<string, unknown>, claimedBy: string): ClaimedTicket {
  return {
    id: String(row['id']),
    qktKey: String(row['qkt_key'] ?? row['id']),
    kind: String(row['kind']),
    payload: (row['payload'] ?? {}) as JsonishObject,
    state: row['state'] as TicketState,
    attempts: Number(row['attempts'] ?? 0),
    maxAttempts: Number(row['max_attempts'] ?? DEFAULT_MAX_ATTEMPTS),
    nextRetryAt: toIso(row['next_retry_at']),
    idempotencyKey: String(row['idempotency_key'] ?? ''),
    breakerState: (row['breaker_state'] as BreakerState | null) ?? null,
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
    lastError: (row['last_error'] as string | null) ?? null,
    claimedBy,
  };
}

let ticketSerial = 0;

/** `qkt-0001`, `qkt-0002`, … the identifier prefix from ECOSYSTEM-SPEC §4.3. */
export function newTicketId(): string {
  ticketSerial = (ticketSerial + 1) % 10000;
  const label = String(ticketSerial).padStart(4, '0');
  return `qkt-${label}`;
}

/** Throws `VALIDATION_FAILED`-shaped `AppError` before a bad kind ever reaches the table. */
export function assertTicketKind(kind: string): void {
  if (!KIND_PATTERN.test(kind)) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      `Ticket kind "${kind}" must match ${KIND_PATTERN.source}.`,
      400,
      { kind },
    );
  }
}

/**
 * The Postgres-backed store. It runs the claim statement produced by `buildClaimSql` and lets
 * `next_retry_at` be the visibility timer, so "retry later" needs no scheduler and no extra
 * service.
 */
export function createPostgresQueueStore(client: SqlClient, clock: () => Date = () => new Date()): QueueStore {
  const run = async (sql: string, params: unknown[]): Promise<unknown> => client.unsafe(sql, params);

  return {
    engine: 'postgres',
    now: clock,

    async insertTicket(input: NewTicket): Promise<QueueTicket> {
      assertTicketKind(input.kind);
      const role = input.role ?? 'system';
      const action = input.action ?? input.kind;
      const key = input.idempotencyKey ?? computeIdempotencyKey(role, action, input.payload);
      const at = clock();
      const atIso = at.toISOString();
      const id = newTicketId();
      const rows = rowsOf(
        await run(
          [
            'INSERT INTO queue_ticket',
            '  (id, qkt_key, kind, payload, state, attempts, max_attempts, next_retry_at,',
            '   idempotency_key, breaker_state, created_at, updated_at, last_error)',
            "VALUES ($1,$2,$3,$4::jsonb,'pending',0,$5,$6,$7,NULL,$8,$8,NULL)",
            'RETURNING *',
          ].join('\n'),
          [
            id,
            id,
            input.kind,
            JSON.stringify(input.payload ?? {}),
            input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
            (input.notBefore ?? at).toISOString(),
            key,
            atIso,
          ],
        ),
      );
      const row = rows[0];
      if (!row) throw new AppError(ErrorCodes.GATE_FAILED, 'Insert returned no row.', 500);
      return ticketFromRow(row, '');
    },

    async claimPending(nowIso: string, limit: number): Promise<ClaimedTicket[]> {
      const { sql, params } = buildClaimSql(nowIso, limit);
      const rows = rowsOf(await run(sql, params));
      return rows.map((row) => ticketFromRow(row, ''));
    },

    async saveTicket(ticket: QueueTicket): Promise<void> {
      await run(
        [
          'UPDATE queue_ticket SET',
          '  state = $2, attempts = $3, max_attempts = $4, next_retry_at = $5,',
          '  breaker_state = $6, updated_at = $7, last_error = $8',
          'WHERE id = $1',
        ].join('\n'),
        [
          ticket.id,
          ticket.state,
          ticket.attempts,
          ticket.maxAttempts,
          ticket.nextRetryAt,
          ticket.breakerState,
          ticket.updatedAt,
          ticket.lastError,
        ],
      );
    },

    async counters(nowIso: string): Promise<QueueCounters> {
      const rows = rowsOf(
        await run(
          [
            'SELECT',
            "  COUNT(*) FILTER (WHERE state = 'pending')::int          AS pending,",
            "  COUNT(*) FILTER (WHERE state = 'in_flight')::int        AS in_flight,",
            "  COUNT(*) FILTER (WHERE state = 'done')::int             AS done,",
            "  COUNT(*) FILTER (WHERE state = 'dead')::int             AS dead,",
            "  COUNT(*) FILTER (WHERE state = 'shed')::int             AS shed,",
            '  COALESCE(FLOOR(EXTRACT(EPOCH FROM ($1::timestamptz - MIN(created_at))',
            "           FILTER (WHERE state = 'pending' AND next_retry_at <= $1)) * 1000, 0)::bigint",
            '                                                          AS oldest_age_ms',
            'FROM queue_ticket',
          ].join('\n'),
          [nowIso],
        ),
      );
      const row = rows[0] ?? {};
      return {
        pending: Number(row['pending'] ?? 0),
        inFlight: Number(row['in_flight'] ?? 0),
        done: Number(row['done'] ?? 0),
        dead: Number(row['dead'] ?? 0),
        shed: Number(row['shed'] ?? 0),
        oldestPendingAgeMs: Number(row['oldest_age_ms'] ?? 0),
      };
    },

    async fetchIdempotencyRecord(key: string): Promise<IdempotencyRecord | null> {
      const rows = rowsOf(
        await run(
          'SELECT idempotency_key, role, action, request_hash, state, result, created_at, stored_at, expires_at' +
            ' FROM idempotency_record WHERE idempotency_key = $1',
          [key],
        ),
      );
      const row = rows[0];
      if (!row) return null;
      return {
        key: String(row['idempotency_key']),
        role: String(row['role']),
        action: String(row['action']),
        requestHash: String(row['request_hash']),
        state: row['state'] as IdempotencyRecord['state'],
        result: (row['result'] as { value: unknown } | null) ?? null,
        createdAt: toIso(row['created_at']),
        storedAt: row['stored_at'] ? toIso(row['stored_at']) : null,
        expiresAt: toIso(row['expires_at']),
      };
    },

    async putIdempotencyRecord(record: IdempotencyRecord): Promise<void> {
      await run(
        [
          'INSERT INTO idempotency_record',
          '  (idempotency_key, role, action, request_hash, state, result, created_at, stored_at, expires_at)',
          'VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)',
          'ON CONFLICT (idempotency_key) DO UPDATE SET',
          '  state = EXCLUDED.state, result = EXCLUDED.result,',
          '  stored_at = EXCLUDED.stored_at, expires_at = EXCLUDED.expires_at',
        ].join('\n'),
        [
          record.key,
          record.role,
          record.action,
          record.requestHash,
          record.state,
          record.result === null ? null : JSON.stringify(record.result),
          record.createdAt,
          record.storedAt,
          record.expiresAt,
        ],
      );
    },

    async deleteIdempotencyRecord(key: string): Promise<void> {
      await run('DELETE FROM idempotency_record WHERE idempotency_key = $1', [key]);
    },

    async purgeExpiredIdempotencyRecords(nowIso: string): Promise<number> {
      const rows = rowsOf(
        await run('DELETE FROM idempotency_record WHERE expires_at <= $1 RETURNING idempotency_key', [nowIso]),
      );
      return rows.length;
    },
  };
}
```

**File:** `app/src/queue/fake.ts`

```typescript
import {
  DEFAULT_MAX_ATTEMPTS,
  assertTicketKind,
  newTicketId,
  type ClaimedTicket,
  type NewTicket,
  type QueueCounters,
  type QueueStore,
  type QueueTicket,
  type TicketState,
} from './claim.js';
import { computeIdempotencyKey, type IdempotencyRecord } from './idempotency.js';

/**
 * The whole queue, in a Map.
 *
 * Why this file exists: a queue that needs a live Postgres to be tested is a queue that
 * is not really tested. The in-memory store implements the exact `QueueStore` port that
 * the Postgres store (`claim.ts`) implements, so every worker, breaker, shutter,
 * idempotency and dead-letter rule can be proven in milliseconds, on a laptop, with no
 * database — including on the train, where this file was first drafted.
 *
 * It is also the reference semantics: if the Postgres store and this one ever disagree
 * about what `claimPending` means, this file loses and the bug is fixed there.
 *
 * Two deliberate extra powers beyond the port, both marked: `inspect*` methods (tests
 * and the CLI read state directly) and `serialize`/`hydrate` (the `--engine memory` CLI
 * can persist the tray to a JSON file between commands, like the paper tickets in the
 * hawker centre — the machine can fail, the promise cannot).
 */

export interface FakeQueueStoreOptions {
  /** Injectable clock; pass `() => fakeNow` and move `fakeNow` yourself in tests. */
  now?: () => Date;
  /** Override the id generator, e.g. for byte-stable snapshots in docs. */
  nextId?: () => string;
}

/** The Map-backed super-set of `QueueStore` used throughout `tests/queue.test.ts`. */
export interface FakeQueueStore extends QueueStore {
  ticketById(id: string): QueueTicket | null;
  ticketsInState(state: TicketState): QueueTicket[];
  allTickets(): QueueTicket[];
  idempotencyRecords(): IdempotencyRecord[];
  /** Drop every ticket and record. Keeps the clock. */
  reset(): void;
  /** JSON snapshot of the whole store (tickets + idempotency records). */
  serialize(): string;
  /** Replace all state from a `serialize()` payload. Malformed JSON throws. */
  hydrate(snapshot: string): void;
}

/** A mutable copy of an §13.1 idempotency record, held in a Map instead of a table. */
interface StoredRecord extends IdempotencyRecord {}

/** Build an in-memory queue store. No timers, no I/O, no Postgres — deterministic maps. */
export function createFakeQueueStore(options: FakeQueueStoreOptions = {}): FakeQueueStore {
  const clock = options.now ?? (() => new Date());
  const nextId = options.nextId ?? newTicketId;
  const tickets = new Map<string, QueueTicket>();
  const records = new Map<string, StoredRecord>();

  const ordered = (): QueueTicket[] =>
    [...tickets.values()].sort(
      (a, b) =>
        a.nextRetryAt.localeCompare(b.nextRetryAt) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );

  const store: FakeQueueStore = {
    engine: 'memory',
    now: clock,

    async insertTicket(input: NewTicket): Promise<QueueTicket> {
      assertTicketKind(input.kind);
      const at = clock().toISOString();
      const role = input.role ?? 'system';
      const action = input.action ?? input.kind;
      const ticket: QueueTicket = {
        id: nextId(),
        qktKey: '',
        kind: input.kind,
        payload: JSON.parse(JSON.stringify(input.payload ?? {})) as Record<string, unknown>,
        state: 'pending',
        attempts: 0,
        maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
        nextRetryAt: (input.notBefore ?? clock()).toISOString(),
        idempotencyKey: input.idempotencyKey ?? computeIdempotencyKey(role, action, input.payload),
        breakerState: null,
        createdAt: at,
        updatedAt: at,
        lastError: null,
      };
      // qkt_key mirrors the id in the fake, exactly as the Postgres INSERT does.
      ticket.qktKey = ticket.id;
      if (tickets.has(ticket.id)) {
        throw new RangeError(`fake store id collision at ${ticket.id}; pass nextId()`);
      }
      tickets.set(ticket.id, ticket);
      return { ...ticket };
    },

    async claimPending(nowIso: string, limit: number): Promise<ClaimedTicket[]> {
      if (!Number.isInteger(limit) || limit <= 0) {
        throw new RangeError(`claim limit must be a positive integer, got ${limit}`);
      }
      const claimed: ClaimedTicket[] = [];
      for (const ticket of ordered()) {
        if (claimed.length >= limit) break;
        if (ticket.state !== 'pending') continue;
        // Honour the visibility timer: a ticket waiting out its backoff is invisible.
        if (ticket.nextRetryAt > nowIso) continue;
        ticket.state = 'in_flight';
        ticket.updatedAt = nowIso;
        claimed.push({ ...ticket, claimedBy: '' });
      }
      return claimed;
    },

    async saveTicket(ticket: QueueTicket): Promise<void> {
      const existing = tickets.get(ticket.id);
      if (!existing) {
        // Saving an unknown ticket would be a silent lost-write in production.
        throw new RangeError(`fake store: no ticket ${ticket.id} to save`);
      }
      tickets.set(ticket.id, { ...ticket });
    },

    async counters(nowIso: string): Promise<QueueCounters> {
      let pending = 0;
      let inFlight = 0;
      let done = 0;
      let dead = 0;
      let shed = 0;
      let oldestMs = 0;
      const nowMs = Date.parse(nowIso);
      for (const t of tickets.values()) {
        if (t.state === 'pending') {
          pending += 1;
          if (t.nextRetryAt <= nowIso) {
            const age = nowMs - Date.parse(t.createdAt);
            if (age > oldestMs) oldestMs = age;
          }
        } else if (t.state === 'in_flight') inFlight += 1;
        else if (t.state === 'done') done += 1;
        else if (t.state === 'dead') dead += 1;
        else if (t.state === 'shed') shed += 1;
      }
      return { pending, inFlight, done, dead, shed, oldestPendingAgeMs: oldestMs };
    },

    async fetchIdempotencyRecord(key: string): Promise<IdempotencyRecord | null> {
      const found = records.get(key);
      return found ? { ...found } : null;
    },

    async putIdempotencyRecord(record: IdempotencyRecord): Promise<void> {
      records.set(record.key, { ...record });
    },

    async deleteIdempotencyRecord(key: string): Promise<void> {
      records.delete(key);
    },

    async purgeExpiredIdempotencyRecords(nowIso: string): Promise<number> {
      let gone = 0;
      for (const [key, record] of records) {
        if (record.expiresAt <= nowIso) {
          records.delete(key);
          gone += 1;
        }
      }
      return gone;
    },

    ticketById(id: string): QueueTicket | null {
      const found = tickets.get(id);
      return found ? { ...found } : null;
    },

    ticketsInState(state: TicketState): QueueTicket[] {
      return [...tickets.values()].filter((t) => t.state === state).map((t) => ({ ...t }));
    },

    allTickets(): QueueTicket[] {
      return ordered().map((t) => ({ ...t }));
    },

    idempotencyRecords(): IdempotencyRecord[] {
      return [...records.values()].map((r) => ({ ...r }));
    },

    reset(): void {
      tickets.clear();
      records.clear();
    },

    serialize(): string {
      return JSON.stringify({ version: 1, tickets: [...tickets.values()], records: [...records.values()] });
    },

    hydrate(snapshot: string): void {
      const parsed = JSON.parse(snapshot) as {
        version?: number;
        tickets?: QueueTicket[];
        records?: IdempotencyRecord[];
      };
      if (parsed.version !== 1 || !Array.isArray(parsed.tickets) || !Array.isArray(parsed.records)) {
        throw new TypeError('fake store: snapshot must be version 1 with tickets[] and records[]');
      }
      tickets.clear();
      records.clear();
      for (const t of parsed.tickets) tickets.set(t.id, { ...t });
      for (const r of parsed.records) records.set(r.key, { ...r });
    },
  };

  return store;
}
```

### The Verification

Print the claim statement itself — no database needed, because it is built as data:

```bash
cd app && npx tsx -e "
import { buildClaimSql } from './src/queue/claim.ts';
const { sql, params } = buildClaimSql('2026-01-09T03:10:00.000Z', 25);
console.log(sql);
console.log('params:', JSON.stringify(params));
try { buildClaimSql('2026-01-09T03:10:00.000Z', 101); } catch (e) { console.log('over-100 claim:', (e as Error).name + ': ' + (e as Error).message); }
"
```

Expected output (this run's actual answer, on Node 22.24 / TypeScript 5.7.2):

```text
WITH picked AS (
  SELECT id FROM queue_ticket
  WHERE state = 'pending' AND next_retry_at <= $1
  ORDER BY next_retry_at ASC, created_at ASC, id ASC
  LIMIT $2
  FOR UPDATE SKIP LOCKED
)
UPDATE queue_ticket AS t
   SET state = 'in_flight', updated_at = now()
    FROM picked
   WHERE t.id = picked.id
  RETURNING t.*
params: ["2026-01-09T03:10:00.000Z",25]
over-100 claim: RangeError: claim limit must be an integer in 1..100
```

Then run the claiming tests, which use the fake store to prove the two behaviours SQL alone cannot
show on a laptop — that a not-yet-due ticket is invisible, and that one ticket is never handed out twice
(`-t` is vitest's name filter; the whole suite is printed in Step 6.7):

```bash
cd app && npx vitest run tests/queue.test.ts -t "claiming"
```

Expected output:

```text
 RUN  v2.1.8 /workspace/opc-os/app

 ✓ tests/queue.test.ts (15 tests | 13 skipped) 12ms

 Test Files  1 passed (1)
      Tests  2 passed | 13 skipped (15)
   Start at  00:31:02
   Duration  4.06s
```

**If it fails:**

* `Cannot find module '../src/queue/claim.js'`, or `error: unknown command 'queue'`: you are not in
  `app/`, or Part 06's registrar is not in `app/src/commands/index.ts` yet (Step 6.6). Imports end in `.js`
  because Node's ESM resolution wants the compiled name; `pwd` must print `…/opc-os/app`.
* `AssertionError` in *skips tickets that are not due yet*: the test's one mutable clock moved. The store
  and the breaker share `clockMs`; if you advanced one and not the other, the "future" ticket is due and
  gets claimed. `freshStore()` resets both — do not hoist a store to module scope.
* `TypeError: Cannot read properties of undefined (reading 'localeCompare')` in the fake's `ordered()`:
  a hand-built ticket arrived with an empty `nextRetryAt`. Create rows through `insertTicket`, which owns
  the id, the key and the timestamps — that is why the port has no "make a ticket object" method.

## Step 6.2 — Never Cook the Same Order Twice

### The Target

One promise, one key, one result. A retry — or a hundred retries, or eighty duplicate submissions of
the same checkout — produces exactly one provider call, and any *different* order that tries to wear an
already-used key is refused with `IDEMPOTENCY_CONFLICT` instead of quietly charging somebody again.

### The Concept

**What it is.** *Idempotency* means "doing it twice is the same as doing it once". Uncle Seng Huat's
ticket 42 can be shouted three times across a noisy stall and the wok still makes one plate, because
the number — not the shout — is the order. In code, an idempotency **key** is a stable fingerprint of
the *intent*, and a **record** stored under that key holds what the system learned when it first did the
work. Lumen's key is

```text
   key = sha256(  role  |  action  |  canonicalJson(payload)  )
                  └ rol-1 ┘ └ charge┘  └ {"amount":39.9,"customer":"C-8842"} ┘
                                     ↑ keys sorted, no whitespace, UTF-8 — one meaning, one string
```

`canonicalJson` is the single encoder from `app/src/ledger/chain.ts` (printed in full in Part 07): object
keys sorted, insignificant whitespace removed, arrays kept in order. It is what makes
`{"a":1,"b":2}` and `{"b":2,"a":1}` the *same* order, and `{"a":1,"amount":39.9}` versus
`{"a":1,"amount":49.9}` unambiguously *different*. The pipe separators are not decoration: without a
separator, the role/action pair `("ab","c")` and `("a","bc")` would hash identically, and a hash
collision in an idempotency key is a double charge.

**Why it matters.** FlashMart's root cause was not the outage; it was that a retry looked like a new
order. Every lost response made the client send the intent again, every resend moved money again, and
the provider's throttle made the responses harder to get through — a machine designed to keep
guaranteeing the guarantee. "Retry is not a new order. Retry is a request to *remember*."

**When to use it — and when not to.** Use it on every effect that leaves the building: charges, refunds,
emails, webhooks, provider calls, imports. Do not use it as a general-purpose cache: `withIdempotency`
exists to make an *effect* happen at most once, so it also stores the result, which means it must be
serialisable and it means a 24-hour-old answer eventually expires. Do not let a caller pick a key
without meaning it: caller-chosen keys are precisely where `IDEMPOTENCY_CONFLICT` lives, because
content-addressed keys cannot collide (a different payload simply *is* a different key).

**How it works.** Five rules, applied in the order the code applies them:

```text
 request arrives with key K
        │
        ├─ record expired (> 24 h old)?  → delete it, treat K as fresh        (§13.1 retention)
        ├─ K exists, requestHash differs → throw IDEMPOTENCY_CONFLICT  (409)  "different order, same ticket"
        ├─ K exists, state=completed     → RETURN the stored result, fn never runs
        ├─ K exists, state=in_progress   → throw IDEMPOTENCY_IN_PROGRESS (409) "another cook has it"
        └─ otherwise                     → write in_progress, run fn,
                                            store completed+result (or failed, so a retry may re-run)
```

The 24-hour window (IDEMPOTENCY_RETENTION_MS) is a deliberate boundary, not an arbitrary one: it is long
enough to cover a customer's retries, a provider's batch reconciliation, and a night's sleep, and short
enough that the record table does not grow forever. Retention is implemented *as data* — an
`expires_at` column, queried as "expired rows are absent" and cleared by
`purgeExpiredIdempotencyRecords` — which is why there is no cron job and no scheduler service. A failure
is stored as `failed` rather than deleted, so the next attempt re-runs the work instead of being locked
out by its own earlier crash, and a non-JSON return value is rejected outright: a result you cannot
store is a result you cannot replay, which is the whole point.

### The Implementation

**File:** `app/src/queue/idempotency.ts`

```typescript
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
```

**File:** `app/drizzle/0006_idempotency_records.sql`

```sql
-- app/drizzle/0006_idempotency_records.sql
-- Part 06 (Remember the Queue): where the stored results of kept promises live.
--
-- The queue_ticket table (added in 0004) fingerprints each promise with
-- `idempotency_key`; this table holds what the worker eventually LEARNED for that key —
-- the receipt with the result value. Together they are the whole "never cook the same
-- order twice" rule in two places: the ticket row makes duplicates rare, the stored
-- result makes re-cooking impossible, and the 24 h expiry column implements the §13.1
-- retention rule without a cron job (purge on read/purge).
--
-- Column contract matches src/queue/idempotency.ts (IdempotencyRecord) byte for byte:
-- the Postgres store in src/queue/claim.ts writes exactly these nine columns.
--   state        'in_progress' | 'completed' | 'failed' — an in_progress row IS the lock:
--                a second worker that finds one defers instead of double-cooking.
--   result       the stored plate: {"value": <JSON>} of the completed call, or null.
--   expires_at   created/stored time + 24 h (IDEMPOTENCY_RETENTION_MS). Queries treat
--                expired rows as absent; `QueueStore.purgeExpiredIdempotencyRecords` deletes.
-- No role/run foreign keys on purpose: this table serves any subsystem (queue workers,
-- routes, tools) and must not die when the role table is seeded after it.

CREATE TABLE IF NOT EXISTS idempotency_record (
  idempotency_key text PRIMARY KEY,                        -- sha256 hex (role|action|canonicalJson(payload)) or caller key
  role            text NOT NULL,                           -- provenance, e.g. 'queue:notify:email', 'direct'
  action          text NOT NULL,                           -- e.g. 'notify:email', 'caller-provided-key'
  request_hash    text NOT NULL,                           -- sha256(canonicalJson(payload)) — the conflict detector
  state           text NOT NULL,                           -- 'in_progress' | 'completed' | 'failed'
  result          jsonb,                                   -- { "value": ... } once completed, else null
  created_at      timestamptz NOT NULL,                    -- ISO-8601 UTC, per §4.3
  stored_at       timestamptz,                             -- when the result landed; null until then
  expires_at      timestamptz NOT NULL,                    -- stored/created + 24 h (§13.1)
  CONSTRAINT idempotency_record_state_check CHECK (state IN ('in_progress', 'completed', 'failed')),
  CONSTRAINT idempotency_record_result_check CHECK (state <> 'completed' OR result IS NOT NULL)
);

-- The janitor query in the claim store is a range scan on the expiry column.
CREATE INDEX IF NOT EXISTS idempotency_record_expires_idx
  ON idempotency_record (expires_at);
```

The migration is the sixth one, after the `0001_init.sql … 0005_indexes.sql` set from Part 02, because
`idempotency_record` is not one of §5's twenty-one tables: it is Part 06's addition to the schema, it is
joined to nothing on purpose (any subsystem may use it), and `state = 'in_progress'` doubling as the lock
is exactly why the queue needed no second service.

### The Verification

Same meaning in, same key out — and one changed digit visibly changing it:

```bash
cd app && npx tsx -e "
import { computeIdempotencyKey } from './src/queue/idempotency.ts';
const a = { customer: 'C-8842', amount: 39.9, channel: 'sms' };
const b = { channel: 'sms', amount: 39.9, customer: 'C-8842' };
console.log('reordered payload is the same order :', computeIdempotencyKey('rol-1', 'charge', a) === computeIdempotencyKey('rol-1', 'charge', b));
console.log('the key                            :', computeIdempotencyKey('rol-1', 'charge', a));
console.log('one digit changed                  :', computeIdempotencyKey('rol-1', 'charge', { ...a, amount: 49.9 }));
console.log('action changed                     :', computeIdempotencyKey('rol-1', 'notify', a));
console.log('(a,abc) vs (ab,c) collide?         :', computeIdempotencyKey('a', 'bc', {}) === computeIdempotencyKey('ab', 'c', {}));
"
```

Expected output:

```text
reordered payload is the same order : true
the key                            : a387162363aaa6a052c615ab360e009d5b1605bc964eeb83b7cbbe3d2f36ae79
one digit changed                  : 8acbdfbb55f45502d863e3cf1e1bd05de9e46f4367922099ed5656f20660c1e5
action changed                     : 8e615e5aacd9e854d5035d2d2d95f5c1e6cd2f90f563b552c8af89ca4d27f180
(a,abc) vs (ab,c) collide?         : false
```

Now replay, conflict, in-flight claim and the 24-hour boundary, in one drive:

```bash
cd app && npx tsx -e "
import { createFakeQueueStore } from './src/queue/fake.ts';
import { withIdempotency, isIdempotencyConflict, isIdempotencyInProgress } from './src/queue/idempotency.ts';
(async () => {
  const store = createFakeQueueStore();
  let runs = 0;
  let release = () => undefined;
  const req = { role: 'rol-1', action: 'charge', payload: { order: '8842' }, key: 'flashmart-order-0009' };
  const cooking = withIdempotency(store, req, async () => { runs += 1; return new Promise((res) => { release = () => res('charged-once'); }); });
  await new Promise((r) => setTimeout(r, 0));
  const clash = await withIdempotency(store, req, async () => { runs += 1; return 'SECOND COOK'; }).catch((e) => e);
  console.log('while the first is in flight :', isIdempotencyInProgress(clash), clash.code, clash.status, '|', clash.message);
  release();
  console.log('first cook returns           :', await cooking, '| handler runs:', runs);
  const replay = await withIdempotency(store, req, async () => { runs += 1; return 'DOUBLED'; });
  console.log('third pass returns the plate :', JSON.stringify(replay), '| handler runs:', runs);
  const k = { role: 'rol-1', action: 'charge', key: 'flashmart-order-0001' };
  console.log('first explicit-key pass      :', await withIdempotency(store, { ...k, payload: { order: 1 } }, async () => 'ok-1'));
  try { await withIdempotency(store, { ...k, payload: { order: 2 } }, async () => 'ok-2'); }
  catch (e) { console.log('same key, different order    :', isIdempotencyConflict(e), e.code, e.status, JSON.stringify(e.details)); }
})();
"
```

Expected output:

```text
while the first is in flight : true IDEMPOTENCY_IN_PROGRESS 409 | Another worker is still running this request. Retry after it finishes or its claim goes stale.
first cook returns           : charged-once | handler runs: 1
third pass returns the plate : "charged-once" | handler runs: 1
first explicit-key pass      : ok-1
same key, different order    : true IDEMPOTENCY_CONFLICT 409 {"idempotency_key":"flashmart-order-0001","stored":{"role":"rol-1","action":"charge"},"attempted":{"role":"rol-1","action":"charge"}}
```

And the four idempotency tests, which pin the retention arithmetic (a result stored at
`2026-01-09T03:10:00Z` expires exactly 24 h later; `+1 ms` after that the key is free and re-running the
work is honest, not a double charge):

```bash
cd app && npx vitest run tests/queue.test.ts -t "idempotency"
```

Expected output:

```text
 RUN  v2.1.8 /workspace/opc-os/app

 ✓ tests/queue.test.ts (15 tests | 11 skipped) 5ms

 Test Files  1 passed (1)
      Tests  4 passed | 11 skipped (15)
```

**If it fails:**

* `VALIDATION_FAILED: Idempotency key must match [A-Za-z0-9._:-]{8,128}` — your caller-chosen key is too
  short, has a space, or has a surprise slash. Use something like `notifyhub-2026-01-09-0007`, or omit
  `key` and let `computeIdempotencyKey` derive it from role, action and payload.
* `canonicalJson: cannot encode a function` (or a BigInt/Map error) from `withIdempotency` — the handler
  returned something JSON cannot carry. A result you cannot store is a result you cannot replay, so the
  gate refuses it: return a plain object and keep the exotic value inside your process.
* `IDEMPOTENCY_CONFLICT` where you expected a replay — the guard working. `request_hash` differs, which
  nearly always means a retry helper rebuilds the payload and lets a timestamp or nonce into it. Compare
  `error.details.stored` with `details.attempted`, then move the time-varying field out of the payload.

## Step 6.3 — Stop Hammering a Provider That Is Already Choking

### The Target

A breaker that opens after three consecutive failures, refuses calls without making them for thirty
seconds, lets exactly one ticket probe when the window ends, and closes again on a good probe — with
every state change observable, because "the breaker is open" is a sentence the console and the pager
both have to say.

### The Concept

**What it is.** A *circuit breaker* is an on/off switch on the wire to one dependency, flipped by that
dependency's own behaviour. Lumen's breaker has three states and they are named after an old
electrical part everyone in Singapore has reset at least once:

```text
      success                    3 consecutive failures
   ┌─────────┐                 ┌──────────────────────┐
   │ closed  │ ───────────────►│ open                 │  every caller refused now,
   └─────────┘   (normal)      │ "not calling, retry   │  the provider receives NO
        ▲                      │  after 30 000 ms"     │  traffic at all
        │ probe ok             └──────────┬───────────┘
        │                                 │ 30 s elapsed (§13.1 cool-off)
        │                                 ▼
        └──────────────────────  half_open  (exactly 1 probe ticket; everyone
                                            else is still refused)
   probe fails  →  open again, with a fresh 30 s window
```

**Why it matters.** When FlashMart's provider throttled at 4,000 requests per minute, the retry loop
made it worse: an outage plus a retry storm is how a two-minute brownout becomes a three-hour incident.
The breaker converts *"is it down?"* from a guess into a counted fact, and converts *"should we keep
trying?"* from optimism into a rule. Uncle Seng Huat's version of the same idea: when the wok is
burnt, shouting the order again does not un-burn the wok.

**When to use it — and when not to.** One breaker **per outbound dependency** — a distinct instance for
the notify provider, another for the payment provider — because "email is down" must not stop charges.
Use it around anything that can hang or throttle: HTTP providers, the mail relay, a third-party API.
Do **not** wrap your own database pool in it (the queue's correctness depends on the store answering,
and a half-open store is worse than a down one), do not wrap pure computation, and do not use it as a
substitute for a retry budget: a breaker that trips and re-closes while nothing limits attempts simply
moves the stampede back in time.

**How it works.** Three numbers from ECOSYSTEM-SPEC §13.1 and no others: `failureThreshold = 3`,
`coolOffMs = 30_000`, `halfOpenProbes = 1`. The design choice worth stealing is that the state is
**derived, not stored**: `state()` asks the injected clock how long it has been since `openedAtMs`, and
`open` quietly *becomes* `half_open` the moment the window elapses. There is no `setTimeout` anywhere in
this file, so there is no timer to leak, no job to run at shutdown, and the 30-second rule is testable in
zero milliseconds — which is precisely how `tests/queue.test.ts` proves that 29,999 ms is still open and
30,001 ms is half-open.

Two honesty notes about what a breaker does *not* promise. A success resets the failure counter to zero,
so an intermittently-failing provider that succeeds once every four calls never opens; if you want that
to trip, tighten `failureThreshold` per dependency or count failures in a window instead. And a breaker
is per-process: eight worker processes each carry their own opinion. `queue_ticket.breaker_state` is the
column that makes the opinion visible across processes and to the HUD — one worker's open breaker will
defer *its* tickets, and the row carries the reason so a second worker reading the queue sees what the
first one believed.

### The Implementation

**File:** `app/src/queue/breaker.ts`

```typescript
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
```

### The Verification

Trip it, refuse it, probe it, and count the calls that never left the building
(the clock is a variable here, so no test sleeps):

```bash
cd app && npx tsx -e "
import { Breaker, BREAKER_COOL_OFF_MS } from './src/queue/breaker.ts';
(async () => {
  let ms = 0;
  const b = new Breaker({ now: () => new Date(Date.UTC(2026, 0, 9, 3, 10) + ms),
    onStateChange: (e) => console.log('  transition', e.from + ' → ' + e.to, '| +' + ms + 'ms | fails=' + e.consecutiveFailures, '| cause=' + (e.cause ?? 'none')) });
  let calls = 0;
  const boom = async () => { calls += 1; throw new Error('502 provider throttled'); };
  for (let i = 0; i < 3; i += 1) await b.execute(boom).catch(() => 'expected');
  console.log('state:', b.state(), '| provider calls:', calls, '| cool-off ms:', b.snapshot().coolOffRemainingMs);
  try { await b.execute(async () => 'never runs'); } catch (e) { console.log('rejected with', e.code, 'status', e.status, '| retry_after_ms', e.details.retry_after_ms); }
  ms = BREAKER_COOL_OFF_MS + 1;
  console.log('after 30 001 ms:', b.state(), '| canRequest:', b.canRequest());
  await b.execute(boom).catch(() => 'probe failed');
  console.log('a failed probe re-opens:', b.state(), '| calls:', calls);
  ms = 2 * BREAKER_COOL_OFF_MS + 2;
  console.log('second probe:', await b.execute(async () => 'probe ok'), '| state:', b.state(), '| totals:', JSON.stringify(b.snapshot().totals));
})();
"
```

Expected output:

```text
  transition closed → open | +0ms | fails=3 | cause=Error: 502 provider throttled
state: open | provider calls: 3 | cool-off ms: 30000
rejected with BREAKER_OPEN status 503 | retry_after_ms 30000
after 30 001 ms: half_open | canRequest: true
  transition half_open → open | +30001ms | fails=4 | cause=Error: 502 provider throttled
a failed probe re-opens: open | calls: 4
  transition half_open → closed | +60002ms | fails=0 | cause=none
second probe: probe ok | state: closed | totals: {"succeeded":1,"failed":4,"rejected":1}
```

`rejected: 1` in those totals is the refusal that cost the provider nothing. Now put the breaker in front of a worker with ten tickets and one choking dependency, and count both
the calls that happened and the attempt budget that was *not* burned:

```bash
cd app && npx tsx -e "
import { createFakeQueueStore } from './src/queue/fake.ts';
import { Breaker } from './src/queue/breaker.ts';
import { drainQueue } from './src/queue/worker.ts';
(async () => {
  let ms = 0;
  const clock = () => new Date(Date.UTC(2026, 0, 9, 3, 10) + ms);
  const store = createFakeQueueStore({ now: clock });
  for (let i = 0; i < 10; i += 1) await store.insertTicket({ kind: 'notify:email', payload: { n: i } });
  const b = new Breaker({ now: clock });
  let calls = 0;
  const handler = async () => { calls += 1; throw new Error('502 provider throttled'); };
  console.log('tick 1:', JSON.stringify(await drainQueue({ store, workerId: 'w-1', handler, breaker: b, batch: 10, random: () => 0 })));
  console.log('provider calls:', calls, '| state:', b.snapshot().state);
  for (const t of store.allTickets().slice(0, 5)) console.log(t.id, 'attempts=' + t.attempts, t.state, '|', (t.lastError ?? '').slice(0, 60));
})();
"
```

Expected output:

```text
tick 1: {"ticks":2,"processed":10,"done":0,"retried":3,"dead":0,"breakerDeferred":7,"inProgressDeferred":0,"idleTicks":1,"stoppedBy":"empty"}
provider calls: 3 | state: open
qkt-0001 attempts=1 pending | failure 1 of 5: 502 provider throttled. next retry in 500 ms
qkt-0002 attempts=1 pending | failure 1 of 5: 502 provider throttled. next retry in 500 ms
qkt-0003 attempts=1 pending | failure 1 of 5: 502 provider throttled. next retry in 500 ms
qkt-0004 attempts=0 pending | deferred: breaker open, retry after 30000 ms
qkt-0005 attempts=0 pending | deferred: breaker open, retry after 30000 ms
```

Seven of ten tickets never reached the provider and never spent a retry, because a refusal that never
left the building is not the customer's fault. Then the two breaker tests:

```bash
cd app && npx vitest run tests/queue.test.ts -t "the breaker"
```

Expected output:

```text
 RUN  v2.1.8 /workspace/opc-os/app

 ✓ tests/queue.test.ts (15 tests | 13 skipped) 4ms

 Test Files  1 passed (1)
      Tests  2 passed | 13 skipped (15)
```

**If it fails:**

* The counter never reaches 3 and the state stays `closed` — you are counting breaker *rejections* as
  provider failures. Only the handler's own error feeds `recordFailure`; a refusal that never left the
  process must not re-arm the window, or an open breaker can never close.
* The state says `open` at 30,000 ms in a test — correct, and asserted: `elapsed < coolOffMs` is open, so
  `+30_000` is still open and only `+30_001` is `half_open`. The suite advances
  `BREAKER_COOL_OFF_MS + 1` on purpose.
* Nothing recovers after the cool-off: a breaker owns no timer, so an idle worker never observes the
  transition. Something has to tick — `lumen queue drain` (Step 6.6) or your loop — because `open →
  half_open` happens when the next caller asks.

## Step 6.4 — Shed the Flood Loudly, Then Read Four Numbers

### The Target

Above depth 5,000 the queue says *no* in a sentence the customer can act on, and writes that refusal
down as a countable row. Everything a human needs to judge the queue fits in four numbers, and the CLI
prints them plus the list of thresholds currently breached.

### The Concept

**What it is.** A *shutter* is the metal blind a hawker pulls down over the order window when the queue
has gone past sane: the stall is open, the sign is readable, and nobody is handed a ticket that will not
be cooked. *Shedding* (the load-shedding kind, not the laundry kind) means "refuse this new unit of work
immediately, with a reason and a time to come back", as distinct from *dropping*, which means "accept it,
then lose it".

The four numbers — Kai's whiteboard, the same four the **Lumen Grid** HUD carries (spec §12:
`queueDepth`, `oldestAgeTicks`, `deadLetters`, `breaker`) — are the queue's vital signs:

```text
   ┌────────────────────┬────────────────────────────────────┬───────────────────────────┐
   │ number             │ what it means                      │ §13.1 trip point          │
   ├────────────────────┼────────────────────────────────────┼───────────────────────────┤
   │ depth              │ pending + in_flight promises       │ > 5,000 → shutter engages  │
   │ oldest-ticket age  │ ms the oldest DUE ticket has waited│ > 90 s → console alert     │
   │ dead-letter count  │ tickets parked for a human         │ > 25 → review the same day │
   │ breaker state      │ what the workers believe right now │ anything ≠ closed is news  │
   └────────────────────┴────────────────────────────────────┴───────────────────────────┘
   (+ shedCount rides along, so "we refused 1,312 people politely" is visible too)
```

**Why it matters.** A queue that swallows everything looks healthy until the moment it is a 200,000-row
graveyard of promises nobody can keep. Accepting work you cannot do is the same lie as a whiteboard
wiped at 9 p.m., just slower. And four numbers matter because a one-person company has about four numbers'
worth of attention per day: a dashboard with forty panels is a panel with nothing on it.

**When to use it — and when not to.** Shed when depth is a *queue* (work will be done later) and the
caller can retry. Do not shed money-path writes that the customer believes are already accepted — refuse
them at the API door with `429` and a `Retry-After` *before* you tell anyone "done", which is exactly
what `admitThroughShutter` does. Never implement shedding by `queue.pop()` on a full array, and never
silently swallow a submission because "the retry will send it again": an unreliable client will not.

**How it works.** `shouldShutter` compares depth to 5,000 using `>` and not `>=` (5,000 exactly is still
workable; the alert that matters is the breach), `shedRetryAfterMs` scales the polite wait with pressure
(30 s base × how many thresholds deep you are, capped at 5 minutes — past that a human must act, not a
client), and `assessShutter` puts both into a single `signal` sentence that the log, the HTTP body and
the console all reuse. `admitThroughShutter` writes the shed ticket anyway — in state `shed`, with the
signal inside `last_error` — because **a refusal you cannot count is a silent drop wearing a mask**.
Siti's rebuilt app did not show an exception; it showed, in large calm letters: *The queue is long. We
are still here. Please take a paper ticket.*

`queueMetrics` reads them from any `QueueStore`; the breaker is passed in rather than fetched, because a
breaker lives in a worker process, not in a row. `alertsFor(metrics)` turns numbers into the four
machine-readable alert names, and the CLI exits **1** when the list is non-empty: an alert is a policy
state, not a crash.

### The Implementation

**File:** `app/src/queue/shutter.ts`

```typescript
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
```

**File:** `app/src/queue/metrics.ts`

```typescript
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
```

### The Verification

Fill the tray to 5,001 and try to add one more:

```bash
cd app && npx tsx -e "
import { createFakeQueueStore } from './src/queue/fake.ts';
import { admitThroughShutter } from './src/queue/shutter.ts';
import { queueMetrics, alertsFor } from './src/queue/metrics.ts';
(async () => {
  const s = createFakeQueueStore();
  for (let i = 0; i < 5_001; i += 1) await s.insertTicket({ kind: 'notify:email', payload: { n: i } });
  const m = await queueMetrics(s);
  console.log('depth:', m.depth, '| age ms:', m.oldestAgeMs, '| dlq:', m.deadLetterCount, '| breaker:', m.breaker);
  console.log('alerts:', alertsFor(m).join(', ') || 'none');
  const a = await admitThroughShutter(s, { kind: 'notify:email', payload: { n: 'late-arrival' } }, { depth: m.depth });
  console.log('admitted:', a.admitted, '| ticket state:', a.ticket?.state, '| next_retry_at:', a.ticket?.nextRetryAt);
  console.log('last_error:', a.ticket?.lastError);
  console.log('shed signal:', JSON.stringify(a.shed));
  console.log('counters:', JSON.stringify(await s.counters(s.now().toISOString())));
})();
"
```

Expected output:

```text
depth: 5001 | age ms: 37 | dlq: 0 | breaker: closed
alerts: DEPTH_OVER_SHUTTER_THRESHOLD
admitted: false | ticket state: shed | next_retry_at: 2026-12-21T16:53:20.081Z
last_error: shed: Queue is long (5001 tickets, ceiling 5000). Nothing was lost and nothing was accepted: retry after 60000 ms, or take a paper ticket.
shed signal: {"code":"QUEUE_SHED","http_status":429,"retry_after_ms":60000,"message":"Queue is long (5001 tickets, ceiling 5000). Nothing was lost and nothing was accepted: retry after 60000 ms, or take a paper ticket.","ticket_state":"shed","depth":5001,"threshold":5000,"details":{"depth":5001,"threshold":5000,"retry_after_ms":60000}}
counters: {"pending":5001,"inFlight":0,"done":0,"dead":0,"shed":1,"oldestPendingAgeMs":40}
```

`age ms`, `next_retry_at` and `observed_at` depend on your wall clock — the parts to check are
`state: shed`, the `QUEUE_SHED`/`429`/`retry_after_ms` triple, and the final line, where `shed: 1` sits
next to the untouched `pending: 5001`. Nothing was lost, nothing was accepted, and both facts are counted.
The same four numbers through the CLI, with the shutter forced as sample data:

```bash
export LUMEN_DATA_DIR=/tmp/lumen-demo && npx tsx src/cli.ts queue metrics --force-depth 5001
```

Expected output (this run had an hour-old ticket still on the tray from Step 6.6's drills, which is why
the second alert fires; on a clean tray only the depth alert appears):

```text
depth=5001  oldest_age=495.4s  dlq=0  breaker=closed
shed=0  observed_at=2026-12-21T16:52:21.321Z
status: alerts: DEPTH_OVER_SHUTTER_THRESHOLD, OLDEST_TICKET_OVER_90S
shutter: ENGAGED (retry after 60000 ms) — Queue is long (5001 tickets, ceiling 5000). Nothing was lost and nothing was accepted: retry after 60000 ms, or take a paper ticket.
```

```bash
npx tsx src/cli.ts queue metrics --force-depth 5001 > /dev/null; echo "exit=$?"
```

Expected output: `exit=1` — a breached threshold is a policy state, which is exactly what exit code 1 is
for (Part 01's contract: 0 success, 1 policy block, 2 runtime error).

```bash
cd app && npx vitest run tests/queue.test.ts -t "the shutter"
```

Expected output:

```text
 ✓ tests/queue.test.ts (15 tests | 13 skipped) 50ms

 Test Files  1 passed (1)
      Tests  2 passed | 13 skipped (15)
```

**If it fails:**

* Depth looks wrong with `--force-depth` — it overrides `depth` only, so `alertsFor` may still report a
  second alert computed from the real counters. On the tray from Step 6.6 the 90-second age alert is
  normally the co-rider.
* `shutter: not engaged` at exactly 5,000 — by design the predicate is `depth > 5_000`, not `>=`. A surge
  reaches 5,001 in the same instant it reaches 5,000; the boundary only decides what a *steady* queue at
  the ceiling does, and the answer is "keeps working".
* `TypeError: Cannot read properties of undefined (reading 'depth')` — you passed a bare number.
  `assessShutter({ depth: 5001 })`: a `DepthLike` is anything carrying `depth`, and a whole
  `QueueMetrics` also qualifies.

## Step 6.5 — Retry Five Times With a Plan, Then Hand It to a Human

### The Target

A worker loop that claims a bounded batch, runs each ticket through the breaker and the idempotency
gate, retries on a schedule you can state out loud, and on the fifth failure stops arguing with the
universe: the ticket becomes a *dead letter* with one readable sentence, and a human can replay it after
fixing the cause.

### The Concept

**What it is.** *Backoff* is waiting longer between each failed attempt, so a struggling provider gets a
decaying drip instead of a constant pounding. *Jitter* is a small random addition to that wait, so a
thousand tickets that failed at the same instant do not all come back at the same instant.
*Exponential* means the wait doubles: Lumen's schedule is `min(30 s, 500 ms × 2^attempt)` plus 0–250 ms
of jitter, and the attempt budget is `max_attempts = 5` (ECOSYSTEM-SPEC §13.1).

```text
 failure #   wait before the next try      row after the write
    1         500 ms   (+ up to 250 jitter) pending, attempts=1, "failure 1 of 5: … in 500 ms"
    2         1 000 ms                      pending, attempts=2, "failure 2 of 5: … in 1000 ms"
    3         2 000 ms                      pending, attempts=3, "failure 3 of 5: … in 2000 ms"
    4         4 000 ms                      pending, attempts=4, "failure 4 of 5: … in 4000 ms"
    5         — no wait, no sixth attempt —  dead,   attempts=5, "attempt 5 of 5 failed: <reason>.
                                                          Parked for human review — read it kindly,
                                                          fix the cause, then replay it."
   (the schedule would go 8 s, 16 s, 30 s, 30 s … if the budget were larger:
    `min(30 s, 500 ms × 2^attempt)` is the rule, `max_attempts` is the mercy)
```

**Why it matters.** Without a ceiling and a dead-letter path, a retry loop is an outage amplifier and an
evidence black hole: it keeps spending (Part 08 measures this in dollars), keeps hammering a choking
provider (Step 6.3), and keeps *forgetting* — because a ticket that retries forever is never reported.
Maya's wall sentence is the whole design brief: *a message that fails forever deserves a human, not
another retry.* The dead-letter queue is where the practice becomes kind — to the system, by stopping the
hammering, and to the person, by turning an infinite invisible failure into a finite reviewable list.

**When to use it — and when not to.** Use it for anything transient: 5xx from a provider, timeouts,
rate limits, a jammed printer. Do **not** retry an authorisation refusal, a validation complaint, or an
`IDEMPOTENCY_CONFLICT` — those are *answers*, not accidents, and the code says so by parking a conflict
straight into the dead-letter with a sentence about which payload it believes (`reasonForConflict`),
skipping the retry budget entirely. Do not use exponential backoff for work that is latency-sensitive at
p99 — a 30-second cap on the wait means a 30-second floor on the second chance; for that class of work
you need a different shape (a second provider, a shorter budget, a human) and not a longer loop.

**How it works.** `processTicket` never throws — every branch writes the row, because a ticket whose
outcome is only in an exception is a ticket nobody can find later. Four outcomes are recorded on the
report (`done`, `retried`, `dead`, plus the two deferrals) and each one sets `state`, `attempts`,
`next_retry_at` and `last_error`:

* A **breaker refusal** costs no attempt. `attempts` stays at `priorFailures`, the ticket is pushed to the
  end of the cool-off, and `last_error` records `deferred: breaker open, retry after <n> ms`. A refusal
  that never reached the provider is not the customer's failure.
* An **in-progress clash** (another worker holds the key) is the same story with a 2-second defer.
* A **retryable failure** increments `attempts`, computes `retryDelayMs(attempts - 1, random)` and
  re-queues the ticket with the wait in `next_retry_at`.
* A **fifth failure** calls `moveToDeadLetter(store, ticket, deadLetterReason(5, 5, err))` and the row
  leaves the rail for good. Nothing is deleted: the ticket stays in the table with its reason, and the
  ledger is what gives the dead-letter a witness (Step 6.6 appends one row per dead letter).

Two details that are easy to get wrong on purpose-free systems. First, jitter is capped at 250 ms and is
*added*, never substituted, so the order the tests assert on is preserved: the queue's fairness comes
from `ORDER BY next_retry_at, created_at, id`, not from randomness. Second, replay
(`replayDeadLetter`/`lumen queue replay`) does not create a new ticket and it does not mint a new key:
it sets `state = 'pending'`, `attempts = 0`, clears `last_error`. The *reason* matters — a replay must go
through the same `withIdempotency` gate as the original, so if the first attempt did in fact reach the
provider and the response was lost, the replay returns the stored result instead of charging your
customer a second time. "The machine can fail. The promise cannot."

### The Implementation

**File:** `app/src/queue/worker.ts`

```typescript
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
```

### The Verification

Print the schedule, prove the cap, prove the jitter bound:

```bash
cd app && npx tsx -e "
import { retryDelayMs } from './src/queue/worker.ts';
for (let i = 1; i <= 5; i += 1) console.log('failure ' + i + ' waits ' + retryDelayMs(i - 1, () => 0) + ' ms bare, up to ' + retryDelayMs(i - 1, () => 0.999) + ' ms with jitter');
console.log('cap: attempt 40 →', retryDelayMs(40, () => 0), 'ms');
try { retryDelayMs(-1); } catch (e) { console.log('negative attempt →', e.name + ': ' + e.message); }
"
```

Expected output:

```text
failure 1 waits 500 ms bare, up to 750 ms with jitter
failure 2 waits 1000 ms bare, up to 1250 ms with jitter
failure 3 waits 2000 ms bare, up to 2250 ms with jitter
failure 4 waits 4000 ms bare, up to 4250 ms with jitter
failure 5 waits 8000 ms bare, up to 8250 ms with jitter
cap: attempt 40 → 30000 ms
negative attempt → RangeError: retryDelayMs: attempt must be a non-negative integer, got -1
```

Only failures 1–4 ever *wait* in practice (`max_attempts = 5` stops the line at the fifth), so the fifth
row is what the schedule would do with a bigger budget. Jitter is additive and capped: 250 ms is the
most a ticket is ever allowed to wander, which keeps the *order* of the rail intact while spreading the
stampede.

Now five failures and the sentence they produce:

```bash
cd app && npx tsx -e "
import { createFakeQueueStore } from './src/queue/fake.ts';
import { drainQueue } from './src/queue/worker.ts';
(async () => {
  let ms = 0;
  const clock = () => new Date(Date.UTC(2026, 0, 9, 3, 10) + ms);
  const store = createFakeQueueStore({ now: clock });
  await store.insertTicket({ kind: 'notify:email', payload: { to: 'never' } });
  for (let round = 1; round <= 6; round += 1) {
    const r = await drainQueue({ store, workerId: 'w-1', handler: async () => { throw new Error('provider unreachable'); }, random: () => 0 });
    console.log('pass ' + round + ':', JSON.stringify({ processed: r.processed, done: r.done, retried: r.retried, dead: r.dead, idleTicks: r.idleTicks }));
    if (r.dead > 0) break;
    ms += 30_000;
  }
  console.log('states:', JSON.stringify(store.allTickets().map((t) => [t.id, t.state, t.attempts])));
  console.log('last_error:', store.ticketsInState('dead')[0]?.lastError);
})();
"
```

Expected output:

```text
pass 1: {"processed":1,"done":0,"retried":1,"dead":0,"idleTicks":1}
pass 2: {"processed":1,"done":0,"retried":1,"dead":0,"idleTicks":1}
pass 3: {"processed":1,"done":0,"retried":1,"dead":0,"idleTicks":1}
pass 4: {"processed":1,"done":0,"retried":1,"dead":0,"idleTicks":1}
pass 5: {"processed":1,"done":0,"retried":0,"dead":1,"idleTicks":1}
states: [["qkt-0001","dead",5]]
last_error: attempt 5 of 5 failed: provider unreachable. Parked for human review — read it kindly, fix the cause, then replay it.
```

Five rounds, five attempts, one dead letter, zero sixth retries. Then the dead-letter tests:

```bash
cd app && npx vitest run tests/queue.test.ts -t "dead-lettering"
```

Expected output:

```text
 ✓ tests/queue.test.ts (15 tests | 13 skipped) 5ms

 Test Files  1 passed (1)
      Tests  2 passed | 13 skipped (15)
```

**If it fails:**

* The ticket retries forever and never dies — your handler caught the error and returned normally. A
  swallowed exception *is* a success to a worker, and the whole design keys off "the handler threw".
* Jitter looks too large, or the wait skipped past 30 s — `retryDelayMs` caps the *base* at
  `RETRY_DELAY_CAP_MS` and the jitter at 250 ms, and it coerces an out-of-range `random()` in `[0,1)` to
  zero. If you injected a fraction helper that returns 1, you get bare backoff, not 30 s + 250 ms.
* Nothing reaches `ledger_entry` when a ticket dies — deliberate. The queue does not write the Scribe's
  book itself; the seam is `recordDeadLetterEntry(store, ticket, workerId)` in
  `app/src/ledger/append.ts`, and Step 6.6 shows the CLI line that closes the loop.

## Step 6.6 — Make the Practice a Command: `lumen queue add | drain | metrics | replay`

### The Target

The queue is a verb you can type at 2 a.m. without opening a REPL: admit a ticket, drain it against a
simulated provider, read the four numbers, replay a dead letter. Exit codes carry the verdict so a shell
script or CI job can branch on `$?` instead of parsing prose, and the same command works against both
engines.

### The Concept

**What it is.** A *command module* is one file that teaches the `lumen` CLI a new noun. Part 02 built
`lumen db`; this part builds `lumen queue`. The file has three parts: the engine picker (memory or
postgres), four action functions that call the domain code you just read, and a `registerQueue(cli, ctx)`
that hangs the subcommands on the commander program.

**Why it matters.** Practice 3 is a habit, and a habit nobody can perform in ten seconds is a document,
not a habit. `lumen queue metrics` is the difference between *"we look at the queue sometimes"* and a
Friday drill that anyone on the roster can run. It also proves the port design: the flags change
*storage* and never change *behaviour*, because both engines feed the same breaker, shutter, idempotency
and worker objects.

**The two engines, plainly.** A database is an *engine* — here, a `QueueStore` implementation.
`--engine memory` (the default) uses the fake store from Step 6.1, persisted to
`${LUMEN_DATA_DIR}/queue-state.json` through `serialize()`/`hydrate()` so state survives between CLI
invocations: the paper-ticket tray, sitting on your laptop, no server required. `--engine postgres` uses
`createPostgresQueueStore` against Part 01's container, and then the real claim statement, the real
`idempotency_record` table and the real `UNIQUE` index decide what happens. Same nine questions, two
answers.

**When to use each.** Memory for tests, docs, demos, and Weni Arifin's zero-dollar laptop. Postgres for
anything that must survive a crash and be shared between processes — including anything where you want
the *database* to refuse a duplicate ticket: in the fake store, 6 identical submissions of one order
become 6 rows with 1 key and are collapsed at execution time; on Postgres, `queue_ticket.idempotency_key`
is `UNIQUE` (added in Part 02's `app/drizzle/0004_runtime_tables.sql`), so the second submission is
rejected at insert time. The weaker engine is fine for a drill; the stronger one is why the rule is a
constraint and not a custom.

**How it works.** The pattern in every action function is: read flags → build a store → call the domain
function → print either a human sentence or one JSON line (`--json`) → return an exit code. Policy
decisions (a shed admission, a drain that produced dead letters, a metrics run with alerts) return **1**;
a thrown `AppError` propagates and `src/cli.ts` maps it (`isPolicyBlock` → 1, everything else → 2).

### The Implementation

**File:** `app/src/commands/queue.ts`

```typescript
// app/src/commands/queue.ts
// `lumen queue add | drain | metrics | replay` (ECOSYSTEM-SPEC §13.6).
//
// Two engines, one port:
//   --engine memory    the paper-ticket tray for demos, CI and zero-dollar laptops
//                      (src/queue/fake.ts), persisted between commands to
//                      `${LUMEN_DATA_DIR}/queue-state.json` via serialize()/hydrate();
//   --engine postgres  the real durable queue — queue_ticket + idempotency_record,
//                      claimed with SELECT … FOR UPDATE SKIP LOCKED (claim.ts).
// Both paths run through the SAME breaker, idempotency, shutter and dead-letter objects;
// the flag changes storage, never behaviour. That symmetry is the payoff of the port
// design, and the reason half this file's tests need no database.
//
// Exit codes are cli.ts's job: an AppError with a policy status (403/409/422/429, or
// 404/400 for user mistakes handled there) propagates; we only setExitCode(0|1) on the
// happy/soft paths. `drain --handler fail` and a shed `add` are policy outcomes → 1.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import { AppError, ErrorCodes } from '../errors.js';
import { loadConfig, loadDotEnvFile } from '../config.js';
import { childLogger } from '../logging.js';
import { createDb, type Db } from '../db/index.js';
import type { CliContext } from '../cli.js';
import {
  asSqlClient,
  createPostgresQueueStore,
  rowsOf,
  type ClaimedTicket,
  type NewTicket,
  type QueueStore,
} from '../queue/claim.js';
import { createFakeQueueStore, type FakeQueueStore } from '../queue/fake.js';
import { Breaker, type BreakerState } from '../queue/breaker.js';
import { formatQueueMetrics, alertsFor, queueMetrics } from '../queue/metrics.js';
import { admitThroughShutter, assessShutter } from '../queue/shutter.js';
import { drainQueue, replayDeadLetter } from '../queue/worker.js';

/** Where the memory tray lives between CLI invocations (one file; sample state, not evidence). */
export function queueStatePath(ctx: CliContext): string {
  return resolve(ctx.config.dataDir, 'queue-state.json');
}

/** The engine handle: a store, this process's breaker, save-back, and a replay path. */
export interface QueueEngine {
  store: QueueStore;
  breaker: Breaker;
  /** memory engine writes the tray after each command; postgres IS the persistence. */
  flush(): Promise<void>;
  label: string;
  replayTicket(id: string): Promise<{ id: string; state: string }>;
}

/**
 * A `qkt-####` generator that knows what the tray already holds. The store's default
 * generator is a process-local counter, which is exactly right for one worker in one
 * process and wrong across CLI invocations: `lumen queue add` twice in two shells would
 * re-issue `qkt-0001` and the fake store would (correctly, loudly) refuse to overwrite.
 * Seeding from the highest id on the tray makes each CLI process continue where the paper
 * tickets stopped.
 */
function trailingSerial(id: string): number {
  const tail = id.slice(id.lastIndexOf('-') + 1);
  const n = Number(tail);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** File-backed memory engine (hydrate if a tray exists, seed an empty one otherwise). */
export function createFileQueueEngine(path: string): QueueEngine {
  const counter = { serial: 0 };
  const fake: FakeQueueStore = createFakeQueueStore({
    nextId: () => {
      counter.serial = (counter.serial + 1) % 10000;
      return `qkt-${String(counter.serial).padStart(4, '0')}`;
    },
  });
  if (existsSync(path)) {
    try {
      fake.hydrate(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        `queue-state.json at ${path} is unreadable by this build: ${(error as Error).message}. Delete the file to start with an empty tray.`,
        500,
        { path },
      );
    }
    counter.serial = fake.allTickets().reduce((max, t) => Math.max(max, trailingSerial(t.id)), 0);
  }
  return {
    store: fake,
    breaker: new Breaker(),
    async flush(): Promise<void> {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, fake.serialize(), 'utf8');
    },
    label: `memory:${path}`,
    async replayTicket(id) {
      const ticket = fake.ticketById(id);
      if (!ticket) throw replayNotFound(id);
      const revived = await replayDeadLetter(fake, ticket);
      return { id: revived.id, state: revived.state };
    },
  };
}

/** Postgres engine over the shared `Db` handle (Db already speaks unsafe()/query()). */
export function createDbQueueEngine(db: Db): QueueEngine {
  const client = asSqlClient(db);
  if (!client) {
    throw new AppError(
      ErrorCodes.DB_UNAVAILABLE,
      'Db handle exposes no unsafe()/query(); the Postgres queue engine needs the raw client.',
      500,
    );
  }
  return {
    store: createPostgresQueueStore(client),
    breaker: new Breaker(),
    async flush(): Promise<void> {
      /* the database is the persistence */
    },
    label: 'postgres:queue_ticket',
    async replayTicket(id) {
      const rows = rowsOf(
        await db.unsafe(
          [
            'UPDATE queue_ticket SET',
            "  state = 'pending', attempts = 0, next_retry_at = now(),",
            '  updated_at = now(), last_error = NULL',
            "WHERE id = $1 AND state = 'dead'",
            'RETURNING id, state',
          ].join('\n'),
          [id],
        ),
      );
      const row = rows[0];
      if (!row) throw replayNotFound(id);
      return { id: String(row['id']), state: String(row['state']) };
    },
  };
}

function replayNotFound(id: string): AppError {
  return new AppError(
    ErrorCodes.NOT_FOUND,
    `No dead ticket ${id} to replay (replay applies only to state 'dead').`,
    404,
    { ticket_id: id },
  );
}

async function engineFrom(opts: Record<string, unknown>, ctx: CliContext): Promise<QueueEngine> {
  const engine = String(opts['engine'] ?? 'memory');
  if (engine === 'memory') return createFileQueueEngine(queueStatePath(ctx));
  if (engine === 'postgres') return createDbQueueEngine(ctx.getDb());
  throw new AppError(ErrorCodes.VALIDATION_FAILED, `--engine must be memory | postgres, got "${engine}".`, 400, { engine });
}

function parsePayload(raw: unknown): Record<string, unknown> {
  if (raw === undefined) return { note: 'queue add demo payload — sample data' };
  const text = String(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `--payload is not valid JSON: ${(error as Error).message}`, 400, {
      got: text.slice(0, 120),
    });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, '--payload must be one JSON object.', 400, {});
  }
  return parsed as Record<string, unknown>;
}

/** `lumen queue add <kind> [--payload <json>] [--role] [--action] [--key] [--engine]` */
async function queueAdd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const kind = String(opts['kind']);
  const engine = await engineFrom(opts, ctx);
  const input: NewTicket = {
    kind,
    payload: parsePayload(opts['payload']),
    role: opts['role'] === undefined ? 'cli' : String(opts['role']),
    action: opts['action'] === undefined ? kind : String(opts['action']),
    idempotencyKey: opts['key'] === undefined ? undefined : String(opts['key']),
  };
  const counters = await engine.store.counters(engine.store.now().toISOString());
  const admission = await admitThroughShutter(engine.store, input, { depth: counters.pending + counters.inFlight });
  if (json) {
    process.stdout.write(
      `${JSON.stringify({
        admitted: admission.admitted,
        ticket_id: admission.ticket?.id ?? null,
        state: admission.ticket?.state ?? null,
        shed: admission.shed ?? null,
      })}\n`,
    );
  } else if (admission.admitted) {
    process.stdout.write(`admitted ${admission.ticket?.id} (${kind}) — ${admission.assessment.signal}\n`);
  } else {
    process.stdout.write(`SHED ${admission.ticket?.id}: ${admission.assessment.signal}\n`);
  }
  await engine.flush();
  return admission.admitted ? 0 : 1;
}

/** `lumen queue drain [--engine] [--batch N] [--max N] [--handler ok|fail|flaky]` */
async function queueDrain(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const simulate = String(opts['handler'] ?? 'ok');
  if (!['ok', 'fail', 'flaky'].includes(simulate)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, '--handler must be ok | fail | flaky.', 400, { got: simulate });
  }
  const handler = async (ticket: ClaimedTicket) => {
    if (simulate === 'fail') throw new Error('simulated permanent provider failure (sample data)');
    // flaky = "fails its first attempt, succeeds on the retry after the backoff".
    // `ticket.attempts` is the count BEFORE this attempt, so 0 means first try.
    // Keying the dice on the row keeps the demo deterministic — no hidden RNG.
    if (simulate === 'flaky' && ticket.attempts === 0) throw new Error('simulated transient timeout (sample data)');
    return { simulated: simulate, kind: ticket.kind };
  };
  const report = await drainQueue(
    { store: engine.store, workerId: `cli-${process.pid}`, handler, breaker: engine.breaker, batch: Number(opts['batch'] ?? 25) },
    { maxTickets: Number(opts['max'] ?? 1000) },
  );
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else {
    process.stdout.write(
      `drain(${engine.label}): ${report.processed} claimed over ${report.ticks} tick(s) — done ${report.done}, retried ${report.retried}, dead ${report.dead}, breaker-deferred ${report.breakerDeferred}, in-progress-deferred ${report.inProgressDeferred} (stopped: ${report.stoppedBy})\n`,
    );
  }
  await engine.flush();
  // Dead letters are a human's to-do, not this command's failure; exit 1 says
  // "look at the DLQ", which a Friday rehearsal greps for.
  return report.dead > 0 ? 1 : 0;
}

/** `lumen queue metrics [--engine] [--force-depth N (demo override)]` — the four numbers. */
async function queueMetricsCmd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const metrics = await queueMetrics(engine.store, engine.breaker);
  if (opts['forceDepth'] !== undefined) {
    const demo = Number(opts['forceDepth']);
    if (!Number.isFinite(demo) || demo < 0) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, '--force-depth must be a number ≥ 0 (sample-data demo override).', 400, {});
    }
    metrics.depth = demo;
  }
  const assessment = assessShutter({ depth: metrics.depth });
  const alerts = alertsFor(metrics);
  if (json) process.stdout.write(`${JSON.stringify({ ...metrics, alerts, shutter: assessment })}\n`);
  else {
    process.stdout.write(`${formatQueueMetrics(metrics)}\n`);
    process.stdout.write(
      `shutter: ${assessment.engaged ? `ENGAGED (retry after ${assessment.retryAfterMs} ms)` : 'not engaged'} — ${assessment.signal}\n`,
    );
  }
  return alerts.length > 0 ? 1 : 0;
}

/** `lumen queue replay <qkt-id> [--engine]` */
async function queueReplay(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const result = await engine.replayTicket(String(opts['qktId']));
  process.stdout.write(json ? `${JSON.stringify(result)}\n` : `replayed ${result.id} → state ${result.state}\n`);
  await engine.flush();
  return 0;
}

/** Registrar — `commands/index.ts` appends `registerQueue` to `commandModules` (Part 10). */
export function registerQueue(cli: Command, ctx: CliContext): void {
  const queue = cli.command('queue').description('tickets, drain, the four numbers, dead-letter replay');

  queue
    .command('add')
    .argument('<kind>', 'ticket kind, e.g. notify:email')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .option('--payload <json>', 'ticket payload, one JSON object')
    .option('--role <role>', 'part of the idempotency key material', 'cli')
    .option('--action <action>', 'part of the idempotency key material')
    .option('--key <key>', 'explicit caller-chosen idempotency key')
    .action(async (kind: string, opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueAdd({ ...opts, kind }, ctx, Boolean(global['json'])));
    });

  queue
    .command('drain')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .option('--batch <n>', 'tickets claimed per tick (1..100)', '25')
    .option('--max <n>', 'stop after N tickets', '1000')
    .option('--handler <mode>', 'ok | fail | flaky — simulated provider (sample data)', 'ok')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueDrain(opts, ctx, Boolean(global['json'])));
    });

  queue
    .command('metrics')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .option('--force-depth <n>', 'demo-only depth override (sample data)')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueMetricsCmd(opts, ctx, Boolean(global['json'])));
    });

  queue
    .command('replay')
    .argument('<qkt-id>', 'dead ticket to re-queue for a human-fixed retry')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .action(async (qktId: string, opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueReplay({ ...opts, qktId }, ctx, Boolean(global['json'])));
    });
}

/** Run this file directly (`tsx src/commands/queue.ts metrics …`) before Part 10 wires the CLI. */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig({ ...loadDotEnvFile(), ...process.env });
  const ctx: CliContext = {
    config,
    log: childLogger('cli.queue'),
    getDb: () => createDb(config.databaseUrl),
    setExitCode: (code: 0 | 1 | 2) => {
      process.exitCode = code;
    },
  };
  const standalone = new Command('lumen');
  registerQueue(standalone, ctx);
  standalone
    .parseAsync(process.argv.slice(2), { from: 'user' })
    .then(async () => {
      process.exitCode = process.exitCode ?? 0;
    })
    .catch((error: unknown) => {
      const e = error instanceof AppError ? error : null;
      if (e) {
        process.stderr.write(`lumen queue ${e.isPolicyBlock ? 'BLOCKED' : 'ERROR'} ${e.code}: ${e.message}\n`);
        process.exitCode = e.isPolicyBlock ? 1 : 2;
      } else {
        process.stderr.write(`lumen queue ERROR: ${(error as Error)?.message ?? String(error)}\n`);
        process.exitCode = 2;
      }
    });
}

/** Type re-exports kept for consumers that branch on breaker state read from the CLI. */
export type { BreakerState };
```

Two lines belong in `app/src/commands/index.ts` to make the subcommand reachable through `src/cli.ts`:
`registerQueue` goes in the import list at the top and in the `commandModules` array. That file is the
single registration list for every domain (Part 02's `registerDb`, Part 02's `registerVersion`, and from
here on one entry per part); its complete contents, with everything Parts 06, 07 and 08 add, are printed
in Step 8.6. Until a registrar is listed, the same commands still run standalone through the file's own
entry point: `npx tsx src/commands/queue.ts queue add notify:email`.

### The Verification

Admit one ticket, drain it against a simulated outage until it dies, log the death, and replay it —
start with a clean tray so the numbers are yours:

```bash
export LUMEN_DATA_DIR=/tmp/lumen-cli && rm -rf /tmp/lumen-cli && mkdir -p /tmp/lumen-cli
cd app && npx tsx src/cli.ts queue add notify:email --payload '{"to":"never@nope.test","ticket":"OH-0021"}'
npx tsx src/cli.ts queue drain --handler fail   # ok | fail | flaky
```

Expected output (each drain makes one pass and returns; the ticket spends an attempt each time):

```text
admitted qkt-0001 (notify:email) — Queue is healthy (0 of 5000). Admitting.
drain(memory:/tmp/lumen-cli/queue-state.json): 1 claimed over 2 tick(s) — done 0, retried 1, dead 0, breaker-deferred 0, in-progress-deferred 0 (stopped: empty)
exit=0
```

```bash
npx tsx src/cli.ts queue metrics
python3 - <<'PY'
import json
t = json.load(open('/tmp/lumen-cli/queue-state.json'))['tickets'][0]
print({k: t[k] for k in ['id', 'kind', 'state', 'attempts', 'maxAttempts', 'breakerState']})
PY
```

Expected output:

```text
depth=1  oldest_age=2.0s  dlq=0  breaker=closed
shed=0  observed_at=2026-12-21T16:57:02.291Z
status: boring (good)
shutter: not engaged — Queue is healthy (1 of 5000). Admitting.
{'id': 'qkt-0001', 'kind': 'notify:email', 'state': 'pending', 'attempts': 1, 'maxAttempts': 5, 'breakerState': 'closed'}
```

Four more drains (the waits are real clock time, so space them out) and the ticket is parked, with
`dead 1` making the command exit **1**:

```bash
for i in 1 2 3 4; do sleep 5; npx tsx src/cli.ts queue drain --handler fail; done
npx tsx src/cli.ts queue metrics
```

Expected output:

```text
drain(memory:/tmp/lumen-cli/queue-state.json): 1 claimed over 2 tick(s) — done 0, retried 1, dead 0, breaker-deferred 0, in-progress-deferred 0 (stopped: empty)
drain(memory:/tmp/lumen-cli/queue-state.json): 1 claimed over 2 tick(s) — done 0, retried 1, dead 0, breaker-deferred 0, in-progress-deferred 0 (stopped: empty)
drain(memory:/tmp/lumen-cli/queue-state.json): 1 claimed over 2 tick(s) — done 0, retried 1, dead 0, breaker-deferred 0, in-progress-deferred 0 (stopped: empty)
drain(memory:/tmp/lumen-cli/queue-state.json): 1 claimed over 2 tick(s) — done 0, retried 0, dead 1, breaker-deferred 0, in-progress-deferred 0 (stopped: empty)
depth=0  oldest_age=0.0s  dlq=1  breaker=closed
shed=0  observed_at=2026-12-21T16:56:04.569Z
status: boring (good)
shutter: not engaged — Queue is healthy (0 of 5000). Admitting.
```

Give the dead letter a witness in the Scribe's book, then replay it and let it finish (Part 07 builds the
ledger commands; the one line below is enough here):

```bash
npx tsx src/cli.ts ledger append --actor "worker:cli" --action "queue.dead_letter" \
  --subject-type queue_ticket --subject-id qkt-0001 \
  --payload '{"kind":"notify:email","reason":"provider unreachable on OH-0021"}'
npx tsx src/cli.ts queue replay qkt-0001
npx tsx src/cli.ts queue drain --handler ok --json
npx tsx src/cli.ts queue metrics --json
```

Expected output:

```text
appended led-0001 (seq 1) — hash c14c392bd408… prev 000000000000…
replayed qkt-0001 → state pending
exit=0
{"ticks":2,"processed":1,"done":1,"retried":0,"dead":0,"breakerDeferred":0,"inProgressDeferred":0,"idleTicks":1,"stoppedBy":"empty"}
exit=0
{"depth":0,"oldestAgeMs":0,"deadLetterCount":0,"breaker":"closed","observedAt":"2026-12-21T16:56:15.882Z","shedCount":0,"alerts":[],"shutter":{"engaged":false,"depth":0,"threshold":5000,"retryAfterMs":30000,"signal":"Queue is healthy (0 of 5000). Admitting."}}
```

The replay did not re-charge anybody: `replayDeadLetter` kept the ticket's `idempotency_key`, so the
second trip through `withIdempotency` had the stored result available and the handler ran once in total.

**If it fails:**

* `error: unknown command 'queue'` — `app/src/commands/index.ts` is missing the import, the array entry,
  or both. `npx tsx src/cli.ts --help` must list `queue` under *Commands*.
* `lumen ERROR ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:5433` — you asked for `--engine postgres`
  without Part 01's container. `docker compose up -d` in `app/` and check `docker compose ps`, or drop the
  flag and use the default tray.
* `Only dead tickets can be replayed; qkt-0001 is in state pending` with exit **2** — right message, worth
  knowing why: `replay` applies only to the dead pile, and a 400 `VALIDATION_FAILED` is not in
  `isPolicyBlock`'s set (403/409/422/429), so the CLI reports it as a runtime error. Part 10's route layer
  is where 400-vs-409 is reconciled for HTTP.
* A tray file written by an older build can restart its id counter and collide
  (*fake store id collision at qkt-0001*). `rm $LUMEN_DATA_DIR/queue-state.json` and start clean: refusing
  to overwrite a promise is the store being correct.

## Step 6.7 — Rehearse the Worst Friday, in 107 Milliseconds

### The Target

One test file that replays the incident at three scales — one ticket, one burst, one outage — and a full
green run of the queue suite with no database, no network and no waiting.

### The Concept

**What it is.** A *rehearsal* is a failure you schedule. The book's Friday drill is exactly this file:
break the queue on purpose, watch the breaker trip, watch the dead-letter fill, watch yourself recover in
order, with reasons. The tests are the drill compressed into 107 ms so it happens on every commit rather
than on the one Friday nobody wanted to spend.

**Why these fifteen and not fifty.** FlashMart had 200,000 queued notifications against a provider
throttled at 4,000 requests/minute, and one customer charged 3 times. A unit test does not need 200,000
rows to prove the sentence fails and the fix holds; it needs the *shape*. So the suite has three
representative sizes: **one** ticket retried through a flaky transport (which reproduces the 3 charges
exactly, if you forget to forward the key, and exactly **1** charge if you don't); a **burst of 80**
submissions of one order (which collapse to one key, one provider call, 80 done tickets — the
200,000-shaped burst at a scale your laptop can assert on); and a **load of 5,001** tickets, which is the
shutter's own threshold, so the refusal path is proven against the real number rather than a toy one.

**The trick that makes it fast and honest.** Time is a variable, not a wall. One mutable `clockMs` feeds
both the fake store's `now()` and the breaker's `now`, so `advance(30_001)` moves the cool-off window
forward in zero real milliseconds, and a 24-hour retention test costs the same 24 hours plus one
millisecond. The `random: () => 0` injection makes jitter deterministic. If a test had to sleep, it would
either be skipped or be flaky, and a flaky queue test reads exactly like a flaky queue.

**When to stop adding to this file.** When a case needs a second service to exist. These tests assert
*semantics* (what does a claim guarantee? what does a key do? when does a ticket die?); they cannot assert
*latching* under real row locks, which is a database property — `buildClaimSql` is asserted textually here,
and the behaviour it buys is exercised in Part 11's integration run against the container.

### The Implementation

**File:** `app/tests/queue.test.ts`

```typescript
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
```

### The Verification

The suite itself, and then the two gates the rest of the series checks before anything merges:

```bash
cd app && npx vitest run tests/queue.test.ts && npx tsc --noEmit -p tsconfig.json && echo TSC_CLEAN
```

Expected output:

```text
 RUN  v2.1.8 /workspace/opc-os/app

 ✓ tests/queue.test.ts (15 tests) 107ms

 Test Files  1 passed (1)
      Tests  15 passed (15)
   Start at  00:57:18
   Duration  689ms (transform 230ms, setup 0ms, collect 274ms, tests 107ms, environment 0ms, prepare 103ms)

TSC_CLEAN
```

And the whole Phase-M3 slice, from the repository root — this is the command Part 11's `lumen check` will
run, and the one Vera Lin asks you to paste into a pull request:

```bash
cd app && npx vitest run tests/queue.test.ts tests/ledger.test.ts tests/memory.test.ts tests/evals.test.ts tests/cost.test.ts
```

Expected output — 77 tests: queue 15, ledger 12, memory 21, evals 14, cost 15 (the last four files are
this part's neighbours in Parts 07 and 08; on a fresh checkout run Part 06's own file on its own if the
others have not landed yet):

```text
 ✓ tests/queue.test.ts (15 tests) 53ms
 ✓ tests/memory.test.ts (21 tests) 13ms
 ✓ tests/cost.test.ts (15 tests) 10ms
 ✓ tests/evals.test.ts (14 tests) 12ms
 ✓ tests/ledger.test.ts (12 tests) 4ms

 Test Files  5 passed (5)
      Tests  77 passed (77)
   Start at  00:30:07
   Duration  1.25s
```

**If it fails:**

* `drainWithClock: a ticket can never become due — the test asked the impossible` — something left a
  ticket `pending` with a `next_retry_at` the advanced clock never reaches, which is what happens when a
  retry computes its due time from `0` instead of from the injected clock. Check `processTicket`'s
  `nextRetryAt: new Date(store.now().getTime() + waitMs)`.
* `expected 1 to be 3` on `gw.charges` in the *old system* case — you "fixed" the harness so the key
  reaches the provider, erasing the bug the test exists to reproduce. That case runs with
  `forwardKey = false`, and §13.1's "charged 3 times" must happen on schedule.
* `AssertionError: expected [] to have a length of 80` in the burst case — tickets never settled, usually
  because a threshold was configured with a toy number. The burst runs against §13.1 values on purpose:
  80 is below the shutter, one key collapses the work, and all 80 rows reach `done`.

## Deep Dive & Reference

**The trade-offs, honestly.** None of these are free, and a conductor has to be able to say what was paid.

| Decision | What it buys | What it costs | Where the seam shows |
|---|---|---|---|
| Queue in PostgreSQL, no Redis/Kafka | One stateful service; one backup; `SKIP LOCKED` gives safe multi-worker claims; queue and evidence sit in the same transaction-shaped world | Throughput ceiling is your database's; no fan-out subscriptions; `claimPending` is a hot table under real load (§13.1's 200,000-row burst is a sizing exercise, not a demo) | `QueueStore` is nine methods. A bus becomes a new implementation of the port, not a rewrite of `worker.ts` |
| Content-addressed key `sha256(role\|action\|canonicalJson(payload))` | "Same key, different payload" is arithmetically impossible; a client that resends blindly gets deduplicated for free | A caller *cannot* re-issue a corrected order under the same identity — fixing a payload means a new key, hence a new promise | `IdempotencyRequest.key` is optional; supply one and `IDEMPOTENCY_CONFLICT` becomes reachable (that is the point of Maya's rule about fresh charges under old keys) |
| Caller-chosen keys, allowed | Cross-system idempotency: the provider's own order id, a webhook delivery id, `sent-0005` semantics across services | You now own key hygiene: `KEY_PATTERN` is 8–128 chars of `[A-Za-z0-9._:-]`; anything looser is a future collision report | `normalise()` in `idempotency.ts` decides which of the two worlds you are in |
| 24 h result retention | Bounded table; retry storms, weekend reconciliations and a next-morning replay all land inside one window | A genuinely late retry after 24 h is a *second* execution, legally. Provider-side dedupe (forwarding the same key) is the backstop | `IDEMPOTENCY_RETENTION_MS`, `expires_at`, and `purgeExpiredIdempotencyRecords` |
| Breaker 3 / 30 s / 1 probe, per dependency | Stops amplifying an outage in 3 calls; one probe keeps recovery automatic | A flapping provider that succeeds 1-in-4 never trips (consecutive, not rate-based); state is per-process | `queue_ticket.breaker_state` is the column that carries the belief to the console; `BREAKER_DEFER_FALLBACK_MS` when the snapshot has no remaining window |
| Shutter sheds instead of dropping | The customer gets `429`, `QUEUE_SHED`, and a `retry_after_ms`; you get a countable `shed` row | Every shed is a refusal you must explain to a human; depth is measured from counters, so a stale read can admit one ticket past the ceiling | `SHUTTER_MAX_RETRY_AFTER_MS` caps the politeness at 5 minutes — beyond that, a person must act, not a client |
| `max_attempts = 5`, then dead-letter | A finite, reviewable list; a sentence in `last_error` instead of a stack dump; the incident's fifth call never happens | Five attempts × backoff means a ticket can sit for ~21 s before dying, so "dead" is not "fast". Dead letters are only safe if someone reads them (DLQ > 25 → same-day review) | `deadLetterReason()` wording, `replayDeadLetter()` (budget reset, key kept), `recordDeadLetterEntry()` |
| In-memory store as reference semantics | Everything above is testable in milliseconds, on a train, with no server | It is not a database: no row locks, no unique index, and its JSON snapshot is a dev tray, not evidence | `fake.ts` header states the tie-break rule; `serialize()`/`hydrate()` are marked as extras beyond the port |

**Constants introduced in this part** (all from ECOSYSTEM-SPEC §13.1, quoted rather than memorised):

| Constant | File | Value | Meaning |
|---|---|---|---|
| `DEFAULT_MAX_ATTEMPTS` | `app/src/queue/claim.ts` | 5 | attempts before dead-lettering |
| `IDEMPOTENCY_RETENTION_MS` | `app/src/queue/claim.ts` | 86 400 000 | 24 h result window |
| `DEFAULT_CLAIM_BATCH` / `MAX_CLAIM_BATCH` | `app/src/queue/claim.ts` | 25 / 100 | per-claim bound; > 100 throws |
| `BREAKER_FAILURE_THRESHOLD` | `app/src/queue/breaker.ts` | 3 | consecutive failures to open |
| `BREAKER_COOL_OFF_MS` | `app/src/queue/breaker.ts` | 30 000 | how long it stays open |
| `BREAKER_HALF_OPEN_PROBES` | `app/src/queue/breaker.ts` | 1 | tickets allowed to test recovery |
| `SHUTTER_DEPTH_THRESHOLD` | `app/src/queue/shutter.ts` | 5 000 | depth above which the shutter engages |
| `SHUTTER_BASE_RETRY_AFTER_MS` / `SHUTTER_MAX_RETRY_AFTER_MS` | `app/src/queue/shutter.ts` | 30 000 / 300 000 | the polite wait, and its ceiling |
| `OLDEST_AGE_ALERT_MS` | `app/src/queue/metrics.ts` | 90 000 | oldest due ticket before the console shouts |
| `DLQ_REVIEW_THRESHOLD` | `app/src/queue/metrics.ts` | 25 | dead letters before same-day review |
| `RETRY_DELAY_BASE_MS` / `RETRY_DELAY_CAP_MS` / `RETRY_JITTER_MAX_MS` | `app/src/queue/worker.ts` | 500 / 30 000 / 250 | the backoff shape |
| `BREAKER_DEFER_FALLBACK_MS` / `IN_PROGRESS_DEFER_MS` | `app/src/queue/worker.ts` | 1 000 / 2 000 | waits for the two deferral outcomes |
| `DEPTH_ALERT_THRESHOLD` | `app/src/queue/metrics.ts` | 5 000 | restated in the report payload |
| `IDEMPOTENCY_IN_PROGRESS` | `app/src/queue/idempotency.ts` | code | another worker holds the key |
| `BREAKER_OPEN` | `app/src/queue/breaker.ts` | code | refused without calling |
| `QUEUE_SHED` | `app/src/queue/shutter.ts` | code | refused at the door, 429 |

`IDEMPOTENCY_CONFLICT` is the one code of this part that lives in the shared registry
(`app/src/errors.ts`, §4.1). The other three are exported as string constants by the modules that raise
them, because this part does not own that shared file: the wire contract is unchanged (`AppError.code` is
a string, SCREAMING_SNAKE_CASE as specified), but `ErrorCodes` in `src/errors.ts` does **not** list them
today. Say so out loud before Part 10 generates an error-code reference page from that object.

**Environment variables this part reads.**

| Variable | Read by | Default | Effect |
|---|---|---|---|
| `LUMEN_DATA_DIR` | `app/src/config.ts` → `commands/queue.ts` | `../data` | where `queue-state.json` (the memory tray), `ledger.jsonl`, `memory-store.json`, `eval-last-run.json` and `cost-entries.jsonl` live |
| `LUMEN_DATABASE_URL` | `config.ts` → `createDb` | `postgres://lumen:lumen@localhost:5433/lumen` | the Postgres engine's connection |
| `LUMEN_LOG_LEVEL` | `logging.ts` (and `--log-level`, which overrides it) | `info` | breaker and shutter transitions are logged at `warn`/`info` through `childLogger` |
| `LUMEN_PORT` | `config.ts` | 3001 | the API that will expose the queue routes in Part 10 |
| `--database-url` | `src/cli.ts` | — | per-run override, beats the environment |

**CLI surface added by this part** (every flag accepts the global `--json`, `--log-level`, `--database-url`;
exit 0 success, 1 policy block, 2 runtime error):

| Command | Flags | Prints | Exit |
|---|---|---|---|
| `lumen queue add <kind>` | `--payload <json>`, `--role`, `--action`, `--key`, `--engine memory\|postgres` | `admitted qkt-000N (kind) — Queue is healthy (5 of 5000). Admitting.` or `SHED …` | 0 admitted, 1 shed |
| `lumen queue drain` | `--batch <n>`, `--max <n>`, `--handler ok\|fail\|flaky`, `--engine` | one drain line with done/retried/dead/deferred counts | 0 clean, 1 if dead letters appeared |
| `lumen queue metrics` | `--force-depth <n>` (sample-data override), `--engine` | the four numbers, shed count, alert list, shutter assessment | 0 boring, 1 on any alert |
| `lumen queue replay <qkt-id>` | `--engine` | `replayed qkt-0004 → state pending` | 0, or a refusal if the ticket is not `dead` |

**HTTP surface** — §13.5's queue endpoints are the same domain objects one layer up; `src/server.ts` and the
mounting of `POST /api/v1/queue/tickets`, `GET /api/v1/queue/metrics`,
`POST /api/v1/queue/tickets/:id/replay` (plus `queueDepth` inside `GET /api/v1/health`) land in **Part 10**,
which owns the route plugins. Read them off `createPostgresQueueStore` and `queueMetrics`: the routes are
allowed to be thin because everything interesting already happens in the modules above.

**Metrics you should chart on day one.** `depth`, `oldestAgeMs`, `deadLetterCount`, `breaker` (the four),
plus `shedCount`. Their trip points are 5,000 / 90 s / 25 / ≠ closed. A fifth number,
`last_error` text, is what turns a metric into an incident review: `lumen queue metrics` answers *is it
boring*, and the dead-letter rows answer *whose promise is parked and why*.


## Where This Lands In The Website

On the portal, this file is `/tutorials/part-06` — the Tutorial Hub renders the status banner as chips,
turns every `**File:**` fence into a tabbed code block with a copy button, and keeps the four
step-checkboxes per target in the same progress store the Book Reader and Workbook use
(`website/src/features/tutorialhub`, fed by `website/scripts/sync-content.mjs`, which copies
`tutorials/part-*.md` into `website/public/content/tutorials/`). The practice-3 cartoon from the registry,
`assets/cartoons/hawker-queue.png` (a queue with paper tickets) sits next to the FlashMart timeline, and
`assets/figures/fig-07-queue-lifecycle.png` — ticket, shutter, breaker, dead-letter — is the diagram the
part's ASCII picture in Step 6.1 is built from.

On **`/sim`**, the Lumen Grid challenge **`ch-6` — Survive the flash sale** is this part in game form
(spec §7 pairs Part 06 with it, §12 gives the deck `ch-1 … ch-8`): you press **Flash sale burst**, the
inbox chute dumps cubes faster than the Gatekeeper station can clear them, and you win by keeping the
four HUD numbers boring. The HUD's `queueDepth`, `oldestAgeTicks`, `deadLetters` and `breaker` fields are
`depth`, `oldestAgeMs`, `deadLetterCount` and `breaker` here, with `shutter` derived from
`shouldShutter`; `flash_sale_burst` and `provider_outage` in the event deck are the two rows of §13.1 you
are actually defending against, and the scoring term `dead_letters_abandoned × 8` is why a DLQ you never
open costs you a grade. Watch the telemetry when you let a burst through without a shutter: cubes pile up,
`oldestAgeTicks` climbs past the 90-second line, and the score drops for promises you are still holding
but cannot keep.

Next: [Part 07 — Caged Memory and the Hash Ledger](./part-07-caged-memory-hash-ledger.md), where the
same hashes start protecting what the company *knows* instead of what it owes, and Vera Lin finally asks
for the evidence.

