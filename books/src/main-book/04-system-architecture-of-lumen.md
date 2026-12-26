# Chapter 4 — System Architecture of Lumen

Weni Arifin runs her practice from Jakarta on a laptop older than her daughter, and she joined the call holding the email that started the argument. A vendor had offered her a “full agentic stack”: a queue service, a vector store, three consoles, and a monthly number she needed a spreadsheet to believe. “I have one customer at a time,” she said, “and two hours a day for this.” Kai Chen drew four boxes and a wall, which annoyed her, so she asked the question that became this chapter: *where does the truth live?* He had two answers. The first was “in the tools”, which is what most people mean by having systems. The second was “in one place I can query at midnight”. She wrote the second one down and upgraded nothing that month.

> **One database, one door to the model, one list of what no agent may touch.**

Figure 4-1 is the drawing worth memorising.

![The Lumen control plane: you, the portal, the API, the CLI, the domain subsystems, one Postgres, one provider adapter, and the wall between the agents and the real world.](../assets/figures/fig-04-system-architecture.png)

## The Four Questions

### What it is

**Lumen** is the reference implementation of the six practices: a TypeScript 5.7 service on Node.js 22, a Fastify 5 HTTP API on port 3001, a `lumen` command-line tool, one PostgreSQL 16 database on host port 5433, and one adapter through which every model call passes. Its data is **21 tables**; its interfaces are one HTTP surface under `/api/v1` and one CLI whose every command takes `--json`, `--log-level` and `--database-url`, exiting 0 on success, 1 on a deliberate policy block and 2 on a runtime error. Its caption is the design: nothing else needs to be alive for the practice to work.

In architecture words, Lumen is a **control plane** — the part that makes decisions and records them — while the agents are the **data plane**, the part that does the work being decided. In shophouse words, which is the version Weni used: the order slips and the pass are the control plane, the cooks are the data plane. Nothing about who cooks appears on the diagram. Only who decides, where promises are kept, and where the red buttons live — always outside every arrow that reaches a customer.

### Why it matters

Because a one-person company cannot afford two truths. Every extra stateful service is another place a promise can live where you cannot see it from anywhere else, and the gap between two such places is where incidents breed. One store means one backup story, one restore drill, and one place an auditor looks.

Then there are the boundaries. A **boundary** is a place where one part of the system is physically prevented from reaching another, and this design has exactly three: the model, the tools, and the humans. Three is a number you can check; forty is a number you delegate to a team you do not have. Vera Lin's question is never whether your assistant is clever — it is show me the record, show me who signed it, show me it cannot be edited quietly, and one store with one error shape answers all three in a single command.

### When to use it — and when not to

Adopt this shape the moment two things are true: you have real customers whose promises must survive a restart, and an agent that could touch something irreversible. A team of one with those facts is the exact target, because nothing here needs an on-call rota.

Do not adopt it as a costume: five boxes with no wall between the agents and the internet is worse than one box that admits what it is. Do not add Redis or Kafka before proving the bottleneck is claim throughput rather than review capacity, which in a business of one it never is — the ceiling you must respect is 12 lumens a day, not the rate at which your database hands out rows. And do not start with a dashboard. A portal is the *last* thing, and it is the thing most people build first, because it feels like progress.

### How it works in practice

Build it in five stages, the order the tutorial series uses: configuration, logging and the error contract, so a failure is always *shaped* the same; the 21-table schema and its migrations, applied in name order by `npm run db:migrate`, plus the seed the books, the sim and the tests all agree on; the rule-owning subsystems under `app/src/` — `sentence`, `gate`, `tools`, `queue`, `memory`, `ledger`, `evals`, `cost`, `security`, `agents`; the two entry points that expose them, API and CLI, which hold no policy of their own; and finally the portal, a *client* of the same HTTP surface and never a second implementation. The order matters. If policy lands in a route, you cannot run the same check from a terminal at 2 a.m.; if the portal grows its own rules, it quietly disagrees with the API it claims to display.

## Five boxes, five rule-owners

Table 4-1. What each box owns, and the one thing it must never do.

| Box | Lives in | Owns | Must never |
|---|---|---|---|
| HTTP API | `app/src/server.ts`, `src/routes/` | transport, validation, status codes | hold a business rule |
| CLI | `app/src/cli.ts`, `src/commands/` | the same calls, typed by hand at 2 a.m. | grow a second implementation |
| Domain subsystems | `app/src/*` | every rule | talk to the network or SQL directly |
| PostgreSQL 16 | `app/drizzle/*.sql`, 21 tables | every promise, verdict and receipt | become two places |
| Provider adapter | `app/src/providers/` | the only path to a model, plus cost accounting | let a subsystem grow its own HTTP code |

Inside that third box sit the five subsystems worth arguing about, one per practice that needs machine law: `sentence` for what behaviour is allowed, `gate` for what is decided, `queue` for what is promised, `memory` for what is believed, `ledger` for what happened. The services layer states the discipline out loud — *it holds no policy of its own* — and because the API and the CLI call the same functions, a change that passes `lumen check` also passes a reviewer in the browser. The doors check their own credentials, but the deciding happens behind them.

## Twenty-one tables, five families

The complete surface, named exactly as the spec spells it, asserted by a test that runs before anything else does — `Listing 4-1`.

::: listing file="app/tests/schema.test.ts" lang="ts" caption="Listing 4-1. The 21 canonical table names, asserted rather than remembered."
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
:::

Table 4-2. The §5 schema as it is actually queried.

| Family | Tables | Key prefixes |
|---|---|---|
| Who, and what they may touch | `role`, `tool_registry`, `tool_grant` | `rol-#`, `tl-####`, `grt-####` |
| Intent | `sentence`, `sentence_revision` | `sent-####`, `rvs-####` |
| The work rail | `work_item`, `run`, `run_event`, `artifact` | `wi-####`, `run-####`, `evt-####`, `art-####` |
| Evidence | `ledger_entry`, `memory_document`, `memory_chunk`, `cost_entry` | `led-####`, `doc-####`, `chk-####`, `cst-####` |
| Runtime | `gate`, `gate_run`, `eval_suite`, `eval_case`, `eval_result`, `queue_ticket`, `approval_request`, `incident` | `gt-####`, `gr-####`, `es-####`, `evc-####`, `res-####`, `qkt-####`, `apr-####`, `inc-####` |

Four decisions repeat across all twenty-one shapes, and they are why the system stays learnable: `text` primary keys with typed prefixes, so a pasted id names its table; statuses as plain text plus a CHECK, because a CHECK reads like English and adding a value is one reversible statement; `timestamptz` and ISO-8601 UTC everywhere; and a missing row meaning a refusal — no `tool_grant` row, no tool; no `approved_by`, no authority. Silence is never a permission.

## Where intent lives

Two tables carry the first practice, and their shape in `Listing 4-2` explains why ownership is enforceable rather than aspirational.

::: listing file="app/drizzle/0001_init.sql" lang="sql" caption="Listing 4-2. The sentence pair: the owning row and the signed revision whose hash is the signature."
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
:::

`sentence` holds the permanent handle and status plus a pointer to whichever revision is current; `sentence_revision` holds the signed text with its scope, its allowed and forbidden inputs, its tests, its signer, its expiry, and the `content_hash` that seals them. Three choices matter: `owner` is nullable because `sent-0004` must be storable as proof that *nobody* owned it; the table is UNIQUE on `(sentence_id, revision_no)` because an edit adds history rather than overwriting it; and the hash is CHECKed as 64-character lowercase hex, so a hand-typed placeholder dies at insert time.


## Three boundaries

**The model.** One file speaks an OpenAI-compatible `/chat/completions` interface, set by `LUMEN_PROVIDER_BASE_URL`, `LUMEN_PROVIDER_API_KEY` and `LUMEN_MODEL`. Three things answer behind it: a scripted deterministic fake, which is the default when no base URL is set and is how a fresh clone runs the whole test suite with no account and no network; a local Ollama at `http://localhost:11434/v1`; or any hosted endpoint. Every client is wrapped in usage accounting, because forgetting to record cost is the quiet half of a spend blowout, and one adapter is one place to notice that a provider changed without a story.

**The tools.** A side effect is a named row you must be granted (`Listing 4-3`), because an unlisted capability is an ungoverned one.

::: listing file="app/src/tools/registry.ts" lang="ts" caption="Listing 4-3. A tool is a named capability with a risk, an owner-visible adapter and a deadline."
/** One capability the system can be pointed at. */
export interface ToolDescriptor {
  /** Canonical key, `tool:<area>:<action>`. */
  key: string;
  displayName: string;
  description: string;
  risk: ToolRisk;
  /** Module that implements the call, e.g. `tools/adapters/email.ts#sendEmail`. */
  adapter: string;
  /** Seconds the adapter is allowed to take before the run is marked failed. */
  timeoutMs: number;
  /** Whether calling this tool writes to the ledger. Everything irreversible says yes. */
  audited: boolean;
  /** The red buttons are additionally human-only at the type level. */
  humanOnly: boolean;
}
:::

A capability that lives only in code, with no row, is invisible to the grant layer, to the gate, and to the audit.

`humanOnly` is part of the *type*, which is how “send, delete and pay are human hands only” survives three contributors adding tools on a Saturday; `audited` is how irreversibility gets recorded rather than remembered. When `tool:email:send` is not a row there is nothing to grant, nothing to audit and nothing for a gate to point at — which is how an assistant ends up with a mailbox.

**The humans.** Nothing dangerous runs without an approved row in `approval_request`, whose `kind` is one of `red_button`, `rope_change` or `policy_change`: money, reach, rules. A request carries one purpose and one amount, and dies in thirty minutes rather than becoming a standing door. On the wire a human answer arrives as `?actor=Kai Chen` and an agent answer as `rol-2`, because “who decided” is the only question an audit asks twice.

::: callout title="Three file names to memorise" type="tip"
The whole safety story lives in three places: `src/providers/` for the model, `assertGranted()` in the tools layer, and the `approval_request` for a human signature. When a new capability appears anywhere except those three doors, the design has already drifted and the diagram is decoration.
:::

## One Postgres, doubling as queue and ledger

The queue is a table. There is no second stateful service here because we deliberately avoided a second stateful service, and `Listing 4-4` is the statement that makes that choice allowable.

::: listing file="app/src/queue/claim.ts" lang="ts" caption="Listing 4-4. The claim statement that lets one Postgres be the queue: read a row, mark it, hand it out without collisions."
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
:::

Read it from the inside out. `WITH picked` selects pending tickets whose timer has come, in a total order, holding a row lock with `SKIP LOCKED` — the word doing all the work, because a second worker walking the same page *skips* rows already taken instead of queueing behind them. The outer `UPDATE` marks them `in_flight` and `RETURNING` hands them back without a second round trip: one statement reads a promise, reserves it and returns it, with no scheduler and no broker. Batches are bounded at 25 and clamped at 100, because a worker asking for ten thousand is misconfigured rather than ambitious, and the claim index on `(state, next_retry_at)` exists for exactly this query. Retry timing is a column, and a companion table holds the *result* of finished keys for 24 hours, which turns a retry into a reprint instead of a second charge.

::: callout title="A shared store shares its failures" type="warning"
Because the queue and the ledger live in one database, a heavy scan on the work rail can slow an audit write at exactly the moment you need it. The claim index and the 24-hour retention window are not tuning; they are what keeps one store from becoming one outage.
:::

A dead letter is also just a row: `state='dead'` with a reason, on a shelf a human reads on Friday. The ledger shares the database for that same reason, which is the point rather than a compromise: a fact and the fingerprint that seals it sit in one store, so no audit ever reconciles two systems. `seq` is unique and gap-free from 1, `prev_hash` chains back to a genesis of sixty-four zeros, and `entry_hash = sha256(prev_hash + canonicalJson(payload))`. `lumen ledger verify` walks that chain, and it runs on every `check`.

## The boring contract at the edge

The stack is fixed, complete, and short enough to hold in your head, which is the entire point of `Listing 4-5`.

::: listing file="app/package.json" lang="json" caption="Listing 4-5. The fixed stack: the whole product fits in this file."
{
  "name": "@opc/lumen",
  "version": "0.1.0",
  "description": "Lumen — the conductor console for a one-person company. Reference implementation of The One-Person Company OS.",
  "license": "MIT",
  "author": "Sean Wong",
  "type": "module",
  "engines": {
    "node": ">=22.0.0 <23"
  },
  "bin": {
    "lumen": "./dist/cli.js"
  },
  "main": "./dist/server.js",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "node dist/server.js",
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "test": "vitest run",
    "test:watch": "vitest",
    "db:migrate": "tsx src/cli.ts db migrate",
    "db:seed": "tsx src/cli.ts db seed",
    "db:status": "tsx src/cli.ts db status"
  },
  "dependencies": {
    "commander": "12.1.0",
    "drizzle-orm": "0.36.4",
    "fastify": "5.2.1",
    "pino": "9.5.0",
    "postgres": "3.4.5",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "@types/node": "22.10.2",
    "drizzle-kit": "0.23.2",
    "pino-pretty": "11.3.0",
    "tsx": "4.19.2",
    "typescript": "5.7.2",
    "vitest": "2.1.8"
  }
}
:::

Every dependency is pinned, which is a security decision as much as an operational one — attacker A2 in chapter 12 arrives through a dependency, and a list you can read in a minute is a list you can audit in a morning. Every environment variable enters through one validated door, and anything not declared there is ignored, so a typo becomes a caught error rather than an unintended default.

Failures speak one shape everywhere: an `error` object with a SCREAMING_SNAKE code, one human sentence, and structured details. `SENTENCE_UNOWNED`, `GATE_FAILED`, `TOOL_NOT_GRANTED`, `IDEMPOTENCY_CONFLICT`, `SPEND_CEILING_REACHED` and `MEMORY_UNCITED` are **policy blocks** — refusals the system was built to make, exiting 1 and logging as a block — while `INTERNAL` and `DB_UNAVAILABLE` are accidents, exiting 2 and paging you. Keeping those two distinguishable is the whole reason a shell script can replace a watcher. `GET /api/v1/health` answers two honest questions, alive and reachable, by running `SELECT 1` under a two-second budget and returning 503 with `db: "down"` when it fails, because a health check that always says ok is a decoration.

::: callout title="Two doors, one rule" type="danger"
A route that enforces something the CLI cannot — or a portal that decides for itself — is a second source of truth with a nicer interface. Policy that cannot be run from a terminal at 2 a.m. is not policy, it is a UI.
:::

## Common failure modes

1. **Symptom:** every subsystem calls a model on its own. **Cause:** each one needed “just one completion”. **Fix:** collapse into the adapter, then run a test against the deterministic fake with no network; if that test cannot pass, you have not built a control plane.
2. **Symptom:** the API and the CLI disagree about a rule. **Cause:** policy was written in the handler. **Fix:** both doors call the same function — if a route can enforce something the CLI cannot, delete the route until it delegates.
3. **Symptom:** two sources of truth, one UI. **Cause:** a demo kept state in the browser and the API grew later. **Fix:** pick one store, mark the other an untrusted cache in a comment, and give it an expiry so it cannot disagree for long.
4. **Symptom:** the schema grows a column every week. **Cause:** JSONB is easy and “we'll normalise later” is comfortable. **Fix:** normalise what anything filters or sorts by — status, role, verdict, cost — and keep narrative in `payload`.
5. **Symptom:** a queue service appears before an idempotency key. **Cause:** the failure you fear is throughput; the failure you have is duplication. **Fix:** table, unique key, retry column and dead-letter state first; then ask whether claim cost was ever your problem.
6. **Symptom:** a beautiful console nobody consults. **Cause:** the view was built before the rules. **Fix:** subsystems first; a console is a view of decisions.

## Deep Dive & Reference

**One stateful service is a bet with terms.** You win simplicity — one backup, one restore, one thing to page about, one place an auditor looks. You pay a shared blast radius, because the box holding your audit trail also holds your hot queue. The mitigation is designed rather than hoped for: 24-hour retention on stored results, a purge driven off the expiry index instead of a table scan, a claim statement that is one indexed query you can `EXPLAIN` before your laptop fan gets loud. If you ever outgrow it, the queue moves by replacing nine methods of one store implementation, and the *contract* — key, attempts, backoff, dead-letter — does not change when the engine does.

**CHECK constraints instead of native enums** cost type-level catching of a status typo and buy a migration that reads like English. **Text primary keys with typed prefixes** cost a few bytes per index and buy ids that name their own table in a log line — `qkt-0013` is a queue ticket in the books, the sim and the error message alike. And a portal that is a client rather than a tier is what lets one set of numbers be said once and obeyed everywhere: 12 lumens a day, depth 5,000 sheds, oldest past 90 seconds alerts, dead letters above 25 need a human, the breaker trips after 3 consecutive failures, cools 30 seconds, probes with 1 ticket, USD 3.20 per outcome, USD 40 a day.

Table 4-3. The variables Lumen reads, their defaults, and what they control.

| Variable | Default | Controls |
|---|---|---|
| `LUMEN_DATABASE_URL` | `postgres://lumen:lumen@localhost:5433/lumen` | the one store: rail, ledger, memory, queue, evals |
| `LUMEN_PROVIDER_BASE_URL` | `http://localhost:11434/v1` | which model answers; unset plus fake means deterministic tests |
| `LUMEN_PROVIDER_API_KEY` | empty | legal locally, required remotely, never logged |
| `LUMEN_MODEL` | `lumen-fast` | the model name sent to the provider |
| `LUMEN_PORT` | 3001 | the API's port; the website dev server owns 3000 |
| `LUMEN_LOG_LEVEL` | `info` | one of fatal, error, warn, info, debug, trace |
| `LUMEN_MAX_SPEND_USD_PER_DAY` | 40 | the hard ceiling; the meter throws `SPEND_CEILING_REACHED` |
| `LUMEN_JWT_SECRET` | empty | console sessions; fatal in production below 32 characters |
| `LUMEN_DATA_DIR` | `../data` | where fixtures and samples are read |


## Do This Before the Next Chapter

1. Draw Figure 4-1 from memory on one page — you, the API and CLI, the subsystems, one Postgres, one adapter, the human at the wall — and pin it up. Anything you cannot draw is not yours yet.
2. Mark the three edges where a decision happens: the provider factory, the grant assertion, the approval row. Write the name of the enforcing function beside each, then check whether anything you run reaches around one.
3. Enumerate your tools as rows: key, risk, adapter, timeout, audited, human-only. Include `send`, `delete` and `pay`, marked human for every seat including yours.
4. For each stateful service, write two lines: the store it could move into, and the rule it would carry along. The plan is the deliverable.
5. Start the app with no network and no key, hit `GET /api/v1/health`, then break the database URL on purpose, and keep the output. A shaped failure proves the contract; a wall of text means you still have work.

::: callout title="Key Concept" type="key"
- Lumen is a control plane, not an agent framework: the domain subsystems own every rule, and the API, CLI and portal are doors with no policy behind them.
- Twenty-one tables in five families, all with typed `text` primary keys, CHECKed status text, `timestamptz` clocks and JSONB `payload` columns for narrative.
- Intent lives in a pair of tables — the permanent handle and the signed revision — so a claim can be owned, versioned, expired, or recorded as owned by nobody when that is the truth.
- Three boundaries carry the safety story: one provider adapter, tools that exist only as granted rows, and humans who must sign before anything irreversible happens.
- One Postgres is the queue and the ledger at once, because a second stateful service would be a second place where a promise can quietly disagree with the first.
:::
