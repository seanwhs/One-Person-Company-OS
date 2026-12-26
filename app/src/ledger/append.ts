import { AppError, ErrorCodes } from '../errors.js';

/** Part-07 addition to the machine-code registry in `src/errors.ts` (§4.1 wire shape). */
export const LEDGER_CHAIN_BROKEN = 'LEDGER_CHAIN_BROKEN';
import {
  genesis,
  entryHashesCorrectly,
  sealEntry,
  type LedgerEntry,
  type LedgerEntryCore,
  type JsonValue,
} from './chain.js';

/**
 * Writing the Scribe's book.
 *
 * One rule, from the role table in Book 1: the Scribe may *append*. It may never edit
 * history and it may never delete. This module is the only way anything in Lumen writes
 * the ledger, and notice what the `LedgerStore` port below does **not** have: no
 * `update`, no `delete`, no `set`, no `truncate`. The API cannot do the forbidden thing,
 * which beats an API that can do it and promises not to. (`app/drizzle` enforces the same
 * idea in SQL — the role `lumen` used at runtime gets INSERT and SELECT on
 * `ledger_entry`, never UPDATE/DELETE.)
 *
 * The chain itself (`canonicalJson`, `entryHash`, `genesis`) lives in `chain.ts` — every
 * entry is sealed as `entry_hash = sha256(prev_hash + canonicalJson(payload))` with the
 * previous entry's hash as `prev_hash`, and seq 1 starts from 64 zeros (§5, §13.1).
 */

/** Append and read. That is the entire authority of the Scribe. */
export interface LedgerStore {
  /** Every entry, ascending by `seq`. */
  listEntries(): Promise<LedgerEntry[]>;
  /** Add exactly one sealed entry. Implementations must reject duplicate `seq`. */
  appendEntry(entry: LedgerEntry): Promise<void>;
}

/** What a caller asks the Scribe to write down. */
export interface AppendInput {
  /** Who did it: a role id (`rol-1`), a person, or a process (`worker:flash-1`). */
  actor: string;
  /** What happened, as '<domain>.<verb>' per the §5 comment: `memory.anchor`, `queue.dead_letter`, ... */
  action: string;
  /** The kind of thing it happened to: `memory_document`, `queue_ticket`, ... */
  subjectType: string;
  /** Its id: `doc-0101`, `qkt-0007`, ... */
  subjectId: string;
  /** The evidence body. Anything JSON; canonicalised before hashing (see `chain.ts`). */
  payload: JsonValue;
  /** Override the write time; only fixtures and replays should need this. */
  at?: string;
  /** Override the `led-####` id; default is derived from `seq`. */
  id?: string;
}

export interface AppendOptions {
  now?: () => Date;
}

/** `led-0001`, `led-0002`, … the §4.3 identifier prefix, derived from the sequence. */
export function ledgerIdForSeq(seq: number): string {
  return `led-${String(seq).padStart(4, '0')}`;
}

/**
 * Append one entry. Returns the sealed row exactly as it was written.
 *
 * Before writing, the tail is re-checked: if the current last entry does not hash to
 * what it claims, the ledger has already been tampered with and we refuse to sign our
 * good page onto a bad one — `LEDGER_CHAIN_BROKEN`, with the offending seq in the details.
 * That is a cheap tripwire (one hash, O(1)); the full walk is `verifyLedger` in
 * `verify.ts`, run daily and before every audit bundle.
 */
export async function appendLedgerEntry(
  store: LedgerStore,
  input: AppendInput,
  options: AppendOptions = {},
): Promise<LedgerEntry> {
  if (!input.actor || !input.action || !input.subjectType || !input.subjectId) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      'A ledger entry needs an actor, an action, a subject type and a subject id — who did what to what.',
      400,
      { input: { actor: input.actor, action: input.action } },
    );
  }
  const entries = await store.listEntries();
  const last = entries.length > 0 ? entries[entries.length - 1] : undefined;
  if (last) {
    const prev = entries.length > 1 ? entries[entries.length - 2] : undefined;
    const tailOk = entryHashesCorrectly(last, prev ? prev.entryHash : genesis);
    if (!tailOk) {
      throw new AppError(
        LEDGER_CHAIN_BROKEN,
        `Refusing to append: the ledger's last entry (seq ${last.seq}) no longer hashes to what it claims. ` +
          'Run `lumen ledger verify` before anything else.',
        409,
        { first_broken_seq: last.seq, entry_id: last.id },
      );
    }
  }

  const seq = last ? last.seq + 1 : 1;
  const prevHash = last ? last.entryHash : genesis;
  const now = options.now ?? (() => new Date());
  const core: LedgerEntryCore = {
    id: input.id ?? ledgerIdForSeq(seq),
    seq,
    at: input.at ?? now().toISOString(),
    actor: input.actor,
    action: input.action,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    payload: input.payload,
  };
  const sealed = sealEntry(core, prevHash);
  await store.appendEntry(sealed);
  return sealed;
}

/** Anchor one memory document version — the "hash on arrival" moment (Book 1 ch. 9). */
export function anchorDocumentEntry(
  store: LedgerStore,
  anchor: { docKey: string; version: number; contentHash: string; title: string },
  options: AppendOptions = {},
): Promise<LedgerEntry> {
  return appendLedgerEntry(
    store,
    {
      actor: 'rol-6',
      action: 'memory.anchor',
      subjectType: 'memory_document',
      subjectId: anchor.docKey,
      payload: {
        doc_key: anchor.docKey,
        version: anchor.version,
        content_hash: anchor.contentHash,
        title: anchor.title,
      },
    },
    options,
  );
}

/** Record what the Librarian answered, with which cites — “an answer without a ledger entry is a rumour”. */
export function recordAnswerEntry(
  store: LedgerStore,
  answer: {
    question: string;
    answer: string;
    citations: string[];
    model: string;
    verdict: 'answered' | 'refused';
    costUsd?: number;
  },
  options: AppendOptions = {},
): Promise<LedgerEntry> {
  return appendLedgerEntry(
    store,
    {
      actor: 'rol-5',
      action: 'memory.answer',
      subjectType: 'memory_qa',
      subjectId: `qa-${answer.model}-queued`,
      payload: {
        question: answer.question,
        answer: answer.answer,
        citations: answer.citations,
        model: answer.model,
        verdict: answer.verdict,
        cost_usd: answer.costUsd ?? 0,
      },
    },
    options,
  );
}

/** Park a dead-lettered ticket in the book of record, with its reason. */
export function recordDeadLetterEntry(
  store: LedgerStore,
  ticket: { ticketId: string; kind: string; reason: string },
  workerId: string,
  options: AppendOptions = {},
): Promise<LedgerEntry> {
  return appendLedgerEntry(
    store,
    {
      actor: `worker:${workerId}`,
      action: 'queue.dead_letter',
      subjectType: 'queue_ticket',
      subjectId: ticket.ticketId,
      payload: { kind: ticket.kind, reason: ticket.reason },
    },
    options,
  );
}

/** Note a quarantine — the refusal must leave a trace, or it did not happen. */
export function recordQuarantineEntry(
  store: LedgerStore,
  doc: { docKey: string; version: number; reason: string },
  actor: string,
  options: AppendOptions = {},
): Promise<LedgerEntry> {
  return appendLedgerEntry(
    store,
    {
      actor,
      action: 'memory.quarantine',
      subjectType: 'memory_document',
      subjectId: doc.docKey,
      payload: { doc_key: doc.docKey, version: doc.version, reason: doc.reason },
    },
    options,
  );
}

/**
 * The test/dev ledger. Same shape as the Postgres table, kept live in an array so the
 * tamper tests can poke a payload directly — that is how we prove `verify` notices.
 */
export function createInMemoryLedger(): LedgerStore & { entries: LedgerEntry[] } {
  const entries: LedgerEntry[] = [];
  return {
    entries,
    async listEntries(): Promise<LedgerEntry[]> {
      return [...entries].sort((a, b) => a.seq - b.seq);
    },
    async appendEntry(entry: LedgerEntry): Promise<void> {
      if (entries.some((e) => e.seq === entry.seq)) {
        throw new RangeError(`ledger: duplicate seq ${entry.seq} rejected`);
      }
      entries.push({ ...entry });
    },
  };
}
