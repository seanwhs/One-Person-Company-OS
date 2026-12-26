# Part 00 — Introduction: Your Company, Drawn Before It Is Built

Status: Completed [Part 00] | Active: [Part 00] | Next: [Part 01]

**Book anchor:** Part 00 of *The One-Person Company OS* builds Chapters 1 and 4 of Book 1 (*Why One-Person Companies Break* and *System Architecture of Lumen*) and Labs 0 and 3 of Book 2 (the baseline audit and the architecture read-through).
**Time budget:** ~45 minutes, most of it reading and two small checks.
**Prerequisites:** none beyond the toolchain we verify at the end of this part.
**Previous:** none — this is the first page of the build. · **Next:** [Part 01](./part-01-scaffold-and-docker.md)

> A boy in Tiong Bahru took a fan apart and could not put it back: one screw was
> missing. His grandmother made him get on her knees and find it. *The fan was not
> broken. The fan was waiting for someone to count.* This series is the counting.

Kai Cheng's company began on the back of a kopi-o receipt with a single word on
it: **Lumen**. Not a product name — a *unit*. The smallest piece of work one
human can review in ten minutes and know whether it is true. Everything you
will build in Parts 01 through 11 exists to keep that unit honest: sentences
that are owned, gates that do not bend, queues that remember, a memory you can
audit, a budget you can defend, and knowledge that can leave your head without
leaving the company.

## What Lumen Is (and What It Is Not)

**Lumen** — capital L — is the reference implementation you build in this
series: the conductor console for a one-person company. It is a TypeScript
command-line tool and HTTP API around a single PostgreSQL database. A *lumen*,
lowercase, is the unit of reviewable work from the book. Never mix the two.

Lumen is **not** a magic agent framework. It does not make AI agents
brilliant. It makes a small number of ordinary, cheap, substitutable agents
*accountable* — the same way a restaurant kitchen makes cooks accountable:
paper tickets, one dish at a time, a window where food leaves, and a pass
that shouts when something is wrong.

The spine of Lumen — and of the whole ecosystem — is the **Six Practices**. A
*practice* here means a habit with a named failure mode it prevents and a
subsystem that carries it in code. Read the table once slowly; every part of
every tutorial is one row of it.

| # | Practice | One-line definition | Failure mode it prevents | Lumen subsystem |
|---|---|---|---|---|
| 1 | **Own the Sentence** | Every instruction that changes behaviour has a named human owner, a scope, an approval and an expiry. | Folklore shipped as policy; prompt injection (attackers feeding your agent instructions disguised as content) | `sentence` module |
| 2 | **Conduct the Vibe** | Human intent is converted to a written spec, then deterministic gates (pass/fail checks that give the same verdict every time), not feelings, decide what merges. | Confident wrong work at speed | `gate` module |
| 3 | **Remember the Queue** | Every promise made to a customer is a durable (survives a restart), idempotent (applying it twice is the same as once), retryable ticket with a dead-letter path (a shelf for work that keeps failing, where a human reviews it). | Lost work, double charges | `queue` module |
| 4 | **Cage the Memory** | Agents retrieve hashed (fingerprinted), cited, approved context only; uncited answers are refused. | Memory poisoning, invented citations | `memory` module |
| 5 | **Release the Boy** | Review capacity, cost and rest are budgeted like compute; play and recovery are part of the design. | Burnout; a single point of failure = you | `capacity` module |
| 6 | **Teach One Person** | Knowledge is only an asset once it transfers: runbook, rehearsal, handover. | Bus factor of one (if you are hit by a bus, the company dies); vendor lock-in of the mind | `handover` module |

Underneath the practices stands the **digital org chart** — the six roles,
one of which is you: **Architect** (always a named human — you), **Builder**,
**Critic**, **Gatekeeper**, **Librarian**, **Scribe**. The last five are
agents with hard limits. Two rules never change, and they are written into the
database itself starting in Part 02:

- **The Red Button rule.** `send`, `delete`, `pay` — canonical ids
  `tool:email:send`, `tool:db:delete`, `tool:stripe:charge` — are human-only,
  in every role, forever. The day an agent can press one is the day your
  company becomes weather.
- **The graduated autonomy rope.** New agents run on `rope:file` (one file,
  one test, review every run) before earning `rope:feature`, then
  `rope:service`. The rope is granted by evidence recorded in the ledger and
  shrinks automatically on a gate failure.

Two vocabulary words you will keep meeting through this series, defined here
once. **Idempotency** means "doing the same operation twice changes nothing
the second time" — Uncle Seng Huat's ticket number 42 is cookable once, so a
repeated shout of the same number produces one plate, not two. A
**hash chain** means "each ledger entry stores a fingerprint of the previous
one, so rewriting any entry breaks every fingerprint after it" — bookkeeping
where alteration is *detectable* rather than merely *forbidden*.

One architecture decision belongs in this introduction because it shapes every
file afterward: **there is no Redis and no Kafka in Lumen.** The queue lives
in PostgreSQL, claimed with `SELECT … FOR UPDATE SKIP LOCKED` (rows are
handed out one worker at a time without workers colliding). We deliberately
avoided a second stateful service — one database means one backup story, one
place for the auditor's eyes, and one thing that can be down.

The entire system fits one sentence, and the sentence is the point of the
portal you will ship in Part 10: *one person, six roles, zero unowned
sentences.*

## Product & Learning Outcomes

By the end of Part 11 you will have *built and run*, on your own machine:

1. A TypeScript/Node service (`app/`) with a validated configuration door, one
   error shape for every failure, structured logs, and a Fastify HTTP API
   exposing the `/api/v1` route surface of the spec (§13.5).
2. A 21-table PostgreSQL schema, hand-written migrations, and a deterministic
   seed that the books, the website, the simulator, and your tests all read
   from the same fixtures.
3. Working implementations of all six practices as modules: owned sentence
   contracts, a deterministic gate engine, a least-privilege tool registry, a
   durable idempotent queue with breaker and dead-letter path, caged memory
   with a hash-chained ledger, golden-question evals, cost-per-outcome
   accounting, and a security scan with prompt-injection rules.
4. The `lumen` CLI (`spec §13.6`) so the discipline is a command, not a memo.
5. A published **Lumen Learning Portal** (the website in `website/`) whose
   **Lumen Grid** simulator runs a deterministic toy version of everything in
   3D — and whose content pipeline is fed by this very tutorial folder.

You will also be able to *answer Vera Lin* — the auditor from the books — when
she asks the only question that matters: "Show me the evidence for that
change." Not a story you remember: the ledger row, the hashes, the gate
verdict.

## Target Audience & Prerequisites

This series is written for a smart reader who is not a mind-reader:

* **Solo founders, freelancers, and one-person studios** who can type
  `npm install` and want their AI agents to be a team rather than a liability.
* **Engineers and architects** inside larger companies who want a working
  model of agentic governance they can demo in an afternoon.
* **Technical writers, PMs, and career-changers** who code occasionally —
  every jargon term is defined in plain English the first time it appears, in
  the sentence where it appears.

Prerequisites: comfort with a terminal (changing directories, running
commands), reading JavaScript-ish code, and git basics (`clone`, `status`,
`commit`). You do **not** need to know SQL deeply (Part 02 teaches the five
statements you need to read), PostgreSQL, Docker beyond installing it, or any
LLM plumbing. If you can copy-paste honestly and diff what changed, you can
finish this series.

## Step 0.1 — Read the Six Practices Off the Wall

### The Target

You can say, without notes, what each of the six practices prevents, and you
have a private learning journal file where Part-to-Part answers will
accumulate.

### The Concept

Think of the six practices as the six checks a hawker uncle makes before
opening: is the recipe signed off (sentence), does the food pass the window
(gate), are the tickets ordered and never repeated twice (queue), is the
fridge labelled and dated (memory), can I close at four (capacity), and could
Siti run this stall on Saturday (handover)? Each check exists because of a
specific, witnessed disaster — not in the abstract, but the Friday a chicken
rice was cooked twice for the same ticket.

**What it is:** a one-to-one map from practice → failure mode → subsystem.
**Why it matters:** tooling without a named failure mode becomes ritual, and
rituals die under deadline pressure (ask Damian Koh's customers).
**When to use it:** at every design fork in Parts 01–11, ask which row of the
table this decision serves; if none, cut the decision.
**When *not* to:** if a "practice" you're adding prevents no actual failure,
it is folklore — Practice 1 already warned you about those.

### The Implementation

Create your journal outside the repository (it is yours, not the repo's):

**File:** `~/lumen-journal/day-0.md`

```markdown
# Lumen journal — day 0

## Six practices, in my words (one line each, no peeking)
1. Own the Sentence:
2. Conduct the Vibe:
3. Remember the Queue:
4. Cage the Memory:
5. Release the Boy:
6. Teach One Person:

## Three sentences that changed behaviour at my work this week
1.
2.
3.

## Who owns each one, by name? (If nobody, that is the finding.)
1.
2.
3.
```

Fill in the first section before you read on — the blank lines are the
exercise. The three-sentence list is Lab 0 from the workbook; keep it, Part 03
consumes it.

### The Verification

```bash
cat ~/lumen-journal/day-0.md | head -8
```

Expected output (your answers will be your own — the shape is what we check):

```text
# Lumen journal — day 0

## Six practices, in my words (one line each, no peeking)
1. Own the Sentence: every instruction that ships was signed by a named human
2. Conduct the Vibe: the gate decides, not the mood
3. Remember the Queue: a ticket per promise, never cook an order twice
4. Cage the Memory: cite the hash or say I do not know
5. Release the Boy: twelve lumens a day, four held for fires
6. Teach One Person: knowledge that cannot leave my head is a liability
```

**If it fails:**

* `cat: …/day-0.md: No such file or directory` — you forgot
  `mkdir -p ~/lumen-journal` first; create the directory and save the file
  again (the journal lives outside the repo on purpose; it must survive you
  deleting `app/`).
* The headings exist but the lines after the colons are blank — that is a
  passing *file* and a failing *step*; the practice map is only real when it
  is in your head, and Part 03's first exercise will expose the gap anyway.
* Your terminal shows mojibake (□□□) for the Chinese names or em-dashes — your
  shell locale is not UTF-8; set `LANG=en_US.UTF-8` (macOS/Linux) or your
  terminal profile to UTF-8 before Parts 02+, because seeds and hashes are
  compared byte-wise.

## Step 0.2 — See the Whole System in One Picture

### The Target

You can sketch, from memory, the five boxes of Lumen (API, CLI, domain
modules, PostgreSQL, provider adapter) and every flow arrow between them, and
you own both a human-readable and a machine-renderable copy of that picture.

### The Concept

A **control plane** (the part of a system that makes and records decisions)
is what Lumen is; the agents are the **data plane** (the part that does the
work being decided). Picture the shophouse: the *whiteboard* is the control
plane, the *cooks* are the data plane. Nothing about who cooks is written on
this diagram — only who decides, where promises are kept (Postgres, single
source of truth), and where the red buttons live (the human, always on the
outside of every arrow that touches a customer).

Here is the end-to-end ASCII form. Read every arrow's label out loud once;
this exact topology is what Parts 01–11 assemble, and it matches the spec's
§5 tables, §13.5 HTTP surface, and §13.6 CLI surface:

```text
                     you (only human: Architect)
                     │ browser / terminal │
                     ▼                    ▼
 ┌────────────────────────────┐   ┌─────────────────────────────┐
 │  Fastify 5 API  :3001      │   │  `lumen` CLI (commander)    │
 │  GET/POST /api/v1/*        │◄─►│  db · sentence · gate · …   │
 │  health · sentences ·      │   │  --json · exit 0/1/2        │
 │  work-items · runs · gates │   └──────────────┬──────────────┘
 │  ledger · memory · evals   │                  │ same code paths
 │  cost · queue · approvals  │                  │
 └────────────┬───────────────┘                  │
              ▼                                  ▼
 ┌───────────────────────────────────────────────────────────────┐
 │ domain modules   sentence · gate · tools · queue · memory     │
 │ (src/*)          ledger(chain) · evals · cost · security      │
 │ own the rules; they never talk to the network or SQL directly │
 └───────┬───────────────────────────────┬───────────────────────┘
         │ one LLM adapter               │ all state in ONE store
         ▼                               ▼
 ┌────────────────────────┐   ┌───────────────────────────────────┐
 │ src/providers/         │   │ PostgreSQL 16   host :5433        │
 │ OpenAI-compatible      │   │ 21 tables (spec §5):              │
 │ /chat/completions      ├──►│ role/tool_registry/tool_grant ·   │
 │ Ollama localhost:11434 │   │ sentence(+revision)/work_item ·   │
 │ or hosted; Fake=tests  │   │ run/run_event/artifact/ledger ·   │
 └───────────┬────────────┘   │ memory_doc(+chunk)/gate(+run) ·   │
             ▼                │ eval(+case/result)/cost/queue_    │
   Ollama / any LLM backend   │ ticket/approval_request/incident ·│
   (a fake answers all tests) │ run loop: SKIP LOCKED claims      │
                             └───────────────────────────────────┘
```

### The Implementation

Now the same topology in **Mermaid** (a text-to-diagram language that GitHub
renders natively), saved to your journal so you can keep editing your copy
without touching the repo:

**File:** `~/lumen-journal/architecture.md`

````markdown
# Lumen architecture (mine, from Part 00 — cross-check against `docs/ECOSYSTEM-SPEC.md` §5/§13)

```mermaid
flowchart TD
    HUMAN(("You — Architect<br/>(the only human role)"))
    subgraph API["Fastify 5 HTTP API — src/server.ts :3001"]
        ROUTES["/api/v1 routes (spec §13.5):<br/>sentences · ingress/classify · work-items · runs<br/>gates · ledger · memory · evals · cost<br/>queue · approvals · audit/bundle · health · version"]
    end
    subgraph CLI["lumen CLI — src/cli.ts (spec §13.6)"]
        CMDS["db · sentence · gate · queue · ledger<br/>memory · eval · cost · security · serve · version<br/>global: --json --log-level --database-url · exit 0/1/2"]
    end
    subgraph DOMAIN["domain modules — app/src/*"]
        SENT["sentence (P1)"]
        GATE["gate (P2)"]
        TOOLS["tools registry (P1/P2)"]
        QUEUE["queue (P3)"]
        MEM["memory (P4)"]
        LEDG["ledger chain (P4)"]
        EVALS["evals (P2/P4)"]
        COST["cost meter (P5)"]
        SECT["security scan (P1/P4)"]
    end
    PG[("PostgreSQL 16 @ :5433<br/>21 tables — spec §5<br/>NO Redis, NO Kafka:<br/>we deliberately avoided<br/>a second stateful service<br/>queue claims: FOR UPDATE SKIP LOCKED")]
    PROV["provider adapter<br/>src/providers/<br/>OpenAI-compatible /chat/completions<br/>FakeProvider for all tests"]
    LLM["Ollama :11434 (lumen-local qwen3:8b)<br/>or hosted: lumen-frontier / lumen-fast"]

    HUMAN -->|browser/console| API
    HUMAN -->|terminal| CLI
    API --> DOMAIN
    CLI --> DOMAIN
    DOMAIN --> PG
    DOMAIN --> PROV
    PROV --> LLM
    HUMAN -.->|send · delete · pay: human only, always| PG
    LEDG -.->|hash chain: entry_hash =<br/>sha256(prev_hash + canonicalJson(payload))| PG
```

**Red buttons** never have an arrow from any agent box: `tool:email:send`,
`tool:db:delete`, `tool:stripe:charge` are rows of the `tool_registry` table
with `risk='red_button'`, and the only legal `tool_grant` holder for a
red-button key is a role with `kind='human'` — you.
````

### The Verification

Render the Mermaid locally (offline) — the cheapest way is the `mermaid-cli`
package via `npx` (no install needed; it downloads into npx's cache):

```bash
mkdir -p /tmp/render && cd /tmp/render
npx -y @mermaid-js/mermaid-cli@11 -i ~/lumen-journal/architecture.md 2>/dev/null \
  || npx -y @mermaid-js/mermaid-cli@11 --version
```

Expected output (either a rendered `architecture.svg`, or the version string —
both prove the diagram source is intact and the toolchain can render it):

```text
11.x.x
```

You can also paste the fenced `mermaid` block into the GitHub editor for any
markdown file and use the *Preview* tab: GitHub renders it without any plugin.

**If it fails:**

* `npm error code E404` for `@mermaid-js/mermaid-cli` — you or a firewall
  blocked the registry; the diagram is plain text and still renders on GitHub,
  so continue and treat local rendering as optional until you have network.
* Parser error like `Expecting 'SQE', got 'BRKB'` around the
  `("…")`/`["…"]` shapes — a stray smart-quote from copy-paste replaced a
  straight quote; retype the opening bracket of the offending line, or diff
  your file against the fence above (they must match character-for-character).
* `npx` hangs or prints `Killed` inside a VM — Mermaid CLI drives headless
  Chromium and needs ~1 GB RAM; skip local rendering and use GitHub Preview.

## Step 0.3 — Walk the Series Map and the Workspace

### The Target

You know which part lands which capability, which book chapter and workbook
lab pair with it, and what the repository looks like when it is complete.

### The Concept

A roadmap is a queue (Practice 3, in the literal sense): each part is a
ticket with an owner (you), done-criteria (its Verification sections), and a
dead-letter path (if a part's Verification cannot be made green, you stop —
retrying a build without diagnosis is how half-complete repos get buried).

### The Implementation

Twelve parts. Every row exists in this repository and every file name below
is real — open any of the first three after Part 02 lands.

| Part (file) | Builds (Book 1 / Lab) | Lands subsystem (spec §7) | Done when |
|---|---|---|---|
| [part-00-introduction.md](./part-00-introduction.md) | Ch.1 *Why OPCs break*, Ch.4 *Lumen architecture* / Lab 0 *Baseline*, Lab 3 *Architecture read* | orientation (`sentence`…`handover` maps) | your toolchain verifies; the map is in your journal |
| [part-01-scaffold-and-docker.md](./part-01-scaffold-and-docker.md) | Ch.2 *lumen unit*, Ch.3 *Six roles* / Lab 1, Lab 2 | `app/` skeleton: config, errors, logging, Docker/Postgres, health, first tests | `npm test` green, `docker compose ps` healthy |
| [part-02-schema-and-migrations.md](./part-02-schema-and-migrations.md) | Ch.4 *Lumen architecture* / Lab 3 | all 21 tables (§5), migrations 0001–0005, seed, `lumen db` | `lumen db status` shows 6/7/12/20/6/6 canonical counts |
| [part-03-owned-sentence-contracts.md](./part-03-owned-sentence-contracts.md) | Ch.5 *The Sentence Nobody Owned* / Lab 4 | `sentence` module, `POST /api/v1/sentences…` | sent-0004 stays quarantined with its owner empty |
| [part-04-deterministic-gates.md](./part-04-deterministic-gates.md) | Ch.6 *Conduct the Vibe* / Lab 5 | `gate` module (6 canonical checks) | a diff outside scope cannot merge, gate verdict in ledger |
| [part-05-agent-bench-and-tool-registry.md](./part-05-agent-bench-and-tool-registry.md) | Ch.7 *Least Privilege* / Lab 6 | `tools` registry, agent bench, grants | an agent asking to send gets `TOOL_NOT_GRANTED`, every time |
| [part-06-queue-idempotency-breaker-deadletter.md](./part-06-queue-idempotency-breaker-deadletter.md) | Ch.8 *The Queue That Forgot* / Lab 7 | `queue` module, `SKIP LOCKED`, breaker | a flash-sale burst sheds and recovers; no double charge |
| [part-07-caged-memory-hash-ledger.md](./part-07-caged-memory-hash-ledger.md) | Ch.9 *Cage the Memory* / Lab 8 | `memory` + `ledger/chain` | one edited row ⇒ `lumen ledger verify` fails |
| [part-08-evals-cost-observability.md](./part-08-evals-cost-observability.md) | Ch.10 *Evals*, Ch.11 *Cost per outcome* / Labs 9, 10 | `evals` (gq-2026-01), `cost` meter | 27/30 golden questions; cost per outcome within ±10% |
| [part-09-security-hardening-prompt-injection.md](./part-09-security-hardening-prompt-injection.md) | Ch.12 *Threat Model*, Ch.13 *Incident Response* / Labs 11, 12 | `security/scan`, incident record | INJ rules catch every seeded injection case |
| [part-10-api-console-website-bridge.md](./part-10-api-console-website-bridge.md) | Ch.14 *Micro-team*, Ch.15 *Observability* / Labs 13, 14 | full `/api/v1` surface, console wiring, portal bridge | the portal's console page talks to live Lumen |
| [part-11-ship-operate-graduate.md](./part-11-ship-operate-graduate.md) | Ch.16 *90-day conductor plan* / Lab 15 | the `check` pipeline, graduation drill | 12-week `lumen check` passes: CI, scripts, evidence |

The milestones that tie parts to the book's rhythm:

| Milestone | You have finished | Proven by |
|---|---|---|
| **M1 Foundation** (Parts 00–02) | repo scaffold, running API+CLI, full schema + seed | `npm test`, `lumen db status` |
| **M2 Contracts** (Parts 03–05) | sentences owned, gate enforced, tools least-privileged | a blocked merge with a ledger receipt |
| **M3 Runtime** (Parts 06–08) | queue survives pressure, memory is caged + audited, cost is per outcome | a Friday drill with zero double charges |
| **M4 Graduation** (Parts 09–11) | hardened, observed, published, teachable | `lumen check` green + an audit bundle accepted |

And the workspace, exactly as the spec's §6 defines it — you are standing at
`opc-os/` for the rest of your working life (or at least for twelve parts):

```text
opc-os/
├── README.md
├── LICENSE                                  # CC BY-NC-SA 4.0 for text, MIT for code
├── CONTRIBUTING.md
├── .gitignore
├── books/
│   ├── main-book.docx                       # built by tools/build-books.mjs
│   ├── companion-workbook.docx
│   ├── README.md                            # how to rebuild, print notes
│   └── src/
│       ├── main-book/00-front-matter.md … 17-appendices.md
│       └── workbook/00-front-matter.md … 06-answer-keys.md
├── tutorials/
│   ├── README.md                            # index with links + status banners
│   └── part-00-introduction.md … part-11-ship-operate-graduate.md
├── app/                                     # Lumen reference implementation (complete)
│   ├── package.json ├── package-lock NOT required (documented)
│   ├── tsconfig.json ├── tsconfig.build.json ├── .env.example ├── Dockerfile
│   ├── drizzle.config.ts ├── vitest.config.ts
│   ├── drizzle/0001_init.sql … 0005_indexes.sql
│   ├── db/seed.sql
│   ├── src/{config.ts,server.ts,cli.ts,errors.ts,logging.ts,http/*.ts,db/*.ts,
│   │        domain/*.ts,gate/*.ts,queue/*.ts,memory/*.ts,ledger/*.ts,evals/*.ts,
│   │        security/*.ts,providers/*.ts,cost/*.ts,routes/*.ts}
│   └── tests/*.test.ts
├── website/                                 # Lumen Learning Portal (React 19 + R3F)
│   ├── package.json ├── vite.config.ts ├── tsconfig*.json ├── tailwind.config.ts
│   ├── postcss.config.js ├── index.html ├── .nojekyll (emitted by build)
│   ├── public/{content/,library/,assets/}
│   ├── scripts/sync-content.mjs
│   └── src/{main.tsx,App.tsx,routeTree.tsx,components/{ui,layout,blocks,game},
│            features/{bookhub,tutorialhub,workbook,sim,library,author},
│            lib/{content.ts,library.ts,search.ts,progress.ts,format.ts}}
├── data/
│   ├── fixtures/{sentences.json,roles.json,tool-registry.json,work-items.json,
│   │             memory-documents.json,ledger.json,eval-cases.json,cost-entries.json}
│   └── samples/hawker-orders.csv
├── assets/
│   ├── cartoons/*.png                       # generated illustrations (figure registry §9)
│   └── figures/*.png                        # technical diagrams
├── docs/
│   ├── ECOSYSTEM-SPEC.md                    # ← authority when anything disagrees
│   ├── GLOSSARY.md
│   ├── DECISIONS.md                         # ADR-001 … ADR-012
│   ├── ARCHITECTURE.md
│   ├── SECURITY.md                          # threat model + prompt-injection defence
│   ├── RUNBOOK.md                           # daily/weekly/monthly conductor rhythm
│   └── CONTENT-CATALOG.json                 # machine-readable catalogue used by the site
├── .github/workflows/                       # pages.yml + ci.yml
└── tools/
    ├── build-books.mjs                      # markdown -> styled .docx (docx-js)
    ├── make-figures.py                      # deterministic matplotlib diagrams
    ├── catalog.mjs                          # regenerates docs/CONTENT-CATALOG.json from the tree
    ├── check-code-sync.mjs                  # every tutorial listing == the file it prints (--fix)
    ├── check-fixture-hashes.mjs             # fixture + seed content hashes re-derive from canonical JSON
    ├── rehash-fixtures.mjs                  # rewrite those hashes from the code's own recipe
    ├── sync-seed-sentences.mjs              # regenerate seed.sql's sentence rows from the fixture
    ├── generate-cartoons.py                 # the cartoon recipe, with --verify
    ├── collect-reused-art.py                # archive the author's earlier plates -> assets/reused/
    └── zip-repo.mjs                         # build the deliverable archive (opc-os/ prefix)
```

Parts 01–02 own everything under `app/` plus the files under `data/` listed in
this part's sibling deliverables; `website/`, `books/`, `tools/` have their own
agents and their own tracks. You can build this series without ever opening
`website/` until Part 10.

### The Verification

Nothing to create here — audit instead. From your terminal, from the repo root,
list the top level:

```bash
cd opc-os && ls -1
```

Expected output:

```text
app
assets
books
data
docs
tools
tutorials
website
```

Then count tutorial parts as they land over the series (3 exist today):

```bash
ls tutorials/part-*.md | wc -l
```

Expected output *at the end of this part*: `3` (00, 01, 02 — which you are
building together with the `app/` foundation this phase of the ecosystem ships).

**If it fails:**

* `ls: cannot access 'opc-os': No such file or directory` — you unzipped next
  to the folder, not inside it; check with `pwd` and `cd` to the parent that
  contains it.
* `wc -l` prints 0 — you are inside `website/` or `app/` already; run
  `pwd` and move to the repository root where the tree above lives.
* Your tree in `git status` shows untracked junk (`node_modules/`, `dist/`)
  — root `.gitignore` covers these; if it doesn't, you are looking at a
  partial clone; re-fetch the release zip from the repo's releases page or
  `git fetch --unshallow` if someone hand-cloned shallow.

## Step 0.4 — The Workbench: Tools, Versions, and One Rule

### The Target

Every tool below is installed and prints the expected version family; one
rule is learned: **when in doubt, trust the printed version, not the
tutorial's prose.**

### The Concept

Pinning (writing exact version numbers so every machine resolves the same
artifacts) turns "works on my machine" into a diffable claim
(Practice 4 applies to the *toolchain* too). Node is the JavaScript runtime
(the binary that executes `.js`/TypeScript-transpiled code); tsc is the
TypeScript compiler (TypeScript: JavaScript + type annotations that are
erased at runtime); Docker runs packaged containers (an isolated process with
its own filesystem view, so Postgres never installs onto your laptop); the LLM
provider is anything answering OpenAI-compatible `/chat/completions`.

### The Implementation

The fixed matrix (spec §4, repeated here as the authority for the series):

| Tool | Version | Why exactly this | Verify with |
|---|---|---|---|
| Node.js | **22.24 LTS** | the JS runtime; `engines` in package.json will *tell* you if you are off | `node --version` → `v22.24.x` |
| npm | ships with Node 22 (10.x) | package installer; exact-pinning makes its lockfile optional | `npm --version` → `10.x` |
| TypeScript | **5.7.x** | type system used by `src/`; dev-pinned, never global | `npx tsc --version` → `5.7.2` |
| Fastify | **5.x** | the HTTP API layer (part 10's console mounts on it) | `npm ls fastify` in `app/` |
| Drizzle ORM | **0.36.x** | typed SQL layer; no codegen step in our loop | `npm ls drizzle-orm` |
| PostgreSQL | **16** | the one stateful service; in Docker, host port 5433 | `docker compose exec postgres psql -U lumen -tc 'select version()'` |
| Docker Engine | **27.x** + Compose v2 | how Postgres runs on *your* machine | `docker --version` → `27.x` |
| Git | **2.45+** | the repo is the delivery vehicle | `git --version` → `≥ 2.45` |

There is no installation manual here on purpose (versions go stale monthly);
install Node 22 LTS and current Docker Desktop/Engine from their official
channels, and make the checks in the next section green. Every check that
follows across the series re-proves this matrix.

### The Verification

```bash
cd opc-os/app
node --version
npm --version
git --version
npx tsc --version
```

Expected output (exact patch numbers may be newer than this book's; the
*major* must not be):

```text
v22.24.x
10.9.x
git version 2.4x.x
Version 5.7.2
```

Note: `git 2.4x` covers 2.45–2.47; anything ≥ 2.45 passes (the floor in the
matrix above).

**If it fails:**

* `node --version` prints `v18.x` or `v20.x` — too old for this
  `engines` range. Use your platform's version manager (`nvm install 22 &&
  nvm use 22`; on Windows, `nvm-windows` or a fresh LTS installer) and open a
  *new* terminal before re-running; some Windows shells cache PATH.
* `npx tsc --version` prompts to install `typescript` — expected the *first*
  time before dependencies are installed; run `npm install` in `app/` (Part
  01) and retry; your `app/package.json` pins `typescript` as a devDependency,
  so npx resolves the pinned local rather than downloading a global.
* `git --version` not found — install Git for your OS (or `brew install git`
  / `apt-get install git`); the whole repo contract (`checkout -- <file>` and
  friends used later) requires git ≥ 2.45.

## Setup Verification

One continuous run. From the machine you intend to build on, every command
below and its printed answer prove the toolchain is real:

```bash
# ── runtime ──
node --version                    # v22.24.x   (22.x family; >=22 per app/package.json engines)
npm   --version                   # 10.x
tsc   --version 2>/dev/null || npx tsc --version   # Version 5.7.x

# ── vcs ──
git   --version                   # git version 2.45 or newer
git   config --get init.defaultBranch   # anything; informational

# ── containers ──
docker --version                  # Docker version 27.x
docker compose version            # v2.x
docker info --format '{{.ServerVersion}}'   # prints the daemon's version; proves daemon is running

# ── database container smoke test ──
docker run --rm postgres:16 psql --version   # psql (PostgreSQL) 16.x
```

Expected ending of a fully green run:

```text
Docker version 27.x.x, build …
Docker Compose version v2.x.x
27.x.x
psql (PostgreSQL) 16.x
```

If `docker info` hangs, the daemon (the Docker engine service) is not
running — start Docker Desktop (macOS/Windows) or
`sudo systemctl start docker` (Linux). The one-shot `docker run` pulls an
image first run (~150 MB) and needs network access to Docker Hub. On machines
behind corporate proxies, follow your proxy's CA-certificate guide *before*
attempting Part 01.

Also smoke-test the two paths the portal needs from this workspace
(informational): `ls website/package.json website/vite.config.ts` and
`ls data/fixtures/roles.json data/samples/hawker-orders.csv` (fixture files
are written by this phase, as are Parts' `app/` sources).

**If it fails:**

* `docker: Cannot connect to the Docker daemon…` — start the daemon; on Linux
  if you are not in the `docker` group, run `groups | grep docker` and follow
  the daemon's socket permission fix.
* `Error response from daemon: pull access denied / toomanyrequests` — Docker
  Hub rate-limit or auth wall. Log in (`docker login`) with a free account, or
  wait the reported window; no registry login means you can't pull `postgres:16`.
* `psql (PostgreSQL) 17.x` — image resolution from a cached retag: `docker run`
  is pulling some other local cache of Postgres 17, which this book's schema
  also verifies on (we test on the local cluster too); for the ecosystem's
  *pinned* environment `postgres:16` must print `17→16`. Use `docker images`
  to check and `docker rmi your-cache` if you need a pristine dev env.
* The command `psql --version` errors that command not found but the
  `docker run --rm postgres:16` image *pull* works: expected — `psql` inside
  the image is invoked from its own directory. Re-run
  `docker run --rm postgres:16 postgres --version` (the server binary) — same
  answer confirms the image, and Part 01's `docker compose up` is the
  supported path anyway.

## Deep Dive & Reference

Real trade-offs a conductor must be able to recite — not the ones a marketing
page would list. Then the reference tables introduced in this part.

**Why one database and not Redis/Kafka.** A second stateful service doubles
the failure surface (backups, upgrades, ACLs, monitoring). `FOR UPDATE SKIP
LOCKED` on a Postgres table at Lumen's promised throughput (hundreds of
thousands, spec §13.1's incident scale) is an honest match; when your queue
needs a bus (fan-out, cross-service streaming), you *add* that decision as an
ADR in `docs/DECISIONS.md`, not as a surprise dependency.

**Why hand-written migrations instead of schema push.** `drizzle-kit push`
sets reality from a file in one step — invisible for a laptop and invisible
for an audit; no diff, no reviewable artefact, no rollback history. Reviewable
decisions (Practice 1 again, this time for schema history) require migrations:
text, deterministic, checksummed by the runner (`lumen db migrate`, Part 02).

**Why CLI and API share everything.** The CLI and the HTTP routes are two
*accessories* around one set of domain rules; they must not disagree. That's
why `lumen` and the server call identical code — identical enough that Part
01–02's files literally import the same modules — an interface you can audit
(`docs/DECISIONS.md` ADR-002).

**Why `lumen` lowercase stays a *unit* while `Lumen` is the product.** Words
in a spec are variables in a reader's head later; the books' cast says "I
have twelve lumens today and this change costs three"; mixing the product
name with the unit is how a review process becomes folklore (Part 03).

Reference — files this part introduced or consumed (all real):

| File / path | Role |
|---|---|
| `docs/ECOSYSTEM-SPEC.md` | the authority; on disagreement it wins (§1) |
| `tutorials/part-01-scaffold-and-docker.md` | next part: dependency install + docker + config + first tests |
| `tutorials/part-02-schema-and-migrations.md` | part after next: 21 tables + migrations + seed + CLI |
| `app/package.json` | exact pinned versions (spec §4.1) |
| `app/docker-compose.yml`, `app/Dockerfile` | Postgres-in-a-container, then Lumen-in-a-container (§4.1, §6) |
| `data/fixtures/*.json`, `data/samples/hawker-orders.csv` | canonical sample data shared by seed, books, site, sim (§13.2–§13.3; written by this phase) |
| `~/lumen-journal/day-0.md`, `~/lumen-journal/architecture.md` | your personal artifacts, deliberately outside the repo |

Reference — commands and env introduced (complete set):

| Command or var | Meaning |
|---|---|
| `node --version`, `npm --version`, `git --version` | toolchain truth |
| `npx tsc --version` | resolves the devDependency-pinned TypeScript |
| `docker --version`, `docker compose version`, `docker info` | container stack |
| `docker run --rm postgres:16 …` | one-shot DB image smoke test |
| `lumen` CLI surface overview (spec §13.6: db · sentence · gate · queue · ledger · memory · eval · cost · security · serve · version, with `--json --log-level --database-url`) | every domain is a verb on the same program |
| `/api/v1/*` route surface (spec §13.5) | every domain is also an HTTP noun |

Read next when the pieces want their sources: Book 1 ch. 1–4, Book 2 Labs 0
& 3, and the `docs/` folder's `ARCHITECTURE.md` (its diagram must stay
homeomorphic with your two versions — Part 10 checks this machine-wise).

## Where This Lands In The Website

The portal's **Tutorial Hub** (`/tutorials`) renders this exact header banner
as chips and every ASCII/Mermaid fence as a figure with copy buttons
(react-markdown + the vendored ui/kit); the progress store ticking the step
subsections matches your journal — see `website/src/features/tutorialhub`.
The **Lumen Grid** simulator (`/sim`) opens with the *Tutorial* and *Overview*
challenges, which are the game-form of this part: hand off one lumen-sized
work item through inbox→stations→done, watching that same arrow topology.
When the console (`/library`'s companion, built from the API you've mapped)
ships in Part 10, the architecture boxes you have now drawn are the boxes you
click into, live against the exact `app/` endpoints. You've just studied the
map before the first territory; the rest of Parts 01–11 are walking it, and
the portal is the trail cam.
