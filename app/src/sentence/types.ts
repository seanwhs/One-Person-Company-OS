// app/src/sentence/types.ts
// The shared vocabulary of the sentence module: what a contract's lifecycle looks like,
// what the ingress classifier returns, what a repository must be able to do, and the tiny
// SQL port both stores share. This file imports nothing at runtime (types only), so it can
// sit at the bottom of the dependency graph: contract.ts, classify.ts, store.ts and
// quarantine.ts all read it, and it reads none of them.

import type { OwnedSentenceContract, OwnedSentenceContractInput } from "./contract.js";

/** Lifecycle of a contract, exactly the `sentence.status` enum of spec §5. */
export type SentenceStatus = "draft" | "approved" | "expired" | "quarantined" | "rejected";

/** Verdict of `classifyInput`: pasted text is data until a named human promotes it. */
export type ClassificationKind = "data" | "instruction";

/** The §13.4 classification triple. */
export interface Classification {
  kind: ClassificationKind;
  /** 0..1 — fraction of decisive signals; pure arithmetic, never a model's confidence. */
  confidence: number;
  /** Canonical rule ids that fired, e.g. ["CLS-01-injection-phrase", "CLS-12-urgency-pressure"]. */
  matched: string[];
}

/** The revision body exactly as stored: the fields an approval signs and hashes. Derived
 * from the parsed (post-default) contract type, so `inputs_allowed` and friends are arrays,
 * never `string[] | undefined`. */
export type ContractRevisionBody = Omit<
  OwnedSentenceContract,
  "sentence_id" | "slug" | "status" | "revision_no" | "content_hash"
>;

/** The full stored view: identity + status + one revision body + the hash it signed with. */
export interface StoredContract {
  /** `sent-####` (spec §4.3). */
  sentence_id: string;
  /** kebab-case identity, e.g. `refund-policy`. */
  slug: string;
  status: SentenceStatus;
  revision: ContractRevisionBody;
  revision_no: number;
  /** 64-char hex: sha256(canonicalJson(revision)). */
  content_hash: string;
  /** ISO-8601 UTC. */
  created_at: string;
}

/** One append-only observation about a sentence: approved / expired / quarantined / rejected. */
export interface SentenceEvent {
  /** `evt-####` (spec §4.3). */
  id: string;
  sentence_id: string;
  kind: "approved" | "expired" | "quarantined" | "rejected";
  at: string;
  payload: Record<string, unknown>;
}

export interface ApproveParams {
  approvedBy: string;
  expiresInDays: number;
  /** Injectable clock so tests are deterministic; defaults to now(). */
  at?: Date;
}

export interface RecordQuarantineParams {
  text: string;
  classification: Classification;
  source?: string;
  /** Who froze the text (a named human or the scanner component). Logged on the event; the frozen row itself stays unowned. */
  actor?: string;
  /** Human-chosen slug for the frozen evidence; otherwise `quarantine-####`. */
  slug?: string;
  at?: Date;
}

export interface ListFilter {
  status?: SentenceStatus;
  owner?: string;
  /** Include rows already past their own expiry. Default false: the clock wins. */
  includeStale?: boolean;
}

export interface ExpireOptions {
  /** Effective time written into the audit event; defaults to now(). */
  at?: Date;
  /** Sweep approved-but-aged rows first. Default true. */
  sweep?: boolean;
}

/** Outcome of asking a contract to authorise behaviour. Thrown by `requireApproved`. */
export interface RequireApprovedOptions {
  at?: Date;
  /** What the caller wanted to do, for the error message ("a refund of 24 dollars"). */
  what?: string;
}

/**
 * The persistence port of the sentence module. `store.ts` ships two adapters:
 * `MemorySentenceRepo` (tests, tutorials, offline CLI) and `SqlSentenceRepo` (the
 * `sentence` + `sentence_revision` tables of spec §5). Routes, CLI commands and the gate
 * engine speak only this port — nothing above the port knows which adapter is live.
 */
export interface SentenceRepo {
  /** Persist a new contract. `status` overrides exist for fixtures (§13.3 seeds). */
  save(input: OwnedSentenceContractInput, status?: SentenceStatus): Promise<StoredContract>;
  get(id: string): Promise<StoredContract | undefined>;
  getLatestBySlug(slug: string): Promise<StoredContract | undefined>;
  list(filter?: ListFilter): Promise<StoredContract[]>;
  approve(id: string, params: ApproveParams): Promise<StoredContract>;
  expire(id: string, opts?: ExpireOptions): Promise<StoredContract>;
  quarantine(id: string, reason: string, opts?: { at?: Date }): Promise<StoredContract>;
  /** Freeze freshly pasted text as evidence under a new `sent-####` id. */
  recordQuarantine(params: RecordQuarantineParams): Promise<StoredContract>;
  /** Throw with the §4.1 triple unless the row is approved, un-expired and hash-intact. */
  requireApproved(id: string, opts?: RequireApprovedOptions): Promise<StoredContract>;
  /** Mark every approved row whose expiry has passed as `expired`; return their ids. */
  sweepExpired(at?: Date): Promise<string[]>;
  listEvents(limit?: number): Promise<SentenceEvent[]>;
}

/**
 * The SQL port used by `SqlSentenceRepo`. Anything that can run a parameterised string
 * qualifies: a `postgres.js` client (spec §4.1's driver, via `unsafe`), a `Db` from
 * `src/db/index.ts` (via `execute`), a `node-postgres` client (via `query`), or a test fake.
 * `store.ts` turns any of them into an {@link SqlRunner} with `asSqlRunner`.
 */
export interface SqlExecutable {
  /** An already-normalised runner (what `asSqlRunner` returns) is accepted as-is. */
  run?: (sql: string, params?: readonly unknown[]) => unknown;
  unsafe?: (sql: string, params?: readonly unknown[]) => unknown;
  query?: (sql: string, params?: readonly unknown[]) => unknown;
  execute?: (sql: string, params?: readonly unknown[]) => unknown;
}

/** The normalised one-method port a store actually calls. */
export interface SqlRunner {
  run(sql: string, params?: readonly unknown[]): Promise<unknown>;
}
