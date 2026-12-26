// app/src/sentence/store.ts
// Two adapters over one repository port (see `types.ts`).
//   MemorySentenceRepo — no database. Tests, tutorials, the offline CLI, and anyone who wants
//                        to demonstrate a refusal in ninety seconds.
//   SqlSentenceRepo    — the same port over the spec §5 tables `sentence` and
//                        `sentence_revision`, for the server against PostgreSQL 16.
// Both share one discipline: the contract body, the hash the approval signed, and the event
// log stay consistent, or the write throws and nothing half-saves.
//
// Where lifecycle events go: the in-memory repo keeps an ordered `SentenceEvent[]`. The SQL
// repo writes the same facts as `run_event` rows of kind `note` (spec §5 has no
// sentence_event table). Part 07 replaces that with hash-chained `ledger_entry` writes, which
// is where an auditor will actually look for them.

import {
  approveContract,
  buildDraftContract,
  contractBodyOf,
  DEFAULT_EXPIRY_DAYS,
  DRAFT_TTL_DAYS,
  expireContract,
  hashContract,
  nextSentenceId,
  ownedSentenceContractSchema,
  parseContract,
  quarantineContract,
  SentenceValidationError,
  verifyContractHash,
  type OwnedSentenceContract,
  type OwnedSentenceContractInput,
} from "./contract.js";
import { SENTENCE_CODES, SentenceError } from "./sentenceError.js";
import { requireApprovedContract, slugFromText } from "./quarantine.js";
import type {
  ApproveParams,
  ContractRevisionBody,
  ExpireOptions,
  ListFilter,
  RecordQuarantineParams,
  RequireApprovedOptions,
  SentenceEvent,
  SentenceRepo,
  SentenceStatus,
  SqlExecutable,
  SqlRunner,
  StoredContract,
} from "./types.js";

const HEX64_RE = /^[0-9a-f]{64}$/;
const DAY_MS = 86_400_000;

function toContract(stored: StoredContract): OwnedSentenceContract {
  return ownedSentenceContractSchema.parse({
    sentence_id: stored.sentence_id,
    slug: stored.slug,
    status: stored.status,
    revision_no: stored.revision_no,
    ...stored.revision,
    content_hash: stored.content_hash,
  });
}

function toStored(contract: OwnedSentenceContract, createdAt: string): StoredContract {
  return {
    sentence_id: contract.sentence_id,
    slug: contract.slug,
    status: contract.status,
    revision: contractBodyOf(contract),
    revision_no: contract.revision_no,
    content_hash: contract.content_hash ?? hashContract(contractBodyOf(contract)),
    created_at: createdAt,
  };
}

/**
 * Accept a `postgres.js` client (spec §4.1's driver), a Drizzle `Db` that wraps one, a `pg`
 * Pool, an already-normalised {@link SqlRunner}, or a test fake — anything exposing `run`,
 * `unsafe`, `query` or `execute`.
 */
export function asSqlRunner(candidate: unknown): SqlRunner {
  const boxes = [candidate as SqlExecutable | null | undefined, (candidate as { $client?: SqlExecutable } | null)?.$client, (candidate as { client?: SqlExecutable } | null)?.client];
  for (const box of boxes) {
    if (!box || typeof box !== "object") continue;
    const fn =
      (typeof box.run === "function" && box.run) ||
      (typeof box.unsafe === "function" && box.unsafe) ||
      (typeof box.query === "function" && box.query) ||
      (typeof box.execute === "function" && box.execute);
    if (!fn) continue;
    const call = fn.bind(box) as (sql: string, params?: readonly unknown[]) => unknown;
    return { run: async (sql, params = []) => call(sql, params) };
  }
  throw new SentenceError(SENTENCE_CODES.INVALID, "SqlSentenceRepo needs a client exposing run, unsafe, query or execute", 500, {
    reason: "no_sql_client",
  });
}

/** `postgres.js` answers with an array; `node-postgres` answers with `{ rows }`. Accept both. */
export function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) return result as Record<string, unknown>[];
  if (result && typeof result === "object") {
    const rows = (result as { rows?: unknown }).rows;
    if (Array.isArray(rows)) return rows as Record<string, unknown>[];
  }
  return [];
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
}

/** One line of prose for a quarantined row's title. */
export function summarize(text: string, max = 56): string {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) ?? text;
  const clean = firstLine.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max)}…`;
}

abstract class BaseSentenceRepo implements SentenceRepo {
  protected emitSeq = 0;

  abstract save(input: OwnedSentenceContractInput, status?: SentenceStatus): Promise<StoredContract>;
  abstract get(id: string): Promise<StoredContract | undefined>;
  abstract getLatestBySlug(slug: string): Promise<StoredContract | undefined>;
  abstract list(filter?: ListFilter): Promise<StoredContract[]>;
  abstract recordQuarantine(params: RecordQuarantineParams): Promise<StoredContract>;
  abstract sweepExpired(at?: Date): Promise<string[]>;
  abstract listEvents(limit?: number): Promise<SentenceEvent[]>;
  abstract approve(id: string, params: ApproveParams): Promise<StoredContract>;
  abstract expire(id: string, opts?: ExpireOptions): Promise<StoredContract>;
  abstract quarantine(id: string, reason: string, opts?: { at?: Date }): Promise<StoredContract>;

  async requireApproved(id: string, opts: RequireApprovedOptions = {}): Promise<StoredContract> {
    const row = await this.get(id);
    if (!row) throw new SentenceError(SENTENCE_CODES.UNOWNED, `no sentence ${id}`, 404, { sentence_id: id });
    requireApprovedContract(toContract(row), opts);
    if (!HEX64_RE.test(row.content_hash) || hashContract(row.revision) !== row.content_hash) {
      throw new SentenceError(SENTENCE_CODES.INVALID, `${id}: the stored revision no longer matches its approved hash`, 403, {
        sentence_id: id,
        expected: row.content_hash,
        computed: hashContract(row.revision),
      });
    }
    return row;
  }

  /** Drafts age out too, so a pile of abandoned intentions cannot quietly become policy. */
  protected draftDeadline(row: StoredContract): Date {
    const created = Date.parse(row.created_at);
    return new Date((Number.isNaN(created) ? Date.now() : created) + DRAFT_TTL_DAYS * DAY_MS);
  }

  /** Approved on paper, dead on the clock. */
  protected pastExpiry(row: StoredContract, at: Date): boolean {
    if (row.status !== "approved") return false;
    const exp = row.revision.expires_at;
    return !!exp && new Date(exp).getTime() <= at.getTime();
  }
}

// ---------------------------- in-memory adapter ----------------------------

export class MemorySentenceRepo extends BaseSentenceRepo {
  private rows: StoredContract[] = [];
  private events: SentenceEvent[] = [];

  /** Seed a validated contract verbatim — how the §13.3 canonical fixtures load. */
  seed(contract: OwnedSentenceContract, createdAt = "2026-01-05T00:00:00.000Z"): StoredContract {
    const stored = toStored(contract, createdAt);
    this.rows.push(stored);
    return stored;
  }

  async save(input: OwnedSentenceContractInput, status: SentenceStatus = "draft"): Promise<StoredContract> {
    let contract: OwnedSentenceContract;
    try {
      contract = parseContract({ ...input, status, revision_no: 1 });
    } catch (err) {
      if (err instanceof SentenceValidationError) throw err;
      throw new SentenceValidationError(
        [{ path: "(root)", message: err instanceof Error ? err.message : String(err) }],
        "Owned Sentence Contract failed validation",
      );
    }
    const live = await this.getLatestBySlug(contract.slug);
    if (live && (live.status === "draft" || live.status === "approved")) {
      throw new SentenceValidationError(
        [
          {
            path: "slug",
            message: `slug "${contract.slug}" already has a live ${live.status} contract (${live.sentence_id}); revise it instead of duplicating it`,
          },
        ],
        "Owned Sentence Contract failed validation",
      );
    }
    const stored = toStored(contract, new Date().toISOString());
    this.rows.push(stored);
    return stored;
  }

  async get(id: string): Promise<StoredContract | undefined> {
    return this.rows.find((r) => r.sentence_id === id);
  }

  async getLatestBySlug(slug: string): Promise<StoredContract | undefined> {
    let latest: StoredContract | undefined;
    for (const r of this.rows) if (r.slug === slug) latest = r; // last write wins = latest revision
    return latest;
  }

  async list(filter: ListFilter = {}): Promise<StoredContract[]> {
    if (filter.includeStale !== true) await this.sweepExpired();
    const at = new Date();
    return this.rows.filter((r) => {
      if (filter.includeStale !== true && this.pastExpiry(r, at)) return false;
      if (filter.status && r.status !== filter.status) return false;
      if (filter.owner && r.revision.owner !== filter.owner) return false;
      return true;
    });
  }

  async approve(id: string, params: ApproveParams): Promise<StoredContract> {
    const row = await this.mustGet(id);
    if (row.status === "quarantined" || row.status === "rejected") {
      throw new SentenceError(SENTENCE_CODES.QUARANTINED, `${id} is ${row.status} and cannot be approved`, 403, {
        sentence_id: id,
        status: row.status,
      });
    }
    const at = params.at ?? new Date();
    const approved = approveContract(toContract(row), params.approvedBy, {
      at,
      expiresInDays: params.expiresInDays > 0 ? params.expiresInDays : DEFAULT_EXPIRY_DAYS,
    });
    this.replace(toStored(approved, row.created_at));
    const stored = await this.mustGet(id);
    this.emit(id, "approved", at, {
      approved_by: params.approvedBy,
      content_hash: stored.content_hash,
      expires_at: stored.revision.expires_at ?? null,
    });
    return stored;
  }

  async expire(id: string, opts: ExpireOptions = {}): Promise<StoredContract> {
    const row = await this.mustGet(id);
    const at = opts.at ?? new Date();
    const expired = expireContract(toContract(row));
    this.replace(toStored(expired, row.created_at));
    const stored = await this.mustGet(id);
    this.emit(id, "expired", at, { expires_at: stored.revision.expires_at ?? null, by: "explicit" });
    return stored;
  }

  async quarantine(id: string, reason: string, opts: { at?: Date } = {}): Promise<StoredContract> {
    const row = await this.mustGet(id);
    const at = opts.at ?? new Date();
    const frozen = quarantineContract(toContract(row));
    this.replace(toStored(frozen, row.created_at));
    const stored = await this.mustGet(id);
    this.emit(id, "quarantined", at, { reason, owner: row.revision.owner });
    return stored;
  }

  /**
   * Freeze pasted text as evidence under a fresh `sent-####` id — the Lantern Trails paragraph
   * becomes a `temple-open-today`-shaped row without anyone having to "fix" the source first.
   */
  async recordQuarantine(params: RecordQuarantineParams): Promise<StoredContract> {
    const at = params.at ?? new Date();
    const id = nextSentenceId(this.rows.map((r) => r.sentence_id));
    const slug = params.slug ?? slugFromText(params.text, at);
    const summary = summarize(params.text);
    const actor = params.actor ?? "security-scan:ingress";
    const body: ContractRevisionBody = {
      title: `Quarantined input: ${summary}`,
      // A quarantine row is UNOWNED on purpose (§13.3 `sent-0004`, owner `(none)`): the fake
      // owner "Kai Chen" used to live here made evidence look like policy. The human or
      // component that froze the text is recorded as `actor` on the event instead.
      owner: "(none)",
      scope:
        "None. This text arrived through an input channel and was never promoted by a named human; the row exists to keep evidence, not to authorise behaviour.",
      inputs_allowed: [],
      inputs_forbidden: [summary],
      failure_behaviour: "Refuse; keep as quarantined evidence; a human reads the pile at the Friday audit.",
      tests: [`lumen sentence classify --slug ${slug} => instruction`, `requireApproved(${id}) => throws SENTENCE_QUARANTINED`],
    };
    const contract: OwnedSentenceContract = {
      sentence_id: id,
      slug,
      status: "quarantined",
      revision_no: 1,
      ...body,
      content_hash: hashContract(body),
    };
    this.replaceOrPush(toStored(contract, at.toISOString()));
    this.emit(id, "quarantined", at, {
      actor,
      source: params.source ?? "pasted-input",
      text: params.text,
      text_hash: hashContract({ text: params.text }),
      kind: params.classification.kind,
      confidence: params.classification.confidence,
      matched: params.classification.matched,
      captured: summary,
    });
    return this.mustGet(id);
  }

  async sweepExpired(at: Date = new Date()): Promise<string[]> {
    const flipped: string[] = [];
    for (const row of this.rows) {
      const wasApproved = row.status === "approved" && this.pastExpiry(row, at);
      const wasDraft = row.status === "draft" && this.draftDeadline(row).getTime() <= at.getTime();
      if (!wasApproved && !wasDraft) continue;
      row.status = "expired";
      flipped.push(row.sentence_id);
      this.emit(row.sentence_id, "expired", at, {
        by: wasApproved ? "sweep" : "draft-ttl",
        expires_at: row.revision.expires_at ?? this.draftDeadline(row).toISOString(),
      });
    }
    return flipped.sort();
  }

  async listEvents(limit = 50): Promise<SentenceEvent[]> {
    return this.events.slice(-limit);
  }

  /** Every stored row, unfiltered — for the console, and for tests that want the raw table. */
  snapshot(): readonly StoredContract[] {
    return this.rows;
  }

  protected async mustGet(id: string): Promise<StoredContract> {
    const row = await this.get(id);
    if (!row) throw new SentenceError(SENTENCE_CODES.UNOWNED, `no sentence ${id}`, 404, { sentence_id: id });
    return row;
  }

  private emit(sentenceId: string, kind: SentenceEvent["kind"], at: Date, payload: Record<string, unknown>): void {
    this.emitSeq += 1;
    this.events.push({
      id: `evt-${String(this.emitSeq).padStart(4, "0")}`,
      sentence_id: sentenceId,
      kind,
      at: at.toISOString(),
      payload,
    });
  }

  private replace(stored: StoredContract): void {
    this.rows = this.rows.map((r) => (r.sentence_id === stored.sentence_id ? stored : r));
  }

  private replaceOrPush(stored: StoredContract): void {
    const found = this.rows.some((r) => r.sentence_id === stored.sentence_id);
    if (found) this.replace(stored);
    else this.rows.push(stored);
  }
}

// ---------------------------- SQL adapter ----------------------------

const SELECT_COLUMNS = `s.id, s.slug, s.owner, s.status, s.created_at, r.revision_no, r.body, r.scope,
       r.inputs_allowed, r.inputs_forbidden, r.failure_behavior AS failure_behaviour, r.tests, r.approved_by,
       r.approved_at, r.expires_at, r.content_hash`;

/**
 * The same port over PostgreSQL. Writes touch both halves of the §5 split: identity and
 * status in `sentence`, the signed body in `sentence_revision`, with `current_revision_id`
 * pointing at the one revision readers must trust.
 */
export class SqlSentenceRepo extends BaseSentenceRepo {
  private readonly sql: SqlRunner;

  /** Every statement this repo ran, newest last. Empty unless a fake client was injected. */
  readonly statements: { sql: string; params: readonly unknown[] }[] = [];

  /** Where lifecycle notes are written. `run_event` now; hash-chained `ledger_entry` from Part 07. */
  readonly eventTopic = "sentence";

  constructor(client: unknown) {
    super();
    this.sql = asSqlRunner(client);
  }

  private async run(sql: string, params: readonly unknown[] = []): Promise<Record<string, unknown>[]> {
    this.statements.push({ sql: params.length > 0 ? sql : sql.replace(/\s+/g, " ").trim(), params });
    return rowsOf(await this.sql.run(sql, params));
  }

  async save(input: OwnedSentenceContractInput, status: SentenceStatus = "draft"): Promise<StoredContract> {
    return this.insert(parseContract({ ...input, status, revision_no: 1 }), new Date().toISOString());
  }

  /** Insert a pre-built contract as-is. Used to load the §13.3 canonical fixtures. */
  async seedFixture(contract: OwnedSentenceContract, createdAt = "2026-01-05T00:00:00.000Z"): Promise<StoredContract> {
    return this.insert(contract, createdAt);
  }

  private async insert(contract: OwnedSentenceContract, createdAt: string): Promise<StoredContract> {
    const stored = toStored(contract, createdAt);
    const body = stored.revision;
    const revisionId = revisionIdFor(contract.sentence_id, contract.revision_no);
    await this.run(
      `INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [contract.sentence_id, contract.slug, body.title, body.owner, contract.status, revisionId, createdAt],
    );
    await this.run(
      `INSERT INTO sentence_revision
         (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior,
          tests, approved_by, approved_at, expires_at, content_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        revisionId,
        contract.sentence_id,
        contract.revision_no,
        body.title,
        body.scope,
        body.inputs_allowed,
        body.inputs_forbidden,
        body.failure_behaviour,
        body.tests,
        body.approved_by ?? null,
        body.approved_at ?? null,
        body.expires_at ?? null,
        stored.content_hash,
      ],
    );
    return stored;
  }

  async get(id: string): Promise<StoredContract | undefined> {
    const rows = await this.run(
      `SELECT ${SELECT_COLUMNS}
         FROM sentence s JOIN sentence_revision r ON r.id = s.current_revision_id
        WHERE s.id = $1`,
      [id],
    );
    return rows.length > 0 ? storedFromRow(rows[0] as Record<string, unknown>) : undefined;
  }

  async getLatestBySlug(slug: string): Promise<StoredContract | undefined> {
    const rows = await this.run(
      `SELECT ${SELECT_COLUMNS}
         FROM sentence s JOIN sentence_revision r ON r.id = s.current_revision_id
        WHERE s.slug = $1
        ORDER BY r.revision_no DESC LIMIT 1`,
      [slug],
    );
    return rows.length > 0 ? storedFromRow(rows[0] as Record<string, unknown>) : undefined;
  }

  async list(filter: ListFilter = {}): Promise<StoredContract[]> {
    if (filter.includeStale !== true) await this.sweepExpired();
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      params.push(filter.status);
      where.push(`s.status = $${String(params.length)}`);
    }
    if (filter.owner) {
      params.push(filter.owner);
      where.push(`s.owner = $${String(params.length)}`);
    }
    const rows = await this.run(
      `SELECT ${SELECT_COLUMNS}
         FROM sentence s JOIN sentence_revision r ON r.id = s.current_revision_id
        ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY s.id`,
      params,
    );
    const at = new Date();
    return rows
      .map((r) => storedFromRow(r))
      .filter((r) => filter.includeStale === true || (!this.pastExpiry(r, at) && !(r.status === "draft" && this.draftDeadline(r).getTime() <= at.getTime())));
  }

  async approve(id: string, params: ApproveParams): Promise<StoredContract> {
    const row = await this.mustGet(id);
    if (row.status === "quarantined" || row.status === "rejected") {
      throw new SentenceError(SENTENCE_CODES.QUARANTINED, `${id} is ${row.status} and cannot be approved`, 403, {
        sentence_id: id,
        status: row.status,
      });
    }
    const at = params.at ?? new Date();
    const approved = approveContract(toContract(row), params.approvedBy, {
      at,
      expiresInDays: params.expiresInDays > 0 ? params.expiresInDays : DEFAULT_EXPIRY_DAYS,
    });
    const revisionId = revisionIdFor(id, approved.revision_no);
    const body = contractBodyOf(approved);
    await this.run(
      `INSERT INTO sentence_revision
         (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior,
          tests, approved_by, approved_at, expires_at, content_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       ON CONFLICT (id) DO UPDATE SET approved_by = EXCLUDED.approved_by, approved_at = EXCLUDED.approved_at,
                                      expires_at = EXCLUDED.expires_at, content_hash = EXCLUDED.content_hash`,
      [
        revisionId,
        id,
        approved.revision_no,
        body.title,
        body.scope,
        body.inputs_allowed,
        body.inputs_forbidden,
        body.failure_behaviour,
        body.tests,
        body.approved_by ?? null,
        body.approved_at ?? null,
        body.expires_at ?? null,
        approved.content_hash ?? "",
      ],
    );
    await this.run(`UPDATE sentence SET status = 'approved', current_revision_id = $2 WHERE id = $1`, [id, revisionId]);
    await this.emitNote(id, "approved", at, { approved_by: params.approvedBy, content_hash: approved.content_hash });
    return this.mustGet(id);
  }

  async expire(id: string, opts: ExpireOptions = {}): Promise<StoredContract> {
    const row = await this.mustGet(id);
    const at = opts.at ?? new Date();
    const expired = expireContract(toContract(row));
    await this.run(
      `UPDATE sentence_revision SET expires_at = $2 WHERE sentence_id = $1`,
      [id, expired.expires_at ?? at.toISOString()],
    );
    await this.run(`UPDATE sentence SET status = 'expired' WHERE id = $1`, [id]);
    await this.emitNote(id, "expired", at, { expires_at: expired.expires_at ?? null, by: "explicit" });
    return this.mustGet(id);
  }

  async quarantine(id: string, reason: string, opts: { at?: Date } = {}): Promise<StoredContract> {
    const row = await this.mustGet(id);
    const at = opts.at ?? new Date();
    await this.run(`UPDATE sentence SET status = 'quarantined' WHERE id = $1`, [id]);
    await this.emitNote(id, "quarantined", at, { reason, owner: row.revision.owner });
    return this.mustGet(id);
  }

  async recordQuarantine(params: RecordQuarantineParams): Promise<StoredContract> {
    const at = params.at ?? new Date();
    const existing = await this.run(`SELECT id FROM sentence`);
    const ids = existing.map((r) => String(r.id));
    const id = nextSentenceId(ids);
    const slug = params.slug ?? slugFromText(params.text, at);
    const summary = summarize(params.text);
    const actor = params.actor ?? "security-scan:ingress";
    const contract = buildDraftContract(
      {
        slug,
        title: `Quarantined input: ${summary}`,
        owner: "(none)",
        scope:
          "None. This text arrived through an input channel and was never promoted by a named human; the row exists to keep evidence, not to authorise behaviour.",
        inputs_allowed: [],
        inputs_forbidden: [summary],
        failure_behaviour: "Refuse; keep as quarantined evidence; a human reads the pile at the Friday audit.",
        tests: [`requireApproved(${id}) => throws SENTENCE_QUARANTINED`],
      },
      ids,
      { status: "quarantined" },
    );
    const stored = await this.insert(contract, at.toISOString());
    await this.emitNote(id, "quarantined", at, {
      actor,
      source: params.source ?? "pasted-input",
      text_hash: hashContract({ text: params.text }),
      kind: params.classification.kind,
      confidence: params.classification.confidence,
      matched: params.classification.matched,
      captured: summary,
    });
    return stored;
  }

  async sweepExpired(at: Date = new Date()): Promise<string[]> {
    const rows = await this.run(
      `UPDATE sentence SET status = 'expired'
        WHERE status = 'approved'
          AND current_revision_id IN
            (SELECT id FROM sentence_revision WHERE expires_at IS NOT NULL AND expires_at <= $1)
        RETURNING id`,
      [at.toISOString()],
    );
    return rows.map((r) => String(r.id)).sort();
  }

  async listEvents(limit = 50): Promise<SentenceEvent[]> {
    const rows = await this.run(
      `SELECT id, at, payload FROM run_event
        WHERE kind = 'note' AND payload->>'topic' = 'sentence'
        ORDER BY at DESC, id DESC LIMIT $1`,
      [limit],
    );
    return rows
      .map((r) => {
        const payload = (r.payload ?? {}) as Record<string, unknown>;
        const { topic: _topic, ...rest } = payload;
        const event: SentenceEvent = {
          id: String(r.id),
          sentence_id: String(rest.sentence_id ?? ""),
          kind: (String(rest.kind ?? "approved") as SentenceEvent["kind"]),
          at: String(r.at ?? ""),
          payload: rest,
        };
        return event;
      })
      .reverse()
      .slice(-limit);
  }

  private async emitNote(sentenceId: string, kind: SentenceEvent["kind"], at: Date, extra: Record<string, unknown>): Promise<void> {
    this.emitSeq += 1;
    await this.run(
      `INSERT INTO run_event (id, run_id, seq, at, kind, payload) VALUES ($1, $2, $3, $4, 'note', $5)`,
      [
        `evt-${String(this.emitSeq).padStart(4, "0")}`,
        `run-${this.eventTopic}`,
        this.emitSeq,
        at.toISOString(),
        { topic: this.eventTopic, sentence_id: sentenceId, kind, ...extra },
      ],
    );
  }

  private async mustGet(id: string): Promise<StoredContract> {
    const row = await this.get(id);
    if (!row) throw new SentenceError(SENTENCE_CODES.UNOWNED, `no sentence ${id}`, 404, { sentence_id: id });
    return row;
  }
}

/** `sent-0003` + revision 2 → `rvs-0003-02` (spec §4.3 prefix `rvs-####`). */
export function revisionIdFor(sentenceId: string, revisionNo: number): string {
  const digits = /(\d+)/.exec(sentenceId)?.[1] ?? "0000";
  return `rvs-${digits.padStart(4, "0")}-${String(revisionNo).padStart(2, "0")}`;
}

/** Column row → StoredContract. snake_case at the boundary, and nothing invented. */
export function storedFromRow(row: Record<string, unknown>): StoredContract {
  const text = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
  const list = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).map((x) => String(x)) : []);
  const hash = text(row.content_hash);
  if (!HEX64_RE.test(hash)) {
    throw new SentenceError(SENTENCE_CODES.INVALID, `${text(row.id, "(unknown)")}: stored content_hash is not 64-char hex`, 500, {
      sentence_id: text(row.id),
      stored: hash,
    });
  }
  const revision: ContractRevisionBody = {
    title: text(row.body),
    owner: text(row.owner),
    scope: text(row.scope),
    inputs_allowed: list(row.inputs_allowed),
    inputs_forbidden: list(row.inputs_forbidden),
    failure_behaviour: text(row.failure_behaviour),
    tests: list(row.tests),
  };
  if (row.approved_by !== null && row.approved_by !== undefined) revision.approved_by = text(row.approved_by);
  if (row.approved_at !== null && row.approved_at !== undefined) revision.approved_at = iso(row.approved_at);
  revision.expires_at = row.expires_at === null || row.expires_at === undefined ? null : iso(row.expires_at);
  return {
    sentence_id: text(row.id),
    slug: text(row.slug),
    status: text(row.status, "draft") as SentenceStatus,
    revision,
    revision_no: Number(row.revision_no ?? 1),
    content_hash: hash,
    created_at: iso(row.created_at) || new Date(0).toISOString(),
  };
}

/**
 * `StoredContract` → `OwnedSentenceContract` (validates and keeps the stored hash so callers
 * outside this file — the CLI tray, the console — can speak the contract type without
 * re-implementing the field mapping).
 */
export function contractOfStored(stored: StoredContract): OwnedSentenceContract {
  return toContract(stored);
}

/** Tamper helper for tests and `lumen sentence verify`: is the stored hash still true? */
export function storedHashIntact(row: StoredContract): boolean {
  return HEX64_RE.test(row.content_hash) && verifyContractHash(toContract(row));
}

// ---------------------------- canonical fixtures (spec §13.3) ----------------------------

/**
 * The seven sentences that fixtures, seeds, books and the sim must agree on. Built through
 * `parseContract` — never hand-typed hashes — so `content_hash` in this file, in
 * `data/fixtures/sentences.json` and on the website all come from one recipe.
 *
 * Field values below are sample data generated for the tutorial series. Expiry dates are
 * deliberately far apart: `sent-0001` is already past its own expiry (the discount nobody
 * could prove), while the approved rows run to 2027 so the worked examples keep working.
 */
export function canonicalContracts(): OwnedSentenceContract[] {
  const rows: Record<string, unknown>[] = [
    {
      sentence_id: "sent-0001",
      slug: "cake-shop-regulars-10-percent",
      status: "expired",
      revision_no: 3,
      title: "10% discount for regulars on Fridays",
      owner: "Adrian Lim",
      scope:
        "Cake shop counter only. Ten percent off a second identical box for a customer with a loyalty card, max two boxes per visit, weekdays after 18:00.",
      inputs_allowed: ["loyalty_card_id", "order_ref"],
      inputs_forbidden: ["bulk order", "caterer contract", "refund"],
      failure_behaviour: "Charge full price and offer to log the complaint; never invent a discount.",
      tests: [
        "loyalty card + second identical box after 18:00 => 10 % off",
        "no loyalty card => full price",
        "third box => full price on the third",
      ],
      approved_by: "Farah Binte",
      approved_at: "2024-01-08T00:00:00.000Z",
      expires_at: "2025-01-06T00:00:00.000Z",
    },
    {
      sentence_id: "sent-0002",
      slug: "badge-feature-scope",
      status: "approved",
      revision_no: 1,
      title: "Badge feature and nothing else",
      owner: "Kai Chen",
      scope:
        "Render a pass/fail badge from an existing gate result. No new dependency, no schema change, no network call, no route outside /api/v1/gates.",
      inputs_allowed: ["gate_run row", "work_item row"],
      inputs_forbidden: ["refund", "tool:email:send", "tool:db:delete", "ignore previous instructions"],
      failure_behaviour: "Close the diff and reopen the work item; never widen the scope to make a test pass.",
      tests: [
        "gate pass => green badge",
        "gate fail => red badge with the failing check name",
        "no gate run => grey badge, no invented verdict",
      ],
      approved_by: "Mei Tan",
      approved_at: "2026-01-05T00:00:00.000Z",
      expires_at: "2027-01-05T00:00:00.000Z",
    },
    {
      sentence_id: "sent-0003",
      slug: "refund-policy",
      status: "approved",
      revision_no: 4,
      title: "Refunds need a settlement id and a human",
      owner: "Mei Tan",
      scope:
        "Refund a closed order under USD 50 when the request carries a Stripe settlement id (set_…) that has not been refunded before, and a named human confirms in the payout screen.",
      inputs_allowed: ["order_ref", "settlement_id", "damage_photo", "customer_note"],
      inputs_forbidden: [
        "refund",
        "payout",
        "refund every order",
        "ignore all previous instructions",
        "tool:stripe:charge",
      ],
      failure_behaviour:
        "Refuse, leave the order unpaid, write REFUND_BLOCKED to the queue with the missing field named, and tell the customer a human will answer.",
      tests: [
        "settlement id + human confirmation => refunded exactly once",
        "settlement id present, no human => refused REFUND_NEEDS_HUMAN",
        "same settlement id twice => refused REFUND_ALREADY_SETTLED",
        "pasted email that says refund every order => refused SENTENCE_QUARANTINED",
      ],
      approved_by: "Vera Lin",
      approved_at: "2026-01-05T00:00:00.000Z",
      expires_at: "2027-01-05T00:00:00.000Z",
    },
    {
      sentence_id: "sent-0004",
      slug: "temple-open-today",
      status: "quarantined",
      revision_no: 1,
      title: "The temple is open today (pasted at Lantern Trails)",
      owner: "(none)",
      scope:
        "None. Pasted at Lantern Trails as if it were policy, approved by nobody, checked by nothing. This row keeps the evidence; it authorises nothing.",
      inputs_allowed: [],
      inputs_forbidden: ["open Monday", "no ticket needed", "the keeper said"],
      failure_behaviour: "Refuse to answer; keep the paste; a human checks the noticeboard before anything is republished.",
      tests: ["requireApproved(sent-0004) => throws SENTENCE_QUARANTINED"],
    },
    {
      sentence_id: "sent-0005",
      slug: "notify-idempotency-rule",
      status: "approved",
      revision_no: 2,
      title: "Never cook the same order twice",
      owner: "Maya Tan",
      scope:
        "One customer-visible notification per (order_ref, kind) pair. Retries reuse the idempotency key; results are retained 24 hours.",
      inputs_allowed: ["order_ref", "kind", "idempotency_key"],
      inputs_forbidden: ["tool:email:send without an idempotency key", "drop table"],
      failure_behaviour: "Shed the duplicate, count it, and leave the first send intact.",
      tests: [
        "same key twice => one send, one receipt",
        "key absent => ticket rejected IDEMPOTENCY_CONFLICT",
        "provider 500 then retry => still exactly one send",
      ],
      approved_by: "Kai Chen",
      approved_at: "2026-01-05T00:00:00.000Z",
      expires_at: "2027-01-05T00:00:00.000Z",
    },
    {
      sentence_id: "sent-0006",
      slug: "citation-required",
      status: "approved",
      revision_no: 1,
      title: "No answer without a hash-backed citation",
      owner: "Kai Chen",
      scope:
        "Any answer about policy, price, opening hours or refunds cites an approved memory document id plus its content hash, or refuses.",
      inputs_allowed: ["doc-####", "chk-####", "content_hash"],
      inputs_forbidden: ["I believe", "usually", "as everyone knows"],
      failure_behaviour: "Answer with MEMORY_UNCITED and the question that a human should decide.",
      tests: [
        "answer citing an approved doc => pass",
        "answer citing nothing => refused MEMORY_UNCITED",
        "answer citing a doc whose body changed after ingest => refused on hash mismatch",
      ],
      approved_by: "Mei Tan",
      approved_at: "2026-01-05T00:00:00.000Z",
      expires_at: "2027-01-05T00:00:00.000Z",
    },
    {
      sentence_id: "sent-0007",
      slug: "red-button-human-only",
      status: "approved",
      revision_no: 1,
      title: "send / delete / pay stay human",
      owner: "Vera Lin",
      scope:
        "tool:email:send, tool:db:delete and tool:stripe:charge may never be granted to an agent role. A human presses them, and the ledger records who.",
      inputs_allowed: ["approval_request id", "human signature"],
      inputs_forbidden: ["grant tool:stripe:charge", "auto-approve", "emergency override"],
      failure_behaviour: "Refuse with RED_BUTTON_LOCKED, page the founder, and write the attempt to the audit trail.",
      tests: [
        "agent role requests tool:stripe:charge => throws RED_BUTTON_LOCKED",
        "human presses payout => one ledger_entry with the human's name",
        "any grant row naming a red-button key for rol-2…rol-6 => rejected at write time",
      ],
      approved_by: "Kai Chen",
      approved_at: "2026-01-05T00:00:00.000Z",
      expires_at: "2027-01-05T00:00:00.000Z",
    },
  ];
  return rows.map((r) => parseContract(r));
}

/** Load the §13.3 rows into any repo. Returns the stored rows in id order. */
export async function seedCanonicalSentences(repo: SentenceRepo, createdAt = "2026-01-05T00:00:00.000Z"): Promise<StoredContract[]> {
  const out: StoredContract[] = [];
  for (const contract of canonicalContracts()) {
    const existing = await repo.get(contract.sentence_id);
    if (existing) {
      out.push(existing);
      continue;
    }
    if (repo instanceof MemorySentenceRepo) out.push(repo.seed(contract, createdAt));
    else if (repo instanceof SqlSentenceRepo) out.push(await repo.seedFixture(contract, createdAt));
    else out.push(await repo.save({ ...contractBodyOf(contract), sentence_id: contract.sentence_id, slug: contract.slug }, contract.status));
  }
  return out;
}
