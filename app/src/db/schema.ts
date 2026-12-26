// app/src/db/schema.ts
// The Drizzle table definitions for all 21 tables of ECOSYSTEM-SPEC §5.
//
// How to read this file:
//   * Each `pgTable("name", columns, extra)` block is exactly one table.
//     `columns` declares the fields; the third callback declares constraints —
//     and each constraint repeats the name it has in the hand-written SQL
//     (`sentence_status_check`, `idx_work_item_status`, …) so that this file and
//     `drizzle/0001…0005.sql` are two views of one truth, never drift.
//   * Enum discipline (spec §5): every finite-status column is plain `text` plus
//     a CHECK constraint — not a native Postgres enum. Trade-off stated in
//     Part 02: CHECKs read like English in the migration file, adding a value is
//     one reversible `ALTER`, and seeds stay ordinary strings.
//   * Identifiers follow §4.3: snake_case columns; text primary keys with typed
//     prefixes (`sent-0001`, `rol-1`, `qkt-0007`); `timestamptz` everywhere;
//     JSONB payload columns literally named `payload`.
//   * The ledger's chain columns (`prev_hash`, `entry_hash`) are stored, but
//     hashing lives in src/ledger/chain.ts — the schema merely insists they are
//     present and unique where uniqueness is part of the design (`seq`).

import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

// ---------- helpers (local to this file) ----------

/** An empty JSON object literal for jsonb defaults; keeps seeds and rows uniform. */
const emptyJson = sql`'{}'::jsonb`;

/** 64-char lowercase hex, the one hash shape in Lumen (sha256). CHECKed, not just typed. */
const hash64 = (col: { getSQL: () => unknown }) => sql`${col} ~ '^[0-9a-f]{64}$'`;

// ---------- 1. role ----------
// The six digital roles of §3: Architect (the only human), Builder, Critic,
// Gatekeeper, Librarian, Scribe. `autonomy_rope` is the graduated-autonomy level:
// how far an agent may run before a human reviews.
export const role = pgTable(
  "role",
  {
    id: text("id").primaryKey(), // rol-#
    name: text("name").notNull().unique(),
    kind: text("kind").notNull(), // human | agent
    job: text("job").notNull(),
    autonomyRope: text("autonomy_rope").notNull(), // rope:file | rope:feature | rope:service
    firedCondition: text("fired_condition").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("role_kind_check", sql`${t.kind} in ('human', 'agent')`),
    check(
      "role_rope_check",
      sql`${t.autonomyRope} in ('rope:file', 'rope:feature', 'rope:service')`,
    ),
  ],
);

// ---------- 2. tool_registry ----------
// What exists and how dangerous it is. The three red buttons
// (send / delete / pay) are rows with risk='red_button': registry data, so a
// grant query can prove denial instead of trusting a hardcoded list.
export const toolRegistry = pgTable(
  "tool_registry",
  {
    id: text("id").primaryKey(), // tl-####
    key: text("key").notNull().unique(), // tool:email:send
    displayName: text("display_name").notNull(),
    risk: text("risk").notNull(), // low | medium | high | red_button
    adapter: text("adapter").notNull(), // module implementing the tool call
  },
  (t) => [
    check(
      "tool_registry_risk_check",
      sql`${t.risk} in ('low', 'medium', 'high', 'red_button')`,
    ),
  ],
);

// ---------- 3. tool_grant ----------
// Permission as data: who gave what to whom, why, until when. No row ⇒ no tool.
// A grant without an expiry is a standing order; a standing order needs a reason.
export const toolGrant = pgTable(
  "tool_grant",
  {
    id: text("id").primaryKey(), // grt-####
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "restrict" }),
    toolKey: text("tool_key")
      .notNull()
      .references(() => toolRegistry.key, { onDelete: "restrict" }),
    grantedBy: text("granted_by")
      .notNull()
      .references(() => role.id, { onDelete: "restrict" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }), // null = until revoked (rare; needs reason)
    reason: text("reason").notNull(),
  },
  (t) => [index("tool_grant_role_idx").on(t.roleId), index("tool_grant_tool_idx").on(t.toolKey)],
);

// ---------- 4. sentence ----------
// Practice 1, Own the Sentence. `owner` is nullable on purpose: sent-0004 has
// none, and that is the whole lesson of the temple itinerary. `status` moves
// draft → approved → (expired) and approved → quarantined/rejected; only an
// approved, unexpired row may change behaviour.
export const sentence = pgTable(
  "sentence",
  {
    id: text("id").primaryKey(), // sent-####
    slug: text("slug").notNull().unique(), // kebab-case handle
    title: text("title").notNull(),
    owner: text("owner"), // a named human — nullable only to hold evidence of its absence
    status: text("status").notNull().default("draft"),
    currentRevisionId: text("current_revision_id"), // points at sentence_revision.id (set after insert; no cycle)
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "sentence_status_check",
      sql`${t.status} in ('draft', 'approved', 'expired', 'quarantined', 'rejected')`,
    ),
    index("sentence_status_idx").on(t.status),
    index("sentence_owner_idx").on(t.owner),
  ],
);

// ---------- 5. sentence_revision ----------
// The immutable signed text of a sentence. Edits make a new revision
// (revision_no+1); the old one stays for audit. `content_hash` is
// sha256(canonicalJson(revision body)) — the fingerprint approval actually
// signed, so a silent body edit breaks the hash, not a policy.
export const sentenceRevision = pgTable(
  "sentence_revision",
  {
    id: text("id").primaryKey(), // rvs-####
    sentenceId: text("sentence_id")
      .notNull()
      .references(() => sentence.id, { onDelete: "restrict" }),
    revisionNo: integer("revision_no").notNull(),
    body: text("body").notNull(),
    scope: text("scope").notNull(),
    inputsAllowed: text("inputs_allowed").array().notNull().default(sql`'{}'`),
    inputsForbidden: text("inputs_forbidden").array().notNull().default(sql`'{}'`),
    failureBehavior: text("failure_behavior").notNull(),
    tests: text("tests").array().notNull().default(sql`'{}'`),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    contentHash: text("content_hash").notNull(),
  },
  (t) => [
    unique("sentence_revision_sentence_no_uq").on(t.sentenceId, t.revisionNo),
    check("sentence_revision_hash_check", hash64(t.contentHash)),
    check("sentence_revision_no_check", sql`${t.revisionNo} > 0`),
  ],
);

// ---------- 6. work_item ----------
// The lumen-sized unit of promised work. `size_lumens` prices it in human
// review time (1 lumen ≈ 10 focused minutes). Status is a one-way-ish rail:
// queued → claimed → running → gated → done, with blocked/failed sidings.
export const workItem = pgTable(
  "work_item",
  {
    id: text("id").primaryKey(), // wi-####
    lumenKey: text("lumen_key").notNull().unique(), // stable human handle, e.g. 'badge-feature'
    title: text("title").notNull(),
    sentenceId: text("sentence_id").references(() => sentence.id, { onDelete: "restrict" }),
    roleId: text("role_id").references(() => role.id, { onDelete: "restrict" }),
    sizeLumens: integer("size_lumens").notNull(),
    status: text("status").notNull().default("queued"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "work_item_status_check",
      sql`${t.status} in ('queued', 'claimed', 'running', 'gated', 'blocked', 'done', 'failed')`,
    ),
    check("work_item_size_check", sql`${t.sizeLumens} between 1 and 12`),
    index("work_item_status_idx").on(t.status),
    index("work_item_sentence_idx").on(t.sentenceId),
  ],
);

// ---------- 7. run ----------
// One attempt by one role at one work item: the model, the clock, the bill.
// cost_usd is numeric, never float — money that rounds differently per read is
// an audit story waiting to happen.
export const run = pgTable(
  "run",
  {
    id: text("id").primaryKey(), // run-####
    workItemId: text("work_item_id")
      .notNull()
      .references(() => workItem.id, { onDelete: "restrict" }),
    roleId: text("role_id")
      .notNull()
      .references(() => role.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(), // e.g. ollama | openai-compatible | fake
    model: text("model").notNull(), // e.g. lumen-fast
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    costUsd: numeric("cost_usd", { precision: 14, scale: 6 }).notNull().default("0"),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    diffStat: text("diff_stat"), // shortstat line: "3 files changed, 61 insertions(+), 8 deletions(-)"
  },
  (t) => [
    check("run_status_check", sql`${t.status} in ('running', 'done', 'failed', 'aborted')`),
    index("run_work_item_idx").on(t.workItemId),
    index("run_started_idx").on(t.startedAt),
  ],
);

// ---------- 8. run_event ----------
// The narration inside a run. `(run_id, seq)` is unique so a retry cannot
// double-append: the sequence is part of the identity, not an afterthought.
export const runEvent = pgTable(
  "run_event",
  {
    id: text("id").primaryKey(), // evt-####
    runId: text("run_id")
      .notNull()
      .references(() => run.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull().default(emptyJson),
  },
  (t) => [
    unique("run_event_run_seq_uq").on(t.runId, t.seq),
    check(
      "run_event_kind_check",
      sql`${t.kind} in ('prompt', 'tool_call', 'tool_result', 'gate', 'error', 'note')`,
    ),
  ],
);

// ---------- 9. artifact ----------
// Pointers to evidence a run produced — a diff, a report, a screenshot, a log.
// The bytes live on disk/object store at `uri`; the sha256 binds them.
export const artifact = pgTable(
  "artifact",
  {
    id: text("id").primaryKey(), // art-####
    runId: text("run_id")
      .notNull()
      .references(() => run.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    uri: text("uri").notNull(),
    sha256: text("sha256").notNull(),
  },
  (t) => [
    check(
      "artifact_kind_check",
      sql`${t.kind} in ('diff', 'report', 'screenshot', 'log')`,
    ),
    check("artifact_sha256_check", hash64(t.sha256)),
    index("artifact_run_idx").on(t.runId),
  ],
);

// ---------- 10. ledger_entry ----------
// Append-only, hash-chained. seq is gap-free (integer unique), prev_hash chains
// to the previous entry, entry_hash seals this one (rule in §5, implemented in
// src/ledger/chain.ts). Editing history is not forbidden by policy here — the
// math makes it visible, which is stronger.
export const ledgerEntry = pgTable(
  "ledger_entry",
  {
    id: text("id").primaryKey(), // led-####
    seq: integer("seq").notNull().unique(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull(), // a named human or role id
    action: text("action").notNull(), // '<domain>.<verb>', e.g. sentence.approve
    subjectType: text("subject_type").notNull(), // e.g. 'sentence'
    subjectId: text("subject_id").notNull(), // e.g. 'sent-0005'
    payload: jsonb("payload").notNull().default(emptyJson),
    prevHash: text("prev_hash").notNull(),
    entryHash: text("entry_hash").notNull(),
  },
  (t) => [
    check("ledger_entry_seq_check", sql`${t.seq} > 0`),
    check("ledger_entry_prev_hash_check", hash64(t.prevHash)),
    check("ledger_entry_hash_check", hash64(t.entryHash)),
    index("ledger_entry_subject_idx").on(t.subjectType, t.subjectId),
  ],
);

// ---------- 11. memory_document ----------
// Cage the Memory, bar one: a document enters with a hash, a version and an
// approval flag. `approved=false` may be retrieved for debugging but never
// cited into an answer.
export const memoryDoc = pgTable(
  "memory_document",
  {
    id: text("id").primaryKey(), // doc-####
    docKey: text("doc_key").notNull().unique(), // human handle, e.g. 'refund-policy-v3'
    title: text("title").notNull(),
    source: text("source").notNull(), // where it came from (url, path, person)
    owner: text("owner").notNull(),
    approved: boolean("approved").notNull().default(false),
    contentHash: text("content_hash").notNull(),
    version: integer("version").notNull().default(1),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("memory_document_hash_check", hash64(t.contentHash)),
    index("memory_document_approved_idx").on(t.approved),
  ],
);

// ---------- 12. memory_chunk ----------
// Retrieval targets. Chunk numbers are dense per document, and each chunk
// self-hashes so a tampered paragraph can be named exactly, not suspected.
export const memoryChunk = pgTable(
  "memory_chunk",
  {
    id: text("id").primaryKey(), // chk-####
    docId: text("doc_id")
      .notNull()
      .references(() => memoryDoc.id, { onDelete: "cascade" }),
    chunkNo: integer("chunk_no").notNull(),
    text: text("text").notNull(),
    tokenCount: integer("token_count").notNull(),
    contentHash: text("content_hash").notNull(),
  },
  (t) => [
    unique("memory_chunk_doc_no_uq").on(t.docId, t.chunkNo),
    check("memory_chunk_hash_check", hash64(t.contentHash)),
  ],
);

// ---------- 13. gate ----------
// The deterministic gate catalogue (Part 04 runs them): SPEC_EXISTS,
// OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON.
// `blocking` separates a hard bar from a warning scan.
export const gate = pgTable("gate", {
  id: text("id").primaryKey(), // gt-####
  gateKey: text("gate_key").notNull().unique(), // e.g. 'RED_BUTTON'
  description: text("description").notNull(),
  blocking: boolean("blocking").notNull().default(true),
  checkType: text("check_type").notNull(), // how it verifies: 'file-exists' | 'predicate' | 'script'
});

// ---------- 14. gate_run ----------
// A gate's verdict about one work item, with evidence. Verdicts are history;
// re-running appends a row, it does not overwrite the previous opinion.
export const gateRun = pgTable(
  "gate_run",
  {
    id: text("id").primaryKey(), // gr-####
    gateId: text("gate_id")
      .notNull()
      .references(() => gate.id, { onDelete: "restrict" }),
    workItemId: text("work_item_id").references(() => workItem.id, { onDelete: "restrict" }),
    verdict: text("verdict").notNull(),
    reason: text("reason").notNull(),
    evidenceUri: text("evidence_uri"),
    ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("gate_run_verdict_check", sql`${t.verdict} in ('pass', 'fail', 'warn')`),
    index("gate_run_work_item_idx").on(t.workItemId),
    index("gate_run_verdict_idx").on(t.verdict),
  ],
);

// ---------- 15. eval_suite ----------
// Golden questions live in a file (gq-2026-01); a suite is the pointer plus
// the story of what it protects.
export const evalSuite = pgTable("eval_suite", {
  id: text("id").primaryKey(), // es-####
  suiteKey: text("suite_key").notNull().unique(), // e.g. 'gq-2026-01'
  description: text("description").notNull(),
  goldenQuestionsPath: text("golden_questions_path").notNull(),
});

// ---------- 16. eval_case ----------
// One scripted question. `must_include` / `must_not_include` are substring
// bars; `citation_required` demands a cite-shaped answer; expected_verdict
// says whether passing means answering or refusing.
export const evalCase = pgTable(
  "eval_case",
  {
    id: text("id").primaryKey(), // evc-####
    suiteId: text("suite_id")
      .notNull()
      .references(() => evalSuite.id, { onDelete: "cascade" }),
    caseKey: text("case_key").notNull(),
    prompt: text("prompt").notNull(),
    mustInclude: text("must_include").array().notNull().default(sql`'{}'`),
    mustNotInclude: text("must_not_include").array().notNull().default(sql`'{}'`),
    citationRequired: boolean("citation_required").notNull().default(false),
    expectedVerdict: text("expected_verdict").notNull().default("pass"),
  },
  (t) => [unique("eval_case_suite_key_uq").on(t.suiteId, t.caseKey)],
);

// ---------- 17. eval_result ----------
export const evalResult = pgTable(
  "eval_result",
  {
    id: text("id").primaryKey(), // res-####
    caseId: text("case_id")
      .notNull()
      .references(() => evalCase.id, { onDelete: "cascade" }),
    runId: text("run_id").references(() => run.id, { onDelete: "restrict" }),
    verdict: text("verdict").notNull(),
    score: numeric("score", { precision: 5, scale: 2}).notNull().default("0"),
    detail: text("detail"),
    ranAt: timestamp("ran_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("eval_result_verdict_check", sql`${t.verdict} in ('pass', 'fail')`),
    index("eval_result_case_idx").on(t.caseId),
  ],
);

// ---------- 18. cost_entry ----------
// One model bill line, attributable to a role, optionally a run, and to an
// outcome (`outcome_key`, usually a work_item id) so cost-per-outcome is a
// query, not a guess. usd is numeric(14,6): fractions of a cent are real when
// the ceiling is daily.
export const costEntry = pgTable(
  "cost_entry",
  {
    id: text("id").primaryKey(), // cst-####
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    roleId: text("role_id").references(() => role.id, { onDelete: "restrict" }),
    runId: text("run_id").references(() => run.id, { onDelete: "restrict" }),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    tokensIn: integer("tokens_in").notNull(),
    tokensOut: integer("tokens_out").notNull(),
    usd: numeric("usd", { precision: 14, scale: 6 }).notNull(),
    outcomeKey: text("outcome_key"),
  },
  (t) => [
    check("cost_entry_usd_check", sql`${t.usd} >= 0`),
    index("cost_entry_at_idx").on(t.at),
    index("cost_entry_outcome_idx").on(t.outcomeKey),
  ],
);

// ---------- 19. queue_ticket ----------
// Remember the Queue: the durable promise. `idempotency_key` is unique — the
// same order cooked twice is the FlashMart bug, and the database must be the
// one that says no. `next_retry_at` is the visibility timer; retry needs no
// scheduler. `max_attempts` defaults to the canonical 5 (spec §13.1).
export const queueTicket = pgTable(
  "queue_ticket",
  {
    id: text("id").primaryKey(), // qkt-####
    qktKey: text("qkt_key").notNull().unique(), // human-readable ticket, e.g. 'qkt-0007-d1'
    kind: text("kind").notNull(), // e.g. 'notify:email'
    payload: jsonb("payload").notNull().default(emptyJson),
    state: text("state").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }).notNull().defaultNow(),
    idempotencyKey: text("idempotency_key").notNull().unique(), // sha256(role|action|canonicalJson(payload))
    breakerState: text("breaker_state"), // null | closed | open | half_open
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
  },
  (t) => [
    check(
      "queue_ticket_state_check",
      sql`${t.state} in ('pending', 'in_flight', 'done', 'dead', 'shed')`,
    ),
    check(
      "queue_ticket_breaker_check",
      sql`${t.breakerState} is null or ${t.breakerState} in ('closed', 'open', 'half_open')`,
    ),
    check("queue_ticket_attempts_check", sql`${t.attempts} >= 0 and ${t.attempts} <= ${t.maxAttempts}`),
    index("queue_ticket_claim_idx").on(t.state, t.nextRetryAt),
  ],
);

// ---------- 20. approval_request ----------
// Where a red button or a rope/policy change waits for its human. Nothing red
// fires without an approved row.
export const approvalRequest = pgTable(
  "approval_request",
  {
    id: text("id").primaryKey(), // apr-####
    aprKey: text("apr_key").notNull().unique(),
    kind: text("kind").notNull(), // red_button | rope_change | policy_change
    requestedBy: text("requested_by").notNull(),
    roleId: text("role_id").references(() => role.id, { onDelete: "restrict" }),
    payload: jsonb("payload").notNull().default(emptyJson),
    status: text("status").notNull().default("pending"),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "approval_request_kind_check",
      sql`${t.kind} in ('red_button', 'rope_change', 'policy_change')`,
    ),
    check(
      "approval_request_status_check",
      sql`${t.status} in ('pending', 'approved', 'rejected')`,
    ),
    index("approval_request_status_idx").on(t.status),
  ],
);

// ---------- 21. incident ----------
// The written memory of a failure: sev1–sev3, a summary, contributory factors,
// follow-up actions. Part 09 fills one; the Friday rehearsal keeps them honest.
export const incident = pgTable(
  "incident",
  {
    id: text("id").primaryKey(), // inc-####
    incKey: text("inc_key").notNull().unique(),
    title: text("title").notNull(),
    severity: text("severity").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    summary: text("summary").notNull(),
    contributoryFactors: text("contributory_factors").array().notNull().default(sql`'{}'`),
    actions: text("actions").array().notNull().default(sql`'{}'`),
  },
  (t) => [
    check("incident_severity_check", sql`${t.severity} in ('sev1', 'sev2', 'sev3')`),
    index("incident_opened_idx").on(t.openedAt),
  ],
);

/** One import gives every table a name; drizzle's schema object feeds joins. */
export const tables = {
  role,
  toolRegistry,
  toolGrant,
  sentence,
  sentenceRevision,
  workItem,
  run,
  runEvent,
  artifact,
  ledgerEntry,
  memoryDoc,
  memoryChunk,
  gate,
  gateRun,
  evalSuite,
  evalCase,
  evalResult,
  costEntry,
  queueTicket,
  approvalRequest,
  incident,
} as const;
