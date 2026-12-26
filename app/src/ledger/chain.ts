import { createHash } from 'node:crypto';

/**
 * The one canonical encoder used by the whole system. The ledger hash chain (Part 7) and
 * the idempotency key (Part 6) must agree, byte for byte, on what a payload "means".
 */

/** The `prev_hash` of seq 1. Sixty-four zeros, per ECOSYSTEM-SPEC §5 and §13.1. */
export const genesis: string = '0'.repeat(64);

/** A JSON value, expressed without `any`. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** Any object that can print itself as JSON (Date, and anything with a `toJSON`). */
type SelfDescribing = { toJSON?: () => unknown };

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/**
 * Serialise `value` deterministically: object keys sorted ascending, no insignificant
 * whitespace, UTF-8, array order preserved. Two payloads that mean the same thing always
 * produce one string, and two strings that differ by one comma produce different hashes.
 *
 * @throws TypeError on values JSON cannot carry (functions, symbols, BigInt, NaN, Infinity),
 *   on exotic objects, and on cycles. Silently dropping them would let two different
 *   payloads hash the same, which is exactly the bug a hash is supposed to prevent.
 */
export function canonicalJson(value: unknown): string {
  return encode(value, new WeakSet<object>());
}

function encode(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return 'null';

  const kind = typeof value;
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    const n = value as number;
    if (!Number.isFinite(n)) throw new TypeError(`canonicalJson: ${String(n)} has no JSON form`);
    return JSON.stringify(n);
  }
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'bigint' || kind === 'function' || kind === 'symbol' || kind === 'undefined') {
    throw new TypeError(`canonicalJson: cannot encode a ${kind}`);
  }

  const selfDescribing = value as SelfDescribing;
  if (typeof selfDescribing.toJSON === 'function') return encode(selfDescribing.toJSON(), seen);

  if (seen.has(value as object)) throw new TypeError('canonicalJson: cyclic structure');
  seen.add(value as object);

  let out: string;
  if (Array.isArray(value)) {
    out = `[${value.map((item) => encode(item, seen)).join(',')}]`;
  } else if (isPlainObject(value as object)) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    out = `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${encode(v, seen)}`).join(',')}}`;
  } else {
    throw new TypeError(`canonicalJson: cannot encode ${Object.prototype.toString.call(value)}`);
  }

  seen.delete(value as object);
  return out;
}

/** Lower-case hex sha256 of a UTF-8 string. Every hash in Lumen is this shape. */
export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** One row of `ledger_entry` (ECOSYSTEM-SPEC §5). snake_case in SQL, camelCase here. */
export interface LedgerEntry {
  id: string;
  seq: number;
  at: string;
  actor: string;
  action: string;
  subjectType: string;
  subjectId: string;
  payload: JsonValue;
  prevHash: string;
  entryHash: string;
}

/** The columns we hash: everything except the two hash columns themselves. */
export type LedgerEntryCore = Omit<LedgerEntry, 'prevHash' | 'entryHash'>;

/**
 * The object that is actually hashed: `{ head, body }`. Wrapping the columns — instead of
 * hashing `payload` alone, which is what a naive ledger does — means an editor who changes
 * only the timestamp, or the actor, or the sequence number, still breaks the hash.
 */
export function hashedPayload(core: LedgerEntryCore): JsonValue {
  return {
    head: {
      id: core.id,
      seq: core.seq,
      at: core.at,
      actor: core.actor,
      action: core.action,
      subject_type: core.subjectType,
      subject_id: core.subjectId,
    },
    body: core.payload,
  };
}

/**
 * `entry_hash = sha256(prev_hash + canonicalJson(payload))` — the rule from Book 1 §8 and
 * ECOSYSTEM-SPEC §5, where `payload` here is {@link hashedPayload}.
 */
export function entryHash(prevHash: string, payload: unknown): string {
  return sha256Hex(`${prevHash}${canonicalJson(payload)}`);
}

/** Sign one entry against the hash the chain currently ends at. Persists nothing. */
export function sealEntry(core: LedgerEntryCore, prevHash: string = genesis): LedgerEntry {
  return { ...core, prevHash, entryHash: entryHash(prevHash, hashedPayload(core)) };
}

/** Does this entry hash to what it claims, given the previous entry's hash? */
export function entryHashesCorrectly(entry: LedgerEntry, prevHash: string): boolean {
  const { prevHash: _p, entryHash: _e, ...core } = entry;
  return entry.entryHash === entryHash(prevHash, hashedPayload(core));
}
