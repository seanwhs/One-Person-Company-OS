# Architecture — Lumen, the conductor console for a one-person company

*Part of* **The One-Person Company OS** *(Draft Edition) by Sean Wong. This document describes
the reference implementation in `app/` and the boundaries it defends. The authoritative list of
names, tables and numbers is [`ECOSYSTEM-SPEC.md`](./ECOSYSTEM-SPEC.md) — called "the spec" below.
Where this document describes code, the description was read out of that code, not out of a plan.*

---

## 0. How to read this document

| If you want to… | Read |
|---|---|
| know what the five subsystems are and who owns which rule | §1, §2 |
| know where a fact is stored | §4 (the 21 tables) |
| know what runs as a process, and in what order | §5 (process model) |
| add a gate check, a tool, a model provider or a sim event | §6 (extension points) |
| know what this system deliberately is not | §8 |
| follow the same story in the book, the tutorial or the browser | §9 (cross-links) |

Three words are used constantly and mean specific things here.
**Sentence** — any instruction that changes company behaviour, written down as a row with a named
human owner. **Gate** — a file of checks over evidence that produces pass, fail or warn; same
inputs always produce the same verdict. **Lumen** (lowercase) — the smallest unit of work one human
can review in about ten minutes and know whether it is true; **Lumen** (capital L) is the product.

---

## 1. The five subsystems

The spec ties each of the Six Practices to a machine module. Five of them carry law that has to run
even when the operator is tired, and each one is a directory in `app/src/`.

| # | Subsystem | Lives in | Owns | Refuses to own |
|---|---|---|---|---|
| 1 | **Sentences** (Practice 1, Own the Sentence) | `app/src/sentence/` | Whether an instruction is allowed: owner, scope, allowed and forbidden inputs, failure behaviour, tests, expiry, `content_hash` | Anything about merging code, money, or who is on the roster |
| 2 | **Gates** (Practice 2, Conduct the Vibe) | `app/src/gate/` + the three YAML files in `gates/` | Whether a change may proceed, from typed evidence only | Any judgement about intent, quality adjectives, or prose claims |
| 3 | **Queues** (Practice 3, Remember the Queue) | `app/src/queue/` | Durable promises: claim, retry, idempotency, shutter, breaker, dead-letter shelf | Business answers about what the ticket should have said |
| 4 | **Memory** (Practice 4, Cage the Memory) | `app/src/memory/` + `app/src/ledger/` | What the system is allowed to believe and cite: chunking, hashing, approval, refusal of uncited answers | Any unapproved document, any answer without a citation |
| 5 | **Handover** (Practices 5 and 6, Release the Boy / Teach One Person) | the docs in this folder, `app/db/seed.sql`, `data/`, the portal, and the evidence bundle from `app/src/security/audit-bundle.ts` | Whether a *different* human can run, audit and inherit the system | Being a secret that lives only in one person's head |

Handover is the odd one: it is the only subsystem whose code is mostly prose plus one export. That is
on purpose. A runbook you cannot execute, an evidence bundle you cannot re-verify, and a rehearsal you
have never run are not handover artefacts, they are hopes. Practice 5 (budget review capacity, protect
rest) shows up in the numbers this architecture enforces — 12 lumens per day, 8 committed and 4
reserved — and in the ceiling checks in `app/src/cost/ceiling.ts`.

Two more directories support the five without being subsystems:

| Directory | Role |
|---|---|
| `app/src/security/` | Cross-cutting: the nine injection rules, the quarantine ladder, secret hygiene, the egress allow-list, the audit bundle |
| `app/src/tools/` | Cross-cutting: the tool registry, grants, and the red-button lock that the gate and the agents both consult |
| `app/src/agents/`, `app/src/evals/`, `app/src/cost/`, `app/src/providers/`, `app/src/routes/`, `app/src/commands/`, `app/src/http/`, `app/src/db/` | Wiring: the bench that seat-agents run on, the golden-question harness, the spend meter, the single model door, the service port, the CLI verbs, request middleware, the database handle |

---

## 2. Picture and dependency rules

```
                    ┌───────────────────────────────────────────────────────┐
   a human types →  │  ENTRY POINTS                                         │
   CI runs →        │  app/src/server.ts (Fastify, port 3001)               │
                    │  app/src/cli.ts   (`lumen`, commander)                │
                    │  app/src/commands/*.ts (one registrar per domain)     │
                    └───────────────┬───────────────────────────────────────┘
                                    │ calls, never re-implements
                    ┌───────────────▼───────────────────────────────────────┐
                    │  SERVICE PORT  routes/services.ts → LumenServices     │
                    │  one method per endpoint family; holds no policy      │
                    └───────────────┬───────────────────────────────────────┘
        ┌───────────────┬───────────┼─────────────┬───────────────┬─────────────┐
        ▼               ▼           ▼             ▼               ▼             ▼
   ┌─────────┐    ┌──────────┐  ┌────────┐  ┌─────────┐   ┌───────────┐  ┌──────────┐
   │sentence │◄───│  gate    │  │ queue  │  │ memory  │   │  agents   │  │  evals   │
   │owner,   │    │6 checks, │  │claim,  │   │chunk,   │   │bench,     │  │golden q  │
   │scope,   │    │verdict   │  │retry,  │   │hash,    │   │rope,      │  │score,    │
   │expiry,  │    │          │  │breaker,│   │cite or  │   │orchestr.  │  │drift     │
   │hash     │    │          │  │shutter │   │refuse   │   │           │  │          │
   └────┬────┘    └────┬─────┘  └───┬────┘   └────┬────┘   └─────┬─────┘  └────┬─────┘
        │              │            │             │              │             │
        └──────────────┴────────────┴──────┬──────┴──────────────┴─────────────┘
                                           ▼
                              ┌──────────────────────┐   ┌───────────────────┐
                              │  ledger (hash chain)  │◄──│ security (scan,   │
                              │  spine of evidence    │   │ quarantine,       │
                              └──────────┬───────────┘   │ secrets, ssrf,    │
                                         │               │ audit bundle)     │
                                         ▼               └─────────┬─────────┘
                              ┌──────────────────────┐             │ guards egress for
                              │  PostgreSQL 16       │◄────────────┘  providers/
                              │  21 tables (+1       │
                              │  support table)      │
                              └──────────────────────┘
                                         ▲
                              ┌──────────┴───────────┐
                              │  providers/ (fake,   │  the one door to any model;
                              │  local, remote)      │  wrapped in usage accounting
                              └──────────────────────┘
```

The import directions that the source actually uses (`from "../<dir>/…"` across `app/src/`):

| Module | Imports | Read this as |
|---|---|---|
| `sentence/` | nothing inside `src/` except its own files | the base of the policy lane |
| `gate/` | sentence | a gate asks sentences what is allowed |
| `tools/` | sentence | grants cite the red-button sentence |
| `security/` | sentence, ledger | findings and quarantine decisions are booked into the chain |
| `memory/` | ledger | every caged document is anchored by a ledger seq |
| `queue/` | ledger | dead letters and retries are booked, not remembered |
| `ledger/` | (its own files) | the spine; nobody imports upward from here |
| `evals/` | memory, ledger | the suite answers out of the cage and logs verdicts |
| `agents/` | sentence, gate, tools | a bench run passes the same gate and grant checks a human does |
| `providers/` | security | the model door goes through the egress policy |
| `routes/` | sentence, gate, queue, ledger, security | the service port delegates; it holds no rule |
| `commands/` | cost, db, evals, ledger, memory, queue | the CLI calls the same functions the HTTP layer will |

Three rules fall out of that table and are worth stating before anyone edits:

1. **Never import upward.** Domain modules do not import `routes/` or `commands/`; those two are the
   only places allowed to import everything.
2. **One owner per rule.** A gate check that needs the red-button list reads it from
   `sentence/contract.ts` (`RED_BUTTON_KEYS`), it does not keep a copy. The copy is the drift.
3. **`ledger/` depends on nobody.** The chain has to be verifiable when every other module is broken,
   which is exactly the moment an auditor arrives.

---

## 3. Three boundaries

A boundary is a place where a different kind of thing is allowed to speak. Each has one file (or
one small family) through which everything passes, and each refuses with a machine code, not an
opinion.

### 3.1 The model boundary (`app/src/providers/`)

| Question | Answer in code |
|---|---|
| What may a subsystem use to get an answer? | `createProvider(env)` in `providers/index.ts`, which returns one of three engines: `fake`, `local`, `remote` |
| How is the engine chosen? | `providerKindOf(baseUrl)`: empty or `fake:` → the scripted `FakeProvider`; a `localhost`/`127.0.0.1`/`::1` host → the local Ollama profile; anything else → a hosted OpenAI-compatible endpoint |
| Where does cost get counted? | `withUsageAccounting(inner, onUsage)` wraps every client, so a forgotten bill is not possible |
| What stops it calling home? | `security/ssrf.ts` builds the policy from the configured base URL and nothing else (`policyForProvider`), with redirects off and literal-IP private-range checks |
| What is the interface? | an OpenAI-compatible `/chat/completions` call, validated by `ChatCompletionSchema`, plus `EmbedRequest` for the future seam |

Why a seam and not a library: an opinion about a model vendor changes every nine months; the
interface a one-person company runs on should change about as often as its schema. The
`FakeProvider` is also the reason the whole test suite (13 files, 245 tests, verified green on
2026-12-25 with `cd app && npx vitest run`) runs on a laptop with no account and no network.

### 3.2 The tool boundary (`app/src/tools/`)

A **tool** is any capability that causes a side effect outside the process. The registry
(`tools/registry.ts`) declares sixteen of them in `DEFAULT_TOOLS`, each with `key`, `displayName`,
`description`, `risk` (`low`, `medium`, `high`, `red_button`), `adapter`, `timeoutMs`, `audited` and
`humanOnly`.

| Layer | File | Enforced refusal |
|---|---|---|
| A capability must be a row before it can be used | `tools/registry.ts` `getTool(key)` | `TOOL_UNKNOWN` |
| A row needs a dated, reasoned grant | `tools/grant.ts` `grantTool()`: reason ≥ 12 characters, granter a named human, default 7 days, hard ceiling 30 days (1 day for `high` risk) | `VALIDATION_FAILED`, `SENTENCE_UNOWNED` |
| Calling without a grant is impossible | `tools/grant.ts` `assertGranted(roleId, toolKey)` | `TOOL_NOT_GRANTED` |
| The three red buttons can never be granted, to anyone | `tools/redButton.ts` `assertGrantableTo()` — for an agent *and* for a human, because a grant for a human would only create a door | `RED_BUTTON_LOCKED` |
| A fourth red button cannot be invented | `tools/redButton.ts` `assertToolRisk()` refuses `risk ≠ red_button` on a canonical key and refuses `risk = red_button` on any other key | `RED_BUTTON_LOCKED`, reason `unknown_red_button` |
| Money paths must name a settlement id | `gate/checks.ts` `RED_BUTTON` with `payout.demandSettlementId`, pattern `^set_[A-Za-z0-9]{8,24}$` from `sentence/contract.ts` | `GATE_FAILED` |
| A human answer to a dangerous request is a one-use ticket | `tools/redButton.ts` `requestRedButton()` → `decideRedButton()` → `consumeRedButtonTicket()`, with `RED_BUTTON_TICKET_TTL_MINUTES = 30` | `already_decided`, expiry |

`RedButtonLockedError.details` always carries `policy: "sent-0007"`, so a refusal points at the
sentence that authorises it rather than at a developer's memory.

### 3.3 The human boundary (`approval_request`, review capacity, the evidence bundle)

Machines propose; humans decide the four things that matter.

| Human decision | Stored as | Enforced where |
|---|---|---|
| Signing a sentence (approve / expire) | `sentence.status`, `sentence_revision.approved_by`, `expires_at` | `sentence/contract.ts` refuses an unsigned `approved_at`, and a placeholder owner (`team`, `queue`, `(none)` except on quarantine rows) |
| Pressing a red button (send, delete, pay) | `approval_request`, kind `red_button` | `tools/redButton.ts`; the requester may not be the decider (`APPROVAL_SELF_REVIEW` in `routes/services.ts`) |
| Lengthening a rope | `approval_request`, kind `rope_change` | `agents/rope.ts` `proposalFor()` opens the request when evidence is met; `decideRopeChange()` moves the level only on a human signature |
| Changing a rule | `approval_request`, kind `policy_change` | `gate/checks.ts` reads the gate file from disk each run — a changed gate is a new `spec_hash` in the `gate_run` row |

Review capacity is the same boundary measured in time: 12 lumens per day, 8 committed and 4 reserved
for incidents. It appears as `REVIEW_CAPACITY_LUMENS_PER_DAY` and `REVIEW_RESERVED_FOR_INCIDENTS` in
`routes/services.ts`, in `ROPE_RIGHTS.needsHumanReview` (`every-run` → `daily` → `sampled`), and as
the `reviewUsed` / `reviewCap` pair on the portal's sim HUD. The rope cannot be longer than the
attention available to read it.

---

## 4. The 21 tables

The table set is fixed by spec §5 and asserted by a test (`app/tests/schema.test.ts`) that runs
before anything else does. Columns below are the spec's column summaries: `id` is always the
primary key with the typed prefix from spec §4.3, `created_at`/`at` are `timestamptz`, and a JSONB
payload column is always called `payload`.

### 4.1 Who, and what they may touch

| Table | Columns (per §5) | Written by |
|---|---|---|
| `role` | id, name, kind (`human`/`agent`), job, autonomy_rope, fired_condition, created_at | a human on the bench; the roster is six rows `rol-1`…`rol-6` |
| `tool_registry` | id, key (`tool:email:send`), display_name, risk (`low`/`medium`/`high`/`red_button`), adapter | registered via `tools/registry.ts` `registerTool()` |
| `tool_grant` | id, role_id, tool_key, granted_by, granted_at, expires_at, reason | a human through `grantTool()`; a missing row *is* the refusal |

### 4.2 Intent

| Table | Columns (per §5) | Written by |
|---|---|---|
| `sentence` | id, slug, title, owner, status (`draft`/`approved`/`expired`/`quarantined`/`rejected`), current_revision_id, created_at | whoever pastes an instruction; `owner` may be NULL only on quarantine rows, because the absence is the datum |
| `sentence_revision` | id, sentence_id, revision_no, body, scope, inputs_allowed[], inputs_forbidden[], failure behaviour, tests[], approved_by, approved_at, expires_at, content_hash | `sentence/store.ts`; an edit adds a revision rather than overwriting, and `content_hash` seals the bytes the approval signed |

### 4.3 The work rail

| Table | Columns (per §5) | Written by |
|---|---|---|
| `work_item` | id, lumen_key, title, sentence_id, role_id, size_lumens, status (`queued`/`claimed`/`running`/`gated`/`blocked`/`done`/`failed`), created_at, claimed_at, finished_at | the board; `size_lumens` is the capacity unit |
| `run` | id, work_item_id, role_id, provider, model, started_at, finished_at, status, cost_usd, tokens_in, tokens_out, diff_stat | `agents/bench.ts` when a seat takes an item |
| `run_event` | id, run_id, seq, at, kind (`prompt`/`tool_call`/`tool_result`/`gate`/`error`/`note`), payload | every step of a run, in `seq` order; block-severity injection in run *output* fails the run (`routes/services.ts` `appendRunEvent`) |
| `artifact` | id, run_id, kind (`diff`/`report`/`screenshot`/`log`), uri, sha256 | the evidence a gate check points at |

### 4.4 Evidence

| Table | Columns (per §5) | Written by |
|---|---|---|
| `ledger_entry` | id, seq, at, actor, action, subject_type, subject_id, payload, prev_hash, entry_hash | `ledger/append.ts`; append-only, and no update path is offered |
| `memory_document` | id, doc_key, title, source, owner, approved, content_hash, version, ingested_at | `memory/ingest.ts`; only the named owner may approve (`MEMORY_UNAPPROVED` otherwise) |
| `memory_chunk` | id, doc_id, chunk_no, text, token_count, content_hash | the same ingest pass: target 64 tokens, cap 96 (`memory/chunks.ts`) |
| `cost_entry` | id, at, role_id, run_id, provider, model, tokens_in, tokens_out, usd, outcome_key | `cost/meter.ts` `recordUsage()`; `outcome_key` is what makes cost-per-outcome answerable |

### 4.5 Runtime

| Table | Columns (per §5) | Written by |
|---|---|---|
| `gate` | id, gate_key, description, blocking, check_type | reference data; the three files in `gates/` are the readable copy |
| `gate_run` | id, gate_id, work_item_id, verdict (`pass`/`fail`/`warn`), reason, evidence_uri, ran_at | `gate/engine.ts` produces `gtr-<first8 of fingerprint>` and `gate/report.ts` writes one aggregate row plus one per check |
| `eval_suite` | id, suite_key, description, golden_questions_path | `gq-2026-01`, 30 cases, bar 27 |
| `eval_case` | id, suite_id, case_key, prompt, must_include[], must_not_include[], citation_required, expected_verdict | `data/fixtures/golden-questions.json` |
| `eval_result` | id, case_id, run_id, verdict (`pass`/`fail`), score, detail, ran_at | `evals/score.ts`; the verdict is binary, the score is a courtesy |
| `queue_ticket` | id, qkt_key, kind, payload, state (`pending`/`in_flight`/`done`/`dead`/`shed`), attempts, max_attempts, next_retry_at, idempotency_key, breaker_state, created_at, updated_at, last_error | `queue/claim.ts`; `qkt-0013` in the seed is the FlashMart survivor |
| `approval_request` | id, apr_key, kind (`red_button`/`rope_change`/`policy_change`), requested_by, role_id, payload, status (`pending`/`approved`/`rejected`), decided_by, decided_at | a human, or an agent asking a human |
| `incident` | id, inc_key, title, severity (`sev1`/`sev2`/`sev3`), opened_at, closed_at, summary, contributory_factors[], actions[] | `routes/services.ts` `openIncident()`; opening a Sev-1 writes a `rope.revoked` ledger entry for every agent seat |

### 4.6 Support table beyond §5

`app/drizzle/0006_idempotency_records.sql` adds one more table, `idempotency_record`
(`idempotency_key`, `role`, `action`, `request_hash`, `state`, `result`, `created_at`, `stored_at`,
`expires_at`). It is the receipt that makes "never cook the same order twice" physical rather than
aspirational: an `in_progress` row *is* the lock, a `completed` row holds the stored answer, and
`expires_at` implements the 24-hour retention rule without a cron job. It is not one of §5's
twenty-one tables, and no code pretends otherwise.

### 4.7 Migrations

Six hand-written SQL files, applied in filename order by `lumen db migrate`:

| File | Creates |
|---|---|
| `app/drizzle/0001_init.sql` | role, tool_registry, tool_grant, sentence, sentence_revision |
| `app/drizzle/0002_work_and_runs.sql` | work_item, run, run_event, artifact |
| `app/drizzle/0003_ledger_and_memory.sql` | ledger_entry, memory_document, memory_chunk |
| `app/drizzle/0004_runtime_tables.sql` | gate, gate_run, eval_suite, eval_case, eval_result, cost_entry, queue_ticket, approval_request, incident |
| `app/drizzle/0005_indexes.sql` | the indexes the rail actually scans (`queue_ticket (state, next_retry_at)` is the claim index) |
| `app/drizzle/0006_idempotency_records.sql` | idempotency_record |

The hash-chain rule as implemented: `ledger/chain.ts` `entryHash(prevHash, payload) =
sha256(prev_hash + canonicalJson(payload))`, where the hashed payload is `{ head, body }` — `head`
carries id, seq, at, actor, action, subject_type and subject_id, and `body` is the payload column.
Hashing the head as well as the body means someone who edits only a timestamp still breaks the
chain. `genesis` is 64 zeros, and `canonicalJson` sorts keys, drops `undefined`, and throws on
functions, `NaN`, `Infinity` and cycles rather than quietly dropping them.

---

## 5. Process model

### 5.1 The API process

`app/src/server.ts` builds a Fastify 5 instance (a Fastify *instance* is the object that owns routes,
hooks and the listener; `app.inject()` sends a request through it without opening a port, which is
why the tests need no network), binds `LUMEN_HOST` (default `127.0.0.1`) on `LUMEN_PORT` (default
**3001**), and caps request bodies at 1 MiB. Note the operational consequence of that default: inside a
container the loopback address is the container's own, so publishing port 3001 needs
`-e LUMEN_HOST=0.0.0.0`, which `app/Dockerfile` does not set for you. Every failure renders the spec §4.1 triple:

```json
{ "error": { "code": "GATE_FAILED", "message": "…", "details": { } } }
```

Two endpoints are mounted today: `GET /api/v1/health` (which answers `db: "up"` only after a
`SELECT 1` completes within 2 seconds, and 503 with `db: "down"` otherwise) and `GET /api/v1/version`. Everything else in the canonical list
answers with the honest 404 triple until its router plugin lands:

```json
{ "error": { "code": "NOT_FOUND", "message": "no route GET /api/v1/sentences",
             "details": { "method": "GET", "url": "/api/v1/sentences" } } }
```
The rest of the canonical surface in spec §13.5 exists as the **service port** `LumenServices` in
`app/src/routes/services.ts` — approximately one method per endpoint family, fully implemented over
the domain modules with a seeded in-memory store — plus `app/src/commands/…` for the CLI side. The
per-endpoint Fastify mounting is Part 10's job, and nothing in this repository claims it is done.
The port has two interchangeable implementations (`engine: "in-memory" | "postgres"`), which is what
makes "the curl works without a database" and "the audit bundle is reproducible" the same sentence.

| Family | Port methods |
|---|---|
| Sentences | `createSentence`, `listSentences`, `getSentence`, `approveSentence`, `expireSentence`, `classify`, `quarantine` |
| Work rail | `createWorkItem`, `claimWorkItem`, `patchWorkItem`, `createRun`, `getRun`, `appendRunEvent` |
| Gates | `recordGateRun`, `gateRuns`, `gateKeys` |
| Ledger | `appendLedger`, `listLedger`, `verifyLedger` |
| Memory | `ingestMemory`, `memoryDocs`, `searchMemory` |
| Evals | `runEvalSuite`, `evalResults`, `evalCases` |
| Cost | `costDaily`, `costOutcomes`, `recordCost` |
| Queue | `enqueue`, `listTickets`, `queueMetrics`, `claimTicket`, `replayTicket` |
| Humans | `createApproval`, `decideApproval`, `openIncident`, `incidents`, `ropeSnapshot` |
| Evidence | `auditObservability()` (scan counters, rule hits, quarantined rows, egress, secrets, red-button counts) |

### 5.2 The CLI process

`app/src/cli.ts` builds a `commander` program named `lumen` with exactly three global flags —
`--json`, `--log-level`, `--database-url` — and three exit codes: **0** success, **1** deliberate
policy block (statuses 403, 409, 422, 429), **2** runtime error. CI and shell scripts branch on
`$?` instead of parsing prose. Domains register themselves through the one-line list in
`app/src/commands/index.ts`; adding a domain appends an import and a registrar and changes nothing else.

Registered today, as printed by `npx tsx src/cli.ts --help`:

| Verb | What it does |
|---|---|
| `db migrate`, `db seed`, `db status` | apply `app/drizzle/*.sql` in name order, apply the canonical seed idempotently, print row counts for ten watched tables |
| `queue add`, `queue drain`, `queue metrics`, `queue replay` | the ticket tray, on `--engine memory` (default, persisted to `${LUMEN_DATA_DIR}/queue-state.json`) or `--engine postgres` |
| `ledger append`, `ledger verify`, `ledger export` | the chain, on `--engine file` (default, `${LUMEN_DATA_DIR}/ledger.jsonl`), `postgres`, or `memory` |
| `memory ingest`, `memory search`, `memory verify` | cage a document, retrieve approved chunks, re-derive every hash |
| `eval run` | score the golden-question suite, write `${LUMEN_DATA_DIR}/eval-last-run.json`, exit 1 on a blocked release |
| `cost add`, `cost report`, `cost ceiling` | record usage, per-outcome cost, today's spend against the ceiling |
| `version` | package version and runtime identity |

Noted in `commands/index.ts` as later parts' work and therefore absent: `sentence`, `gate`, `tools`,
`security`, `serve`, `check`. The spec §13.6 surface is the target, not the current menu;
[./RUNBOOK.md](./RUNBOOK.md) only lists commands that actually run.

### 5.3 Worker ticks

The queue is not a daemon in this architecture; it is a function you call until it has nothing left.
`queue/worker.ts`:

| Step | Function | Policy that decides it |
|---|---|---|
| 1. Read the four numbers | `queue/metrics.ts` `queueMetrics(store, breaker)` | depth, oldest due-ticket age, dead-letter count, breaker state |
| 2. Decide admission | `queue/shutter.ts` `admitThroughShutter()` | depth > **5,000** sheds new tickets politely with a `Retry-After` of 30 s–300 s; shedding is recorded as state `shed`, never as a silent drop |
| 3. Claim due tickets | `queue/claim.ts` `buildClaimSql()` | `SELECT … FOR UPDATE SKIP LOCKED`, batch default 25, hard maximum 100; a second worker skips claimed rows instead of queueing behind them |
| 4. Deduplicate | `queue/idempotency.ts` `withIdempotency()` | key = `sha256(role\|action\|canonicalJson(payload))` unless the caller supplies one; same key + different payload = `IDEMPOTENCY_CONFLICT`; results retained 24 h |
| 5. Call the handler | `worker.ts` `processTicket()` | success → `done`; failure → attempts += 1 and `next_retry_at = now + min(30 s, 500 ms × 2^attempt) + jitter ≤ 250 ms` |
| 6. Feed the breaker | `queue/breaker.ts` `Breaker` | opens after **3** consecutive failures, cools **30 s**, then lets **1** probe ticket through half-open |
| 7. Park survivors | `worker.ts` `moveToDeadLetter()` | after `max_attempts = 5` the ticket goes `dead` with `last_error`, and `ledger/append.ts` `recordDeadLetterEntry()` books it |
| 8. Loop | `drainQueue()` | one tick per pass; stops on an idle tick, on `--max`, or at 500 ticks |

Every one of those numbers is spec §13.1, and a human reads the dead-letter shelf — DLQ > 25 means
same-day review, never a cron job.

### 5.4 A trace, end to end

```
pastable text ─▶ security/scan.ts ─▶ INJ-02 fires ─▶ quarantine.ts decide() = block
                                                     │
   (if it had been data) sentence/store.ts add()  ◀──┘  → sent-0004 (quarantined, no owner)
        │  content_hash sealed
        ▼
   work_item wi-0003 (size 3 lumens, sentence sent-0002)
        ▼
   agents/bench.ts run ─▶ tools/grant.ts assertDenied? no ─▶ providers/fake.ts ─▶ diff
        ▼
   gate/loader.ts gate://ship ─▶ gate/engine.ts runGate() ─▶ DIFF_SCOPE fail (23 files)
        ▼
   ledger/append.ts seq 3 (action gate.block, entry_hash chains from seq 2)
        ▼
   agents/rope.ts applyGateOutcome() ─▶ blocking fail ⇒ downgrade one rung, clear pending
        ▼
   security/audit-bundle.ts ─▶ GET /api/v1/audit/bundle ─▶ Vera's evidence file
```

---

## 6. Extension points

Four seams are open on purpose. Each is a registration, not a fork of the engine.

### 6.1 The gate check registry

| Piece | File | Note |
|---|---|---|
| The allowed check names | `gate/checks.ts` `checkTypes` = SPEC_EXISTS, OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON | the Zod `checkTypeSchema` refuses anything else, so a seventh check is a visible decision, not a quiet one |
| The implementation map | `gate/checks.ts` `checks: Record<CheckType, CheckImpl>` | a `CheckImpl` is `(params, evidence) => { verdict, reasons, evidence, metrics }` |
| The order | `gate/engine.ts` `CHECK_ORDER` | the printed pipeline in `fig-06-gate-pipeline.png` |
| The knobs | `gates/*.yaml` `checks[].params` | e.g. `maxFiles: 8`, `minChars: 60`, `requireSeparateApprover: true`, `demandSettlementId: true` |
| Adding a gate | a new YAML file in `gates/` | `loadGate()` parses it with the small pure YAML reader in `gate/loader.ts` and validates against `gateSpecSchema` (`on_fail` ∈ `block`, `warn-only`, `block-and-page`; ≤ 12 checks, no duplicate) |
| Pointing at another directory | `LUMEN_GATES_DIR` | a drill can run a different gate library without touching the repo |

The one non-negotiable in this seam: a check reads **evidence**, never a claim about evidence. A
check that throws is recorded as a fail (`runGateSync` catches it and says "could not be evaluated"),
and an undeclared signal is treated as absent — so the failure direction is always "blocked", never
"shrugged".

### 6.2 The tool adapter registry

| Piece | File |
|---|---|
| The descriptor | `tools/registry.ts` `ToolDescriptor` (key, displayName, description, risk, adapter, timeoutMs, audited, humanOnly) |
| The catalogue | `ToolCatalog`, `setCatalog()`, `getCatalog()`, `registerTool()`, `loadCatalogFromFile()` (reads `data/fixtures/tool-registry.json` when present) |
| The grant surface | `tools/grant.ts` `GrantStore` with `MemoryGrantStore` and the SQL-backed store used by `routes/` |
| The red-button lock | `tools/redButton.ts`, consulted by `grantTool()` before anything else runs |

The `adapter` field is a pointer of the form `tools/adapters/email.ts#sendEmail`. In this reference
implementation those adapter modules are named, not written: the registry's job is to prove that a
capability exists as a row before anything can be granted it, and the three most dangerous rows are
the ones no adapter is allowed to execute. A new capability therefore costs one descriptor plus one
grant rule, and one line in the audit.

### 6.3 The provider seam

| Piece | File |
|---|---|
| The client interface | `providers/client.ts` `ProviderClient` (chat completion, embedding), `ChatCompletionSchema`, `EmbeddingSchema` |
| The factory | `providers/index.ts` `createProvider(env, options)` → `fake` \| `local` \| `remote` |
| The local profile | `providers/local.ts`: `OLLAMA_BASE_URL = http://localhost:11434/v1`, `LOCAL_MODEL = qwen3:8b`, electricity estimate `0.02` USD per 1M tokens, plus `probeOllama()` diagnostics |
| The accounting wrapper | `withUsageAccounting()` so every call is billed whether or not the caller remembered |
| The retrieval seam | `memory/provider-seam.ts` declares `EmbedClient` (modelId + `embed()`) and imports nothing — memory stays embedding-free (§7 of ADR-004) |

Adding a vendor means one adapter in `providers/`, one host in the SSRF allow-list, and one price
line in `cost/meter.ts MODEL_PRICES`. Nothing in `memory/`, `gate/` or `evals/` changes, which is the
test that the seam is real.

### 6.4 The event deck

The training simulator (**Lumen Grid**, portal route `/sim`) replays the same rules on a 3D grid.
Its deck is a typed list rather than a random number generator with vibes:
`SimEventKind = prompt_injection | model_drift | provider_outage | flash_sale_burst |
hallucinated_citation | undocumented_sentence | budget_spike | operator_fatigue` (spec §14.2), and
the RNG is `mulberry32(seed)` so a run is reproducible from its seed alone. The engine is pure
(`createInitialState`, `stepSim`, `applyAction`, `computeScore`) and lives in
`website/src/lib/sim/`; the shipped challenge list today is `ch-1` Read the four numbers, `ch-2` Gate
the sentence, `ch-3` Pass the gate, `ch-4` Deny the red button, `ch-5` Survive the flash sale,
`ch-6` Catch the fake citation, `ch-7` Score the release through drift, `ch-8` Run it for a week,
then hand it over. Adding an event kind is a type union edit plus one branch; adding a challenge is
one entry in `CHALLENGES`. The sim is a trainer, not a second implementation: no production number
comes out of it, and the reference values come from the same spec sections.

---

## 7. What each part assumes nobody will do

| Assumption | Where it is held | Cost if violated |
|---|---|---|
| Model output is untrusted text | `routes/services.ts` scans run *output* as well as input; `security/quarantine.ts` `assertOutputClean()` | an injection escapes into a customer answer |
| Nobody may self-approve | `sentence/contract.ts` (owner vs `approved_by`), `gate/checks.ts` `OWNER_NAMED` with `requireSeparateApprover`, `decideApproval` (`APPROVAL_SELF_REVIEW`) | folklore becomes policy |
| A grant is always dated | `tools/grant.ts` (positive days, 30-day ceiling, 1 day for high risk) | a one-off permission becomes an account |
| A promise is never silently dropped | `queue/shutter.ts` records `shed`; `moveToDeadLetter` books `dead` | lost work discovered by an angry customer |
| Nothing dangerous has a general-purpose door | `providers/` is the only HTTP client; `security/ssrf.ts` is deny-by-default | a prompt becomes a port scanner |
| Evidence cannot be edited after the fact | `ledger/append.ts` offers append only; `ledger/verify.ts` re-walks the chain; `security/audit-bundle.ts` seals a fingerprint | an audit becomes a debate |

---

## 8. What this architecture is not

Six denials, because a boundary you cannot name is a boundary you will cross.

- **Not a multi-tenant platform.** There is one operator identity per deployment (`LUMEN_JWT_SECRET`
  signs console sessions; `role.kind` distinguishes human from agent), no organisation table, and no
  row-level security. Reason: the review capacity being protected is 12 lumens a day *of one named
  human*, and the extra tenancy machinery would multiply the surface without adding a reviewer.
- **Not a workflow engine.** `work_item.status` is a rail of seven states, not a DAG, and there is no
  expression language, no timers, and no retry graph beyond the queue's own policy. Reason: a
  conductor has to explain the whole system to a stranger in ten minutes; a workflow engine you
  cannot recite is folklore with a GUI.
- **Not a second source of truth.** Redis, Kafka, a vector database and a metrics store are all
  absent — the queue is `queue_ticket` claimed with `FOR UPDATE SKIP LOCKED`, memory is Postgres
  rows plus lexical scoring, and evidence is the ledger. Reason: one stateful service means one
  backup command, one restore drill, and one place where "two versions of the truth" cannot grow.
- **Not an autonomous agent runtime.** `agents/orchestrator.ts` routes every tool ask through
  `assertGranted()`, and the three red buttons are ungrantable at the type level. Reason: autonomy is
  a rope measured in evidenced passes (`rope:file` → `rope:feature` → `rope:service`), revoked
  automatically on a blocking gate fail or an open incident; the day an agent could press send is the
  day the architecture stops being a conductor's console.
- **Not a model judge of model output.** Gates, injection rules and idempotency are deterministic
  code with no LLM in the loop: `scanForInjection()` is a pure function of bytes, and `runGate()` is
  pure over typed evidence. Reason: a verdict produced by a model cannot be replayed for an auditor,
  and "the model thought it was fine" is precisely the confident-wrong failure Practice 2 exists to kill.
- **Not a monitoring stack.** `GET /health` prints one honest line and `lumen ledger export` writes a
  bundle; there is no dashboard, no alert routing, no tracing backend, and the four queue numbers are
  deliberately plain. More telemetry is not more truth. Reason: an auditor asks for evidence, not for
  a screen, and each extra observability system is another dependency to poison (attacker A2) and
  another box to keep alive while the operator is asleep.

---

## 9. Cross-links

| Surface | Where | What it shows of this architecture |
|---|---|---|
| Book 1, chapter 4 | [`../books/src/main-book/04-system-architecture-of-lumen.md`](../books/src/main-book/04-system-architecture-of-lumen.md) | *System Architecture of Lumen* — the same five boxes, three boundaries, one-Postgres argument, in prose with the worked vignette. §4.4 of this file is that chapter's Table 4-2 expanded |
| Tutorial, Part 00 | [`../tutorials/part-00-introduction.md`](../tutorials/part-00-introduction.md) | draws the whole system end-to-end in ASCII and Mermaid before a line of code exists (Step 0.2), and lists the series roadmap this document's §5 verbs follow |
| Tutorial, Part 02 | [`../tutorials/part-02-schema-and-migrations.md`](../tutorials/part-02-schema-and-migrations.md) | *Twenty-One Tables, Five Honest Migrations, the Canonical Seed, and `lumen db`* — builds §4 table by table and the seed SQL in §4.6 |
| Portal, `/sim` | the Lumen Grid simulator, portal route `/sim` (HashRouter, so the URL is `#/sim`); run it with `cd website && npm run dev` and open `http://localhost:3000/#/sim` | plays §6.4's event deck against the six stations, and its HUD renders §5.3's four numbers plus review capacity, evidence %, and integrity |
| Portal, `/tutorials/part-02` | portal route `/tutorials/part-02` (`#/tutorials/part-02`) | the same Part 02 file the portal reads from `content/tutorials/`, with copy buttons on every listing |
| This folder | [./SECURITY.md](./SECURITY.md) · [./RUNBOOK.md](./RUNBOOK.md) · [./DATA.md](./DATA.md) · [./DECISIONS.md](./DECISIONS.md) · [./GLOSSARY.md](./GLOSSARY.md) | the threat model, the operator rhythm, the data dictionary, the twelve "why" records, and every term in one alphabetised place |
| The authority | [./ECOSYSTEM-SPEC.md](./ECOSYSTEM-SPEC.md) §5 (schema), §13.1 (numbers), §13.4 (module contracts), §13.5 (HTTP), §13.6 (CLI) | if this document and the spec disagree, the spec wins |
