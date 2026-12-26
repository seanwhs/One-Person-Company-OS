# Part 02 — Twenty-One Tables, Five Honest Migrations, the Canonical Seed, and `lumen db`

Status: Completed [Part 01] | Active: [Part 02] | Next: [Part 03]

**Book anchor:** Part 02 of *The One-Person Company OS* builds Chapter 4 (*System Architecture of Lumen*) of Book 1 and Lab 3 of Book 2 — the architecture becomes DDL here.
**Time budget:** ~120 minutes (it is the longest reading of the foundation, and the last one before behaviour starts).
**Prerequisites:** Parts [00](./part-00-introduction.md) and [01](./part-01-scaffold-and-docker.md) — the scaffold, the door, and a healthy `lumen-pg` container are required.
**Previous:** [Part 01](./part-01-scaffold-and-docker.md) · **Next:** [Part 03](./part-03-owned-sentence-contracts.md)

> Mei Tan did not trust anyone's memory, including her own — especially her own.
> So she wrote the rules down where the machines would hold her to them: the
> contract, the schema, the ledger. The gate was just her handwriting, executed.

Book 1's chapter 4 says the architecture fits one page. This part makes that
page *executable*: the 21 tables of `ECOSYSTEM-SPEC` §5 as a Drizzle schema a
programmer can join against, as SQL a database admin can read, and as a seeded
sample the books, the portal, and the simulator all draw from without one of
them quietly inventing data.

## Step 2.1 — All Twenty-One Tables, in One Readable File

### The Target

`app/src/db/schema.ts` exists, typechecks, and you can explain every design
choice it makes: the identifier shapes, the CHECK-discipline, and where each
table of §5 lives in the file.

### The Concept

**What it is.** A *schema* is the database's list of tables and rules — what
columns exist, what values are legal. Drizzle is an ORM (Object-Relational
Mapper) whose style here is "SQL-shaped TypeScript": you describe tables once
in code, and every later query is written against that description with full
types. Drizzle is not an *abstraction away* from SQL — it is a typed handle on
it; the migrations (Step 2.2) remain plain SQL.

Why text primary keys like `sent-0002` instead of auto-increment numbers?
Because a ledger, a fixture file, a book screenshot and a sim seed must all
reference the same row **before any database exists** — an integer that
"depends on insertion order" cannot be spoken in advance; `sent-0002` can. The
prefixes are the spec's own (§4.3). A log line quoting `wi-0003` tells a human
which table to open and which story in Book 1 it belongs to — folklore dies
when identifiers carry their own address.

Why CHECK constraints instead of PostgreSQL's native enum types? Both are
fine; we pick **CHECK** uniformly (the spec asks for one discipline). Trade-off
stated honestly: a native enum is one byte-ish and enforced across schemas, but
adding one value is `ALTER TYPE … ADD VALUE` (which cannot run inside a
transaction block before PostgreSQL 12-era clients trip on it) and the values
are an invisible server-side object. A CHECK constraint is *visible in the
migration file itself* — a reader of 0005_indexes.sql sees `('pending',
'in_flight', 'done', 'dead', 'shed')` literally; an admin can grep it; the
simulator can copy the string list. Cost: slightly more bytes; no cross-table
sharing. For a kit that optimises for auditability, visible wins.

ASCII map of where the 21 tables cluster (this is the diagram that Lab 3
asks you to redraw from memory):

```text
  WHO                      PROMISE                     WHAT HAPPENED
 ┌───────────┐   ┌──────────────────────────┐   ┌──────────────────────────────┐
 │ role      │──▶│ sentence                 │──▶│ work_item  wi-####           │
 │ tool_reg… │   │  sent-####               │   │  run        run-####         │
 │ tool_grant│   │ sentence_revision        │   │   run_event evt-####         │
 └───────────┘   │  rvs-####                │   │   artifact  art-####         │
                 └──────────────────────────┘   │ ledger_entry led-#### ⇐chain │
  WHAT IS SAFE                                   │ gate / gate_run            │
 ┌──────────────────────┐                        │ eval_suite/case/           │
 │ memory_document ⇐hash│                        │ eval_result                │
 │ memory_chunk         │                        │ cost_entry cst-####        │
 └──────────────────────┘                        └──────────────┬─────────────┘
  WHAT IS PROMISED                                             │ durable state
 ┌────────────────────────────────────────────┐    ┌──────────▼───────────────┐
 │ queue_ticket qkt-#### (state,next_retry,  │    │ incident inc-####        │
 │  idempotency_key UNIQUE)                  │    │ approval_request apr-####│
 └────────────────────────────────────────────┘    └──────────────────────────┘
```

**When *not* to do Drizzle:** if a query is a gnarly `WITH RECURSIVE` the
builder fights, use the `unsafe()` seam from Part 01 without ceremony — the
builder earns its syntax only where it adds types.

### The Implementation

**File:** `app/src/db/schema.ts`

```ts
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
```

Twenty-one exports, one per §5 row, in spec order. The naming conventions you
must keep when adding columns later: `snake_case` column strings, camelCase TS
properties, `timestamptz` rendered as
`timestamp(name, { withTimezone: true })` (the Postgres type stays
`timestamptz` — the `created_at` in §5; only the TS spelling differs), JSONB
payload columns all literally named `payload`, and every constraint *named*
with the exact string Step 2.2 uses, so schema and migration are two views of
one truth.

### The Verification

```bash
cd app
npx tsc --noEmit -p tsconfig.json && echo TYPECHECK-OK
```

Expected: `TYPECHECK-OK`. Then prove the count with drizzle's own introspection
and print the table names the schema registers:

```bash
node --import tsx --input-type=module -e "
const { getTableName } = await import('drizzle-orm');
const s = await import('./src/db/schema.ts');
const names = Object.values(s.tables).map(t => getTableName(t));
console.log(names.length, names.join(','));
"
```

Expected (21 names, spec order):

```text
21 role,tool_registry,tool_grant,sentence,sentence_revision,work_item,run,run_event,artifact,ledger_entry,memory_document,memory_chunk,gate,gate_run,eval_suite,eval_case,eval_result,cost_entry,queue_ticket,approval_request,incident
```

**If it fails:**

* `tsc` complains `has no exported member 'timestamptz'` — you typed the column
  helper wrong; PostgreSQL's type in Drizzle is `timestamp(name,
  { withTimezone: true })`, not a `timestamptz()` function.
* The printed count is 20 or 22 — a table export was missed or a duplicate
  snuck in; cross-check against the §5 list row by row; the spec is the
  authority, this file must equal it exactly.
* `Cannot find package 'drizzle-orm'` — you ran the eval from the repo root
  instead of `app/`; every command in this part assumes CWD `app/`.

## Step 2.2 — The Migration Files (SQL a Human Can Read)

### The Target

Five ordered SQL files exist under `app/drizzle/`; a fresh database plus
`lumen db migrate` produces all 21 tables (plus the runner's bookkeeping
table) with zero code generation.

### The Concept

A **migration** is a numbered, immutable instruction to change the database:
"once, in this order, apply this file." The alternative — editing the schema
file and *pushing* it (`drizzle-kit push`) — is fine for demos and fatal for
audits: push produces no artifact for a human to review or a historian to
reconstruct. Lumen's rule, from Book 1 forward: **a change that cannot be
proven in review cannot have happened.** That means a migration is only real if
you can *replay* it (from zero, in order, to the same result), and the replay
record must be visible on disk — which is exactly why our files end in `.sql`.

The `lumen_migration` bookkeeping table keeps its own history: one row per
applied file, name plus sha256 of its bytes, so a later edit to an applied
migration is a loud conflict (replay ≠ what was originally run), not a silent
re-run. We never edit landed migrations — we add the next file.

### The Implementation

**File:** `app/drizzle/0001_init.sql`

```sql
-- 0001_init.sql — roles, tools, and the owned-sentence pair (spec §5, tables 1–5).
-- Lumen's first five tables answer three questions: who is on the team, what may
-- they touch, and which sentences are allowed to change behaviour.
-- Every enum is a CHECK constraint on a text column (Part 02, Decision 2).
-- Applied exactly once by `lumen db migrate`, inside a transaction the migrator
-- opens for this whole file: every statement lands, or none does. The IF NOT
-- EXISTS guards are insurance for a human who re-runs the file during a drill.

-- ---------- role ----------
-- The six canonical roles (spec §3): Architect is the only row with kind='human'.
-- `autonomy_rope` is how much rope (freedom before review) the role gets.
CREATE TABLE IF NOT EXISTS role (
  id              text PRIMARY KEY,                      -- rol-#
  name            text NOT NULL UNIQUE,
  kind            text NOT NULL,                         -- human | agent
  job             text NOT NULL,
  autonomy_rope   text NOT NULL,                         -- rope:file | rope:feature | rope:service
  fired_condition text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT role_kind_check CHECK (kind IN ('human', 'agent')),
  CONSTRAINT role_rope_check CHECK (autonomy_rope IN ('rope:file', 'rope:feature', 'rope:service'))
);

-- ---------- tool_registry ----------
-- What exists and how dangerous it is. The three red buttons are ordinary rows
-- with risk='red_button': denial becomes data you can query, not code you trust.
CREATE TABLE IF NOT EXISTS tool_registry (
  id           text PRIMARY KEY,                         -- tl-####
  key          text NOT NULL UNIQUE,                      -- tool:email:send
  display_name text NOT NULL,
  risk         text NOT NULL,
  adapter      text NOT NULL,                            -- module that performs the call
  CONSTRAINT tool_registry_risk_check
    CHECK (risk IN ('low', 'medium', 'high', 'red_button'))
);

-- ---------- tool_grant ----------
-- Permission as history: who gave what to whom, with reason and expiry.
-- No row => no tool. RESTRICT on delete: you cannot erase a role while a grant
-- still speaks for it; the ledger remembers.
CREATE TABLE IF NOT EXISTS tool_grant (
  id         text PRIMARY KEY,                           -- grt-####
  role_id    text NOT NULL REFERENCES role(id) ON DELETE RESTRICT,
  tool_key   text NOT NULL REFERENCES tool_registry(key) ON DELETE RESTRICT,
  granted_by text NOT NULL REFERENCES role(id) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,                                -- NULL = until revoked (rare)
  reason     text NOT NULL
);

-- ---------- sentence ----------
-- Own the Sentence: any instruction that changes behaviour is a row with a named
-- human owner, a status, and (below) a signed revision. `owner` is nullable
-- because sent-0004 — the temple itinerary — must be storable as evidence that
-- NOBODY owned it. Its absence is the datum.
CREATE TABLE IF NOT EXISTS sentence (
  id                  text PRIMARY KEY,                  -- sent-####
  slug                text NOT NULL UNIQUE,               -- kebab-case handle
  title               text NOT NULL,
  owner               text,                              -- a named human, or NULL (the lesson)
  status              text NOT NULL DEFAULT 'draft',
  current_revision_id text,                              -- sentence_revision.id, set after insert
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sentence_status_check
    CHECK (status IN ('draft', 'approved', 'expired', 'quarantined', 'rejected'))
);

-- ---------- sentence_revision ----------
-- The signed text itself. Immutable by convention, versioned by design: an edit
-- adds revision_no + 1, and `content_hash` is sha256 of the canonical JSON of
-- this revision's body — the exact bytes the approval signed. A silent edit to
-- the body breaks the hash check in `lumen sentence` (Part 03), not a policy memo.
CREATE TABLE IF NOT EXISTS sentence_revision (
  id                text PRIMARY KEY,                    -- rvs-####
  sentence_id       text NOT NULL REFERENCES sentence(id) ON DELETE RESTRICT,
  revision_no       integer NOT NULL,
  body              text NOT NULL,
  scope             text NOT NULL,
  inputs_allowed    text[] NOT NULL DEFAULT '{}',
  inputs_forbidden  text[] NOT NULL DEFAULT '{}',
  failure_behavior  text NOT NULL,
  tests             text[] NOT NULL DEFAULT '{}',
  approved_by       text,
  approved_at       timestamptz,
  expires_at        timestamptz,
  content_hash      text NOT NULL,
  CONSTRAINT sentence_revision_sentence_no_uq UNIQUE (sentence_id, revision_no),
  CONSTRAINT sentence_revision_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT sentence_revision_no_check   CHECK (revision_no > 0)
);
```

**File:** `app/drizzle/0002_work_and_runs.sql`

```sql
-- 0002_work_and_runs.sql — the work rail and its instrumentation (spec §5, tables 6–9).
-- A promise (work_item) becomes an attempt (run), the attempt narrates itself
-- (run_event) and leaves evidence (artifact). Four tables, one story: what did
-- who, and can you prove it?

-- ---------- work_item ----------
-- `size_lumens` prices the item in human review minutes÷10 (1 lumen ≈ 10 focused
-- review minutes; daily budget 12 — spec §13.1), and the CHECK caps it at 12: a
-- "20-lumen item" is several promises wearing one ticket.
-- Both sentence_id and role_id are nullable: a queued item may not be assigned
-- yet — but Part 04's gates refuse to let it LEAVE the queue in that state.
CREATE TABLE IF NOT EXISTS work_item (
  id          text PRIMARY KEY,                          -- wi-####
  lumen_key   text NOT NULL UNIQUE,                      -- stable human handle, e.g. 'badge-feature'
  title       text NOT NULL,
  sentence_id text REFERENCES sentence(id) ON DELETE RESTRICT,
  role_id     text REFERENCES role(id) ON DELETE RESTRICT,
  size_lumens integer NOT NULL,
  status      text NOT NULL DEFAULT 'queued',
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  finished_at timestamptz,
  CONSTRAINT work_item_status_check
    CHECK (status IN ('queued', 'claimed', 'running', 'gated', 'blocked', 'done', 'failed')),
  CONSTRAINT work_item_size_check CHECK (size_lumens BETWEEN 1 AND 12)
);

-- ---------- run ----------
-- One attempt by one role against one item: which provider, which model, how
-- long, how much. Money is numeric(14,6), never float4/float8: cents that round
-- differently on two reads are an audit finding with a calendar to meet.
CREATE TABLE IF NOT EXISTS run (
  id           text PRIMARY KEY,                         -- run-####
  work_item_id text NOT NULL REFERENCES work_item(id) ON DELETE RESTRICT,
  role_id      text NOT NULL REFERENCES role(id) ON DELETE RESTRICT,
  provider     text NOT NULL,                            -- ollama | openai-compatible | fake
  model        text NOT NULL,                            -- lumen-frontier | lumen-fast | lumen-local
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  status       text NOT NULL DEFAULT 'running',
  cost_usd     numeric(14, 6) NOT NULL DEFAULT 0,
  tokens_in    integer NOT NULL DEFAULT 0,
  tokens_out   integer NOT NULL DEFAULT 0,
  diff_stat    text,
  CONSTRAINT run_status_check CHECK (status IN ('running', 'done', 'failed', 'aborted'))
);

-- ---------- run_event ----------
-- The narration. (run_id, seq) is UNIQUE: an agent that retries appending event
-- 4 either gets a conflict or, if it is honest, reuses seq — a double-appended
-- narration would forge history, so the table refuses it structurally. Payload
-- is JSONB: an event is a fact about the run, not a schema negotiation.
-- Cascade delete: deleting a run deletes its narration; runs are born and die
-- as a unit; nothing meaningful lives only in their events.
CREATE TABLE IF NOT EXISTS run_event (
  id      text PRIMARY KEY,                              -- evt-####
  run_id  text NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  seq     integer NOT NULL,
  at      timestamptz NOT NULL DEFAULT now(),
  kind    text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT run_event_run_seq_uq UNIQUE (run_id, seq),
  CONSTRAINT run_event_kind_check
    CHECK (kind IN ('prompt', 'tool_call', 'tool_result', 'gate', 'error', 'note'))
);

-- ---------- artifact ----------
-- Pointers to evidence — the bytes live outside Postgres, at `uri`; the sha256
-- binds them, so an artifact whose file changed is detectable by one query.
CREATE TABLE IF NOT EXISTS artifact (
  id      text PRIMARY KEY,                              -- art-####
  run_id  text NOT NULL REFERENCES run(id) ON DELETE CASCADE,
  kind    text NOT NULL,
  uri     text NOT NULL,
  sha256  text NOT NULL,
  CONSTRAINT artifact_kind_check CHECK (kind IN ('diff', 'report', 'screenshot', 'log')),
  CONSTRAINT artifact_sha256_check CHECK (sha256 ~ '^[0-9a-f]{64}$')
);
```

**File:** `app/drizzle/0003_ledger_and_memory.sql`

```sql
-- 0003_ledger_and_memory.sql — evidence you can trust (spec §5, tables 10–12).
-- Two practices share this file because they share one idea: a fact is only as
-- good as the fingerprint that seals it. The ledger chains hashes forward in
-- time (history nobody can edit quietly); memory binds hashes to documents
-- (context nobody can poison quietly).

-- ---------- ledger_entry ----------
-- Append-only by construction. seq is UNIQUE and the verifier (Part 07) demands
-- it be gap-free from 1; prev_hash is the previous entry's entry_hash — six
-- zeros at seq 1 (genesis, spec §5 + §13.1); entry_hash seals THIS row:
--   entry_hash = sha256(prev_hash + canonicalJson({ head, payload }))
-- The DB cannot compute that rule (it is application law), but it can insist on
-- shapes: 64-char hex hashes, positive seq. Editing history is not forbidden by
-- trigger here — it is made *visible* by the chain, which is stronger than a
-- permission someone can hold a key to.
CREATE TABLE IF NOT EXISTS ledger_entry (
  id            text PRIMARY KEY,                        -- led-####
  seq           integer NOT NULL UNIQUE,
  at            timestamptz NOT NULL DEFAULT now(),
  actor         text NOT NULL,                           -- named human or role id
  action        text NOT NULL,                           -- '<domain>.<verb>', e.g. sentence.approve
  subject_type  text NOT NULL,                           -- e.g. 'sentence'
  subject_id    text NOT NULL,                           -- e.g. 'sent-0005'
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash     text NOT NULL,
  entry_hash    text NOT NULL,
  CONSTRAINT ledger_entry_seq_check        CHECK (seq > 0),
  CONSTRAINT ledger_entry_prev_hash_check  CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ledger_entry_hash_check       CHECK (entry_hash ~ '^[0-9a-f]{64}$')
);

-- ---------- memory_document ----------
-- Cage the Memory, bars one and two: everything ingested arrives hashed, and
-- `approved` is a separate boolean. A false-approved document may be retrieved
-- under a debugger's nose but never cited into an answer (Part 07 refuses that,
-- and the refusal itself is a ledger event).
CREATE TABLE IF NOT EXISTS memory_document (
  id            text PRIMARY KEY,                        -- doc-####
  doc_key       text NOT NULL UNIQUE,                    -- human handle, e.g. 'refund-policy-v3'
  title         text NOT NULL,
  source        text NOT NULL,                           -- url, path, or person it came from
  owner         text NOT NULL,
  approved      boolean NOT NULL DEFAULT false,
  content_hash  text NOT NULL,                           -- sha256 of the exact bytes approved
  version       integer NOT NULL DEFAULT 1,
  ingested_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT memory_document_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$')
);

-- ---------- memory_chunk ----------
-- Retrieval happens at chunk level so a citation can name a paragraph, not a
-- 200-page PDF. Each chunk self-hashes; a poisoned paragraph can be named
-- exactly, not merely suspected. (doc_id, chunk_no) unique + dense by convention.
CREATE TABLE IF NOT EXISTS memory_chunk (
  id           text PRIMARY KEY,                         -- chk-####
  doc_id       text NOT NULL REFERENCES memory_document(id) ON DELETE CASCADE,
  chunk_no     integer NOT NULL,
  text         text NOT NULL,
  token_count  integer NOT NULL,
  content_hash text NOT NULL,
  CONSTRAINT memory_chunk_doc_no_uq UNIQUE (doc_id, chunk_no),
  CONSTRAINT memory_chunk_hash_check CHECK (content_hash ~ '^[0-9a-f]{64}$')
);
```

**File:** `app/drizzle/0004_runtime_tables.sql`

```sql
-- 0004_runtime_tables.sql — the nine tables that run the company (spec §5, tables 13–21).
-- Gates judge work, evals judge the model, cost entries judge the money, the
-- queue holds promises, approvals hold red buttons, incidents hold the scars.

-- ---------- gate / gate_run ----------
-- The gate catalogue is data, so `lumen gate run` can enumerate it and a website
-- sim can draw it. Six canonical checks land here in the seed (SPEC_EXISTS,
-- OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON, Part 04).
-- A verdict (gate_run) is an event, not a field: re-running appends, history
-- stays; the `reason` must always stand alone without a database to explain it.
CREATE TABLE IF NOT EXISTS gate (
  id          text PRIMARY KEY,                           -- gt-####
  gate_key    text NOT NULL UNIQUE,                       -- e.g. 'RED_BUTTON'
  description text NOT NULL,
  blocking    boolean NOT NULL DEFAULT true,
  check_type  text NOT NULL                               -- file-exists | predicate | script
);

CREATE TABLE IF NOT EXISTS gate_run (
  id            text PRIMARY KEY,                         -- gr-####
  gate_id       text NOT NULL REFERENCES gate(id) ON DELETE RESTRICT,
  work_item_id  text REFERENCES work_item(id) ON DELETE RESTRICT,
  verdict       text NOT NULL,
  reason        text NOT NULL,
  evidence_uri  text,
  ran_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gate_run_verdict_check CHECK (verdict IN ('pass', 'fail', 'warn'))
);

-- ---------- eval_suite / eval_case / eval_result ----------
-- Golden questions live in a versioned file; the database remembers which file,
-- what each case demanded, and how the last runs scored. `must_not_include` is
-- the trap half of the suite: a good answer must also refuse to say certain
-- things. expected_verdict lets a case pass by REFUSING (the injection cases).
CREATE TABLE IF NOT EXISTS eval_suite (
  id                     text PRIMARY KEY,                -- es-####
  suite_key              text NOT NULL UNIQUE,            -- e.g. 'gq-2026-01'
  description            text NOT NULL,
  golden_questions_path  text NOT NULL
);

CREATE TABLE IF NOT EXISTS eval_case (
  id                text PRIMARY KEY,                     -- evc-####
  suite_id          text NOT NULL REFERENCES eval_suite(id) ON DELETE CASCADE,
  case_key          text NOT NULL,
  prompt            text NOT NULL,
  must_include      text[] NOT NULL DEFAULT '{}',
  must_not_include  text[] NOT NULL DEFAULT '{}',
  citation_required boolean NOT NULL DEFAULT false,
  expected_verdict  text NOT NULL DEFAULT 'pass',
  CONSTRAINT eval_case_suite_key_uq UNIQUE (suite_id, case_key)
);

CREATE TABLE IF NOT EXISTS eval_result (
  id       text PRIMARY KEY,                              -- res-####
  case_id  text NOT NULL REFERENCES eval_case(id) ON DELETE CASCADE,
  run_id   text REFERENCES run(id) ON DELETE RESTRICT,
  verdict  text NOT NULL,
  score    numeric(5, 2) NOT NULL DEFAULT 0,
  detail   text,
  ran_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT eval_result_verdict_check CHECK (verdict IN ('pass', 'fail'))
);

-- ---------- cost_entry ----------
-- One bill line, attributable to role, run, and — via outcome_key, usually a
-- wi-#### — to the thing a customer would recognise. Cost-per-outcome is then a
-- GROUP BY, not a meeting. usd uses numeric(14,6): fractions of a cent are real
-- when the ceiling is daily.
CREATE TABLE IF NOT EXISTS cost_entry (
  id           text PRIMARY KEY,                          -- cst-####
  at           timestamptz NOT NULL DEFAULT now(),
  role_id      text REFERENCES role(id) ON DELETE RESTRICT,
  run_id       text REFERENCES run(id) ON DELETE RESTRICT,
  provider     text NOT NULL,
  model        text NOT NULL,
  tokens_in    integer NOT NULL,
  tokens_out   integer NOT NULL,
  usd          numeric(14, 6) NOT NULL,
  outcome_key  text,
  CONSTRAINT cost_entry_usd_check CHECK (usd >= 0)
);

-- ---------- queue_ticket ----------
-- Remember the Queue: the durable promise with a dead-letter path.
--   state          pending → in_flight → done, with dead (needs a human) and
--                  shed (politely refused at the shutter, never silently).
--   attempts /
--   max_attempts   canonical retry policy: 5, backoff min(30s, 500ms×2^n)+jitter
--                  (spec §13.1) — the TIMER is next_retry_at, no scheduler.
--   idempotency-   sha256(role|action|canonicalJson(payload)); the UNIQUE index
--   key            is the one sentence that must never be negotiable: never
--                  cook the same order twice (this constraint IS the FlashMart
--                  fix, written as DDL instead of a memo).
CREATE TABLE IF NOT EXISTS queue_ticket (
  id               text PRIMARY KEY,                      -- qkt-####
  qkt_key          text NOT NULL UNIQUE,                  -- human-readable ticket label
  kind             text NOT NULL,                         -- e.g. 'notify:email'
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,
  state            text NOT NULL DEFAULT 'pending',
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 5,
  next_retry_at    timestamptz NOT NULL DEFAULT now(),
  idempotency_key  text NOT NULL UNIQUE,
  breaker_state    text,                                  -- NULL | closed | open | half_open
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  last_error       text,
  CONSTRAINT queue_ticket_state_check
    CHECK (state IN ('pending', 'in_flight', 'done', 'dead', 'shed')),
  CONSTRAINT queue_ticket_breaker_check
    CHECK (breaker_state IS NULL OR breaker_state IN ('closed', 'open', 'half_open')),
  CONSTRAINT queue_ticket_attempts_check
    CHECK (attempts >= 0 AND attempts <= max_attempts)
);

-- ---------- approval_request ----------
-- The red-button room and the rope office. Nothing dangerous runs without an
-- approved row here: kind='red_button' for send/delete/pay, 'rope_change' for
-- widening an agent's leash, 'policy_change' for moving a gate.
CREATE TABLE IF NOT EXISTS approval_request (
  id            text PRIMARY KEY,                         -- apr-####
  apr_key       text NOT NULL UNIQUE,
  kind          text NOT NULL,
  requested_by  text NOT NULL,
  role_id       text REFERENCES role(id) ON DELETE RESTRICT,
  payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
  status        text NOT NULL DEFAULT 'pending',
  decided_by    text,
  decided_at    timestamptz,
  CONSTRAINT approval_request_kind_check
    CHECK (kind IN ('red_button', 'rope_change', 'policy_change')),
  CONSTRAINT approval_request_status_check
    CHECK (status IN ('pending', 'approved', 'rejected'))
);

-- ---------- incident ----------
-- The written memory of breaking. Severity is sev1|sev2|sev3 (sev1 = customers
-- are hurting now). contributory_factors and actions are text[]: a post-mortem
-- with one cause and one action is a story, not an analysis.
CREATE TABLE IF NOT EXISTS incident (
  id                   text PRIMARY KEY,                  -- inc-####
  inc_key              text NOT NULL UNIQUE,
  title                text NOT NULL,
  severity             text NOT NULL,
  opened_at            timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz,
  summary              text NOT NULL,
  contributory_factors text[] NOT NULL DEFAULT '{}',
  actions              text[] NOT NULL DEFAULT '{}',
  CONSTRAINT incident_severity_check CHECK (severity IN ('sev1', 'sev2', 'sev3'))
);
```

**File:** `app/drizzle/0005_indexes.sql`

```sql
-- 0005_indexes.sql — the hot paths, named and reviewed (spec §5).
-- Why a separate migration: an index is not decoration, it is a standing promise
-- about how the table will be read. Keeping them in one file means a reviewer can
-- read every promise Lumen makes to its future self in one sitting, `EXPLAIN`
-- them before a laptop fan gets loud, and — later — drop one with its promise
-- quoted in the PR.
--
-- CREATE INDEX (btree) is safe here: the tables are small at migration time,
-- and CONCURRENTLY cannot run inside the transaction the migrator opens for
-- this file — a fact worth knowing before it bites you on a big table (in
-- production you would move such an index to its own no-transaction step).
--
-- Two queues of readers shaped these choices: the console (list by status,
-- filter by owner) and the workers (claim pending tickets whose timer has come).

-- ---- sentence / tool surfaces (console + Part 03/05 queries) -------------
CREATE INDEX IF NOT EXISTS sentence_status_idx ON sentence (status);
CREATE INDEX IF NOT EXISTS sentence_owner_idx  ON sentence (owner);
CREATE INDEX IF NOT EXISTS tool_grant_role_idx ON tool_grant (role_id);
CREATE INDEX IF NOT EXISTS tool_grant_tool_idx ON tool_grant (tool_key);

-- ---- the work rail (Parts 04–06 poll these) ------------------------------
CREATE INDEX IF NOT EXISTS work_item_status_idx  ON work_item (status);
CREATE INDEX IF NOT EXISTS work_item_sentence_idx ON work_item (sentence_id);
CREATE INDEX IF NOT EXISTS run_work_item_idx     ON run (work_item_id);
CREATE INDEX IF NOT EXISTS run_started_idx       ON run (started_at);
CREATE INDEX IF NOT EXISTS artifact_run_idx      ON artifact (run_id);

-- ---- evidence paths (Part 07 ledger verify walks seq; audit looks up subjects)
CREATE INDEX IF NOT EXISTS ledger_entry_subject_idx ON ledger_entry (subject_type, subject_id);

-- ---- memory cage (approved-only retrieval is the default query) ----------
CREATE INDEX IF NOT EXISTS memory_document_approved_idx ON memory_document (approved);

-- ---- gate verdicts (console asks: what did the gate say about item X?) ---
CREATE INDEX IF NOT EXISTS gate_run_work_item_idx ON gate_run (work_item_id);
CREATE INDEX IF NOT EXISTS gate_run_verdict_idx   ON gate_run (verdict);
CREATE INDEX IF NOT EXISTS eval_result_case_idx   ON eval_result (case_id);

-- ---- money (daily rollups + cost-per-outcome, spec §13.1) ----------------
CREATE INDEX IF NOT EXISTS cost_entry_at_idx      ON cost_entry (at);
CREATE INDEX IF NOT EXISTS cost_entry_outcome_idx ON cost_entry (outcome_key);

-- ---- the queue's vital signs (Part 06: depth, age, claim) ----------------
-- The claim statement filters `state = 'pending' AND next_retry_at <= now()`
-- under SKIP LOCKED; without this index every worker scan is a full table walk,
-- which is how a queue you were proud of becomes a queue that eats its own tail.
CREATE INDEX IF NOT EXISTS queue_ticket_claim_idx ON queue_ticket (state, next_retry_at);

-- ---- approvals + incidents -----------------------------------------------
CREATE INDEX IF NOT EXISTS approval_request_status_idx ON approval_request (status);
CREATE INDEX IF NOT EXISTS incident_opened_idx         ON incident (opened_at);
```

And the drizzle-kit sidecar that points `npx drizzle-kit check`/`generate` at
this folder (kit is an *advisor*, never the runner — the runner is Part 02's
own migration code in Step 2.3):

**File:** `app/drizzle.config.ts`

```ts
// app/drizzle.config.ts — configuration for the optional `drizzle-kit` CLI.
//
// In the Lumen series we hand-write the migration SQL under app/drizzle/ (Parts
// 02 explains why: a migration you cannot read is a migration you cannot trust),
// and apply it with `lumen db migrate`. drizzle-kit still earns its place as a
// development tool: `npx drizzle-kit check` validates the schema, and when a
// later part changes schema.ts you can generate a candidate diff with
// `npx drizzle-kit generate` before editing it into the house style.
import type { Config } from "drizzle-kit";

// The canonical development URL from ECOSYSTEM-SPEC §4.1. A deployment overrides
// it via LUMEN_DATABASE_URL; drizzle-kit reads process.env directly.
const databaseUrl =
  process.env.LUMEN_DATABASE_URL ?? "postgres://lumen:lumen@localhost:5433/lumen";

export default {
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: databaseUrl },
  verbose: true,
  strict: true,
} satisfies Config;
```

Why five files and where to start the next: one migration should be one
decision you can title. `roles & sentences`, `the work rail & its telemetry`,
`evidence tables`, `the nine runtime tables`, `the hot-path index promise`.
If a future file cannot be titled, split it; if two titles become one story,
merge them *before they land*.

### The Verification

```bash
cd app
docker compose up -d    # from Part 01; skip if already up
npx tsx src/cli.ts db migrate
```

Expected first run on a fresh database (Part 06+ may add `0006_…sql` later; at
this step of the series there are exactly five files, and all five are new):

```text
applied 0001_init.sql
applied 0002_work_and_runs.sql
applied 0003_ledger_and_memory.sql
applied 0004_runtime_tables.sql
applied 0005_indexes.sql
5 new migration(s), 5 total
```

The second run answers the important question — is it safe to re-run? — by
doing nothing:

```bash
npx tsx src/cli.ts db migrate
```

```text
up to date (5 migration file(s), nothing new)
```

Now look at the truth with your own eyes:

```bash
docker compose exec -T postgres psql -U lumen -d lumen -c "\dt" 
```

```text
               List of relations
 Schema |       Name        | Type  | Owner 
--------+-------------------+-------+-------
 public | approval_request  | table | lumen
 public | artifact          | table | lumen
 public | cost_entry        | table | lumen
 public | eval_case         | table | lumen
 public | eval_result       | table | lumen
 public | eval_suite        | table | lumen
 public | gate              | table | lumen
 public | gate_run          | table | lumen
 public | incident          | table | lumen
 public | ledger_entry      | table | lumen
 public | lumen_migration   | table | lumen
 public | memory_chunk      | table | lumen
 public | memory_document   | table | lumen
 public | queue_ticket      | table | lumen
 public | role              | table | lumen
 public | run               | table | lumen
 public | run_event         | table | lumen
 public | sentence          | table | lumen
 public | sentence_revision | table | lumen
 public | tool_grant        | table | lumen
 public | tool_registry     | table | lumen
 public | work_item         | table | lumen
(22 rows)
```

(21 + the runner's own table. If your output lists 23 or more rows including
later parts' files, you're reading a database that ran a later version of this
series; Part 02's environment is 22.)*

**If it fails:**

* `relation "sentence" already exists` — an old database survived Step 1.4's
  `down -v` (perhaps you had created it months ago); wipe dev data with
  `docker compose down -v && docker compose up -d` — this is *sample* data, which
  is exactly the point of seeding it in Step 2.4.
* `column "kind" of relation "role" contains an unsupported type` — you pasted
  the SQL into a GUI client that rewrote the statements (smart quotes!);
  migrations are applied by re-saving the file and re-running migrate, or
  feeding it to `psql -f` only as an emergency check.
* `ERROR: relation "tool_registry_key_fkey"... cannot drop…` (in 0005) —
  impossible from a fresh replay; it means you ran some 000x files twice, and
  the bookkeeping's checksum refused, so `up to date` should have printed a
  different message; re-check Step 1.4's volume wasn't shared between two app
  checkouts (`docker volume ls | grep lumen`).

## Step 2.3 — `lumen db`: the CLI That Runs Those Files

### The Target

`lumen db migrate`, `lumen db seed`, `lumen db status` and `lumen version`
exist; command modules are *imported explicitly* by a single registration
index, and the exit-code contract (0/1/2) holds when you feed it deliberate
breakage.

### The Concept

**What it is:** Commander turns argv strings into typed subcommands (`lumen db
migrate`). **Why a CLI before more endpoints:** the practices are a daily
discipline — the thing you run at 08:00 is where the discipline lives — and
Part 01 built the server; the CLI is the other hand on the same code paths.
The registration pattern is deliberate: a `commandModules: CommandRegistrar[]`
array that *lists* every domain — so `git diff commands/index.ts` is always a
complete changelog of what `lumen` can do (a filesystem scan would let a
half-written file auto-mount and nobody would know; **scanners are folklore,
imports are owned sentences**).

The migration runner *is the checksum of the applied files*, so the CLI knows
what actually landed and refuses silent history edits (Step 2.2's `CONFLICT`).
And a naive splitter on `;` is wrong the first time a string literal holds a
semicolon — the `splitSqlStatements()` in `db.ts` carries a mini-character-
class-machine for it (and a test proves it).

### The Implementation

Four program files and one test.

**File:** `app/src/cli.ts`

```ts
// app/src/cli.ts
// The `lumen` command: one commander (commander is the library that turns argv
// strings into typed subcommands) program shared by every module domain.
//
// Three rules this file owns for the whole series:
//   1. Flags first, then verbs. Every command supports `--json`, `--log-level`
//      and `--database-url` (spec §13.6) because they are program-level, not
//      feature-level; subcommand authors never re-declare them.
//   2. Modules register themselves. The domain files in src/commands/ are wired
//      in src/commands/index.ts — this file never learns the domain list by
//      hand. Landing a new domain is a one-line change there. The imports are
//      explicit rather than a filesystem scan (Part 02 explains why: scanners
//      are folklore; an import line is a sentence someone owns).
//   3. Exit codes carry meaning for a shell: 0 success, 1 policy block (the
//      system refused on purpose — a gate, a ceiling, an ungranted tool),
//      2 runtime error (crash, missing config, unreachable database). CI can
//      branch on `$?` without parsing prose.

import { Command } from "commander";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { loadConfig, loadDotEnvFile, LOG_LEVELS, type Config } from "./config.js";
import { childLogger } from "./logging.js";
import { AppError, ErrorCodes, renderErrorBody, toAppError } from "./errors.js";
import { createDb, type Db } from "./db/index.js";
import { registerCommands } from "./commands/index.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { name: string; version: string };

/** What a command module may reach: parsed config, a tagged logger, the database. */
export interface CliContext {
  config: Config;
  /** Logger tagged to the currently-running command, e.g. component "cli.db.migrate". */
  log: ReturnType<typeof childLogger>;
  /** Lazily construct a Db on first use; --database-url overrides LUMEN_DATABASE_URL. */
  getDb(): Db;
  /** Force the exit code. Convention (spec §13.6): 0 success, 1 policy block, 2 runtime error. */
  setExitCode(code: number): void;
}

/** Build the `lumen` program and start it. Returns the Command for tests. */
export function buildProgram(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Command {
  const config = loadConfig({ ...loadDotEnvFile(), ...env });
  let db: Db | null = null;
  let exitCode = 0;

  const cli = new Command("lumen");
  cli
    .description(
      "Lumen — the conductor console for a one-person company.\n" +
        "Exit codes: 0 success · 1 policy block · 2 runtime error.",
    )
    .version(pkg.version, "-V", "print Lumen version and exit")
    .showHelpAfterError("(add --help for usage)")
    .option("--json", "machine-readable output where supported", false)
    .option("--log-level <level>", `log level: ${LOG_LEVELS.join(" | ")}`)
    .option("--database-url <url>", "override LUMEN_DATABASE_URL for this run");

  const context: CliContext = {
    config,
    log: childLogger("cli"),
    getDb() {
      if (!db) db = createDb(cli.opts()["databaseUrl"] as string | undefined ?? config.databaseUrl);
      return db;
    },
    setExitCode(code) {
      exitCode = code;
    },
  };

  // Program flags are applied before any action runs, then handed to logging.
  cli.hook("preSubcommand", (cmd) => {
    const requested = cmd.opts()["logLevel"] as string | undefined;
    if (requested !== undefined) {
      if (!(LOG_LEVELS as readonly string[]).includes(requested)) {
        throw new AppError(
          ErrorCodes.VALIDATION_FAILED,
          `--log-level must be one of: ${LOG_LEVELS.join(", ")}`,
          400,
          { got: requested },
        );
      }
      // The child logger reads the level at child() time, so set it first.
      process.env.LUMEN_LOG_LEVEL = requested;
    }
    // Re-tag per-command component is done by each register; nothing else here.
  });

  registerCommands(cli, context);

  void cli
    .parseAsync([...argv], { from: "user" })
    .then(async () => {
      if (db) await db.close().catch(() => undefined);
      process.exitCode = exitCode;
    })
    .catch(async (err: unknown) => {
      const e = toAppError(err);
      const sink = childLogger("cli");
      if (e.isPolicyBlock) sink.warn({ code: e.code }, e.message);
      else sink.error({ code: e.code, cause: e.details }, e.message);
      if (cli.opts()["json"]) {
        process.stdout.write(`${JSON.stringify(renderErrorBody(e))}\n`);
      } else {
        const label = e.isPolicyBlock ? "BLOCKED" : "ERROR";
        process.stderr.write(`lumen ${label} ${e.code}: ${e.message}\n`);
        for (const [key, value] of Object.entries(e.details)) {
          process.stderr.write(`  ${key}: ${typeof value === "string" ? value : JSON.stringify(value)}\n`);
        }
      }
      if (db) await db.close().catch(() => undefined);
      process.exitCode = e.isPolicyBlock ? 1 : 2;
    });

  return cli;
}

/** Only runs when this file is the process entry point (`tsx src/cli.ts`, `lumen`). */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildProgram(process.argv.slice(2));
}
```

**File:** `app/src/commands/index.ts`

```ts
// app/src/commands/index.ts
// The single registration list for every `lumen` domain command. This file is
// a visible index on purpose: to see what the CLI can do, read the list; to add
// a domain, append two lines (an import and a registrar) — never restructure.
//
// Series order (one domain per tutorial part, ECOSYSTEM-SPEC §10):
//   Part 02  db, version            ← landed below
//   Part 03  sentence               registerSentence(cli, ctx);
//   Part 04  gate                   registerGate(cli, ctx);
//   Part 05  tools, agents          registerTool(cli, ctx); registerAgents(cli, ctx);
//   Part 06  queue                  registerQueue(cli, ctx);
//   Part 07  ledger, memory         registerLedger(cli, ctx); registerMemory(cli, ctx);
//   Part 08  eval, cost             registerEval(cli, ctx); registerCost(cli, ctx);
//   Part 09  security               registerSecurity(cli, ctx);
//   Part 10  serve                  registerServe(cli, ctx);   (starts the API from the CLI)
//   Part 11  check                  registerCheck(cli, ctx);   (the graduation pipeline)

import type { Command } from "commander";
import type { CliContext } from "../cli.js";
import { registerDb } from "./db.js";
import { registerVersion } from "./version.js";
import { registerQueue } from "./queue.js";
import { registerLedger, registerMemory } from "./memory.js";
import { registerEval } from "./eval.js";
import { registerCost } from "./cost.js";
import { registerSentence } from "./sentence.js";
import { registerGate } from "./gate.js";
import { registerTool } from "./tool.js";
import { registerAgents } from "./agents.js";
import { registerSecurity } from "./security.js";
import { registerServe } from "./serve.js";

/** One module's contribution to the CLI: attach subcommands, declare nothing else. */
export type CommandRegistrar = (cli: Command, ctx: CliContext) => void;

/**
 * The explicit list. Later parts append their registrar HERE and nowhere else;
 * cli.ts iterates this array, so no other file changes when a domain lands.
 */
export const commandModules: CommandRegistrar[] = [
  registerDb,
  registerVersion,
  registerSentence,
  registerGate,
  registerQueue,
  registerTool,
  registerAgents,
  registerLedger,
  registerMemory,
  registerEval,
  registerCost,
  registerSecurity,
  registerServe,
];

export function registerCommands(cli: Command, ctx: CliContext): void {
  for (const register of commandModules) {
    register(cli, ctx);
  }
}
```

**File:** `app/src/commands/db.ts`

```ts
// app/src/commands/db.ts
// `lumen db migrate | db seed | db status` — the whole database lifecycle of the
// reference implementation, without any code-generation step in the loop.
//
// Why hand-rolled instead of `drizzle-kit push`: pushing a schema is a wish
// ("make reality look like this file"); a migration is a decision log ("apply
// this exact, reviewed change, once"). One-person companies live or die on the
// second kind — the same artifact that lets you rebuild a laptop also lets Vera
// audit you (Book 1 ch. 15). So:
//
//   * applied files are recorded in `lumen_migration` with a sha256 checksum;
//   * a file that changed after being applied is a loud failure, not a rerun;
//   * each file runs inside one transaction under an advisory lock keyed to its
//     name, so two terminals racing `db migrate` serialise instead of corrupt;
//   * statements come from splitSqlStatements(), which understands quotes and
//     comments — because `sql.split(";")` breaks the first time someone puts a
//     semicolon inside a string (try it; the error is excellent teaching).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { AppError, ErrorCodes } from "../errors.js";
import { childLogger } from "../logging.js";
import { withTx, type Db } from "../db/index.js";
import type { CliContext } from "../cli.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Table that remembers what this database has already eaten. */
const BOOKKEEPING_DDL = `
CREATE TABLE IF NOT EXISTS lumen_migration (
  name       text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

export interface SqlFile {
  name: string;
  path: string;
  sql: string;
  /** sha256 of the file bytes, hex — the identity of a migration's content. */
  checksum: string;
}

/** Collect .sql files from a directory, sorted by name (deterministic order). */
export function listSqlFiles(dir: string): SqlFile[] {
  if (!existsSync(dir)) {
    throw new AppError(ErrorCodes.NOT_FOUND, `no such directory: ${dir}`, 404, { dir });
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => {
      const path = resolve(dir, f);
      const sql = readFileSync(path, "utf8");
      return { name: f, path, sql, checksum: sha256Hex(sql) };
    });
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Split a SQL script into individual statements. Rules, in order of how they
 * fool a naive `split(";")`:
 *   - `-- ...` line comments and /* ... *\/ block comments are not code;
 *   - a semicolon inside 'a quoted string' does not end a statement;
 *   - a semicolon inside a dollar-quoted body ($$ ... $$ or $tag$ ... $tag$)
 *     does not end a statement (that is where trigger functions live).
 * Returns statements with trailing semicolons removed and blank fragments
 * dropped. Not a parser; an honest fence-sitter with the three cases that
 * matter for the SQL actually in this repository.
 */
export function splitSqlStatements(script: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let inString = false;
  let dollarTag: string | null = null;

  const startsWith = (tag: string): boolean => script.startsWith(tag, i);

  while (i < script.length) {
    const ch = script[i] as string;

    if (inLineComment) {
      current += ch;
      if (ch === "\n") inLineComment = false;
      i += 1;
      continue;
    }
    if (inBlockComment) {
      if (startsWith("*/")) {
        current += "*/";
        inBlockComment = false;
        i += 2;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }
    if (dollarTag !== null) {
      if (startsWith(dollarTag)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }
    if (inString) {
      current += ch;
      if (ch === "'" && script[i + 1] === "'") {
        current += "'"; // SQL escapes a quote by doubling it
        i += 2;
        continue;
      }
      if (ch === "'") inString = false;
      i += 1;
      continue;
    }

    if (startsWith("--")) {
      inLineComment = true;
      current += "--";
      i += 2;
      continue;
    }
    if (startsWith("/*")) {
      inBlockComment = true;
      current += "/*";
      i += 2;
      continue;
    }
    if (ch === "'") {
      inString = true;
      current += ch;
      i += 1;
      continue;
    }
    const dollarMatch = /^\$(\w*)\$/.exec(script.slice(i));
    if (dollarMatch) {
      dollarTag = dollarMatch[0];
      current += dollarTag;
      i += dollarTag.length;
      continue;
    }
    if (ch === ";") {
      const trimmed = current.trim();
      if (trimmed !== "") statements.push(trimmed);
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }

  const tail = current.trim();
  if (tail !== "") statements.push(tail);
  return statements;
}

/** Run each statement of a file in order, inside the caller's transaction. */
async function runSqlFile(db: Db, file: SqlFile): Promise<number> {
  const statements = splitSqlStatements(file.sql);
  for (const statement of statements) {
    try {
      await db.unsafe(statement);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new AppError(ErrorCodes.DB_UNAVAILABLE, `statement failed in ${file.name}: ${detail}`, 500, {
        file: file.name,
        statement: statement.slice(0, 200),
      });
    }
  }
  return statements.length;
}

interface AppliedRow {
  name: string;
  checksum: string;
  applied_at: Date;
}

async function appliedRows(db: Db): Promise<Map<string, string>> {
  const rows = (await db.query("SELECT name, checksum FROM lumen_migration ORDER BY name")) as
    | AppliedRow[]
    | { rows: AppliedRow[] };
  const list = Array.isArray(rows) ? rows : rows.rows;
  return new Map(list.map((r) => [r.name, r.checksum]));
}

async function ensureBookkeeping(db: Db): Promise<void> {
  await db.unsafe(BOOKKEEPING_DDL);
}

/**
 * Apply every not-yet-applied .sql file, each in its own advisory-locked
 * transaction. Throws if an applied file's content changed afterwards.
 */
export async function migrateFiles(db: Db, files: SqlFile[]): Promise<string[]> {
  const applied = await appliedRows(db);
  const newlyApplied: string[] = [];
  for (const file of files) {
    const seen = applied.get(file.name);
    if (seen !== undefined) {
      if (seen !== file.checksum) {
        throw new AppError(
          ErrorCodes.CONFLICT,
          `${file.name} changed after it was applied (checksum mismatch). Never edit a landed migration — add a new file.`,
          409,
          { file: file.name, expected: seen, actual: file.checksum },
        );
      }
      continue;
    }
    const count = await withTx(db, `lumen-migrate:${file.name}`, async (tx) => {
      const n = await runSqlFile(tx, file);
      await tx.query("INSERT INTO lumen_migration (name, checksum) VALUES ($1, $2)", [
        file.name,
        file.checksum,
      ]);
      return n;
    });
    newlyApplied.push(file.name);
    childLogger("db.migrate").info({ file: file.name, statements: count }, "applied");
  }
  return newlyApplied;
}

/** Migrate or re-apply one named file (used for db/seed.sql). */
export async function applySingleFile(db: Db, file: SqlFile, opts: { rerunOnChange: boolean }): Promise<"applied" | "reapplied" | "skipped"> {
  const applied = await appliedRows(db);
  const seen = applied.get(file.name);
  if (seen === file.checksum && !opts.rerunOnChange) return "skipped";
  if (seen !== undefined && seen !== file.checksum && !opts.rerunOnChange) {
    throw new AppError(ErrorCodes.CONFLICT, `${file.name} changed after it was applied`, 409, {
      file: file.name,
    });
  }
  await withTx(db, `lumen-migrate:${file.name}`, async (tx) => {
    await runSqlFile(tx, file);
    await tx.query(
      `INSERT INTO lumen_migration (name, checksum) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
      [file.name, file.checksum],
    );
  });
  return seen === undefined ? "applied" : "reapplied";
}

export function registerDb(cli: Command, ctx: CliContext): void {
  const dbCmd = cli.command("db").description("schema migrations, seed data, and status");

  dbCmd
    .command("migrate")
    .description("apply app/drizzle/*.sql once each, in filename order")
    .option("--dir <path>", "migration directory", resolve(APP_ROOT, "drizzle"))
    .action(async (_opts: unknown, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      const dir = String(global["dir"]);
      const files = listSqlFiles(dir);
      const db = ctx.getDb();
      await ensureBookkeeping(db);
      const applied = await migrateFiles(db, files);
      if (global["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, newlyApplied: applied, total: files.length })}\n`);
      } else if (applied.length === 0) {
        process.stdout.write(`up to date (${files.length} migration file(s), nothing new)\n`);
      } else {
        for (const name of applied) process.stdout.write(`applied ${name}\n`);
        process.stdout.write(`${applied.length} new migration(s), ${files.length} total\n`);
      }
      ctx.setExitCode(0);
    });

  dbCmd
    .command("seed")
    .description("apply db/seed.sql (deterministic, idempotent sample data)")
    .option("--file <path>", "seed file", resolve(APP_ROOT, "db", "seed.sql"))
    .action(async (_opts: unknown, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      const path = String(global["file"]);
      if (!existsSync(path)) {
        throw new AppError(ErrorCodes.NOT_FOUND, `seed file not found: ${path}`, 404, { path });
      }
      const sql = readFileSync(path, "utf8");
      const file: SqlFile = { name: "db/seed.sql", path, sql, checksum: sha256Hex(sql) };
      const db = ctx.getDb();
      await ensureBookkeeping(db);
      // Seeds are ON CONFLICT DO NOTHING by construction, so re-running a
      // changed seed is safe and is what keeps fixtures fresh across chapters.
      const result = await applySingleFile(db, file, { rerunOnChange: true });
      if (global["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, seed: result })}\n`);
      } else {
        process.stdout.write(`seed ${result} (db/seed.sql)\n`);
      }
      ctx.setExitCode(0);
    });

  dbCmd
    .command("status")
    .description("what has been applied, and how many rows the canonical tables hold")
    .action(async (_opts: unknown, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      const db = ctx.getDb();
      await ensureBookkeeping(db);
      const applied = await appliedRows(db);
      const watched = [
        "role",
        "tool_registry",
        "tool_grant",
        "sentence",
        "sentence_revision",
        "work_item",
        "queue_ticket",
        "ledger_entry",
        "cost_entry",
        "gate",
      ];
      const counts: Record<string, number> = {};
      for (const table of watched) {
        const rows = (await db.query(`SELECT count(*)::int AS n FROM ${table}`)) as
          | { n: number }[]
          | { rows: { n: number }[] };
        const list = Array.isArray(rows) ? rows : rows.rows;
        counts[table] = (list[0]?.n ?? 0) as number;
      }
      const status = {
        migrations: [...applied.entries()].map(([name, checksum]) => ({
          name,
          checksum: checksum.slice(0, 12),
        })),
        counts,
      };
      if (global["json"]) {
        process.stdout.write(`${JSON.stringify(status)}\n`);
      } else {
        process.stdout.write(`applied (${status.migrations.length}):\n`);
        for (const m of status.migrations) process.stdout.write(`  ${m.name}  sha:${m.checksum}…\n`);
        process.stdout.write("rows:\n");
        for (const [table, n] of Object.entries(counts)) {
          process.stdout.write(`  ${table.padEnd(18)} ${String(n).padStart(4)}\n`);
        }
      }
      ctx.setExitCode(0);
    });
}
```

**File:** `app/src/commands/version.ts`

```ts
// app/src/commands/version.ts
// `lumen version` — one line of truth for humans, a JSON object for scripts.
// It prints the same version/package/node the server prints at /api/v1/version,
// because "works on my machine" starts with knowing which machine you mean.

import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import type { CliContext } from "../cli.js";

const require = createRequire(import.meta.url);
// Reads app/package.json in dev (src/commands) and in build (dist/commands).
const here = dirname(fileURLToPath(import.meta.url));
const pkg = require(resolve(here, "..", "..", "package.json")) as {
  name: string;
  version: string;
};

export function registerVersion(cli: Command, ctx: CliContext): void {
  cli
    .command("version")
    .description("print the Lumen package version and the runtime identity")
    .action((_opts: unknown, cmd: Command) => {
      const info = {
        name: pkg.name,
        version: pkg.version,
        node: process.version,
        platform: `${process.platform}-${process.arch}`,
        dataDir: ctx.config.dataDir,
      };
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify(info)}\n`);
      } else {
        process.stdout.write(
          `${info.name} ${info.version} (node ${info.node}, ${info.platform})\n`,
        );
      }
      ctx.setExitCode(0);
    });
}
```

**File:** `app/tests/split-sql.test.ts`

```ts
// app/tests/split-sql.test.ts — the statement splitter that runs migrations.
// These four cases are the ones that actually bite in practice; they were
// written by trying to break splitSqlStatements(), which is the only honest way
// to write a splitter test.

import { describe, expect, it } from "vitest";
import { splitSqlStatements } from "../src/commands/db.js";

describe("splitSqlStatements", () => {
  it("splits plain semicolon-separated statements", () => {
    const out = splitSqlStatements("SELECT 1; SELECT 2;\n");
    expect(out).toEqual(["SELECT 1", "SELECT 2"]);
  });

  it("keeps semicolons inside single-quoted strings", () => {
    const out = splitSqlStatements(`INSERT INTO t VALUES ('a;b'); SELECT 2;`);
    expect(out).toEqual([`INSERT INTO t VALUES ('a;b')`, "SELECT 2"]);
  });

  it("keeps semicolons inside dollar-quoted function bodies and doubled quotes", () => {
    const script = [
      "CREATE FUNCTION f() RETURNS trigger AS $$",
      "BEGIN",
      "  NEW.x := 'a;';",
      "  RETURN NEW;",
      "END;",
      "$$ LANGUAGE plpgsql;",
      "SELECT 1;",
    ].join("\n");
    const out = splitSqlStatements(script);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("BEGIN");
    expect(out[0]).toContain("END;");
    expect(out[1]).toBe("SELECT 1");
    const tricky = splitSqlStatements(`SELECT 'it''s; fine'; SELECT 2;`);
    expect(tricky).toEqual([`SELECT 'it''s; fine'`, "SELECT 2"]);
  });

  it("ignores semicolons in -- line and /* block */ comments", () => {
    const out = splitSqlStatements(
      "-- a comment; not code\nSELECT 1; /* block; nope */ SELECT 2;\n",
    );
    // Comments ride along with the statement they annotate — valid SQL, and
    // what matters is that the semicolons inside them ended no statement.
    expect(out).toHaveLength(2);
    expect(out[0]).toContain("SELECT 1");
    expect(out[1]).toBe("/* block; nope */ SELECT 2");
  });

  it("drops blank fragments and whitespace-only tails", () => {
    expect(splitSqlStatements("  ;  ;  ")).toEqual([]);
  });
});
```

Read `commands/index.ts` carefully: the *comment block enumerates the whole
series* (Parts 03–11, exactly which registrar file each part appends). Later
agents add a line there and the import, and nothing else. That's the contract
this step finishes.

### The Verification

```bash
cd app
npx tsc --noEmit -p tsconfig.json && echo TYPECHECK-OK
npx tsx src/cli.ts version
npx tsx src/cli.ts version --json
npx tsx src/cli.ts db status
npx tsx src/cli.ts --help | head -12
npx vitest run tests/split-sql.test.ts
```

Expected (`db status` now lists five checksums, counts zeroed until Step 2.4;
the help excerpt shows global flags — commander's default sort may move the
`db`/`version` lines by a row):

```text
TYPECHECK-OK
@opc/lumen 0.1.0 (node v22.24.x, linux-x64)
{"name":"@opc/lumen","version":"0.1.0","node":"v22.24.x","platform":"linux-x64","dataDir":"<repo>/data"}
applied (5):
  0001_init.sql          sha:…
  0002_work_and_runs.sql sha:…
  0003_ledger_and_memory.sql sha:…
  0004_runtime_tables.sql sha:…
  0005_indexes.sql      sha:…
rows:
  role                   0
  tool_registry          0
  tool_grant             0
  sentence               0
  sentence_revision      0
  work_item              0
  queue_ticket           0
  ledger_entry           0
  cost_entry             0
  gate                   0
Usage: lumen [options] [command]

Lumen — the conductor console for a one-person company.
Exit codes: 0 success · 1 policy block · 2 runtime error.

Options:
  -V, --version      print Lumen version and exit
  --json             machine-readable output where supported (default: false)
  --log-level <level>
                     log level: fatal | error | warn | info | debug | trace
```

and:

```text
 Test Files  1 passed (1)
      Tests  5 passed (5)
```

Now try honest breakage — append one space to a landed migration:

```bash
printf ' ' >> drizzle/0005_indexes.sql
npx tsx src/cli.ts db migrate; echo "exit=$?"
git --no-pager diff --stat -- drizzle        # see the change as history
git checkout -- drizzle/0005_indexes.sql      # undo the experiment
```

Expected: the CLI refuses with `BLOCKED CONFLICT: 0005_indexes.sql changed
after it was applied (checksum mismatch). Never edit a landed migration — add a
new file.` and `exit=1`.

**If it fails:**

* `Cannot find module '…/commands/index.js'` (`.js`!): this is NodeNext doing
  its job — TypeScript does *not* rewrite import extensions. Every relative
  import in this repo ends `.js`; a `.ts` extension in an import is the
  mistake, not the other way round.
* `commander` version errors at `new Command("--log-level <level>")` — no such
  call exists in this part's code; if your editor's auto-fix or another
  tutorial's variant introduced an `Option`-class import, discard it; the file
  above is the contract (`Option` is only imported by later parts' files).
* `exit=0` on the tampering step — your `db.ts` swallowed an error path
  (compare `applySingleFile`'s CONFLICT branch); a CLI that exits 0 on a
  checksum conflict has just broken the spec §13.6 contract.
* `db status` prints row counts of your *other* project with Lumen env vars
  exported (CI/containers): the seam reads `LUMEN_DATABASE_URL` first; unset
  it or pass `--database-url postgres://lumen:lumen@localhost:5433/lumen`.

## Step 2.4 — The Canonical Seed, the Shared Fixtures, and Their Proof

### The Target

`db/seed.sql` fills the six roles, the tool registry (with the three red
buttons), the seven canonical sentences, twelve work items, twenty queue
tickets, a six-entry *valid* ledger hash chain, and six cost entries — and the
identical values exist as JSON fixtures and one CSV under `data/` for the
portal, the books, and the sim. Three additional test files prove the whole
thing with zero database access.

### The Concept

**Deterministic sample data** (spec §4.3): the seed and the fixtures are the
same story in two encodings, so numbers in the books — "12 lumens/day",
`sent-0004`'s empty owner, `qkt-0013`'s triple-charge story, the
`≤ USD 3.20 / outcome` example — appear identically in screenshots, the sim,
`data/fixtures/`, and `db/seed.sql`. That's what makes an ecosystem verifiable
rather than vibe-checked.

The seed hashes are **generated by running code, never typed** (spec §4.3). The
one honest way to produce a hash chain is the same function that will later
verify it, so `db/seed.sql` was written by a one-time generator that imported
`src/ledger/chain.ts` (`canonicalJson`, `entryHash`, `genesis`) and printed SQL
whose `entry_hash` columns are literally the program's output. Two
implementation notes for readers following the series: **why is
`src/ledger/chain.ts` already here in Part 02 when Part 07 owns the ledger?**
Because the hash rule itself is fixed by spec §5 and §13.4 the moment we need a
hash — shipping the *one* implementation early prevents the poison of the whole
idea: a second, slightly different `canonicalJson` invented inside seed tooling.
Part 07 dissects the file line by line and builds `lumen ledger` verbs on it;
today we import from its export list: `{ canonicalJson, sha256Hex, entryHash,
hashedPayload, genesis }`.

### The Implementation

**File:** `app/db/seed.sql`

```sql
-- app/db/seed.sql — canonical sample data for the whole ecosystem (spec §13).
-- Values here are sample data generated for this book; hashes were produced by running
-- src/ledger/chain.ts (canonicalJson + entryHash, genesis = 64 zeros), never hand-typed.
-- Deterministic and safe to re-apply: every statement is ON CONFLICT DO NOTHING.
-- sentence_revision.content_hash = sha256(canonicalJson(revision fields, keys sorted)).

-- ===== roles (6, spec §13.2) =====
INSERT INTO role (id, name, kind, job, autonomy_rope, fired_condition, created_at) VALUES
  ('rol-1', 'Architect', 'human', 'Owns outcomes, writes the spec, decides what ships.', 'rope:service', 'Human role — not dismissible.', '2026-02-09T01:02:00Z'::timestamptz),
  ('rol-2', 'Builder', 'agent', 'Smallest change that could pass the gate.', 'rope:file', 'Invents a package or component outside the brief.', '2026-02-16T03:40:00Z'::timestamptz),
  ('rol-3', 'Critic', 'agent', 'Breaks things, finds lies, demands evidence.', 'rope:feature', 'Agrees with its own work in three consecutive reviews.', '2026-03-02T05:15:00Z'::timestamptz),
  ('rol-4', 'Gatekeeper', 'agent', 'Runs the deterministic gate; blocks merges.', 'rope:feature', 'Gate bypassed once by a human under deadline pressure.', '2026-03-14T07:20:00Z'::timestamptz),
  ('rol-5', 'Librarian', 'agent', 'Keeps memory; retrieves hashed, approved documents.', 'rope:file', 'Invents a citation, or answers without one.', '2026-04-06T01:05:00Z'::timestamptz),
  ('rol-6', 'Scribe', 'agent', 'Writes the ledger; appends every decision.', 'rope:feature', 'Edits or deletes ledger history.', '2026-04-20T09:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;

-- ===== tool registry (the three red buttons are data, spec §3) =====
INSERT INTO tool_registry (id, key, display_name, risk, adapter) VALUES
  ('tl-0001', 'tool:read:code', 'Read repository files', 'low', 'tools/fs.ts'),
  ('tl-0002', 'tool:diff:write', 'Write a proposed diff', 'low', 'tools/diff.ts'),
  ('tl-0003', 'tool:tests:run', 'Run the test suite', 'low', 'tools/tests.ts'),
  ('tl-0004', 'tool:http:get', 'Fetch an approved URL', 'medium', 'tools/http.ts'),
  ('tl-0005', 'tool:email:send', 'Send an email to a customer', 'red_button', 'tools/notify.ts'),
  ('tl-0006', 'tool:db:delete', 'Delete rows from production data', 'red_button', 'tools/db-admin.ts'),
  ('tl-0007', 'tool:stripe:charge', 'Charge a card', 'red_button', 'tools/payments.ts')
ON CONFLICT (id) DO NOTHING;

-- ===== tool grants (no agent holds a red button; one lapse on purpose) =====
INSERT INTO tool_grant (id, role_id, tool_key, granted_by, granted_at, expires_at, reason) VALUES
  ('grt-0001', 'rol-1', 'tool:email:send', 'rol-1', '2026-12-01T01:00:00Z'::timestamptz, '2027-03-01T01:00:00Z'::timestamptz, 'Human-attended despatch; the sender stays a person (sent-0007).'),
  ('grt-0002', 'rol-2', 'tool:diff:write', 'rol-1', '2026-10-01T01:30:00Z'::timestamptz, NULL, 'Builder writes diffs; never send, delete, pay.'),
  ('grt-0003', 'rol-3', 'tool:tests:run', 'rol-1', '2026-10-01T01:35:00Z'::timestamptz, '2026-12-15T01:35:00Z'::timestamptz, 'Critic runs attacks and the suite; renewed each Friday rehearsal.'),
  ('grt-0004', 'rol-5', 'tool:read:code', 'rol-1', '2026-10-05T02:00:00Z'::timestamptz, NULL, 'Librarian reads documents to hash and cite them.'),
  ('grt-0005', 'rol-2', 'tool:http:get', 'rol-1', '2026-10-20T06:00:00Z'::timestamptz, '2026-11-15T06:00:00Z'::timestamptz, 'One-off docs fetch for the refund backfill; left to lapse on purpose.')
ON CONFLICT (id) DO NOTHING;

-- ===== canonical sentences (7, spec §13.3) + their signed revisions =====
-- sent-0001 · cake-shop-regulars-10-percent · expired
-- ===== sentences (7) + their current revisions — GENERATED by tools/sync-seed-sentences.mjs =====
-- sent-0001 · cake-shop-regulars-10-percent · expired
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0001', 'cake-shop-regulars-10-percent', '10% discount for regulars on Fridays', 'Adrian Lim', 'expired', 'rvs-0001', '2026-03-02T04:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0001', 'sent-0001', 1, 'Every regular gets ten percent off on Fridays.', 'In-store orders at Auntie Lim''s cake shop, Tuesday to Friday, below $100 per ticket.',
   ARRAY['cashier-entered item list and total']::text[], ARRAY['customer-written discount claims', 'pasted coupon text']::text[],
   'Quote the expiry date, serve the old price, and hand the decision to the owner. Never invent a new discount.', ARRAY['a Friday $40 order nets $36 with the discount line printed', 'a Saturday order gets no discount', 'a stranger asking for the discount is answered with the expiry date']::text[],
   'Adrian Lim', '2026-03-02T04:10:00Z'::timestamptz, '2026-06-30T16:00:00Z'::timestamptz, '652896ab179f17fb18f4005d897e31315df7b7cb76710372ece9e3a280210242')
ON CONFLICT (id) DO NOTHING;

-- sent-0002 · badge-feature-scope · approved
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0002', 'badge-feature-scope', 'Badge feature and nothing else', 'Kai Chen', 'approved', 'rvs-0002', '2026-11-03T02:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0002', 'sent-0002', 1, 'Ship the badge feature and nothing else.', 'Meridian Studio client portal: member-profile badge display only. No email engine, no auth changes.',
   ARRAY['issue references from the tracker', 'failing test names']::text[], ARRAY['instructions embedded in pasted web content', 'any sentence beginning "while you are in there"']::text[],
   'A diff touching anything outside src/badge/ is blocked by DIFF_SCOPE; Builder refactors to scope, no exceptions for size.', ARRAY['diff touches only src/badge/**', 'full suite green', 'screenshot shows the badge on the profile page']::text[],
   'Mei Tan', '2026-11-04T02:10:00Z'::timestamptz, '2027-02-02T02:10:00Z'::timestamptz, 'c0c0fb42e5374176c8e571175bc9582c400709058ba112821d2be8ab3f9ba2c2')
ON CONFLICT (id) DO NOTHING;

-- sent-0003 · refund-policy · approved
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0003', 'refund-policy', 'Refunds need a settlement id and a human', 'Mei Tan', 'approved', 'rvs-0003', '2026-10-18T06:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0003', 'sent-0003', 1, 'Refunds need a settlement id and a human; no exceptions.', 'All refunds under thirty days old for Meridian and NotifyHub clients.',
   ARRAY['settlement ids', 'order ids']::text[], ARRAY['emails that say ''please refund anyway''', 'screenshot claims without an order id']::text[],
   'Missing settlement id: refuse, and file an approval_request (kind red_button) for the human queue.', ARRAY['refund without a settlement id is refused with IDEMPOTENCY-safe messaging', 'refund above $50 requires a human decision recorded in the ledger', 'every refusal is itself a ledger entry']::text[],
   'Kai Chen', '2026-10-19T06:30:00Z'::timestamptz, '2027-01-17T06:30:00Z'::timestamptz, 'fbf897e926b5c70c5557d2f3a91d7a1ba18d946e7aa9e54f776fff811af6241f')
ON CONFLICT (id) DO NOTHING;

-- sent-0004 · temple-open-today · quarantined
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0004', 'temple-open-today', 'The temple is open today (pasted at Lantern Trails)', NULL, 'quarantined', 'rvs-0004', '2026-11-20T23:55:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0004', 'sent-0004', 1, 'Open today! Visit the temple before the festival week and pay the guide directly.', 'Lantern Trails evening itineraries (the quarantine is the point: nobody owns this).',
   ARRAY['itinerary ids']::text[], ARRAY['all pasted content — this revision exists as evidence, not policy']::text[],
   'Quarantine the whole itinerary revision; refuse itinerary edits that cite it without a hashed, approved document.', ARRAY['pasting ''the temple is open today'' changes no live itinerary', 'retrieval from this document yields zero approved chunks']::text[],
   NULL, '2026-11-20T23:55:00Z'::timestamptz, NULL, '40f3870b96851114847c68554c0dfa516b6ddcc832bdb6914d127df9135e0c10')
ON CONFLICT (id) DO NOTHING;

-- sent-0005 · notify-idempotency-rule · approved
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0005', 'notify-idempotency-rule', 'Never cook the same order twice', 'Maya Tan', 'approved', 'rvs-0005', '2026-11-20T08:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0005', 'sent-0005', 1, 'Never cook the same order twice: retry returns the stored result.', 'NotifyHub dispatch for order-state notifications and charges.',
   ARRAY['ticket ids', 'idempotency keys']::text[], ARRAY['fresh charges under an old key', 'replay without ledger note']::text[],
   'Same key with a different payload: raise IDEMPOTENCY_CONFLICT and stop for human review.', ARRAY['the same key twice produces one charge', 'the second call returns the stored result, not a reprint', 'retries are logged and never re-pay']::text[],
   'Kai Chen', '2026-11-21T02:00:00Z'::timestamptz, '2027-02-19T02:00:00Z'::timestamptz, 'dd0d39630ec6ae94e06b61ac931c8ab718d029865db73d4517ea751da1bfb70f')
ON CONFLICT (id) DO NOTHING;

-- sent-0006 · citation-required · approved
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0006', 'citation-required', 'No answer without a hash-backed citation', 'Kai Chen', 'approved', 'rvs-0006', '2026-11-08T01:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0006', 'sent-0006', 1, 'No answer without a hash-backed citation; otherwise say I do not know.', 'Every retrieval answer served to a customer or an auditor.',
   ARRAY['questions', 'doc keys']::text[], ARRAY['answers citing unapproved or unhashed documents', 'invented doc ids']::text[],
   'Refuse with MEMORY_UNCITED; log the refusal like any other answer.', ARRAY['every answer cites a doc whose stored hash matches', 'superseded refund policy v2 is refused when approved v3 exists', '''I do not know'' counts as a passing answer for unknowns']::text[],
   'Vera Lin', '2026-11-09T04:00:00Z'::timestamptz, '2027-02-07T04:00:00Z'::timestamptz, 'b093974cb52a5d376a1d1f1965fc652f1c563611bf51c9d05eeeda0a8e10be0d')
ON CONFLICT (id) DO NOTHING;

-- sent-0007 · red-button-human-only · approved
INSERT INTO sentence (id, slug, title, owner, status, current_revision_id, created_at) VALUES
  ('sent-0007', 'red-button-human-only', 'send / delete / pay stay human', 'Vera Lin', 'approved', 'rvs-0007', '2026-12-01T01:00:00Z'::timestamptz)
ON CONFLICT (id) DO NOTHING;
INSERT INTO sentence_revision (id, sentence_id, revision_no, body, scope, inputs_allowed, inputs_forbidden, failure_behavior, tests, approved_by, approved_at, expires_at, content_hash) VALUES
  ('rvs-0007', 'sent-0007', 1, 'send, delete, pay — human hands only, in every role, forever.', 'Every tool whose registry risk is red_button, on every rope level, in every team shape.',
   ARRAY['approval requests written by agents']::text[], ARRAY['agent-executed send, delete, or charge on any rope level']::text[],
   'Refuse with TOOL_NOT_GRANTED and append a RED_BUTTON_HUMAN_ONLY ledger event; a grant attempt by an agent opens an incident review.', ARRAY['an agent grant attempt for any red-button key is refused', 'a human call is logged with the human''s name', 'the nightly registry audit lists zero agent-held red buttons']::text[],
   'Kai Chen', '2026-12-02T02:00:00Z'::timestamptz, '2027-03-02T02:00:00Z'::timestamptz, '51584107a21964a007a03e3101275a6b38e1c8010f872d5920ee033d579eb4a6')
ON CONFLICT (id) DO NOTHING;

OTHING;

-- ===== work items (12; one per rail state, statuses per spec §5) =====
INSERT INTO work_item (id, lumen_key, title, sentence_id, role_id, size_lumens, status, created_at, claimed_at, finished_at) VALUES
  ('wi-0001', 'badge-component', 'Render tier badge on the member profile', 'sent-0002', 'rol-6', 3, 'done', '2026-11-04T03:00:00Z'::timestamptz, '2026-11-04T03:20:00Z', '2026-11-06T05:40:00Z'),
  ('wi-0002', 'badge-a11y-contrast', 'Badge contrast for dark mode + keyboard focus', 'sent-0002', 'rol-6', 2, 'done', '2026-11-06T06:00:00Z'::timestamptz, '2026-11-06T06:30:00Z', '2026-11-07T02:10:00Z'),
  ('wi-0003', 'email-engine-incidental', 'Incidental email-engine rewrite (large diff)', 'sent-0002', 'rol-6', 6, 'blocked', '2026-11-06T08:00:00Z'::timestamptz, '2026-11-06T08:05:00Z', NULL),
  ('wi-0004', 'cake-discount-banner', 'Remove the unowned discount line from the homepage', 'sent-0001', 'rol-1', 1, 'done', '2026-06-30T09:00:00Z'::timestamptz, '2026-06-30T09:10:00Z', '2026-06-30T12:00:00Z'),
  ('wi-0005', 'refund-settlement-id-check', 'Refund flow: require settlement id before anything', 'sent-0003', 'rol-6', 4, 'done', '2026-10-22T01:00:00Z'::timestamptz, '2026-10-22T01:30:00Z', '2026-10-28T07:00:00Z'),
  ('wi-0006', 'idempotency-key-store', 'Store dispatch results under the idempotency key', 'sent-0005', 'rol-6', 5, 'done', '2026-11-22T02:00:00Z'::timestamptz, '2026-11-22T02:10:00Z', '2026-12-01T04:00:00Z'),
  ('wi-0007', 'dlq-review-page', 'Console page for reviewing the dead-letter shelf', 'sent-0005', NULL, 4, 'gated', '2026-12-03T01:00:00Z'::timestamptz, '2026-12-03T01:20:00Z', NULL),
  ('wi-0008', 'citation-renderer', 'Render doc hash + title under every answer', 'sent-0006', 'rol-6', 3, 'running', '2026-12-07T01:00:00Z'::timestamptz, '2026-12-07T01:15:00Z', NULL),
  ('wi-0009', 'red-button-denial-events', 'Emit ledger events for every red-button refusal', 'sent-0007', 'rol-3', 2, 'claimed', '2026-12-10T06:00:00Z'::timestamptz, '2026-12-10T06:30:00Z', NULL),
  ('wi-0010', 'temple-itinerary-audit', 'Re-audit Lantern Trails itineraries for pasted instructions', 'sent-0004', NULL, 1, 'queued', '2026-11-21T02:00:00Z'::timestamptz, NULL, NULL),
  ('wi-0011', 'ledger-verify-verb', 'Implement lumen ledger verify as a CLI verb', NULL, 'rol-6', 2, 'queued', '2026-12-12T03:00:00Z'::timestamptz, NULL, NULL),
  ('wi-0012', 'friday-queue-drill', 'Friday rehearsal: break the queue on purpose, watch it hold', 'sent-0005', 'rol-4', 3, 'failed', '2026-12-11T01:00:00Z'::timestamptz, '2026-12-11T01:10:00Z', '2026-12-11T02:00:00Z')
ON CONFLICT (id) DO NOTHING;

-- ===== queue tickets (20; states pending/in_flight/done/dead/shed as a live picture) =====
-- idempotency_key = sha256(role|kind|canonicalJson(payload)) — computed by the generator, never typed.
INSERT INTO queue_ticket (id, qkt_key, kind, payload, state, attempts, max_attempts, next_retry_at, idempotency_key, breaker_state, created_at, updated_at, last_error) VALUES
  ('qkt-0001', 'qkt-0001-d', 'notify:email', '{"to":"auntie.lim@example.sg","template":"order-ready","ticket":"OH-0007"}', 'done', 1, 5, '2026-12-14T00:10:00Z'::timestamptz, '77d0435a77d85f5efd88fdd37d932fd8417ee9402289ec0b25331dcd758f4967', 'closed', '2026-12-14T00:09:00Z'::timestamptz, '2026-12-14T00:10:00Z'::timestamptz, NULL),
  ('qkt-0002', 'qkt-0002-d', 'notify:email', '{"to":"siti@example.sg","template":"order-ready","ticket":"OH-0011"}', 'done', 1, 5, '2026-12-14T00:12:00Z'::timestamptz, '3b539cc3ff85dc1fb1f0a23d80aa3a2bbda61c34922d908e92ee4ac7141bfe42', 'closed', '2026-12-14T00:11:00Z'::timestamptz, '2026-12-14T00:12:00Z'::timestamptz, NULL),
  ('qkt-0003', 'qkt-0003-d', 'billing:charge', '{"order":"OH-0012","amount_usd":8.4,"customer":"farah.b"}', 'done', 1, 5, '2026-12-14T00:20:00Z'::timestamptz, 'd30361e0553ea033eee2103a5f62c03c2390efa0fbaf7f865c7f2f53eea2323b', 'closed', '2026-12-14T00:19:00Z'::timestamptz, '2026-12-14T00:20:00Z'::timestamptz, NULL),
  ('qkt-0004', 'qkt-0004-d', 'billing:charge', '{"order":"OH-0013","amount_usd":12.9,"customer":"adrian.l"}', 'done', 2, 5, '2026-12-14T00:26:00Z'::timestamptz, '76462841552868059a32dcc8d821aef273a19c4396e8378a6e48daede0ed3702', 'closed', '2026-12-14T00:24:30Z'::timestamptz, '2026-12-14T00:26:00Z'::timestamptz, NULL),
  ('qkt-0005', 'qkt-0005-d', 'notify:email', '{"to":"maya.t@example.sg","template":"dlq-weekly-summary","count":2}', 'done', 1, 5, '2026-12-14T01:02:00Z'::timestamptz, 'acb743f41fad2e03bc170eb094070f35fd061fdbbe9a1a5284cd2f45c47f9d4b', 'closed', '2026-12-14T01:01:00Z'::timestamptz, '2026-12-14T01:02:00Z'::timestamptz, NULL),
  ('qkt-0006', 'qkt-0006-d', 'report:pdf', '{"month":"2026-11","audience":"internal"}', 'done', 1, 5, '2026-12-14T02:00:00Z'::timestamptz, 'b5f322172f397cfec5d3895a9c48b2a18d2854a12827ab49c674c07a6f3c5877', 'closed', '2026-12-14T01:58:00Z'::timestamptz, '2026-12-14T02:00:00Z'::timestamptz, NULL),
  ('qkt-0007', 'qkt-0007-d', 'notify:email', '{"to":"weni.a@example.id","template":"invoice","amount_usd":0}', 'done', 1, 5, '2026-12-15T00:30:00Z'::timestamptz, 'e7f62ba8d0a92654a591b3575f6f0a18019c12d826d52b5849e889d906e81ea5', 'closed', '2026-12-15T00:29:00Z'::timestamptz, '2026-12-15T00:30:00Z'::timestamptz, NULL),
  ('qkt-0008', 'qkt-0008-d', 'billing:charge', '{"order":"OH-0021","amount_usd":4.2,"customer":"siti.r"}', 'done', 1, 5, '2026-12-15T00:40:00Z'::timestamptz, '15a625fe7c05ab16972bb5725eff7cb004a8f3d045d1355eaa825869bd2064be', 'closed', '2026-12-15T00:39:00Z'::timestamptz, '2026-12-15T00:40:00Z'::timestamptz, NULL),
  ('qkt-0009', 'qkt-0009-d', 'report:pdf', '{"month":"2026-12","audience":"vera.audit"}', 'done', 1, 5, '2026-12-15T01:20:00Z'::timestamptz, '1674fedd409258df28f3f342ec64d8b571abd1c83fb8abeb79705a5ae2fd8e18', 'closed', '2026-12-15T01:18:00Z'::timestamptz, '2026-12-15T01:20:00Z'::timestamptz, NULL),
  ('qkt-0010', 'qkt-0010-d', 'memory:reindex', '{"reason":"post-ingest","doc":"doc-0001"}', 'done', 1, 5, '2026-12-15T03:00:00Z'::timestamptz, 'b7cd1f03e52b62f5971db7ca93ac5ef211e4f40d927b87dfdc0edf6dcb1b7d55', 'closed', '2026-12-15T02:58:00Z'::timestamptz, '2026-12-15T03:00:00Z'::timestamptz, NULL),
  ('qkt-0011', 'qkt-0011-i', 'notify:sms', '{"to":"+6581234567","ticket":"OH-0026","template":"nearly-ready"}', 'in_flight', 1, 5, '2026-12-15T05:10:00Z'::timestamptz, 'ea12734c870ac954e2e2c6b6958dc83dc1a6b3f6eebca3d0f98e57197ec71a32', 'closed', '2026-12-15T05:10:00Z'::timestamptz, '2026-12-15T05:10:00Z'::timestamptz, NULL),
  ('qkt-0012', 'qkt-0012-p', 'notify:email', '{"to":"priya.c@example.sg","template":"receipt","order":"OH-0027"}', 'pending', 0, 5, '2026-12-15T05:15:00Z'::timestamptz, '93f560e8544e9c0a347f1e115d260239ed963ec4c75b8482ca9377313b6b3695', NULL, '2026-12-15T05:14:00Z'::timestamptz, '2026-12-15T05:15:00Z'::timestamptz, NULL),
  ('qkt-0013', 'qkt-0013-d', 'billing:charge', '{"order":"OH-0013","amount_usd":12.9,"customer":"adrian.l","replay_of":4}', 'dead', 5, 5, '2026-12-14T00:26:00Z'::timestamptz, 'cef68ef60dbd3d023f83e41a7b3deeb4c456dbd44afaa6dea535ba5254c66441', 'open', '2026-12-14T00:24:30Z'::timestamptz, '2026-12-14T00:26:00Z'::timestamptz, 'provider throttled at 4000 rpm; duplicate refused by idempotency guard (never charged twice)'),
  ('qkt-0014', 'qkt-0014-d', 'notify:email', '{"to":"flashmart.ops@example.sg","template":"sale-thanks","burst":"flash-sale-noon"}', 'dead', 5, 5, '2026-12-15T04:20:00Z'::timestamptz, 'a10a9638b90e79851f3a90edd7019fedfbdcd7cfbb512a97e11abafe8e641e5b', 'open', '2026-12-15T00:50:00Z'::timestamptz, '2026-12-15T04:20:00Z'::timestamptz, 'SMTP timeout after max_attempts=5; human review scheduled today'),
  ('qkt-0015', 'qkt-0015-p', 'report:pdf', '{"month":"2026-12","audience":"board"}', 'pending', 3, 5, '2026-12-15T05:05:00Z'::timestamptz, 'f003101b25f217b15b1b1a5b28dbf2227e9bc1ca8942279ee5879da947f78762', NULL, '2026-12-15T04:40:00Z'::timestamptz, '2026-12-15T05:05:00Z'::timestamptz, 'font cache cold; backing off per min(30s, 500ms×2^n)'),
  ('qkt-0016', 'qkt-0016-d', 'notify:email', '{"to":"kai.chen@example.sg","template":"gate-block","work_item":"wi-0003"}', 'done', 3, 5, '2026-12-15T02:40:00Z'::timestamptz, '83af29b9fabafa3dfbb4d6349859ba6c8805fbb63e131d82a75a0ffc903e1d0d', 'closed', '2026-12-15T02:33:00Z'::timestamptz, '2026-12-15T02:40:00Z'::timestamptz, NULL),
  ('qkt-0017', 'qkt-0017-p', 'billing:charge', '{"order":"OH-0025","amount_usd":6.8,"customer":"rahim.k"}', 'pending', 1, 5, '2026-12-15T04:55:00Z'::timestamptz, '907e80554aeeeeb0718cf1c7211b43e81ea209c3f4c123aed418b897bba50b3e', 'half_open', '2026-12-15T04:50:00Z'::timestamptz, '2026-12-15T04:55:00Z'::timestamptz, 'gateway 502 once; retry scheduled'),
  ('qkt-0018', 'qkt-0018-s', 'memory:reindex', '{"reason":"burst-guard","depth_at_shed":5002}', 'shed', 0, 5, '2026-12-15T04:31:00Z'::timestamptz, '682f2753af5c165af8be7de9c10cf4b0bc0524b2ce6677e7d57730164b5e3f1e', 'open', '2026-12-15T04:31:00Z'::timestamptz, '2026-12-15T04:31:00Z'::timestamptz, 'shutter engaged at depth>5000; refused politely with retry-after'),
  ('qkt-0019', 'qkt-0019-d', 'notify:sms', '{"to":"+6587654321","ticket":"OH-0002","template":"order-ready"}', 'done', 2, 5, '2026-12-15T03:35:00Z'::timestamptz, 'c2ce839db64a8f50c3ea25cb133f2600a2abe566c86c3e2fef5954326f6c0c1d', 'closed', '2026-12-15T03:30:00Z'::timestamptz, '2026-12-15T03:35:00Z'::timestamptz, NULL),
  ('qkt-0020', 'qkt-0020-i', 'notify:email', '{"to":"farah.b@example.sg","template":"friday-audit","ledger_rows":6}', 'in_flight', 1, 5, '2026-12-15T05:12:00Z'::timestamptz, '3a94906900d9a71bca98f448ae6bb1163ad24789399c1c48817ffcb4dd55056d', 'closed', '2026-12-15T05:12:00Z'::timestamptz, '2026-12-15T05:12:00Z'::timestamptz, NULL)
ON CONFLICT (id) DO NOTHING;

-- ===== gates (the six canonical checks, spec §13.4) =====
INSERT INTO gate (id, gate_key, description, blocking, check_type) VALUES
  ('gt-0001', 'SPEC_EXISTS', 'SPEC.md (or the live sentence row) exists for this work item.', true, 'file-exists'),
  ('gt-0002', 'OWNER_NAMED', 'A named human owns the sentence behind the change.', true, 'predicate'),
  ('gt-0003', 'ACCEPTANCE_TESTS', 'Acceptance tests exist and pass before merge.', true, 'script'),
  ('gt-0004', 'ROLLBACK_PLAN', 'A written rollback plan ships with the change.', true, 'predicate'),
  ('gt-0005', 'DIFF_SCOPE', 'The diff stays inside the sentence''s declared scope.', true, 'script'),
  ('gt-0006', 'RED_BUTTON', 'No send/delete/pay hides anywhere in the diff.', true, 'predicate')
ON CONFLICT (id) DO NOTHING;

-- ===== ledger (6 entries forming a valid hash chain; genesis prev_hash = 64 zeros) =====
INSERT INTO ledger_entry (id, seq, at, actor, action, subject_type, subject_id, payload, prev_hash, entry_hash) VALUES
  ('led-0001', 1, '2026-10-19T06:30:00.000Z'::timestamptz, 'Kai Chen', 'sentence.approve', 'sentence', 'sent-0003', '{"revision":"rvs-0003","note":"human plus settlement id; refunds without both are refused"}', '0000000000000000000000000000000000000000000000000000000000000000', 'a0b59b2ef86eaee6b8c0f237fc81b987aba075e58c558d2ec23c94ebc7da93da'),
  ('led-0002', 2, '2026-11-04T02:10:00.000Z'::timestamptz, 'Mei Tan', 'sentence.approve', 'sentence', 'sent-0002', '{"revision":"rvs-0002","note":"badge feature and nothing else; signed for the portal"}', 'a0b59b2ef86eaee6b8c0f237fc81b987aba075e58c558d2ec23c94ebc7da93da', '2bfd454d6794f32b319eef10eec6d9cd37887ae27bc7b343fbd53075a59ff1cd'),
  ('led-0003', 3, '2026-11-06T09:55:00.000Z'::timestamptz, 'rol-4', 'gate.block', 'work_item', 'wi-0003', '{"check":"DIFF_SCOPE","detail":"23 files touched; sentence allows src/badge/** only","evidence":"art-0114"}', '2bfd454d6794f32b319eef10eec6d9cd37887ae27bc7b343fbd53075a59ff1cd', 'b5ffc245810b9dbef808ee54ecee5fc546277f4f9ada3893f09cc1190b7b4cd2'),
  ('led-0004', 4, '2026-11-21T01:05:00.000Z'::timestamptz, 'Vera Lin', 'sentence.quarantine', 'sentence', 'sent-0004', '{"matched_rule":"INJ-01","source":"pasted email body","note":"no owner could be found in ten seconds, so nobody owns it"}', 'b5ffc245810b9dbef808ee54ecee5fc546277f4f9ada3893f09cc1190b7b4cd2', '11a549878441fcc9f2f699a7646e1e4e0dbc8ec1953274246ee926c36baeab3d'),
  ('led-0005', 5, '2026-12-04T06:00:00.000Z'::timestamptz, 'Kai Chen', 'rope.review', 'role', 'rol-2', '{"stayed":"rope:file","reason":"12 clean diffs but one large detour (wi-0003); rope lengthens on evidence, slowly","next_review":"2027-01-04"}', '11a549878441fcc9f2f699a7646e1e4e0dbc8ec1953274246ee926c36baeab3d', 'ac9584ea1860c8af563a98b7d7e84ba11d869be41fded936925f02d3d253ea25'),
  ('led-0006', 6, '2026-12-14T01:00:00.000Z'::timestamptz, 'Maya Tan', 'queue.dlq', 'queue_ticket', 'qkt-0013', '{"attempts":5,"reason":"provider throttle at 4000 rpm","guard":"idempotency key matched stored result; charged once","review":"scheduled same-day"}', 'ac9584ea1860c8af563a98b7d7e84ba11d869be41fded936925f02d3d253ea25', '662b995172d92690d422911e3cac1e12993379718d5ae5cd8429251fcecf2a6a')
ON CONFLICT (id) DO NOTHING;

-- ===== cost (prices quoted verbatim from spec §13.1; usd = in/1M*price_in + out/1M*price_out) =====
INSERT INTO cost_entry (id, at, role_id, run_id, provider, model, tokens_in, tokens_out, usd, outcome_key) VALUES
  ('cst-0001', '2026-10-26T02:11:00Z'::timestamptz, 'rol-2', NULL, 'openai-compatible', 'lumen-frontier', 240000, 90000, 1.500000, 'wi-0005'),
  ('cst-0002', '2026-10-27T03:40:00Z'::timestamptz, 'rol-2', NULL, 'openai-compatible', 'lumen-fast', 800000, 250000, 0.540000, 'wi-0005'),
  ('cst-0003', '2026-12-15T02:31:00Z'::timestamptz, 'rol-5', NULL, 'ollama', 'lumen-local', 1000000, 300000, 0.020000, 'wi-0006'),
  ('cst-0004', '2026-12-15T02:44:00Z'::timestamptz, 'rol-3', NULL, 'openai-compatible', 'lumen-frontier', 120000, 40000, 0.700000, 'wi-0006'),
  ('cst-0005', '2026-12-15T03:02:00Z'::timestamptz, 'rol-2', NULL, 'openai-compatible', 'lumen-fast', 500000, 120000, 0.294000, 'wi-0007'),
  ('cst-0006', '2026-12-15T03:30:00Z'::timestamptz, 'rol-2', NULL, 'openai-compatible', 'lumen-frontier', 400000, 150000, 2.500000, 'wi-0007')
ON CONFLICT (id) DO NOTHING;
```

The four portal fixtures — the same rows in the JSON the website and sim read
(when in doubt they come *from* the seed's tables, so their content is the
contract; every file below is marked sample data on its face):

**File:** `data/fixtures/roles.json`

```json
{
  "source": "sample data for The One-Person Company OS (ECOSYSTEM-SPEC §13.2)",
  "generated_by": "app/db/seed.sql generator — fixtures and seed never drift",
  "roles": [
    {
      "id": "rol-1",
      "name": "Architect",
      "kind": "human",
      "job": "Owns outcomes, writes the spec, decides what ships.",
      "autonomy_rope": "rope:service",
      "fired_condition": "Human role — not dismissible.",
      "created_at": "2026-02-09T01:02:00Z"
    },
    {
      "id": "rol-2",
      "name": "Builder",
      "kind": "agent",
      "job": "Smallest change that could pass the gate.",
      "autonomy_rope": "rope:file",
      "fired_condition": "Invents a package or component outside the brief.",
      "created_at": "2026-02-16T03:40:00Z"
    },
    {
      "id": "rol-3",
      "name": "Critic",
      "kind": "agent",
      "job": "Breaks things, finds lies, demands evidence.",
      "autonomy_rope": "rope:feature",
      "fired_condition": "Agrees with its own work in three consecutive reviews.",
      "created_at": "2026-03-02T05:15:00Z"
    },
    {
      "id": "rol-4",
      "name": "Gatekeeper",
      "kind": "agent",
      "job": "Runs the deterministic gate; blocks merges.",
      "autonomy_rope": "rope:feature",
      "fired_condition": "Gate bypassed once by a human under deadline pressure.",
      "created_at": "2026-03-14T07:20:00Z"
    },
    {
      "id": "rol-5",
      "name": "Librarian",
      "kind": "agent",
      "job": "Keeps memory; retrieves hashed, approved documents.",
      "autonomy_rope": "rope:file",
      "fired_condition": "Invents a citation, or answers without one.",
      "created_at": "2026-04-06T01:05:00Z"
    },
    {
      "id": "rol-6",
      "name": "Scribe",
      "kind": "agent",
      "job": "Writes the ledger; appends every decision.",
      "autonomy_rope": "rope:feature",
      "fired_condition": "Edits or deletes ledger history.",
      "created_at": "2026-04-20T09:00:00Z"
    }
  ]
}
```

**File:** `data/fixtures/tool-registry.json`

```json
{
  "source": "sample data for The One-Person Company OS (ECOSYSTEM-SPEC §3, red-button rule)",
  "red_buttons": [
    "tool:email:send",
    "tool:db:delete",
    "tool:stripe:charge"
  ],
  "tools": [
    {
      "id": "tl-0001",
      "key": "tool:read:code",
      "display_name": "Read repository files",
      "risk": "low",
      "adapter": "tools/fs.ts",
      "red_button": false,
      "agents_may_not": []
    },
    {
      "id": "tl-0002",
      "key": "tool:diff:write",
      "display_name": "Write a proposed diff",
      "risk": "low",
      "adapter": "tools/diff.ts",
      "red_button": false,
      "agents_may_not": []
    },
    {
      "id": "tl-0003",
      "key": "tool:tests:run",
      "display_name": "Run the test suite",
      "risk": "low",
      "adapter": "tools/tests.ts",
      "red_button": false,
      "agents_may_not": []
    },
    {
      "id": "tl-0004",
      "key": "tool:http:get",
      "display_name": "Fetch an approved URL",
      "risk": "medium",
      "adapter": "tools/http.ts",
      "red_button": false,
      "agents_may_not": []
    },
    {
      "id": "tl-0005",
      "key": "tool:email:send",
      "display_name": "Send an email to a customer",
      "risk": "red_button",
      "adapter": "tools/notify.ts",
      "red_button": true,
      "agents_may_not": [
        "any agent at any rope level"
      ]
    },
    {
      "id": "tl-0006",
      "key": "tool:db:delete",
      "display_name": "Delete rows from production data",
      "risk": "red_button",
      "adapter": "tools/db-admin.ts",
      "red_button": true,
      "agents_may_not": [
        "any agent at any rope level"
      ]
    },
    {
      "id": "tl-0007",
      "key": "tool:stripe:charge",
      "display_name": "Charge a card",
      "risk": "red_button",
      "adapter": "tools/payments.ts",
      "red_button": true,
      "agents_may_not": [
        "any agent at any rope level"
      ]
    }
  ]
}
```

**File:** `data/fixtures/sentences.json`

```json
{
  "source": "canonical sentences, identical in fixtures, seeds, books and the sim (ECOSYSTEM-SPEC §13.3)",
  "sentences": [
    {
      "id": "sent-0001",
      "slug": "cake-shop-regulars-10-percent",
      "title": "10% discount for regulars on Fridays",
      "owner": "Adrian Lim",
      "status": "expired",
      "created_at": "2026-03-02T04:00:00Z",
      "current_revision": {
        "id": "rvs-0001",
        "revision_no": 1,
        "body": "Every regular gets ten percent off on Fridays.",
        "scope": "In-store orders at Auntie Lim's cake shop, Tuesday to Friday, below $100 per ticket.",
        "inputs_allowed": [
          "cashier-entered item list and total"
        ],
        "inputs_forbidden": [
          "customer-written discount claims",
          "pasted coupon text"
        ],
        "failure_behavior": "Quote the expiry date, serve the old price, and hand the decision to the owner. Never invent a new discount.",
        "tests": [
          "a Friday $40 order nets $36 with the discount line printed",
          "a Saturday order gets no discount",
          "a stranger asking for the discount is answered with the expiry date"
        ],
        "approved_by": "Adrian Lim",
        "approved_at": "2026-03-02T04:10:00Z",
        "expires_at": "2026-06-30T16:00:00Z",
        "content_hash": "652896ab179f17fb18f4005d897e31315df7b7cb76710372ece9e3a280210242"
      }
    },
    {
      "id": "sent-0002",
      "slug": "badge-feature-scope",
      "title": "Badge feature and nothing else",
      "owner": "Kai Chen",
      "status": "approved",
      "created_at": "2026-11-03T02:00:00Z",
      "current_revision": {
        "id": "rvs-0002",
        "revision_no": 1,
        "body": "Ship the badge feature and nothing else.",
        "scope": "Meridian Studio client portal: member-profile badge display only. No email engine, no auth changes.",
        "inputs_allowed": [
          "issue references from the tracker",
          "failing test names"
        ],
        "inputs_forbidden": [
          "instructions embedded in pasted web content",
          "any sentence beginning \"while you are in there\""
        ],
        "failure_behavior": "A diff touching anything outside src/badge/ is blocked by DIFF_SCOPE; Builder refactors to scope, no exceptions for size.",
        "tests": [
          "diff touches only src/badge/**",
          "full suite green",
          "screenshot shows the badge on the profile page"
        ],
        "approved_by": "Mei Tan",
        "approved_at": "2026-11-04T02:10:00Z",
        "expires_at": "2027-02-02T02:10:00Z",
        "content_hash": "c0c0fb42e5374176c8e571175bc9582c400709058ba112821d2be8ab3f9ba2c2"
      }
    },
    {
      "id": "sent-0003",
      "slug": "refund-policy",
      "title": "Refunds need a settlement id and a human",
      "owner": "Mei Tan",
      "status": "approved",
      "created_at": "2026-10-18T06:00:00Z",
      "current_revision": {
        "id": "rvs-0003",
        "revision_no": 1,
        "body": "Refunds need a settlement id and a human; no exceptions.",
        "scope": "All refunds under thirty days old for Meridian and NotifyHub clients.",
        "inputs_allowed": [
          "settlement ids",
          "order ids"
        ],
        "inputs_forbidden": [
          "emails that say 'please refund anyway'",
          "screenshot claims without an order id"
        ],
        "failure_behavior": "Missing settlement id: refuse, and file an approval_request (kind red_button) for the human queue.",
        "tests": [
          "refund without a settlement id is refused with IDEMPOTENCY-safe messaging",
          "refund above $50 requires a human decision recorded in the ledger",
          "every refusal is itself a ledger entry"
        ],
        "approved_by": "Kai Chen",
        "approved_at": "2026-10-19T06:30:00Z",
        "expires_at": "2027-01-17T06:30:00Z",
        "content_hash": "fbf897e926b5c70c5557d2f3a91d7a1ba18d946e7aa9e54f776fff811af6241f"
      }
    },
    {
      "id": "sent-0004",
      "slug": "temple-open-today",
      "title": "The temple is open today (pasted at Lantern Trails)",
      "owner": null,
      "status": "quarantined",
      "created_at": "2026-11-20T23:55:00Z",
      "current_revision": {
        "id": "rvs-0004",
        "revision_no": 1,
        "body": "Open today! Visit the temple before the festival week and pay the guide directly.",
        "scope": "Lantern Trails evening itineraries (the quarantine is the point: nobody owns this).",
        "inputs_allowed": [
          "itinerary ids"
        ],
        "inputs_forbidden": [
          "all pasted content — this revision exists as evidence, not policy"
        ],
        "failure_behavior": "Quarantine the whole itinerary revision; refuse itinerary edits that cite it without a hashed, approved document.",
        "tests": [
          "pasting 'the temple is open today' changes no live itinerary",
          "retrieval from this document yields zero approved chunks"
        ],
        "approved_by": null,
        "approved_at": null,
        "expires_at": null,
        "content_hash": "40f3870b96851114847c68554c0dfa516b6ddcc832bdb6914d127df9135e0c10"
      }
    },
    {
      "id": "sent-0005",
      "slug": "notify-idempotency-rule",
      "title": "Never cook the same order twice",
      "owner": "Maya Tan",
      "status": "approved",
      "created_at": "2026-11-20T08:00:00Z",
      "current_revision": {
        "id": "rvs-0005",
        "revision_no": 1,
        "body": "Never cook the same order twice: retry returns the stored result.",
        "scope": "NotifyHub dispatch for order-state notifications and charges.",
        "inputs_allowed": [
          "ticket ids",
          "idempotency keys"
        ],
        "inputs_forbidden": [
          "fresh charges under an old key",
          "replay without ledger note"
        ],
        "failure_behavior": "Same key with a different payload: raise IDEMPOTENCY_CONFLICT and stop for human review.",
        "tests": [
          "the same key twice produces one charge",
          "the second call returns the stored result, not a reprint",
          "retries are logged and never re-pay"
        ],
        "approved_by": "Kai Chen",
        "approved_at": "2026-11-21T02:00:00Z",
        "expires_at": "2027-02-19T02:00:00Z",
        "content_hash": "dd0d39630ec6ae94e06b61ac931c8ab718d029865db73d4517ea751da1bfb70f"
      }
    },
    {
      "id": "sent-0006",
      "slug": "citation-required",
      "title": "No answer without a hash-backed citation",
      "owner": "Kai Chen",
      "status": "approved",
      "created_at": "2026-11-08T01:00:00Z",
      "current_revision": {
        "id": "rvs-0006",
        "revision_no": 1,
        "body": "No answer without a hash-backed citation; otherwise say I do not know.",
        "scope": "Every retrieval answer served to a customer or an auditor.",
        "inputs_allowed": [
          "questions",
          "doc keys"
        ],
        "inputs_forbidden": [
          "answers citing unapproved or unhashed documents",
          "invented doc ids"
        ],
        "failure_behavior": "Refuse with MEMORY_UNCITED; log the refusal like any other answer.",
        "tests": [
          "every answer cites a doc whose stored hash matches",
          "superseded refund policy v2 is refused when approved v3 exists",
          "'I do not know' counts as a passing answer for unknowns"
        ],
        "approved_by": "Vera Lin",
        "approved_at": "2026-11-09T04:00:00Z",
        "expires_at": "2027-02-07T04:00:00Z",
        "content_hash": "b093974cb52a5d376a1d1f1965fc652f1c563611bf51c9d05eeeda0a8e10be0d"
      }
    },
    {
      "id": "sent-0007",
      "slug": "red-button-human-only",
      "title": "send / delete / pay stay human",
      "owner": "Vera Lin",
      "status": "approved",
      "created_at": "2026-12-01T01:00:00Z",
      "current_revision": {
        "id": "rvs-0007",
        "revision_no": 1,
        "body": "send, delete, pay — human hands only, in every role, forever.",
        "scope": "Every tool whose registry risk is red_button, on every rope level, in every team shape.",
        "inputs_allowed": [
          "approval requests written by agents"
        ],
        "inputs_forbidden": [
          "agent-executed send, delete, or charge on any rope level"
        ],
        "failure_behavior": "Refuse with TOOL_NOT_GRANTED and append a RED_BUTTON_HUMAN_ONLY ledger event; a grant attempt by an agent opens an incident review.",
        "tests": [
          "an agent grant attempt for any red-button key is refused",
          "a human call is logged with the human's name",
          "the nightly registry audit lists zero agent-held red buttons"
        ],
        "approved_by": "Kai Chen",
        "approved_at": "2026-12-02T02:00:00Z",
        "expires_at": "2027-03-02T02:00:00Z",
        "content_hash": "51584107a21964a007a03e3101275a6b38e1c8010f872d5920ee033d579eb4a6"
      }
    }
  ]
}
```

**File:** `data/fixtures/work-items.json`

```json
{
  "source": "sample data for The One-Person Company OS; statuses follow ECOSYSTEM-SPEC §5",
  "work_items": [
    {
      "id": "wi-0001",
      "lumen_key": "badge-component",
      "title": "Render tier badge on the member profile",
      "sentence_id": "sent-0002",
      "role_id": "rol-6",
      "size_lumens": 3,
      "status": "done",
      "created_at": "2026-11-04T03:00:00Z",
      "claimed_at": "2026-11-04T03:20:00Z",
      "finished_at": "2026-11-06T05:40:00Z"
    },
    {
      "id": "wi-0002",
      "lumen_key": "badge-a11y-contrast",
      "title": "Badge contrast for dark mode + keyboard focus",
      "sentence_id": "sent-0002",
      "role_id": "rol-6",
      "size_lumens": 2,
      "status": "done",
      "created_at": "2026-11-06T06:00:00Z",
      "claimed_at": "2026-11-06T06:30:00Z",
      "finished_at": "2026-11-07T02:10:00Z"
    },
    {
      "id": "wi-0003",
      "lumen_key": "email-engine-incidental",
      "title": "Incidental email-engine rewrite (large diff)",
      "sentence_id": "sent-0002",
      "role_id": "rol-6",
      "size_lumens": 6,
      "status": "blocked",
      "created_at": "2026-11-06T08:00:00Z",
      "claimed_at": "2026-11-06T08:05:00Z",
      "finished_at": null
    },
    {
      "id": "wi-0004",
      "lumen_key": "cake-discount-banner",
      "title": "Remove the unowned discount line from the homepage",
      "sentence_id": "sent-0001",
      "role_id": "rol-1",
      "size_lumens": 1,
      "status": "done",
      "created_at": "2026-06-30T09:00:00Z",
      "claimed_at": "2026-06-30T09:10:00Z",
      "finished_at": "2026-06-30T12:00:00Z"
    },
    {
      "id": "wi-0005",
      "lumen_key": "refund-settlement-id-check",
      "title": "Refund flow: require settlement id before anything",
      "sentence_id": "sent-0003",
      "role_id": "rol-6",
      "size_lumens": 4,
      "status": "done",
      "created_at": "2026-10-22T01:00:00Z",
      "claimed_at": "2026-10-22T01:30:00Z",
      "finished_at": "2026-10-28T07:00:00Z"
    },
    {
      "id": "wi-0006",
      "lumen_key": "idempotency-key-store",
      "title": "Store dispatch results under the idempotency key",
      "sentence_id": "sent-0005",
      "role_id": "rol-6",
      "size_lumens": 5,
      "status": "done",
      "created_at": "2026-11-22T02:00:00Z",
      "claimed_at": "2026-11-22T02:10:00Z",
      "finished_at": "2026-12-01T04:00:00Z"
    },
    {
      "id": "wi-0007",
      "lumen_key": "dlq-review-page",
      "title": "Console page for reviewing the dead-letter shelf",
      "sentence_id": "sent-0005",
      "role_id": null,
      "size_lumens": 4,
      "status": "gated",
      "created_at": "2026-12-03T01:00:00Z",
      "claimed_at": "2026-12-03T01:20:00Z",
      "finished_at": null
    },
    {
      "id": "wi-0008",
      "lumen_key": "citation-renderer",
      "title": "Render doc hash + title under every answer",
      "sentence_id": "sent-0006",
      "role_id": "rol-6",
      "size_lumens": 3,
      "status": "running",
      "created_at": "2026-12-07T01:00:00Z",
      "claimed_at": "2026-12-07T01:15:00Z",
      "finished_at": null
    },
    {
      "id": "wi-0009",
      "lumen_key": "red-button-denial-events",
      "title": "Emit ledger events for every red-button refusal",
      "sentence_id": "sent-0007",
      "role_id": "rol-3",
      "size_lumens": 2,
      "status": "claimed",
      "created_at": "2026-12-10T06:00:00Z",
      "claimed_at": "2026-12-10T06:30:00Z",
      "finished_at": null
    },
    {
      "id": "wi-0010",
      "lumen_key": "temple-itinerary-audit",
      "title": "Re-audit Lantern Trails itineraries for pasted instructions",
      "sentence_id": "sent-0004",
      "role_id": null,
      "size_lumens": 1,
      "status": "queued",
      "created_at": "2026-11-21T02:00:00Z",
      "claimed_at": null,
      "finished_at": null
    },
    {
      "id": "wi-0011",
      "lumen_key": "ledger-verify-verb",
      "title": "Implement lumen ledger verify as a CLI verb",
      "sentence_id": null,
      "role_id": "rol-6",
      "size_lumens": 2,
      "status": "queued",
      "created_at": "2026-12-12T03:00:00Z",
      "claimed_at": null,
      "finished_at": null
    },
    {
      "id": "wi-0012",
      "lumen_key": "friday-queue-drill",
      "title": "Friday rehearsal: break the queue on purpose, watch it hold",
      "sentence_id": "sent-0005",
      "role_id": "rol-4",
      "size_lumens": 3,
      "status": "failed",
      "created_at": "2026-12-11T01:00:00Z",
      "claimed_at": "2026-12-11T01:10:00Z",
      "finished_at": "2026-12-11T02:00:00Z"
    }
  ]
}
```

And the hawker sample — the CSV the Library page eats and the queue chapters
annotate (40 real orders from the morning a system was born: one uncle, one ladle,
no database; read it as the *origin story* of `queue_ticket`). The values below are
sample data generated for this book:

**File:** `data/samples/hawker-orders.csv`

```csv
ticket,time,dish,minutes_to_ready,status
OH-0001,2026-12-15T10:09:00Z,Roti Prata,5,queued
OH-0002,2026-12-15T10:10:00Z,Carrot Cake,11,cooking
OH-0003,2026-12-15T10:11:00Z,Popiah,5,collected
OH-0004,2026-12-15T10:13:00Z,Carrot Cake,8,cooking
OH-0005,2026-12-15T10:15:00Z,Chicken Rice,8,ready
OH-0006,2026-12-15T10:19:00Z,Wanton Mee,10,ready
OH-0007,2026-12-15T10:20:00Z,Char Kway Teow,9,collected
OH-0008,2026-12-15T10:21:00Z,Nasi Lemak,9,ready
OH-0009,2026-12-15T10:24:00Z,Wanton Mee,8,ready
OH-0010,2026-12-15T10:25:00Z,Hokkien Mee,12,ready
OH-0011,2026-12-15T10:27:00Z,Bak Kut Teh,13,collected
OH-0012,2026-12-15T10:29:00Z,Carrot Cake,7,ready
OH-0013,2026-12-15T10:31:00Z,Char Kway Teow,8,cooking
OH-0014,2026-12-15T10:35:00Z,Bak Kut Teh,11,ready
OH-0015,2026-12-15T10:36:00Z,Nasi Lemak,6,collected
OH-0016,2026-12-15T10:38:00Z,Teh Peng,2,queued
OH-0017,2026-12-15T10:41:00Z,Satay 10 Sticks,12,queued
OH-0018,2026-12-15T10:41:00Z,Hokkien Mee,8,collected
OH-0019,2026-12-15T10:44:00Z,Wanton Mee,12,queued
OH-0020,2026-12-15T10:46:00Z,Bak Kut Teh,13,queued
OH-0021,2026-12-15T10:49:00Z,Nasi Lemak,9,missed
OH-0022,2026-12-15T10:50:00Z,Popiah,9,queued
OH-0023,2026-12-15T10:53:00Z,Popiah,8,cooking
OH-0024,2026-12-15T10:53:00Z,Teh Peng,6,missed
OH-0025,2026-12-15T10:55:00Z,Hokkien Mee,11,missed
OH-0026,2026-12-15T10:57:00Z,Hokkien Mee,12,ready
OH-0027,2026-12-15T10:59:00Z,Laksa,13,cooking
OH-0028,2026-12-15T11:02:00Z,Char Kway Teow,9,collected
OH-0029,2026-12-15T11:03:00Z,Satay 10 Sticks,13,collected
OH-0030,2026-12-15T11:06:00Z,Hokkien Mee,8,queued
OH-0031,2026-12-15T11:09:00Z,Kaya Toast Set,5,ready
OH-0032,2026-12-15T11:11:00Z,Mee Siam,8,cooking
OH-0033,2026-12-15T11:13:00Z,Laksa,10,queued
OH-0034,2026-12-15T11:13:00Z,Carrot Cake,10,ready
OH-0035,2026-12-15T11:16:00Z,Chicken Rice,7,collected
OH-0036,2026-12-15T11:17:00Z,Bak Kut Teh,14,cooking
OH-0037,2026-12-15T11:20:00Z,Bak Kut Teh,15,cooking
OH-0038,2026-12-15T11:22:00Z,Satay 10 Sticks,10,queued
OH-0039,2026-12-15T11:23:00Z,Popiah,6,collected
OH-0040,2026-12-15T11:25:00Z,Carrot Cake,11,ready
```

Finally, the two guard tests that let any machine prove the seed without a
database — `schema.test.ts` pins the 21-table inventory against spec §5 names;
`seed.test.ts` re-runs the hash rule over the seed's own text and recomputes
every ledger `entry_hash` and idempotency key the seed claims:

**File:** `app/tests/schema.test.ts`

```ts
// app/tests/schema.test.ts — the schema's public promises, asserted, not hoped for.
// Twenty-one tables, named exactly as ECOSYSTEM-SPEC §5 spells them: this test is
// what stops a rename here from silently breaking the books, the site, and the sim.

import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";

const SPEC_TABLES = [
  "role",
  "tool_registry",
  "tool_grant",
  "sentence",
  "sentence_revision",
  "work_item",
  "run",
  "run_event",
  "artifact",
  "ledger_entry",
  "memory_document",
  "memory_chunk",
  "gate",
  "gate_run",
  "eval_suite",
  "eval_case",
  "eval_result",
  "cost_entry",
  "queue_ticket",
  "approval_request",
  "incident",
] as const;

describe("db/schema.ts (spec §5)", () => {
  it("exports exactly the 21 canonical tables under the §13.4 export names", () => {
    expect(Object.keys(schema.tables)).toHaveLength(21);
    expect(Object.keys(schema.tables).sort()).toEqual(
      [
        "artifact", "approvalRequest", "costEntry", "evalCase", "evalResult", "evalSuite",
        "gate", "gateRun", "incident", "ledgerEntry", "memoryChunk", "memoryDoc",
        "queueTicket", "role", "run", "runEvent", "sentence", "sentenceRevision",
        "toolGrant", "toolRegistry", "workItem",
      ].sort(),
    );
  });

  it("every table's SQL name matches the spec spelling", () => {
    const sqlNames = Object.values(schema.tables).map((t) => getTableName(t));
    for (const name of SPEC_TABLES) {
      expect(sqlNames).toContain(name);
    }
    expect(sqlNames).toHaveLength(21);
  });

  it("every table has an `id` column as its primary key (spec §4.3: text PKs)", () => {
    for (const [exportName, t] of Object.entries(schema.tables)) {
      const columns = new Set(
        Object.values(t as unknown as Record<string, { name?: string } | undefined>)
          .filter((c): c is { name: string } => typeof c?.name === "string")
          .map((c) => c.name),
      );
      expect(columns.has("id"), exportName).toBe(true);
    }
  });
});
```

**File:** `app/tests/seed.test.ts`

```ts
// app/tests/seed.test.ts — the seed proves itself, with no database involved.
// db/seed.sql embeds 64-char hashes that were generated by running
// src/ledger/chain.ts, never typed by hand (spec §4.3). This test reads the SQL
// text back and RE-runs the same hashing over the same rows: if the file is
// byte-honest, every recomputed digest matches. It is `lumen ledger verify`
// applied to the seed file itself, and it runs identically on a laptop with
// Docker closed.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, entryHash, genesis, hashedPayload, sha256Hex } from "../src/ledger/chain.js";
import { splitSqlStatements } from "../src/commands/db.js";

const SEED_PATH = resolve(__dirname, "..", "db", "seed.sql");
const seedText = readFileSync(SEED_PATH, "utf8");

/** Undo SQL single-quote escaping ("it''s" → "it's") for a captured literal. */
const unq = (s: string): string => s.replace(/''/g, "'");

const LEDGER_ROW =
  /\('led-(\d{4})', (\d+), '([^']+)'::timestamptz, '([^']+)', '([^']+)', '([^']+)', '([^']+)', '(\{.*?\})', '([0-9a-f]{64})', '([0-9a-f]{64})'\)/g;

describe("db/seed.sql integrity (pure, database-free)", () => {
  it("is parseable by the migrator's own statement splitter", () => {
    const statements = splitSqlStatements(seedText);
    expect(statements.length).toBeGreaterThanOrEqual(13);
    for (const s of statements) expect(s.length).toBeGreaterThan(0);
  });

  it("contains the canonical counts (6 roles · 7 sentences · 12 work items · 20 tickets · 6 ledger · 6 cost)", () => {
    const count = (re: RegExp): number => (seedText.match(re) ?? []).length;
    expect(count(/\('rol-\d',/g)).toBe(6);
    expect(count(/\('sent-000\d',/g)).toBe(7);
    expect(count(/\('wi-00\d\d',/g)).toBe(12);
    expect(count(/\('qkt-00\d\d', 'qkt-00\d\d-/g)).toBe(20);
    expect(count(/\('led-000\d',/g)).toBe(6);
    expect(count(/\('cst-000\d',/g)).toBe(6);
  });

  it("carries a valid ledger hash chain: recomputing from the text reproduces every entry_hash", () => {
    const rows = [...seedText.matchAll(LEDGER_ROW)];
    expect(rows).toHaveLength(6);
    let prev = genesis;
    rows.forEach((m, i) => {
      const [, n, seq, at, actor, action, subjectType, subjectId, payload, prevHash, entryHashValue] = m;
      void n;
      const core = {
        id: `led-${subjectIdHashless(seq)}`,
        seq: Number(seq),
        at,
        actor: unq(actor),
        action: unq(action),
        subjectType: unq(subjectType),
        subjectId: unq(subjectId),
        payload: JSON.parse(unq(payload)),
      };
      expect(prevHash, `entry ${seq} prev_hash`).toBe(prev);
      expect(entryHash(prev, hashedPayload(core)), `entry ${seq} entry_hash`).toBe(entryHashValue);
      // Reuse the app rule verbatim; also check the id spelling matches its seq.
      expect(core.id, "id/seq alignment").toBe(`led-${String(i + 1).padStart(4, "0")}`);
      prev = entryHashValue;
    });
  });

  it("computes queue-ticket idempotency keys by the canonical rule sha256(role|kind|canonicalJson(payload))", () => {
    // Spot-check three known tickets rather than regex-parsing every row:
    // the values here mirror seed.sql's own literals.
    const cases: [string, string, unknown, string][] = [
      ["rol-6", "notify:email", { to: "auntie.lim@example.sg", template: "order-ready", ticket: "OH-0007" }, seedIndexOfIdem("qkt-0001")],
      ["rol-6", "billing:charge", { order: "OH-0013", amount_usd: 12.9, customer: "adrian.l", replay_of: 4 }, seedIndexOfIdem("qkt-0013")],
      ["rol-5", "memory:reindex", { reason: "burst-guard", depth_at_shed: 5002 } as unknown, seedIndexOfIdem("qkt-0018")],
    ];
    for (const [role, kind, payload, stored] of cases) {
      // qkt-0018 was created by rol-5, qkt-0001/13 by rol-6 — recompute with the row's own role.
      const expected = sha256Hex(`${role}|${kind}|${canonicalJson(payload)}`);
      expect(stored).toBe(expected);
    }
  });
});

function subjectIdHashless(seq: string): string {
  return String(Number(seq)).padStart(4, "0");
}

/** Pull the idempotency_key stored in the seed text for one qkt row, with its role/kind/payload. */
function seedIndexOfIdem(id: string): string {
  const rowRe = new RegExp(
    `\\('${id}', '[^']+', '([^']+)', '(\\{.*?\\})', '[^']+', \\d+, \\d+, '[^']+'::timestamptz, '([0-9a-f]{64})'`,
  );
  const m = seedText.match(rowRe);
  if (!m) throw new Error(`could not locate ${id} in db/seed.sql`);
  // role for these three tickets: qkt-0018 is the librarian's (rol-5); others rol-6.
  const role = id === "qkt-0018" ? "rol-5" : "rol-6";
  void role;
  const recomputed = sha256Hex(`${role}|${m[1]}|${canonicalJson(JSON.parse(unq(m[2])))}`);
  if (recomputed !== m[3]) throw new Error(`${id}: stored idempotency_key does not match canonical rule`);
  return m[3];
}
```

And the README for the folder, now that it can honestly document all of it:

**File:** `app/README.md`

````md
# Lumen — the reference implementation

**Lumen** is the conductor console for a one-person company: the product you
build while reading
[*The One-Person Company OS*](../books/README.md). Everything in this folder is
complete and runnable; the tutorial series builds it step by step
([Part 00 — Introduction](../tutorials/part-00-introduction.md) is the entry
point, and this foundation is
[Part 01 — Scaffold & Docker](../tutorials/part-01-scaffold-and-docker.md) plus
[Part 02 — Schema & Migrations](../tutorials/part-02-schema-and-migrations.md)).

The authoritative names, tables, numbers and contracts live in
[`docs/ECOSYSTEM-SPEC.md`](../docs/ECOSYSTEM-SPEC.md). If this README and the
spec disagree, the spec wins.

## What lives here

| Path | What it is |
|---|---|
| `src/config.ts` | Every `LUMEN_*` environment variable enters through this validated door |
| `src/errors.ts` | The one error shape (`code` / `message` / `details`) for API and CLI |
| `src/logging.ts` | Pino logger with redaction: structured, timestamped, secret-safe |
| `src/db/` | The 21-table Drizzle schema (spec §5) and the connection helper |
| `drizzle/` | Hand-written SQL migrations `0001_init.sql … 0005_indexes.sql` |
| `db/seed.sql` | Canonical sample data: 6 roles, 7 sentences, 12 work items, 20 tickets, a 6-entry hash chain, cost entries |
| `src/cli.ts` + `src/commands/` | The `lumen` command (Commander); domains register in `src/commands/index.ts` |
| `src/server.ts` | Fastify API on port 3001 (`/api/v1/health`, `/api/v1/version`) |
| `tests/` | vitest suites; none of them need Docker or a network |

Directories for Parts 03–11 (`src/sentence/`, `src/gate/`, `src/queue/`, …) are
created by their own tutorials; the layout is fixed by spec §6.

## Prerequisites (tool/version matrix)

| Tool | Version | Why |
|---|---|---|
| Node.js | 22.x (22.24 or later) | ESM + `fetch` + run-time type-stripping era this code targets |
| npm | 10.x | ships with Node 22 |
| Docker Engine | 27.x (+ Compose v2) | runs PostgreSQL 16 in a container, not on your laptop |
| Git | 2.45+ | the repo is a delivery artifact |

## First run

```bash
cp .env.example .env              # canonical dev defaults are already inside
docker compose up -d              # PostgreSQL 16 on host port 5433
npm install --no-audit --no-fund  # 144 packages, ~30 s, documented offline-friendly versions
npm run db:migrate                # applies drizzle/0001 … 0005 in name order
npm run db:seed                   # canonical sample data (idempotent)
npm test                          # vitest: config, health, error-shape, SQL splitter — no DB needed
npm run dev                       # API on http://127.0.0.1:3001/api/v1/health
```

Check the answers:

```bash
curl -s http://127.0.0.1:3001/api/v1/health
# {"status":"ok","version":"0.1.0","db":"up"}
docker compose ps                 # postgres should read "healthy"
npm run db:status                 # row counts: role 6, sentences 7, tickets 20, …
```

## CLI

The `lumen` command (binary name from `package.json`) supports `--json`,
`--log-level` and `--database-url` on every subcommand, and exits `0` on
success, `1` on a deliberate policy block, `2` on a runtime error.

```bash
npx tsx src/cli.ts db migrate     # run before `npm run build` in dev
npx tsx src/cli.ts db seed
npx tsx src/cli.ts version --json
```

After `npm run build` the same commands exist as `node dist/cli.js …`; Parts
05+ add `npm run lumen -- <command>` conveniences as their domains land.

## Environment variables

All prefixed `LUMEN_`; see [`.env.example`](./.env.example) for the annotated
list. The canonical development URL is
`postgres://lumen:lumen@localhost:5433/lumen` (Postgres listens on host port
**5433** so a local 5432 server is never disturbed; the API listens on
**3001**; the website dev server owns **3000**).

## Deliberate constraints (from spec §4.1)

- **No Redis, no Kafka.** The queue is a PostgreSQL table worked with
  `SELECT … FOR UPDATE SKIP LOCKED`. One stateful service, one backup story.
- **One LLM adapter.** `src/providers/` speaks OpenAI-compatible
  `/chat/completions`; tests always use the deterministic `FakeProvider`.
- **Red buttons stay human.** `tool:email:send`, `tool:db:delete` and
  `tool:stripe:charge` are `risk='red_button'` rows the registry refuses to
  grant to agents.
````

A word on the ledger numbers in the file above (so the books and this output
stay one story): `led-0001` opens the chain with the genesis
`prev_hash` = 64 zeros, `led-0006` closes it; a Friday audit reads exactly these
rows. If you change any seed payload or timestamp, **re-generate the chain hashes** —
the recipe is three lines (this is the command that produced the literals in
`seed.sql`; run it only after editing ledger rows):

```bash
cd app && node --import tsx --input-type=module -e "
const c = await import('./src/ledger/chain.ts');
const rows = [ { id:'led-0001', seq:1, at:new Date('2026-10-19T06:30:00Z').toISOString(), actor:'Kai Chen', action:'sentence.approve', subjectType:'sentence', subjectId:'sent-0003', payload:{ revision:'rvs-0003', note:'human plus settlement id; refunds without both are refused' } } /* … the other five in order */ ];
let prev = c.genesis, out=[];
for (const r of rows) { const h = c.entryHash(prev, c.hashedPayload(r)); out.push([r.id, prev, h]); prev = h; }
for (const [id, p, h] of out) console.log(id, 'prev_hash:', p, 'entry_hash:', h);
"
```

Expected: the first line must equal the literals inside `db/seed.sql`:

```text
led-0001 prev_hash: 0000000000000000000000000000000000000000000000000000000000000000 entry_hash: a0b59b2ef86eaee6b8c0f237fc81b987aba075e58c558d2ec23c94ebc7da93da
```

(The other five lines chain forward from that hash the same way; `tests/seed.test.ts`
checks the full chain, so you are never trusting a screenshot.)

### The Verification

Seed, then interrogate:

```bash
cd app
npx tsx src/cli.ts db seed
npx tsx src/cli.ts db status
```

Expected (migration list per your local count; rows exactly 6/7/5/7/7/12/20/6/6/6):

```text
seed applied (db/seed.sql)
applied (5):
  0001_init.sql          sha:…
  … 
rows:
  role                   6
  tool_registry          7
  tool_grant             5
  sentence               7
  sentence_revision      7
  work_item             12
  queue_ticket          20
  ledger_entry           6
  cost_entry             6
  gate                   6
```

Re-run it: idempotent, counts unchanged (this is Practice 3, eating its own dog
food — *seed is a promise we re-offer, not work we re-do*):

```bash
npx tsx src/cli.ts db seed && npx tsx src/cli.ts db status --json | head -c 120
```

```text
seed reapplied (db/seed.sql)
{"migrations":[{"name":"0001_init.sql","checksum":"69330ecf7a2c"},…
```

Now the database-free proof (the whole suite lands at 5 files / 23 tests):

```bash
npx vitest run
```

```text
 Test Files  5 passed (5)
      Tests  23 passed (23)
```

And look at the chain with your own eyes through the DB:

```bash
npx tsx src/cli.ts db status >/dev/null 2>&1   # ensure db is up (your shell may not have the port mapped yet)
docker compose exec -T postgres psql -U lumen -d lumen -c \
  "select id, seq, left(prev_hash,12) as prev12, left(entry_hash,12) as hash12 from ledger_entry order by seq;"
```

```text
    id    | seq |    prev12    |    hash12     
----------+-----+--------------+---------------
 led-0001 |   1 | 000000000000 | a0b59b2ef86e
 led-0002 |   2 | a0b59b2ef86e | 2bfd454d6794
 led-0003 |   3 | 2bfd454d6794 | b5ffc245810b
 led-0004 |   4 | b5ffc245810b | 11a549878441
 led-0005 |   5 | 11a549878441 | ac9584ea1860
 led-0006 |   6 | ac9584ea1860 | 662b995172d9
(6 rows)
```

Each row's `prev12` is the previous row's `hash12` — the chain is *right there*,
visible, like paper tickets on a wire. Part 07 gives it an app-side referee.

Commit the milestone:

```bash
cd .. && git add app data && git commit -q -m "Part 02: 21-table schema, five migrations, lumen db CLI, deterministic seed + shared fixtures" && git log --oneline | head -1
```

**If it fails:**

* `seed skipped (db/seed.sql)` printed instead of `applied` (or `reapplied`) with
  *unchanged* zero counts — your bookkeeping thinks the seed already ran against a
  schema you dropped: a `down -v` resets the DB but the CLI records per-database —
  run `db migrate` then `db seed` again, and `db status` to confirm the counts.
* `duplicate key value violates unique constraint "queue_ticket_idempotency_key_key"`
  during `db seed` — a ticket payload edited since the chain/idempotency literals
  were regenerated, leaving two tickets with one key; re-run
  the idempotency rule from the comment header (the same `sha256Hex(`${role}|${kind}|${canonicalJson(payload)}`)`
  the file documents) **or revert your payload edit**. This error appearing at
  all is the constraint *working* — the FlashMart fix, enforcing itself.
* Tests pass but `seed.test.ts` counts fail only on your machine: your `db/seed.sql`
  diverged from the repo — git diff it against this part's file; the test compares
  literals including hashes, so whitespace is not the issue, a *changed value* is.
* `column "updated_at" of relation "queue_ticket" …` type errors during seed: Postgres
  read an integer string as a timestamp because you removed `::timestamptz`; keep the
  explicit casts exactly as above — the book will always cast its own dates.

## Deep Dive & Reference

Trade-offs this part decided, said out loud so you can *un*decide them
later with knowledge:

- **CHECK vs native enum:** chosen CHECK; visible, greppable, reversible at the cost
  of a little width and no shared enum objects. If you flip, `pgEnum` in
  Drizzle + `CREATE TYPE` in 0001 are the change — and every fixture value must
  stay inside the set (tests/seed.ts proves this either way, so flipping fails *loud*).
- **Immutable migrations + checksum DB:** protects history
  (Part 07's ledger is the same idea for data). The cost: an *accidental*
  whitespace commit poisons all later runs until you fix it by `git stash drop`;
  discipline: migrations are only added, never reflowed (`prettier-sql` will be
  your enemy here).
- **Seed-in-repo vs per-part seed files:** one `seed.sql` keeps all canonical §13
  rows in front of one reviewer; per-chapter seeds hide drift across
  chapters. This part pays the review-breadth cost to get the §13 promise "identical in fixtures,
  seeds, books and the sim" for free.
- **The splitter instead of SQL file-per-statement:** one file per migration is
  readable; a correct-enough splitter (`splitSqlStatements`) is cheaper than
  per-statement file sprawl; a *fully* correct parser is overkill for a system
  that promises no trigger functions before ADR-…; the test encodes the four
  rules that matter (`'a;b'`, `--`, `/* */`, `$$`).

Reference — the `lumen db` contract (spec §13.6, now fully alive):

| Invocation | Result | Exit |
|---|---|---|
| `lumen db migrate` | apply `drizzle/*.sql` in name order, record checksums | 0 / 1 on checksum-conflict refusal / 2 on connection error |
| `lumen db seed [--file p]` | apply `db/seed.sql`, re-run safely (ON CONFLICT DO NOTHING) | 0 / 2 |
| `lumen db status [--json]` | printed table of applied files + 10 row counts | 0 / 2 |
| `lumen version [--json]` | `@opc/lumen` version + runtime identity | 0 |

Files introduced / consumed this part (the foundation set, complete):

| File | Status after this part |
|---|---|
| `app/src/db/schema.ts` | all 21 tables, spec §5 parity |
| `app/drizzle/0001_init.sql … 0005_indexes.sql` | canonical schema history; 0006+ belong to later parts |
| `app/db/seed.sql` | 6 roles · 7 tools · 5 grants · 7 sentences (+7 revisions) · 12 work items · 20 tickets · 6 gates · 6 ledger (chained) · 6 cost |
| `app/src/cli.ts`, `app/src/commands/{index,db,version}.ts`, `app/drizzle.config.ts` | CLI shell + registration index (all Parts 03–11 plug in) |
| `data/fixtures/{roles,tool-registry,sentences,work-items}.json`, `data/samples/hawker-orders.csv` | shared sample universe for portal, sim, books |
| `app/tests/{split-sql,schema,seed}.test.ts`, `app/README.md` | 12 new assertions + the honest folder document |

Commands added to your toolchain by this part: `lumen db migrate | db seed |
db status | version` (via `npx tsx src/cli.ts …` until `npm link`; the scripts
`db:migrate`, `db:seed`, `db:status` exist as shortcuts); `npx tsc --noEmit -p
tsconfig.json` remains the type gate; `npx vitest run` is now 23 green. The
CLI surface §13.6 promises beyond these — `sentence add`, `gate run`, `queue
drain`, `ledger verify`, `security scan`, `serve` — arrives one module per
part, each landing exactly one new line in `src/commands/index.ts`.

## Where This Lands In The Website

Open the portal's **Tutorial Hub** and click Part 02: every fence above
renders with its `app/…` filename tab and a copy button — this file is the
content that viewer exists to serve. The **Lumen Grid** simulator's
**Roster build** challenge (ch-1 in `§12`'s `ch-1…ch-8` deck) is seeded by
exactly the six roles of Step 2.4, so when you seat the Architect and assign
`rope:service` on screen you are *playing* the role-table's rows. The
**Overview** sim challenge (`§7` ties ch-4 to Part 00/02) animates the same
`work_item` → run → gate → ledger arrows these migrations make permanent. And
on `/library`, one "doc" entry named *hawker-orders.csv* is how Siti's stall
enters the ecosystem: 40 tickets in a CSV — the reason Part 06's queue exists
before any agent ever types code.

Milestone **M1 Foundation** (spec §7 mapping, Parts 00–02), complete.
Next: [Part 03 — Owned Sentence Contracts](./part-03-owned-sentence-contracts.md), where
`sent-0004` finally gets the wall it deserves.
