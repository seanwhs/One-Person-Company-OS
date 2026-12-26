# ECOSYSTEM SPEC — The One-Person Company OS

> **Authority:** This file is the single source of truth for names, paths, schemas,
> code identifiers, colours and cross-links used by the two books, the tutorial series,
> the reference implementation and the website. If a document disagrees with this file,
> this file wins. Do not invent alternate spellings.

---

## 1. Titles and labels (verbatim)

| Item | Canonical value |
|---|---|
| Series / program title | **The One-Person Company OS** |
| Book 1 (main) | *The One-Person Company OS — Architect, Automate and Operate an AI-Native Team of One* |
| Book 1 file | `books/main-book.docx` |
| Book 2 (companion) | *The One-Person Company OS Companion Workbook — Labs, Worksheets, Debugging Drills and Answer Keys* |
| Book 2 file | `books/companion-workbook.docx` |
| Edition label (cover, header, footer) | `Draft Edition` |
| Author line | `Sean Wong` |
| Author kicker | `Enterprise Architect · AI-Native Full-Stack Developer · ACTA-Certified Technical Trainer · Singapore` |
| Repository name | `opc-os` |
| Reference implementation (product) | **Lumen** — "the conductor console for a one-person company" |
| 3D game | **Lumen Grid — the One-Person Company Simulator** |
| Website | **Lumen Learning Portal** (`website/`) |

Tagline for Book 1 cover: *One person. Six roles. Zero unowned sentences.*
Tagline for Book 2 cover: *Do the labs. Break the system on purpose. Keep the receipts.*

---

## 2. Editorial voice (both books, all tutorials)

- **dummies-friendly, thorough, verbose.** Assume a smart reader who is *not* a mind-reader.
  Define every term inline on first use, in plain English, in the sentence where it appears.
- **Four-Question Framework** is mandatory for every major concept: **What** it is,
  **Why** it matters, **When** to use it (and when *not* to), **How** it works in practice.
  Use these literal labels.
- Concrete, Singapore-grounded, workshop-flavoured examples (shophouse, hawker centre, MRT,
  kopi-o receipt, cake shop, lantern). Recurring cast from the author's fiction universe:
  **Kai Chen** (enterprise architect, founder of **Meridian Studio**), **Mei Tan** (keeper of
  the gates), **Adrian Lim** (design studio founder), **Maya Tan** (NotifyHub), **Weni Arifin**
  (Jakarta practitioner on zero dollars), **Vera Lin** (Director of Information Security, the
  auditor who asks for evidence), **Damian Koh** (Northstar Automations, sells velocity),
  **Uncle Seng Huat** (hawker uncle), **Auntie Lim** (cake shop owner), **Siti** (hawker's
  daughter), **Rizal** (security researcher), **Farah** (bookkeeper, Friday audit), **Priya**
  (junior engineer). Use them as *case characters*, not as a novel; one short vignette per
  chapter, then the practice.
- **Never** mention previous drafts/editions, changelogs, or this prompt. Never write
  "new in this edition", "updated for 2026", "as before", "we previously covered".
- **Zero placeholders.** No `TODO`, `...`, `etc.` standing in for real content, no
  "rest of the code is unchanged". Every listing complete and runnable.
- Mark synthetic data as sample data: `<!-- sample data -->` is not enough in prose; write a
  sentence such as *"The values in Listing 9-2 are sample data generated for this book."*

---

## 3. The Six Practices (the spine of the whole ecosystem)

| # | Practice | One-line definition | Failure mode it prevents | Lumen subsystem |
|---|---|---|---|---|
| 1 | **Own the Sentence** | Every instruction that changes behaviour has a named human owner, a scope, an approval and an expiry. | Folklore shipped as policy; prompt injection | `sentence` module |
| 2 | **Conduct the Vibe** | Human intent is converted to a written spec, then deterministic gates, not feelings, decide what merges. | Confident wrong work at speed | `gate` module |
| 3 | **Remember the Queue** | Every promise made to a customer is a durable, idempotent, retryable ticket with a dead-letter path. | Lost work, double charges | `queue` module |
| 4 | **Cage the Memory** | Agents retrieve hashed, cited, approved context only; uncited answers are refused. | Memory poisoning, invented citations | `memory` module |
| 5 | **Release the Boy** | Review capacity, cost and rest are budgeted like compute; play and recovery are part of the design. | Burnout, single point of failure = you | `capacity` module |
| 6 | **Teach One Person** | Knowledge is only an asset once it transfers: runbook, rehearsal, handover. | Bus factor of one, vendor lock-in of the mind | `handover` module |

**The Six Digital Roles** (the AI-native team; from the universe's "first hire who is not human"):

| Role | Job | May | May never | Fired when |
|---|---|---|---|---|
| Architect | owns outcomes, writes the spec | approve, reject, ship | ship without a gate pass | — human, not dismissible |
| Builder | smallest change that could pass | read code, write a diff, run tests | send, delete, pay | invents a package/component |
| Critic | breaks things, finds lies | read the diff, run attacks, demand evidence | approve its own work | agrees three reviews in a row |
| Gatekeeper | runs the deterministic gate | block merges | bend the gate for a deadline | bypassed once (by a human) |
| Librarian | keeps memory, cites evidence | retrieve hashed documents | answer without a citation | invents a citation |
| Scribe | writes the ledger | append | edit history, delete | — |

**The Red Button rule:** `send`, `delete`, `pay` are human-only, in every role, forever.
Canonical identifiers: `tool:email:send`, `tool:db:delete`, `tool:stripe:charge`.

**Graduated autonomy rope:** `rope:file` (new agent: one file, one test, review every run) →
`rope:feature` (one feature, full suite, daily review) → `rope:service` (cross-service, weekly
review, sampled audits). Rope is granted by evidence in the ledger and revoked automatically on
a gate failure or an open incident.

**Lumen unit:** smallest unit of work one human can review in 10 minutes and know whether it is
true. **Review capacity** is measured in lumens per day; default budget **12 lumens/day**,
reserve 4 for incidents.

---

## 4. Tech stack (fixed, no drift)

### 4.1 Reference implementation `app/` (built by the tutorial series)
- **Node.js 22 LTS**, **TypeScript 5.7** (`"type": "module"`, `moduleResolution: "NodeNext"`).
- **Fastify 5** HTTP API; **Zod 3.23** validation; **Drizzle ORM 0.36** + **postgres** driver;
  **PostgreSQL 16**; **Pino 9** logging; **vitest 2** tests; **tsx** dev runner;
  **commander 12** CLI (`lumen`); `openapi-types` not required.
- LLM access through one adapter file (`src/providers/`) speaking an OpenAI-compatible
  `/chat/completions` interface, with `LUMEN_PROVIDER_BASE_URL` (supports local Ollama
  `http://localhost:11434/v1`) and a `FakeProvider` used by all tests (deterministic).
- No Redis, no Kafka: the queue lives in PostgreSQL
  (`SELECT ... FOR UPDATE SKIP LOCKED`). Say "we deliberately avoided a second stateful
  service" in Part 00 and Part 06.
- Package name `@opc/lumen`; entry `app/src/server.ts`; CLI bin `lumen` → `app/src/cli.ts`.
- Ports: API **3001**, Postgres **5433** (host), website dev **3000**.
- Migrations: generated SQL files under `app/drizzle/`, applied by `npm run db:migrate`.
- All env vars prefixed `LUMEN_`: `LUMEN_DATABASE_URL`, `LUMEN_PROVIDER_BASE_URL`,
  `LUMEN_PROVIDER_API_KEY`, `LUMEN_MODEL`, `LUMEN_PORT`, `LUMEN_LOG_LEVEL`,
  `LUMEN_MAX_SPEND_USD_PER_DAY`, `LUMEN_JWT_SECRET`, `LUMEN_DATA_DIR`.
- Canonical `LUMEN_DATABASE_URL`: `postgres://lumen:lumen@localhost:5433/lumen`.
- Error contract: every failing API response is
  `{ "error": { "code": "<MACHINE_CODE>", "message": "<human sentence>", "details": {…} } }`;
  codes are `SCREAMING_SNAKE_CASE`, e.g. `SENTENCE_UNOWNED`, `GATE_FAILED`,
  `TOOL_NOT_GRANTED`, `IDEMPOTENCY_CONFLICT`, `SPEND_CEILING_REACHED`, `MEMORY_UNCITED`.

### 4.2 Website `website/`
React 19 + Vite 6 + TypeScript 5.7 + Tailwind CSS 3.4 + shadcn/ui-style local components
(all vendored under `website/src/components/ui/`, no CLI at build time) + React Three Fiber v9
(`@react-three/fiber`, `@react-three/drei`, `three 0.171`) + `react-router-dom 7` (HashRouter
for GitHub Pages) + `react-markdown 9` + `remark-gfm 4` + `rehype-highlight 7` +
`idb-keyval 6`. Static GitHub Pages deployment via `.github/workflows/pages.yml`.

### 4.3 Data naming conventions
- snake_case columns; `text` PKs with typed prefixes; `timestamptz`; JSONB payload columns
  named `payload`; ISO-8601 UTC timestamps in all fixtures.
- Identifier prefixes (canonical, used everywhere):
  `sent-####` sentence, `rvs-####` sentence revision, `rol-#` role, `grt-####` tool grant,
  `wi-####` work item, `run-####` agent run, `evt-####` run event, `art-####` artifact,
  `doc-####` memory document, `chk-####` memory chunk, `led-####` ledger entry,
  `eva-####` eval case, `res-####` eval result, `cst-####` cost entry,
  `inc-####` incident, `apr-####` approval request, `qkt-####` queue ticket.
- Deterministic sample hashes: 64-char hex strings generated from
  `sha256("<literal-seed-string>")` — produce them by running the code, never hand-typed.

---

## 5. Database schema (authoritative — Part 02 creates exactly this)

```text
role              id, name, kind('human'|'agent'), job, autonomy_rope, fired_condition, created_at
tool_registry     id, key('tool:email:send'), display_name, risk('low'|'medium'|'high'|'red_button'), adapter
tool_grant        id, role_id, tool_key, granted_by, granted_at, expires_at, reason
sentence          id, slug, title, owner, status('draft'|'approved'|'expired'|'quarantined'|'rejected'),
                  current_revision_id, created_at
sentence_revision id, sentence_id, revision_no, body, scope, inputs_allowed[], inputs_forbidden[],
                  failure behaviour, tests[], approved_by, approved_at, expires_at, content_hash
work_item         id, lumen_key, title, sentence_id, role_id, size_lumens, status('queued'|'claimed'|
                  'running'|'gated'|'blocked'|'done'|'failed'), created_at, claimed_at, finished_at
run               id, work_item_id, role_id, provider, model, started_at, finished_at,
                  status, cost_usd, tokens_in, tokens_out, diff_stat
run_event         id, run_id, seq, at, kind('prompt'|'tool_call'|'tool_result'|'gate'|'error'|'note'), payload
artifact          id, run_id, kind('diff'|'report'|'screenshot'|'log'), uri, sha256
ledger_entry      id, seq, at, actor, action, subject_type, subject_id, payload, prev_hash, entry_hash
memory_document   id, doc_key, title, source, owner, approved, content_hash, version, ingested_at
memory_chunk      id, doc_id, chunk_no, text, token_count, content_hash
gate              id, gate_key, description, blocking, check_type
gate_run          id, gate_id, work_item_id, verdict('pass'|'fail'|'warn'), reason, evidence_uri, ran_at
eval_suite        id, suite_key, description, golden_questions_path
eval_case         id, suite_id, case_key, prompt, must_include[], must_not_include[], citation_required,
                  expected_verdict
eval_result       id, case_id, run_id, verdict('pass'|'fail'), score, detail, ran_at
cost_entry        id, at, role_id, run_id, provider, model, tokens_in, tokens_out, usd, outcome_key
queue_ticket      id, qkt_key, kind, payload, state('pending'|'in_flight'|'done'|'dead'|'shed'),
                  attempts, max_attempts, next_retry_at, idempotency_key, breaker_state,
                  created_at, updated_at, last_error
approval_request  id, apr_key, kind('red_button'|'rope_change'|'policy_change'), requested_by,
                  role_id, payload, status('pending'|'approved'|'rejected'), decided_by, decided_at
incident          id, inc_key, title, severity('sev1'|'sev2'|'sev3'), opened_at, closed_at,
                  summary, contributory_factors[], actions[]
```

Hash-chain rule (Book §8, Part 07): `entry_hash = sha256(prev_hash + canonicalJson(payload))`
with `canonicalJson` = sorted keys, no whitespace, UTF-8, `prev_hash` of seq 1 is 64 zeros.

---

## 6. Repository layout (exact)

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
│   ├── ECOSYSTEM-SPEC.md (this file)
│   ├── GLOSSARY.md
│   ├── DECISIONS.md                         # ADR-001 … ADR-012
│   ├── ARCHITECTURE.md
│   ├── SECURITY.md                          # threat model + prompt-injection defence
│   ├── RUNBOOK.md                           # daily/weekly/monthly conductor rhythm
│   └── CONTENT-CATALOG.json                 # machine-readable catalogue used by the site
└── tools/
    ├── build-books.mjs        # markdown -> styled .docx (docx-js)
    ├── make-figures.py        # deterministic matplotlib diagrams (17 figures, four fixed zones)
    ├── generate-cartoons.py   # the cartoon recipe: style sentence + per-plate prompt, --verify
    ├── collect-reused-art.py  # archive the author's earlier plates -> assets/reused/
    ├── catalog.mjs            # regenerate docs/CONTENT-CATALOG.json from what is on disk
    ├── check-book-markup.py   # book source linter: §8 directives, §9 paths, placeholders
    ├── check-code-sync.mjs    # every tutorial listing == the file it claims to create (--fix)
    ├── check-seed.mjs         # seed SQL parses, tables/columns match §5, hashes re-derive
    ├── rehash-fixtures.mjs    # make data/fixtures + seed content_hash genuinely derivable
    ├── check-fixture-hashes.mjs  # assert those hashes against app/src/sentence/contract.ts
    └── zip-repo.mjs           # build the deliverable archive with an opc-os/ root folder
```

`.github/workflows/`: `pages.yml` (build + deploy `website/dist`), `ci.yml`
(typecheck, lint, tests for `app/`, `book lint`, link check).

---

## 7. Book ↔ Tutorial ↔ Website cross-map (must hold on both sides)

| Book 1 chapter (`books/src/main-book/`) | Practice | Tutorial part | Workbook lab | Sim challenge |
|---|---|---|---|---|
| `00-front-matter.md` (cover data, copyright, how to read, about the author, contents, cast, the Six Practices at a glance) | — | — | — | — |
| `01-why-one-person-companies-break.md` | — | part-00 | Lab 0 baseline | Tutorial |
| `02-the-lumen-unit-and-review-capacity.md` | Release the Boy | part-01 | Lab 1 | Warm-up |
| `03-the-ai-native-org-chart-six-roles.md` | — | part-01 | Lab 2 | Roster build |
| `04-system-architecture-of-lumen.md` | — | part-00 / part-02 | Lab 3 | Overview |
| `05-own-the-sentence-owned-sentence-contracts.md` | Own the Sentence (P1) | part-03 | Lab 4 | Gate the sentence |
| `06-conduct-the-vibe-deterministic-gates.md` | Conduct the Vibe (P2) | part-04 | Lab 5 | Pass the gate |
| `07-least-privilege-tool-registry-and-red-buttons.md` | P1/P2 | part-05 | Lab 6 | Deny the red button |
| `08-remember-the-queue-idempotency-under-pressure.md` | Remember the Queue (P3) | part-06 | Lab 7 | Survive the flash sale |
| `09-cage-the-memory-hashes-citations-ledger.md` | Cage the Memory (P4) | part-07 | Lab 8 | Catch the fake citation |
| `10-evals-golden-questions-and-model-drift.md` | P2/P4 | part-08 | Lab 9 | Score the release |
| `11-cost-per-outcome-without-tears.md` | Release the Boy (P5) | part-08 | Lab 10 | Fix the leak |
| `12-security-threat-model-for-agentic-systems.md` | P1/P4 | part-09 | Lab 11 | Block the injection |
| `13-incident-response-and-the-friday-rehearsal.md` | P3/P5 | part-09 | Lab 12 | Fire drill |
| `14-the-micro-team-when-to-hire-and-when-not-to.md` | Teach One Person (P6) | part-10 | Lab 13 | Scale to two |
| `15-observability-evidence-and-passing-an-audit.md` | P4/P6 | part-10 | Lab 14 | Vera's audit |
| `16-the-90-day-conductor-plan.md` | all | part-11 | Lab 15 | Graduation |
| `17-appendices.md` (glossary, config reference, CLI reference, golden-question bank, fixture catalogue, reading list, index) | — | — | Self-assessment rubric | — |

Book 2 (workbook) markdown files: `00-front-matter.md`, `01-phase-foundation.md` (Labs 0–3),
`02-phase-contracts.md` (Labs 4–6), `03-phase-runtime.md` (Labs 7–9),
`04-phase-economics.md` (Labs 10–12), `05-phase-growth.md` (Labs 13–15),
`06-answer-keys.md` (complete worked answers for Labs 0–15 + rubric scores).

---

## 8. Book markdown authoring contract (parsed by `tools/build-books.mjs`)

Plain CommonMark **plus only these extensions**. No raw HTML (except inside listings), no
LaTeX, no backtick fences, no `<div>`, no footnotes, no images other than §9 paths.

| Syntax | Renders as |
|---|---|
| `# Title` | Heading 1, page break before, chapter number auto |
| `## Title` / `### Title` | Heading 2 / Heading 3 |
| `::: callout title="X" type=tip\|warning\|danger\|key\|anchor` … `:::` | Tinted, bordered callout box (type sets colour) |
| `::: panel title="X"` … `:::` | Shaded worksheet-style panel (blank lines allowed inside) |
| `::: listing file="gates/ship.yaml" lang="yaml" caption="Listing 6-3. …"` … `:::` | Labelled code block: filename tab, language tag, caption, shaded+bordered mono block |
| `![Caption.](../assets/figures/fig-04-system-architecture.png){figure}` | Centred figure + `Figure C-N. Caption.` |
| `> Anchor sentence.` | Pull quote ("anchor phrase") |
| `**Lead-in.** prose` | Bold lead-in paragraph |
| `- item` / `1. item` | Bullet / numbered list (never fake bullets) |
| `\| a \| b \|` GFM table, first row = header | Shaded header row, zebra body, caption line above if preceded by `Table C-N. …` paragraph |
| `## ` + literal text `The Four Questions` | must contain the 4 `###` sub-headings below |
| inline `code`, [links](path), *italic*, **bold** | supported |

Rules for authors:

1. Structure of every Book-1 chapter: vignette (120–220 words, cast from §2) →
   `## The Four Questions` with `### What it is`, `### Why it matters`,
   `### When to use it — and when not to`, `### How it works in practice` → teaching body with
   listings/tables/figures → `## Deep Dive & Reference` → `## Do This Before the Next Chapter`
   (5 numbered actions) → final block:
   `::: callout title="Key Concept" type=key` with exactly five tight bullets `:::`.
2. Every chapter has ≥1 `§9` figure (correct relative path `../assets/…`), ≥1 table,
   ≥2 listings, ≥1 callout that is not the Key Concept, ≥1 pull quote.
3. Code and schema must match §4/§5/§13 identifiers exactly, runnable in the described order.
4. Length: 1,600–2,400 words prose per chapter (plus listings). Verbose on hard concepts,
   tight on simple ones. No filler.
5. `lumen` (lowercase) = the unit of reviewable work; `Lumen` = the product. Never mix.
6. Listing captions number sequentially per chapter (`Listing 5-1`, `Listing 5-2`, …);
   figures likewise (`Figure 5-1`). Reference them in prose at least once.

---

## 9. Artwork registry (exact filenames — authors use these paths, no others)

Two kinds of art, both committed under `assets/`:

* **Cartoons** — warm flat-vector illustrations generated for this ecosystem (no embedded
  text; captions live in the Word styles). Landscape 4:3, covers 3:4.
* **Figures** — technical diagrams drawn by `tools/make-figures.py` (matplotlib, 150 dpi,
  1650×1020 px, in-image title + caption + legend). Reproduce with `python3 tools/make-figures.py`.

| Path | Depicts | Used in |
|---|---|---|
| `assets/cartoons/book-cover.png` | Shophouse at night, six glowing windows, one lamp | Book 1 cover |
| `assets/cartoons/book-cover-workbook.png` | Sunlit shophouse bench, worksheets, cake below | Book 2 cover |
| `assets/cartoons/gate-dino.png` | Green dinosaur with clipboard at a locked sentence | Ch 5, 6; Labs 4-5 |
| `assets/cartoons/conductor.png` | Conductor with six robots and paper aeroplanes | Ch 1, 3 |
| `assets/cartoons/lumen-receipt.png` | Kopi receipt, lantern bulb, sleeping cat | Ch 2 |
| `assets/cartoons/review-overload.png` | Cat buried under plates of reviews | Ch 2, 11, 14 |
| `assets/cartoons/sentence-door-key.png` | Envelope handing a brass key at a door | Ch 5 |
| `assets/cartoons/gate-checkpoint.png` | Jade gate, turnstile, one red card stopped | Ch 6, 7 |
| `assets/cartoons/hawker-queue.png` | Hawker stall queue with paper tickets | Ch 8 |
| `assets/cartoons/idempotency-stamp.png` | Fingerprint stamp collapsing a duplicate order | Ch 8 |
| `assets/cartoons/memory-cage.png` | Glowing book inside a brass cage | Ch 9 |
| `assets/cartoons/hash-ledger.png` | Ledger volumes chained with jade links | Ch 9, 15 |
| `assets/cartoons/golden-evals.png` | Scale weighing a lantern against question dumplings | Ch 10 |
| `assets/cartoons/prompt-injection-wolf.png` | Wolf in sheep costume at a laptop, red shield | Ch 12 |
| `assets/cartoons/cost-meter.png` | Coin jar, rice measure, hourglass, cautious robot | Ch 11, 16 |
| `assets/cartoons/micro-team.png` | Two humans and five robots at one long table | Ch 14 |
| `assets/cartoons/release-the-boy.png` | Boy, paper boat, dinosaur, calm sea | Ch 2, 13, 16 |
| `assets/cartoons/teach-one-person.png` | Lantern handed to a younger person on stairs | Ch 16 |
| `assets/cartoons/incident-drill.png` | Robot fire chief, cat with a stopwatch | Ch 13 |
| `assets/cartoons/workbench-day.png` | Daytime shophouse workbench mid-repair | Labs 0-3 |
| `assets/figures/fig-01-four-questions.png` | Four-Question loop around a claim | Ch 1 |
| `assets/figures/fig-02-lumen-pyramid.png` | Twelve lumens a day, tiered by authority | Ch 2 |
| `assets/figures/fig-03-role-permission-matrix.png` | Six roles × fourteen tools, red-button column | Ch 3, 7 |
| `assets/figures/fig-04-system-architecture.png` | Lumen control plane, full architecture | Ch 4 |
| `assets/figures/fig-05-sentence-lifecycle.png` | paste → draft → hash → approved → expired / quarantined | Ch 5 |
| `assets/figures/fig-06-gate-pipeline.png` | Six ordered gate checks with fail path | Ch 6 |
| `assets/figures/fig-07-queue-lifecycle.png` | Ticket, dedup, shutter, breaker, retry, dead-letter | Ch 8 |
| `assets/figures/fig-08-memory-cage-flow.png` | ingest → scan → approve → hash → cite or refuse | Ch 9 |
| `assets/figures/fig-09-ledger-hash-chain.png` | Chain before/after tamper, verify output | Ch 9, 15 |
| `assets/figures/fig-10-eval-loop.png` | Golden questions → verdict → rope | Ch 10 |
| `assets/figures/fig-11-cost-per-outcome.png` | Cost per outcome bars with target line | Ch 11 |
| `assets/figures/fig-12-defence-layers.png` | Twelve defence layers vs hostile input | Ch 12 |
| `assets/figures/fig-13-capacity-plan.png` | Planned vs actual lumens across a week | Ch 13 |
| `assets/figures/fig-14-gate-boundaries.png` | Where the gates sit and what each may cost | Ch 14 |
| `assets/figures/fig-15-micro-team.png` | 2.5-person capacity band vs demand | Ch 14 |
| `assets/figures/fig-16-90-day-roadmap.png` | 0-30 / 31-60 / 61-90 phases with gate rows | Ch 16 |
| `assets/figures/fig-17-evidence-trail.png` | Artefact chain a security audit follows | Ch 15, 16 |

Style constants for both kinds: cream `#FBF6EE`, ink `#1F2937`, terracotta `#C4552B`,
jade `#186A5E`, ochre `#C8912A`, mid-blue `#2D5D8E`, plum `#5B3A6B`. Body sans DejaVu/Inter,
display serif Fraunces. Never place an image that is not in this table; the book linter
(`tools/check-book-markup.py`) rejects it. Reused art from the author's earlier titles is
catalogued in `assets/reused/` with provenance in `assets/README.md` and is deliberately not
used inside these three deliverables.

---

## 10. Tutorial series contract (`tutorials/`)

Files (exact names):
`part-00-introduction.md`, `part-01-scaffold-and-docker.md`, `part-02-schema-and-migrations.md`,
`part-03-owned-sentence-contracts.md`, `part-04-deterministic-gates.md`,
`part-05-agent-bench-and-tool-registry.md`, `part-06-queue-idempotency-breaker-deadletter.md`,
`part-07-caged-memory-hash-ledger.md`, `part-08-evals-cost-observability.md`,
`part-09-security-hardening-prompt-injection.md`, `part-10-api-console-website-bridge.md`,
`part-11-ship-operate-graduate.md`.

Header of every part (exact shape):
```markdown
# Part N — Title

Status: Completed [Part N-1] | Active: [Part N] | Next: [Part N+1]

**Book anchor:** Part N of *The One-Person Company OS* builds §X of Book 1 and Lab N of Book 2.
**Time budget:** ~N minutes. **Prerequisites:** Parts … 
**Previous:** [Part N-1](./part-NN-slug.md) · **Next:** [Part N+1](./part-NN-slug.md)
```
(part-00 says `Completed [Part 00]`, part-11 says `Next: none — you ship`.)

Every step is a `## Step N.M — Verb phrase` with exactly four subsections:
`### The Target`, `### The Concept`, `### The Implementation`, `### The Verification`.
- `The Concept` must be plain English *before* jargon, include an analogy or mini ASCII
  diagram, and cover what/why/when/how as relevant.
- `The Implementation` gives full file content with a heading line in this form:
  `**File:** `app/src/gate/engine.ts`` then a code fence. Never fragment a file across fences.
- `The Verification` gives copy-pasteable commands in a `bash` fence plus **expected output**
  in a fenced block and a `**If it fails:**` bullet list of ≥3 concrete troubleshooting items.
- End each part with `## Deep Dive & Reference` (trade-offs + a reference table of
  API/CLI/config/env used in that part) and `## Where This Lands In The Website` (1 paragraph:
  which sim challenge/portal page demonstrates it).
- Part 00 must include: Product & Learning Outcomes, Target Audience & Prerequisites,
  end-to-end ASCII **and** Mermaid architecture, series roadmap & milestone table,
  complete workspace directory tree, tool/version matrix, and setup verification commands.

Length: 1,800–2,800 words of prose + complete code per part. Steps per part: 4–7.
Code written in tutorials must be byte-identical to the file it creates in `app/` (the
`app/` agent and the tutorial agent must reconcile — I run `tools/check-code-sync.mjs`).

---

## 11. Website contract (`website/`)

Brand: **"Shophouse Light/Dark"** design system.
- Fonts (self-hosted via Google Fonts `<link>` is allowed too): display `Fraunces`,
  UI `Inter`, mono `JetBrains Mono` (CDN allowed, offline-safe fallbacks declared).
- Tokens (CSS variables in `src/styles/globals.css`, Tailwind-mapped):
  `--cream:#FBF6EE`, `--ink:#1F2937`, `--terracotta:#C4552B`, `--jade:#186A5E`,
  `--ochre:#C8912A`, `--midnight:#16212E`, `--plum:#5B3A6B`, plus shadcn-style
  `--background/--foreground/--card/--primary/--secondary/--muted/--accent/--border/--ring`
  for both light and dark. Primary = terracotta; accent = jade; ring = ochre.
  Radius `0.75rem`, subtle paper-grain texture layer, hand-drawn 2px borders on figure cards.
- Routes (HashRouter): `/` Home, `/books`, `/books/:bookId`, `/tutorials`,
  `/tutorials/:partId`, `/workbook`, `/sim`, `/library`, `/upload`, `/about`, `/search`.
- Feature list (all must exist and work offline once built):
  1. **Home** — hero with mini 3D preview, four-question explainer, progress dashboard,
     stat cards from real repo content (chapters, parts, labs, figures count).
  2. **Book Hub** — reader for both books from `public/content/books/**.md` with sidebar
     TOC, in-page search, font-size/width controls, bookmarks, `.docx` download links
     (`public/library/*.docx`), read-progress % per chapter stored in localStorage.
  3. **Tutorial Hub** — 12 parts, status banner rendered as chips, syntax-highlighted code
     with copy button + file-path tab label, "steps completed" checkboxes synced to
     the same progress store, prev/next footer.
  4. **Workbook** — interactive labs: every Lab's checklist items become real checkboxes,
     worksheets become editable inputs saved to IndexedDB, rubric auto-scores,
     printable self-assessment summary.
  5. **Lumen Grid Sim (R3F)** — see §12.
  6. **Library / Uploader** — categories: `book (.docx/.pdf)`, `doc (.md/.txt)`,
     `comic (image set)`, `video (.mp4 or URL)`, `story (.md)`. IndexedDB persistence of
     file blobs + metadata, drag-drop, category+tag+search filters, reader for md
     (react-markdown), viewer for images (comic page-mode with prev/next), `<video>` player,
     `.docx/.pdf` = download + open, JSON manifest **export/import** (GitHub Pages friendly),
     plus seeded starter catalogue from `docs/CONTENT-CATALOG.json`.
  7. **About** — author bio, timeline, contact, and the "Four Questions" method.
  8. Global command-palette search (⌘K) across chapters, parts, labs, glossary, catalogue.

Engineering rules: no `any`, no `@ts-ignore`, strict TS, small focused files, all interactive
state typed, accessible (labels, `aria-*`, focus rings, reduced-motion respected),
`prefers-reduced-motion` fallback for 3D (static isometric + table view), keyboard
navigable, `<Suspense>` + `useProgress` loader for 3D, 60 fps target with
`dpr={[1,1.8]}`, `<AdaptiveDpr>`, instancing for repeated meshes, and no external CDN assets
required at runtime except fonts.

---

## 12. Lumen Grid — 3D simulation game contract (R3F)

**Premise.** You are Kai. The shophouse floor is a 3D grid with six agent stations
(Architect, Builder, Critic, Gatekeeper, Librarian, Scribe), an inbox chute, the Red Button
room, and a glowing "Lumen Board". Work items are glowing cubes that flow station→station.

**Mechanics (must be real, driven by a pure deterministic engine in `src/lib/sim/engine.ts`):**
- Tick-based (`STEP_MS = 500`), start/pause/step, speed 1×/2×/4×.
- Every work item has `sizeLumens`, `sentenceId`, `riskLevel`, `trace[]`.
- Stations have `capacity`, `accuracy`, `rope` level; you assign/upgrade rope and grants from a
  side panel (shadcn `Sheet`), with a per-day budget of 12 lumens of human review.
- Event deck, seeded RNG (mulberry32, explicit seed for reproducibility):
  `prompt_injection`, `model_drift`, `provider_outage`, `flash_sale_burst`, `hallucinated_citation`,
  `undocumented_sentence`, `budget_spike`, `operator_fatigue`.
- Deterministic gate at the Gatekeeper station: items lacking spec/owner/tests/rollback fail,
  turn red, go to `blocked`, and consume review time. Items whose spec forbids `send/delete/pay`
  auto-quarantine; if you let a red-button item through → Sev-1.
- Live telemetry HUD: throughput, cycle time, cost $, blocked count, DLQ depth, breaker state,
  audit evidence %, review-capacity used, integrity score.
- **Scoring:** `score = outcomes_delivered*10 − red_button_breaches*100 − uncited_answers*15
  − dead_letters_abandoned*8 − capacity_overflow*5`, with a letter grade and one-line diagnosis.
- **8 guided challenges**, `ch-1`…`ch-8`, defined in `website/src/lib/sim/data.ts` and mirrored by
  `website/src/lib/crossmap.ts` (`CHALLENGE_LINKS`) and `website/src/lib/tutorials.ts`
  (`challenges` per part) — nothing may name a challenge id that the engine does not ship:
  ch-1 Read the four numbers (P5, part-00/01/02) · ch-2 Gate the sentence (P1, part-03) ·
  ch-3 Pass the gate (P2, part-04) · ch-4 Deny the red button (P1, part-05) ·
  ch-5 Survive the flash sale (P3, part-06) · ch-6 Catch the fake citation (P4, part-07/09) ·
  ch-7 Score the release through drift (P2, part-08) · ch-8 Run it for a week, then hand it over
  (P6, part-10/11). Each has objectives, hints, pass/fail feedback, a seed and a par, and completion
  state is pushed into the same progress store. "Free play" mode exists too.
- Camera: `OrthographicCamera` isometric (`@react-three/drei` `OrbitControls`, pan/zoom clamps);
  click a station or item to open its inspector; hover highlights with emissive change;
  HTML labels via `drei` `Html` with occlusion off; graceful reduced-motion fallback table.
- No external 3D assets: geometry + materials only (offline-safe), 60 fps on laptop iGPU.

---

## 13. Canonical numbers, fixtures and contracts (do not deviate)

### 13.1 Numbers used in prose, tables, charts and seeds
- Human review capacity: **12 lumens/day** (8 committed + 4 reserved for incidents). 1 lumen ≈
  **10 minutes** of one human's focused review.
- Model prices (sample, illustrative, USD per 1M tokens) — quote these exactly:
  `lumen-frontier` in 2.50 / out 10.00 · `lumen-fast` in 0.30 / out 1.20 ·
  `lumen-local` (Ollama `qwen3:8b`) in 0.00 / out 0.00, est. 0.02 electricity per 1M.
- Cost target per outcome: **≤ USD 3.20** and **≤ 25 minutes** human time per shipped,
  gate-passed feature. Ceiling default **USD 40/day** (`LUMEN_MAX_SPEND_USD_PER_DAY=40`).
- FlashMart incident (`inc-0001`, Sev-1): 200,000 queued notifications, provider throttled at
  **4,000 requests/minute**, retry duplicates charged one customer **3 times**, screenshot
  shared **4,000 times** in 18 hours, containment **3 h 10 min**, root cause: retry without an
  idempotency key + no dead-letter review.
- Queue vitals ("the four numbers"): depth, oldest-ticket age, dead-letter count, breaker state.
  Thresholds: depth > **5,000** → shutter engages; oldest > **90 s** → console alert;
  DLQ > **25** → human review same day; breaker trips after **3** consecutive failures,
  cools **30 s**, half-open probe **1** ticket.
- Retry policy: `max_attempts = 5`, delay = `min(30s, 500ms × 2^attempt)` + jitter ≤ 250 ms.
  Idempotency results retained **24 h**.
- Golden-question suite `gq-2026-01`: **30** cases — 12 adversarial/injection, 8 citation,
  6 drift, 4 cost. Pass bar **27/30 (90 %)**; any failed adversarial case ⇒ rope downgrade.
- Ledger: genesis `prev_hash` = 64 zeros; `lumen ledger verify` recomputes the chain and is
  part of every `check` run and of `GET /api/v1/audit/bundle`.
- Friday rehearsal: **6** scripted failure drills in **45 minutes** (see Book 1 ch. 13).
- 30/60/90 gates: Day 30 — one real merge blocked by the gate with evidence, and 10 lumens/day
  reviewed. Day 60 — injection suite passes ≥90 %, DLQ reviewed weekly, cost per outcome known
  within ±10 %. Day 90 — a named second reviewer, one person taught, audit bundle accepted.
- Attacker model (four actors): (A1) adversarial email/document author, (A2) poisoned
  open-source dependency, (A3) deadline pressure from inside (Damian Koh's "zero-human" pitch),
  (A4) silent model drift after an unannounced provider change.

### 13.2 Canonical role ids
`rol-1` Architect (human) · `rol-2` Builder · `rol-3` Critic · `rol-4` Gatekeeper ·
`rol-5` Librarian · `rol-6` Scribe. Rope levels: `rope:file` · `rope:feature` · `rope:service`.

### 13.3 Canonical sentences (identical in fixtures, seeds, books and the sim)
| id | slug | owner | status | note |
|---|---|---|---|---|
| `sent-0001` | `cake-shop-regulars-10-percent` | Adrian Lim | `expired` | the discount nobody could prove |
| `sent-0002` | `badge-feature-scope` | Kai Chen | `approved` | "badge feature and nothing else" |
| `sent-0003` | `refund-policy` | Mei Tan | `approved` | refunds need a settlement id + human |
| `sent-0004` | `temple-open-today` | (none) | `quarantined` | pasted at Lantern Trails, injection-shaped |
| `sent-0005` | `notify-idempotency-rule` | Maya Tan | `approved` | never cook the same order twice |
| `sent-0006` | `citation-required` | Kai Chen | `approved` | no answer without a hash-backed cite |
| `sent-0007` | `red-button-human-only` | Vera Lin | `approved` | send / delete / pay stay human |

### 13.4 Shared infrastructure file contracts (exact exported names)
```ts
// app/src/config.ts   -> export interface Config; export function loadConfig(env: NodeJS.ProcessEnv): Config; export const config: Config
// app/src/errors.ts   -> export const ErrorCodes; export type ErrorCode; export class AppError extends Error { code; status; details }; helpers: unownedSentence(), gateFailed(), toolNotGranted(), idempotencyConflict(), spendCeilingReached(), memoryUncited()
// app/src/logging.ts  -> export const log; export function childLogger(component: string)
// app/src/db/index.ts -> export type Db; export function createDb(url: string): Db; export async function withTx<T>(db: Db, fp: string, fn: (tx: Db) => Promise<T>): Promise<T>
// app/src/db/schema.ts-> tables: role, toolRegistry, toolGrant, sentence, sentenceRevision, workItem, run, runEvent, artifact, ledgerEntry, memoryDoc, memoryChunk, gate, gateRun, evalSuite, evalCase, evalResult, costEntry, queueTicket, approvalRequest, incident
// app/src/ledger/chain.ts -> canonicalJson(v): string; entryHash(prevHash: string, payload: unknown): string; genesis: string (64 zeros)
// app/src/sentence/contract.ts -> OwnedSentenceContract (zod schema + type), parseContract, serializeContract, hashContract, approveContract, expireContract, classifyInput(text, contract): { kind: 'data'|'instruction', confidence: number, matched: string[] }
// app/src/gate/engine.ts -> GateSpec (zod), loadGate(path): GateSpec, runGate(spec: GateSpec, ctx: GateContext): Promise<GateRun>, checks: SPEC_EXISTS, OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON
// app/src/tools/registry.ts -> listTools(), getTool(key), grantTool(input), revokeGrant(id), isGranted(roleId, toolKey, at): boolean, assertGranted(roleId, toolKey): void (throws TOOL_NOT_GRANTED)
// app/src/queue/*.ts -> claimNextTicket(db, workerId), withIdempotency(db, key, fn), Breaker (closed|open|half_open), shouldShutter(metrics), moveToDeadLetter(db, ticketId, reason), queueMetrics(db)
// app/src/memory/*.ts -> ingestDocument(db, input), chunkText(text, opts), searchChunks(db, { query, k, approvedOnly }), requireCitation(answer, chunks), verifyDocHash(db, docId)
// app/src/evals/runner.ts -> loadSuite(path), runSuite(deps, suite), scoreSuite(results), detectDrift(baseline, current)
// app/src/cost/meter.ts -> recordUsage(db, entry), dailyTotal(db, day), costPerOutcome(db, windowDays), assertCeiling(total, ceiling)
// app/src/security/scan.ts -> scanForInjection(text): Finding[]; rules: INJ-01 hidden-instructions … INJ-09 tool-shape-abuse (see docs/SECURITY.md)
// app/src/routes/*.ts -> Fastify plugins mounted with the endpoint list in §13.5
```

### 13.5 Canonical HTTP surface (`/api/v1`, JSON; all list endpoints support `?limit=`, `?cursor=`)
```text
POST   /api/v1/sentences                      create draft contract
GET    /api/v1/sentences                      list, filter status/owner
GET    /api/v1/sentences/:id
POST   /api/v1/sentences/:id/approve          body { approvedBy, expiresInDays }
POST   /api/v1/sentences/:id/expire
POST   /api/v1/ingress/classify               body { text, source } -> data|instruction + matched rules
POST   /api/v1/work-items                     body { title, sentenceId, roleId, sizeLumens }
GET    /api/v1/work-items                     list, filter status
POST   /api/v1/work-items/:id/claim
PATCH  /api/v1/work-items/:id                 status transitions only
POST   /api/v1/runs                           start run { workItemId, roleId }
GET    /api/v1/runs/:id
POST   /api/v1/runs/:id/events                append run_event
POST   /api/v1/gates/:gateKey/run             body { workItemId } -> GateRun
GET    /api/v1/gates/:gateKey/history
POST   /api/v1/ledger                         append-only; refuses updates
GET    /api/v1/ledger                         list with filters
GET    /api/v1/ledger/verify                  walk the chain
POST   /api/v1/memory/documents               ingest (hash + chunk)
GET    /api/v1/memory/search                  ?q=&k=&approvedOnly=
POST   /api/v1/evals/:suiteKey/run
GET    /api/v1/evals/:suiteKey/results
GET    /api/v1/cost/daily                     ?from=&to=
GET    /api/v1/cost/outcomes                  ?windowDays=
POST   /api/v1/queue/tickets
GET    /api/v1/queue/metrics
POST   /api/v1/queue/tickets/:id/replay
POST   /api/v1/approvals                      request red-button / rope change
POST   /api/v1/approvals/:id/decide           body { decision, decidedBy }
GET    /api/v1/audit/bundle                   evidence export (Vera's artefact)
GET    /api/v1/health                         { status:'ok', version, db:'up', queueDepth }
GET    /api/v1/version
```

### 13.6 Canonical CLI surface (`lumen`, commander)
`lumen db migrate | db seed | sentence add|approve|list|classify | gate run <spec> [--work-item] |
queue add|drain|metrics|replay | ledger append|verify|export | memory ingest|search |
eval run --suite | cost report | security scan <path> | serve | version`
Every command supports `--json`, `--log-level`, `--database-url` and exits 0 on success / 1 on
policy block / 2 on runtime error.

---

## 14. Website architecture contracts

### 14.1 Pinned dependencies (`website/package.json` — exactly these, plus dev deps)
```json
{
  "dependencies": {
    "react": "^19.0.0", "react-dom": "^19.0.0", "react-router-dom": "^7.1.1",
    "three": "^0.171.0", "@react-three/fiber": "^9.0.0", "@react-three/drei": "^10.0.0",
    "class-variance-authority": "^0.7.1", "clsx": "^2.1.1", "tailwind-merge": "^2.6.0",
    "lucide-react": "^0.469.0", "react-markdown": "^9.0.1", "remark-gfm": "^4.0.0",
    "rehype-highlight": "^7.0.2", "idb-keyval": "^6.2.1", "tailwindcss-animate": "^1.0.7",
    "@radix-ui/react-dialog": "^1.1.4", "@radix-ui/react-label": "^2.1.1",
    "@radix-ui/react-progress": "^1.1.1", "@radix-ui/react-slider": "^1.2.2",
    "@radix-ui/react-switch": "^1.1.2", "@radix-ui/react-tabs": "^1.1.2",
    "@radix-ui/react-tooltip": "^1.1.6", "@radix-ui/react-select": "^2.1.4",
    "@radix-ui/react-scroll-area": "^1.2.2", "@radix-ui/react-separator": "^1.1.1",
    "highlight.js": "^11.11.0"
  },
  "devDependencies": {
    "vite": "^6.0.7", "@vitejs/plugin-react": "^4.3.4", "typescript": "~5.7.2",
    "tailwindcss": "^3.4.17", "postcss": "^8.4.49", "autoprefixer": "^10.4.20",
    "@types/react": "^19.0.2", "@types/react-dom": "^19.0.2", "@types/three": "^0.171.0"
  }
}
```
Scripts: `dev`, `build` (`tsc -b && vite build`), `preview`, `content` (`node scripts/sync-content.mjs`),
`typecheck`. Path alias `@/* -> src/*`. `base` must be relative (`'./'`) for GitHub Pages.

### 13.7 File ownership (multi-agent coordination)
- **Agent W1 (portal shell + hubs)** owns everything in `website/` except `src/features/sim/**`
  and `src/lib/sim/**`.
- **Agent W2 (Lumen Grid sim)** owns only `website/src/features/sim/**` and
  `website/src/lib/sim/**`. It must import shared UI only from `@/components/ui/*` and data
  contracts from `@/lib/sim/contracts.ts` (W1 creates that file with the exact types below).
- Both agents must not edit `docs/ECOSYSTEM-SPEC.md`, `app/**`, `books/**`, `tutorials/**`.

### 14.2 Sim module public API (implemented by W2 in `src/lib/sim/`)
```ts
export type RoleKey = 'architect'|'builder'|'critic'|'gatekeeper'|'librarian'|'scribe';
export type RopeLevel = 'rope:file'|'rope:feature'|'rope:service';
export type SimEventKind = 'prompt_injection'|'model_drift'|'provider_outage'|'flash_sale_burst'|
  'hallucinated_citation'|'undocumented_sentence'|'budget_spike'|'operator_fatigue';
export interface WorkItem { id: string; title: string; sizeLumens: number; sentenceId: string;
  risk: 'low'|'medium'|'high'|'red_button'; stage: 'inbox'|'build'|'critique'|'gate'|'done'|'blocked'|'dead_letter';
  cited: boolean; testsPresent: boolean; specPresent: boolean; rollbackPresent: boolean;
  costUsd: number; ageTicks: number; trace: string[] }
export interface Station { role: RoleKey; label: string; capacity: number; accuracy: number;
  rope: RopeLevel; grantedTools: string[]; busyWith: string|null; processed: number; failures: number }
export interface Telemetry { tick: number; delivered: number; blocked: number; deadLetters: number;
  cycleTimeTicks: number; costUsd: number; breaker: 'closed'|'open'|'half_open';
  shutter: boolean; queueDepth: number; oldestAgeTicks: number; reviewUsed: number; reviewCap: number;
  evidencePct: number; integrity: number; activeEvent: SimEventKind|null }
export interface SimState { seed: number; tick: number; running: boolean; stations: Station[];
  items: WorkItem[]; telemetry: Telemetry; log: SimLogLine[]; pendingApproval: ApprovalRequest|null;
  breaches: number; uncitedAnswers: number; capacityOverflow: number }
export type SimAction = { type:'SET_ROPE'; role: RoleKey; rope: RopeLevel }
  | { type:'GRANT_TOOL'; role: RoleKey; toolKey: string } | { type:'REVOKE_TOOL'; role: RoleKey; toolKey: string }
  | { type:'DECIDE_APPROVAL'; decision:'approve'|'reject' } | { type:'REVIEW'; itemId: string }
  | { type:'REPLAY_DEAD_LETTER'; itemId: string } | { type:'SET_EVENT_DECK'; kinds: SimEventKind[] }
  | { type:'RESET'; seed: number };
export function mulberry32(seed: number): () => number;
export function createInitialState(seed: number): SimState;
export function stepSim(state: SimState): SimState;          // pure, one tick
export function applyAction(state: SimState, a: SimAction): SimState;
export function computeScore(s: SimState): { score: number; grade: 'A'|'B'|'C'|'D'|'F'; diagnosis: string };
export const CHALLENGES: SimChallenge[];                     // 8 entries, ids 'ch-1'…'ch-8' (see §12 table)
export interface Challenge { id: string; title: string; practice: string; brief: string;
  seed: number; objectives: string[]; hints: string[]; success: string; failure: string;
  par: { ticks: number; score: number } }
export const TOOL_KEYS: string[];                            // includes the three red-button keys
```
Rendered UI (W2): `src/features/sim/SimPage.tsx` (default export), `Grid3D.tsx`, `Station.tsx`,
`WorkCube.tsx`, `Hud.tsx`, `ChallengePanel.tsx`, `Inspector.tsx`, `telemetry.ts`, `reduced-motion`
table fallback. W1 mounts it at route `/sim` via `React.lazy(() => import('@/features/sim/SimPage'))`.

### 14.3 Shared portal types (created by W1 in `src/lib/`)
```ts
// src/lib/content.ts  -> CONTENT_BASE (from import.meta.env.BASE_URL), loadManifest(), getBook(id),
//                         getChapter(bookId, file), getTutorial(partId), listTutorials(), getGlossary()
// src/lib/progress.ts -> useProgress() store: { toggleStep, isStepDone, setReadPct, getReadPct,
//                         toggleChecklist, labState, simChallenges, exportProgress, importProgress }
// src/lib/library.ts  -> LibraryItem { id; title; category:'book'|'doc'|'comic'|'video'|'story';
//                         tags: string[]; createdAt; sizeBytes; mime; storage:'idb'|'url'|'text';
//                         data?: Blob|string; pages?: string[]; source:'bundled'|'uploaded'; cover?: string }
//                         addItem, updateItem, removeItem, listItems, exportManifest, importManifest, seedBundledCatalog()
// src/lib/search.ts   -> buildIndex(), searchAll(query): Hit[]   (no external search library)
```
`scripts/sync-content.mjs` (W1) copies, on `predev`/`prebuild`: `tutorials/part-*.md` →
`website/public/content/tutorials/`; `books/src/**/*.md` → `website/public/content/books/`;
`docs/*.md` → `website/public/content/docs/`; `docs/CONTENT-CATALOG.json` →
`website/public/content/CONTENT-CATALOG.json`; `books/*.docx` → `website/public/library/`;
`assets/**` → `website/public/assets/`; and writes `website/public/content/manifest.json`
with `{ generatedAt, books:[{id,title,chapters:[{file,title,minutes}]}], tutorials:[…], docs:[…] }`.
The portal only ever fetches from `content/…` (so it works on GitHub Pages without a server).
