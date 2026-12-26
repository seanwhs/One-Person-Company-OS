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
