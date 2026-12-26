# The One-Person Company OS — Tutorial Series

> **Twelve parts. One repository. A working control plane for a company of one.**

The series builds **Lumen** — *the conductor console for a one-person company* — as the reference
implementation of the book *The One-Person Company OS — Architect, Automate and Operate an AI-Native
Team of One* (Sean Wong, Draft Edition). You start with an empty folder and finish with a TypeScript
service, a 21-table PostgreSQL control plane, six governed practices implemented as modules, a CLI, an
HTTP API, a published learning portal and a 3D simulator of the same machinery. The whole series is
written against one authority: [`docs/ECOSYSTEM-SPEC.md`](../docs/ECOSYSTEM-SPEC.md). When a page and
the code disagree, the spec wins; when the code and a tutorial disagree, this series documents the
code and says so.

## What You Build

| Deliverable | Where it lives | Proven by |
|---|---|---|
| `@opc/lumen` — a strict TypeScript 5.7 / Node 22 ESM project with one validated config door, one error shape, structured logs | `app/` | `npx tsc --noEmit -p tsconfig.json`, `npx vitest run` |
| PostgreSQL 16 in a container on host port 5433, 21 tables, hand-written migrations, a canonical seed | `app/docker-compose.yml`, `app/drizzle/*.sql`, `app/db/seed.sql` | `npx tsx src/cli.ts db migrate && … db seed && … db status` |
| Six practice modules: owned sentences, deterministic gates, least-privilege tools, a durable queue, caged memory with a hash chain, evals/cost, security scanning | `app/src/{sentence,gate,tools,agents,queue,memory,ledger,evals,cost,security}/` | `app/tests/*.test.ts` |
| The `lumen` CLI (commander): `db · sentence · gate · queue · ledger · memory · eval · cost · security · serve · version`, global `--json --log-level --database-url`, exits 0 / 1 (policy block) / 2 (error) | `app/src/cli.ts`, `app/src/commands/*.ts` | each part's Verification sections |
| The `/api/v1` HTTP surface on Fastify 5 | `app/src/server.ts`, `app/src/routes/services.ts` | inject-based tests, then live `curl` in Part 10 |
| Shared sample universe the books, portal and simulator all read | `data/fixtures/*.json`, `data/samples/hawker-orders.csv` | `app/tests/seed.test.ts` |
| The **Lumen Learning Portal** (React 19 + Vite 6 + Tailwind) and the **Lumen Grid** simulator (React Three Fiber) | `website/` | Part 10, `npm run build` |

**Who it is for.** Solo founders, freelancers and one-person studios who can run `npm install`;
engineers and architects who want a runnable model of agentic governance to demo in an afternoon;
technical writers, PMs and career-changers who code occasionally. Every jargon term is defined in
plain English the first time it appears, in the sentence where it appears. You do **not** need SQL
depth, Docker beyond installing it, or any LLM plumbing.

## Prerequisites

1. **Toolchain** (verified end to end in Part 00, Step 0.4): Node.js **22 LTS** and its npm 10,
   TypeScript **5.7.x** (dev-pinned, never global), Docker Engine **27.x** with Compose v2,
   Git **≥ 2.45**.
2. **Parts, in order.** Each part's header names its own prerequisites. The dependency chain is
   real: Part 02's tables are what Part 03's SQL adapter reads; Part 03's `canonicalContracts()` is
   what Part 04's gate evidence points at; Part 04's `runGate` is what Part 05's orchestrator calls
   at step 7 of its loop; Part 05's registry is what Part 06's worker must consult before it sends.
3. **The books beside the keyboard.** Book 1 for the argument, Book 2 (the Companion Workbook) for the
   lab. Every part anchors both in its header line.
4. Nothing else. No Redis, no Kafka, no paid model account (all tests run against
   `app/src/providers/fake.ts`), and from Part 03 onward you can work offline.

## How to Read a Part

Every part has the same bones, and they are load-bearing — read them in this order:

```text
   Status: Completed [Part N-1] | Active: [Part N] | Next: [Part N+1]
   **Book anchor:** … Chapter X of Book 1 and Lab Y of Book 2
   **Time budget / Prerequisites / Previous · Next**
   ─────────────────────────────────────────────────────────────────────
   ## Step N.M — Verb phrase            (4 to 6 of them per part)
      ### The Target         one observable thing that exists when you finish
      ### The Concept        plain English first, jargon second, an analogy or
                             ASCII picture, and What / Why / When (and when NOT) / How
      ### The Implementation every file it creates, complete, one block each,
                             preceded by a  **File:** `app/src/…`  line
      ### The Verification   copy-pasteable commands, the real observed output,
                             and **If it fails:** with concrete fixes
   ─────────────────────────────────────────────────────────────────────
   ## Deep Dive & Reference   the trade-offs, plus every flag / env var / field / code / route
   ## Where This Lands In The Website   the portal route and the Lumen Grid challenge
```

Working rules that keep the series honest:

* Type the files; do not clone a finished branch and skim. The Verification sections are the point —
  a step is not done until you have seen its output, and the **If it fails:** list is written from
  mistakes that actually happened.
* Run commands from `app/`. Paths such as `../data` and the canonical URL
  `postgres://lumen:lumen@localhost:5433/lumen` assume that working directory.
* When something resists, `npx tsc --noEmit -p tsconfig.json` and one
  `npx vitest run tests/<file>.test.ts` are the two cheapest diagnostics in the kit.
* Keep a journal outside the repository (Part 00 starts `~/lumen-journal/`). Your answers, your
  incidents, your numbers — that file is what turns these parts into *your* 90-day conductor plan.

## The Twelve Parts

Book 1 chapters, Book 2 labs, workbook phase (`docs/ECOSYSTEM-SPEC.md` §7) and Lumen Grid challenge
ids (§12: the deck runs `ch-1 … ch-8`) are all mapped here, with the *real* filenames under
`tutorials/`. "Status" describes this repository as it stands today.

| # | File | Book 1 chapter | Book 2 lab | Sim challenge | Covers | Status |
|---|---|---|---|---|---|---|
| 00 | [`part-00-introduction.md`](./part-00-introduction.md) | Ch. 1 *Why One-Person Companies Break* · Ch. 4 *System Architecture of Lumen* | Lab 0 (baseline) · Lab 3 (architecture read) | Tutorial · Overview | Six practices, six roles, the lumen unit, the whole-system picture, the workspace map, tool/version matrix | Landed |
| 01 | [`part-01-scaffold-and-docker.md`](./part-01-scaffold-and-docker.md) | Ch. 2 *The Lumen Unit and Review Capacity* · Ch. 3 *The AI-Native Org Chart* | Lab 1 · Lab 2 | Warm-up | `package.json`, tsconfig trio, `.env.example`, `config.ts` / `errors.ts` / `logging.ts`, Postgres 16 in a container, the DB seam, Fastify health, first tests | Landed |
| 02 | [`part-02-schema-and-migrations.md`](./part-02-schema-and-migrations.md) | Ch. 4 *System Architecture of Lumen* | Lab 3 | Overview | All 21 tables, migrations `0001`–`0005`, the canonical seed, `lumen db`, fixture files | Landed |
| 03 | [`part-03-owned-sentence-contracts.md`](./part-03-owned-sentence-contracts.md) | Ch. 5 *The Sentence Nobody Owned* | Lab 4 | `ch-4` — Gate the sentence | `app/src/sentence/`: the Zod contract, `canonicalJson` hashing, the twelve-rule ingress classifier, quarantine doors, two repository adapters, 38 tests | Landed |
| 04 | [`part-04-deterministic-gates.md`](./part-04-deterministic-gates.md) | Ch. 6 *Conduct the Vibe* | Lab 5 | `ch-5` — Pass the gate | `app/src/gate/` and `gates/*.yaml`: the six checks, the YAML-subset loader, verdict algebra, reports, durable `gate_run` rows | Landed |
| 05 | [`part-05-agent-bench-and-tool-registry.md`](./part-05-agent-bench-and-tool-registry.md) | Ch. 7 *Least Privilege — Tool Registry and Red Buttons* | Lab 6 | `ch-6` — Deny the red button | `app/src/tools/` and `app/src/agents/`: 16-row catalogue, expiring grants, the red-button ticket, six seats, the rope board, prompts, the orchestrator loop | Landed |
| 06 | `part-06-queue-idempotency-breaker-deadletter.md` | Ch. 8 *The Queue That Forgot* | Lab 7 | `ch-7` — Survive the flash sale | `app/src/queue/`: `FOR UPDATE SKIP LOCKED` claims, idempotency keys, breaker, shutter, dead-letter replay | Planned |
| 07 | `part-07-caged-memory-hash-ledger.md` | Ch. 9 *Cage the Memory* | Lab 8 | `ch-8` — Catch the fake citation | `app/src/memory/` + `app/src/ledger/chain.ts`: ingest with hashes, chunks, retrieval, citation refusal, the hash chain | Planned |
| 08 | `part-08-evals-cost-observability.md` | Ch. 10 *Evals, Golden Questions and Model Drift* · Ch. 11 *Cost per Outcome* | Lab 9 · Lab 10 | `ch-7` — Score the release through drift | `app/src/evals/` + `app/src/cost/`: the `gq-2026-01` suite (30 cases, bar 27/30), drift, cost per outcome, the spend ceiling | Planned |
| 09 | `part-09-security-hardening-prompt-injection.md` | Ch. 12 *Security Threat Model* · Ch. 13 *Incident Response* | Lab 11 · Lab 12 | Block the injection · Fire drill | `app/src/security/`: INJ-01…INJ-09 scan rules, SSRF and secret guards, quarantine triage, incidents and the Friday rehearsal | Planned |
| 10 | `part-10-api-console-website-bridge.md` | Ch. 14 *The Micro-Team* · Ch. 15 *Observability and Audits* | Lab 13 · Lab 14 | Vera's audit | the full `/api/v1` surface mounted on Fastify, the CLI registrars the earlier parts left un-wired, request-id/access-log middleware, the portal bridge | Planned |
| 11 | `part-11-ship-operate-graduate.md` | Ch. 16 *The 90-Day Conductor Plan* | Lab 15 | Graduation | the `lumen check` pipeline, CI, the runbook and rehearsal rhythm, the second reviewer, the audit bundle | Planned |

*(“Landed” means the file above is in this folder today; “Planned” means the part of the map the series
still has to write — its filenames are fixed by §10 of the spec, and the modules each one covers
already exist under `app/src/`. The chapter / lab / challenge columns reproduce the cross-map table
in §7 and the challenge deck in §12.)*

## Milestones

| Milestone | Parts | You have | Proven by |
|---|---|---|---|
| **M1 Foundation** | 00–02 | scaffold, running API + CLI, full schema and seed | `npx vitest run`, `npx tsx src/cli.ts db status` |
| **M2 Contracts** | 03–05 | sentences owned, gate enforced, tools least-privileged | a blocked merge with a ledger receipt and a `TOOL_NOT_GRANTED` event |
| **M3 Runtime** | 06–08 | queue survives pressure, memory caged and audited, cost per outcome known | a Friday drill with zero double charges |
| **M4 Graduation** | 09–11 | hardened, observed, published, teachable | `lumen check` green plus an audit bundle accepted by Vera Lin |

## Where Everything Else Lives

| Path | What it is |
|---|---|
| [`../docs/ECOSYSTEM-SPEC.md`](../docs/ECOSYSTEM-SPEC.md) | the authority for names, stack, schema, canonical numbers, contracts |
| [`../app/README.md`](../app/README.md) | what is inside the reference implementation, first-run commands |
| [`../app/src/`](../app/src/) | the code every part documents, module by module |
| [`../app/tests/`](../app/tests/) | the assertion files Parts 01–08 create (`config`, `health`, `split-sql`, `schema`, `seed`, `sentence`, `gate`, `queue`, `memory`, `ledger`, `evals`, `cost`, `security`) |
| [`../gates/`](../gates/) | `ship.yaml`, `payout.yaml`, `memory-write.yaml` — the reviewed policy of Part 04 |
| [`../data/fixtures/`](../data/fixtures/) | `sentences.json`, `roles.json`, `tool-registry.json`, `work-items.json`, `golden-questions.json` — the shared sample universe |
| [`../data/samples/hawker-orders.csv`](../data/samples/hawker-orders.csv) | Uncle Seng Huat's 40 tickets, which Part 06 eats |
| [`../assets/cartoons/`](../assets/cartoons/) | the figures the portal shows beside these parts, including `sentence-door-key.png`, `gate-checkpoint.png`, `conductor.png` |
| [`../books/`](../books/) | the two books' `.docx` builds this series implements |
| [`../website/`](../website/) | the Lumen Learning Portal: `/books`, `/tutorials`, `/workbook`, `/sim`, `/library`, `/about`, `/search` |

Start at [`part-00-introduction.md`](./part-00-introduction.md). One person, six roles, zero unowned
sentences.
