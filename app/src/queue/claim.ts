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
