# The One-Person Company OS

**The ecosystem kit for running a company of one with AI staff you can actually audit.**

| | |
|---|---|
| Series | **The One-Person Company OS** |
| Edition | `Draft Edition` |
| Author | **Sean Wong** — Enterprise Architect · AI-Native Full-Stack Developer · ACTA-Certified Technical Trainer · Singapore |
| Repository | `opc-os` |
| Reference implementation | **Lumen** — "the conductor console for a one-person company" (`app/`) |
| 3D trainer | **Lumen Grid — the One-Person Company Simulator** (`website/src/features/sim/`) |
| Website | **Lumen Learning Portal** (`website/`) |
| Licensing | code under MIT, prose and art under CC BY-NC-SA 4.0 — both texts are in [`LICENSE`](./LICENSE) |

Book 1 is *The One-Person Company OS — Architect, Automate and Operate an AI-Native Team of One*
(*One person. Six roles. Zero unowned sentences.*). Book 2 is
*The One-Person Company OS Companion Workbook — Labs, Worksheets, Debugging Drills and Answer Keys*
(*Do the labs. Break the system on purpose. Keep the receipts.*).

---

## 1. What this is

A single argument, delivered four ways: **an AI-native company of one fails in predictable places, and
every one of those places has an engineering answer that one human can afford.** The answers are the Six
Practices, and the practices are made executable rather than aspirational: a contract in a database row, a
gate in a YAML file, a promise in a queue table, a memory in a hash chain, and a handover in a runbook.

### The four deliverables

| # | Deliverable | Where | What it is for |
|---|---|---|---|
| 1 | **The two books** | `books/` (markdown in `books/src/`, built to `.docx`) | the reasoning, the vocabulary, one vignette per chapter, then the practice |
| 2 | **The twelve-part build tutorial** | `tutorials/part-00…part-11` | you build the reference implementation yourself, one module per part, with copy-pasteable verification |
| 3 | **The reference implementation** | `app/` (TypeScript, Fastify, Postgres, a `lumen` CLI) | the working system: 21 tables, six gate checks, nine injection rules, the queue, the cage, the ledger |
| 4 | **The learning portal + simulator** | `website/` (React 19, Vite, React Three Fiber) | reading, progress tracking, the library, and the deterministic 3D trainer at `/sim` |

Plus the reference documents this README points to:
[`docs/ECOSYSTEM-SPEC.md`](./docs/ECOSYSTEM-SPEC.md) (the authority for every name and number),
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md),
[`docs/SECURITY.md`](./docs/SECURITY.md),
[`docs/RUNBOOK.md`](./docs/RUNBOOK.md),
[`docs/DATA.md`](./docs/DATA.md),
[`docs/GLOSSARY.md`](./docs/GLOSSARY.md),
[`docs/DECISIONS.md`](./docs/DECISIONS.md) and the machine-readable
[`docs/CONTENT-CATALOG.json`](./docs/CONTENT-CATALOG.json).

### The Six Practices

| # | Practice | One-line definition | Failure mode it prevents | Lumen module |
|---|---|---|---|---|
| 1 | **Own the Sentence** | every instruction that changes behaviour has a named human owner, a scope, an approval and an expiry | folklore shipped as policy; prompt injection | `sentence` |
| 2 | **Conduct the Vibe** | intent becomes a written spec, then deterministic gates, not feelings, decide what merges | confident wrong work at speed | `gate` |
| 3 | **Remember the Queue** | every promise to a customer is a durable, idempotent, retryable ticket with a dead-letter path | lost work, double charges | `queue` |
| 4 | **Cage the Memory** | agents retrieve hashed, cited, approved context only; uncited answers are refused | memory poisoning, invented citations | `memory` |
| 5 | **Release the Boy** | review capacity, cost and rest are budgeted like compute; play and recovery are part of the design | burnout, single point of failure = you | `capacity` |
| 6 | **Teach One Person** | knowledge is an asset only once it transfers: runbook, rehearsal, handover | bus factor of one | `handover` |

The three human-only actions the whole kit defends — **`send`, `delete`, `pay`**
(`tool:email:send`, `tool:db:delete`, `tool:stripe:charge`) — are ungrantable to any agent at any
autonomy level, in every role, forever. The unit of work is the **lumen**: what one human can review in
about ten minutes and know whether it is true, budgeted at **12 lumens per day**, four of them held back
for incidents.

---

## 2. Quick start, by reader

Pick the row that describes you. Everything below is safe to run on a laptop; only the engineer's path
needs Docker, and even that step is optional because the tests and the CLI's file/memory engines run with
no database at all.

### 2.1 "I want to read the book" (no installs)

```bash
# Option A — read the markdown in this repository, in order:
open books/src/main-book/00-front-matter.md          # then 01 … 17
open books/src/workbook/01-phase-foundation.md       # the labs, then 02 … 06

# Option B — run the portal locally and read it there (needs Node 22):
cd website && npm install --no-audit --no-fund && npm run dev
#   then open http://localhost:3000/#/books
```

In the portal: `/books` (reader with table of contents, in-page search, bookmarks, per-chapter progress),
`/workbook` (lab checklists and worksheets that save to your browser), `/tutorials` (the build series),
`/sim` (the trainer), `/library` and `/upload` (your own shelf), `/about`, and ⌘K search across
everything.

### 2.2 "I want to run the software"

```bash
cd app
cp .env.example .env                 # canonical dev defaults are already inside
docker compose up -d                 # PostgreSQL 16 on host port 5433
npm install --no-audit --no-fund
npm run db:migrate                   # app/drizzle/0001 … 0006, in filename order
npm run db:seed                      # canonical sample data, idempotent
npm test                             # vitest; none of the suites need the network
npm run dev                          # API on http://127.0.0.1:3001/api/v1/health
```

Then the CLI, which is the same code the tutorials type:

```bash
npx tsx src/cli.ts version
npx tsx src/cli.ts queue metrics
npx tsx src/cli.ts ledger verify
npx tsx src/cli.ts eval run --suite ../data/fixtures/golden-questions.json
```

Expected on a healthy day (`queue metrics`):

```text
depth=1  oldest_age=1.2s  dlq=0  breaker=closed
shed=0  observed_at=2026-12-24T20:06:10.120Z
status: boring (good)
shutter: not engaged — Queue is healthy (1 of 5000). Admitting.
```

Requirements: Node 22 (`>=22.0.0 <23`), npm 10, Docker Engine 27+ with Compose v2 for the database,
Git 2.45+. The stack is pinned in `app/package.json` (Fastify 5, Zod, Drizzle ORM, `postgres`, Pino,
commander, vitest, tsx, TypeScript 5.7). No Redis, no Kafka: the queue is a Postgres table.

### 2.3 "I want to audit it"

Three commands, no database required, because the ledger and the fixtures verify themselves:

```bash
cd app
npx tsx src/cli.ts ledger verify          # chain walk from 64-zero genesis; exit 1 on any break
npx tsx src/cli.ts ledger export bundle.json   # the evidence bundle (coverage, security, attestation)
npx vitest run tests/security.test.ts     # the nine injection rules and the attack fixtures
```

Then read [`docs/SECURITY.md`](./docs/SECURITY.md) — the four-actor threat model, the nine rules
(`INJ-01`…`INJ-09`), the attack-surface table naming the file that enforces each control, and the
defence checklist. What an auditor gets as artefacts: the `ledger_entry` hash chain, the gate runs with
their `spec_hash` and evidence pointers, the quarantine envelopes with scanner version and matched rules,
and an `audit-bundle` file whose `chain.ok` you can re-derive yourself.

Verified on the tree today (`cd app && npx vitest run`): **13 files, 245 tests, 0 failures**, and
`npx tsc --noEmit -p tsconfig.json` is silent. That is the state as of 2026-12-25, not a standing
promise: the draft carried ten stale assertions for a while (documented, with why each was decided the
way it was, in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml)), and the CI step is blocking so
it cannot quietly regress. The other gaps are listed honestly in §5.

---

## 3. Repository layout

```text
opc-os/
├── README.md                     you are here
├── LICENSE                       MIT (code) + CC BY-NC-SA 4.0 (prose and art), both in full
├── CONTRIBUTING.md               how to add a chapter, a part or a lab; the four-sync rule
├── .gitignore
├── books/
│   ├── main-book.docx            Book 1, built from the markdown below
│   ├── companion-workbook.docx   Book 2, built from the markdown below
│   ├── README.md                 rebuild notes, print notes
│   └── src/
│       ├── main-book/            00-front-matter.md … 17-appendices.md
│       └── workbook/             00-front-matter.md … 06-answer-keys.md
├── tutorials/
│   ├── README.md                 index, status banners, how the parts chain
│   └── part-00-introduction.md … part-11-ship-operate-graduate.md
├── app/                          Lumen: the reference implementation
│   ├── package.json tsconfig*.json vitest.config.ts drizzle.config.ts
│   ├── .env.example Dockerfile docker-compose.yml
│   ├── drizzle/                  0001_init.sql … 0006_idempotency_records.sql
│   ├── db/seed.sql               canonical sample data (idempotent)
│   ├── src/                      config · errors · logging · db · http · domain
│   │                             sentence gate queue memory ledger evals
│   │                             security providers cost routes commands agents tools
│   └── tests/                    vitest suites + tests/fixtures/injection-cases.json
├── data/
│   ├── fixtures/                 roles · sentences · tool-registry · work-items · golden-questions
│   └── samples/                  hawker-orders.csv · refund-policy-v3.md
├── assets/
│   ├── figures/                  fig-01 … fig-17 (technical diagrams, drawn by tools/make-figures.py)
│   ├── cartoons/                 20 flat-vector illustrations, no text inside them
│   ├── favicon.svg
│   └── README.md                 the artwork registry and provenance
├── gates/                        ship.yaml · payout.yaml · memory-write.yaml
├── website/                      Lumen Learning Portal (React 19 + Vite + Tailwind + R3F)
│   ├── public/content/           markdown copied here by scripts/sync-content.mjs
│   ├── public/library/           the two .docx files, served for download
│   ├── scripts/sync-content.mjs
│   └── src/                      components · features/{portal,sim} · lib · styles
├── docs/                         ECOSYSTEM-SPEC · ARCHITECTURE · SECURITY · RUNBOOK · DATA
│                                 GLOSSARY · DECISIONS · CONTENT-CATALOG.json
├── tools/                        build-books.mjs · catalog.mjs · check-seed.mjs · make-figures.py · zip-repo.mjs
└── .github/workflows/            ci.yml · pages.yml
```

Paths are the ones [`docs/ECOSYSTEM-SPEC.md`](./docs/ECOSYSTEM-SPEC.md) §6 fixes. Two build outputs are
not yet in this tree and are listed as *pending* in the catalogue rather than hidden
(see §5 below).

---

## 4. Rebuilding the artefacts

| Artefact | Command | Notes |
|---|---|---|
| The two `.docx` books | `node tools/build-books.mjs` (or `main` / `workbook` / `--check`) | markdown → styled Word via docx-js: cover, copyright, TOC field, running header, page-numbered footer, styled callouts/panels/listings/tables, auto figure-listing-table numbering, index and colophon. One-time setup: `cd tools && npm install` (the builder keeps its dependencies in `tools/`, not in the site or the app) |
| The book markdown lint | `python3 tools/check-book-markup.py books/src/main-book books/src/workbook` | verified runnable; exits 1 on errors, prints warnings |
| The 17 technical figures | `python3 tools/make-figures.py` | deterministic matplotlib output into `assets/figures/`; pass another path as `argv[1]` to write elsewhere |
| Everything at once | `cd tools && npm run check` | runs seed integrity, hash derivation, fixture/seed agreement, tutorial↔code parity and catalogue freshness in one line |
| The content catalogue | `node tools/catalog.mjs` | regenerates `docs/CONTENT-CATALOG.json` from the tree: 163 entries across manuscripts, chapters, labs, tutorials, docs, fixtures and both artwork sets. `--check` is in CI, so a committed file cannot silently age |
| Portal content sync | `cd website && npm run content` | copies books/tutorials/docs/assets into `website/public/content`, writes `manifest.json` |
| Portal dev | `cd website && npm run dev` | http://localhost:3000 (3000 belongs to the portal; the API is 3001; Postgres is 5433) |
| Portal build | `cd website && npm run build` | static `website/dist` for GitHub Pages |
| App typecheck | `cd app && npx tsc --noEmit -p tsconfig.json` | clean on the current tree |
| App tests | `cd app && npx vitest run` | 13 files, 245 tests, green as of 2026-12-25 — see §2.3 |
| App image | `cd app && docker build -t lumen .` | two-stage build: `node:22-alpine`, compiles `src/`, then runs `node dist/server.js` as `USER node` with a `GET /api/v1/health` container healthcheck. Build it yourself and, if you publish the port, pass `-e LUMEN_HOST=0.0.0.0` — `server.ts` binds `127.0.0.1` unless that variable is set, and `app/Dockerfile` does not set it |

### 4.1 The linter, actually run

```bash
python3 tools/check-book-markup.py books/src/main-book
```

```text
18 files · 0 errors · 16 warnings
```

The warnings are heading-shape and over-band word counts in front matter and the appendices; the exit code
is 0, which is what CI checks. (Captured on 2026-12-25 — the totals move while the manuscripts are still
being written, so assert the exit code rather than the counts.)

---

## 5. Turning this folder into a GitHub repository

The archive is a working tree, not a git repository — so the first thing to do is make it one. From
this folder:

```bash
git init -b main
git add .
git commit -m "The One-Person Company OS: two books, twelve tutorials, Lumen, portal"
gh repo create opc-os --public --source=. --push     # or add a remote by hand:
# git remote add origin https://github.com/<you>/opc-os.git && git push -u origin main
```

Then switch Pages on once, and never again: **Settings → Pages → Source: GitHub Actions**. The
workflows do the rest — [`.github/workflows/pages.yml`](./.github/workflows/pages.yml) builds
`website/` and deploys `website/dist` on every push to `main`, and
[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs the app suite, the integrity checks,
the book linter and the portal build on every pull request.

Three things to know before you publish:

1. **The portal is static.** It uses `HashRouter` and `base: './'`, so it works from
   `https://<you>.github.io/opc-os/` with no redirect rules, no server, and no environment
   variables at runtime.
2. **Nothing is committed that a script can rebuild.** `website/public/content/`,
   `website/public/assets/` and the `.docx` copies under `website/public/library/` are generated by
   `npm run content` (part of `predev`/`prebuild`) and are gitignored. The archive you unzipped does
   contain them, so the portal is browsable offline before you install anything.
3. **`tools/`, `app/` and `website/` keep their dependencies separate and uncommitted.** One-time:
   `cd tools && npm install`, `cd app && npm install`, `cd website && npm install`.

---

## 6. Status of this draft

The tree is being finished while it is being read, so this section points at a machine-readable list
instead of a hand-typed one that goes stale within a day. Every entry that is not on disk yet is marked
in [`docs/CONTENT-CATALOG.json`](./docs/CONTENT-CATALOG.json), and you can print the current gaps in one
line:

```bash
python3 -c "import json;d=json.load(open('docs/CONTENT-CATALOG.json'));print(d['generated_at']);print(d['counts']['pending_paths']);print(d['counts']['entries_pending_or_missing'],'of',d['counts']['total'],'entries pending')"
```

The categories that are normally pending, and what each one means:

| Item | State |
|---|---|
| `books/main-book.docx`, `books/companion-workbook.docx` | built by `node tools/build-books.mjs` from `books/src/**` (Draft Edition cover data, contents field, running head, page-numbered footer, styled callouts, panels, listings, auto figure/listing/table numbering, figure index, colophon). Rebuild both after editing any chapter, then re-run `node tools/catalog.mjs` |
| `tutorials/part-00 … part-11` | all twelve present, each with its four-subsection steps, real transcripts and a `Commands actually run here` footer; `node tools/check-code-sync.mjs` proves every listing still equals the file it prints |
| `tools/catalog.mjs`, `zip-repo.mjs`, `check-code-sync.mjs`, `check-seed.mjs`, `check-fixture-hashes.mjs`, `sync-seed-sentences.mjs`, `generate-cartoons.py`, `collect-reused-art.py`, `rehash-fixtures.mjs` | present and run in CI (`integrity` job). `node tools/catalog.mjs --check` fails a pull request whose `docs/CONTENT-CATALOG.json` no longer matches the tree; `node tools/check-code-sync.mjs` fails it when a tutorial listing stops matching the file it prints |
| `lumen sentence · gate · tool · agents · security · serve` | registered in `app/src/commands/index.ts` (spec §13.6). Verified in a clean checkout: `npx tsx src/cli.ts sentence list`, `… security scan app/src/sentence --text-file -`, `… gate run ../gates/ship.yaml --work-item wi-0002 --json` (exit 1 with six reasons), `… agents bench`, `… tool list` |
| HTTP surface | `GET /api/v1/health` (honestly `degraded` + `db:"down"` with no Postgres), `/version`, and the read console in `app/src/routes/console.ts`: `/sentences`, `/ledger`, `/ledger/verify`, `/queue/metrics`, `/evals/:suite/results`, `/cost/daily`, `/approvals`, `/incidents`, `/audit/bundle`. Verified live on `:3299`. Everything else is the `LumenServices` port with the seeded in-memory implementation; an unmounted path answers the §4.1 `NOT_FOUND` triple |
| `app/` test suite | green as of 2026-12-27: 13 files, 245 tests, `npx tsc --noEmit` clean. Earlier in the draft it carried ten stale assertions, which is why `.github/workflows/ci.yml` documents the quarantine recipe and `docs/SECURITY.md` §6 records the one scanner gap that is genuinely open (`ATK-08` still decides `pass`) |
| `data/` | sample data generated for this kit; no real company, credential or customer anywhere |

## 7. Cross-map: chapter → practice → tutorial → lab → challenge

Spec §7's contract, reproduced so the two halves of a reader's journey are visible in one place.
"Challenge" is the Lumen Grid guided scenario at portal route `/sim`.

| Book 1 chapter (`books/src/main-book/`) | Practice | Tutorial part (`tutorials/`) | Workbook lab (`books/src/workbook/`) | Sim challenge |
|---|---|---|---|---|
| `00-front-matter.md` | — | — | — | — |
| `01-why-one-person-companies-break.md` | — | part-00 | Lab 0 baseline | Tutorial |
| `02-the-lumen-unit-and-review-capacity.md` | Release the Boy | part-01 | Lab 1 | Warm-up |
| `03-the-ai-native-org-chart-six-roles.md` | — | part-01 | Lab 2 | Roster build |
| `04-system-architecture-of-lumen.md` | — | part-00 / part-02 | Lab 3 | Overview |
| `05-own-the-sentence-owned-sentence-contracts.md` | P1 Own the Sentence | part-03 | Lab 4 | Gate the sentence |
| `06-conduct-the-vibe-deterministic-gates.md` | P2 Conduct the Vibe | part-04 | Lab 5 | Pass the gate |
| `07-least-privilege-tool-registry-and-red-buttons.md` | P1/P2 | part-05 | Lab 6 | Deny the red button |
| `08-remember-the-queue-idempotency-under-pressure.md` | P3 Remember the Queue | part-06 | Lab 7 | Survive the flash sale |
| `09-cage-the-memory-hashes-citations-ledger.md` | P4 Cage the Memory | part-07 | Lab 8 | Catch the fake citation |
| `10-evals-golden-questions-and-model-drift.md` | P2/P4 | part-08 | Lab 9 | Score the release |
| `11-cost-per-outcome-without-tears.md` | P5 Release the Boy | part-08 | Lab 10 | Fix the leak |
| `12-security-threat-model-for-agentic-systems.md` | P1/P4 | part-09 | Lab 11 | Block the injection |
| `13-incident-response-and-the-friday-rehearsal.md` | P3/P5 | part-09 | Lab 12 | Fire drill |
| `14-the-micro-team-when-to-hire-and-when-not-to.md` | P6 Teach One Person | part-10 | Lab 13 | Scale to two |
| `15-observability-evidence-and-passing-an-audit.md` | P4/P6 | part-10 | Lab 14 | Vera's audit |
| `16-the-90-day-conductor-plan.md` | all | part-11 | Lab 15 | Graduation |
| `17-appendices.md` | — | — | self-assessment rubric | — |

The same table, mechanically, is `website/src/lib/crossmap.ts` and
[`docs/CONTENT-CATALOG.json`](./docs/CONTENT-CATALOG.json); a chapter that gains a lab must gain its row in
all three, which is the rule in [`CONTRIBUTING.md`](./CONTRIBUTING.md) §4.

---

## 8. Where to go next

| You want | Read |
|---|---|
| the vocabulary, defined once | [`docs/GLOSSARY.md`](./docs/GLOSSARY.md) |
| how the system is put together, and what it refuses to be | [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) |
| why the twelve big choices were made | [`docs/DECISIONS.md`](./docs/DECISIONS.md) |
| how to defend an agentic system, with a checklist to copy | [`docs/SECURITY.md`](./docs/SECURITY.md) |
| the operator's daily, weekly, monthly and quarterly rhythm | [`docs/RUNBOOK.md`](./docs/RUNBOOK.md) |
| what is in every data file, column by column | [`docs/DATA.md`](./docs/DATA.md) |
| the authority for names, numbers, schemas and contracts | [`docs/ECOSYSTEM-SPEC.md`](./docs/ECOSYSTEM-SPEC.md) |
| to change anything | [`CONTRIBUTING.md`](./CONTRIBUTING.md) |
| to start reading | [`books/src/main-book/00-front-matter.md`](./books/src/main-book/00-front-matter.md) |
| to start building | [`tutorials/part-00-introduction.md`](./tutorials/part-00-introduction.md) |

---

## 9. License, in one paragraph

Code — everything that runs or builds (`app/`, `website/`, `tools/`, `gates/`, the catalogue JSON) — is
**MIT**, so you may use, change, ship and sell it. Prose and art — the books, the tutorials, the reference
documents in `docs/`, the narrative content in `data/`, the figures and cartoons under `assets/` — are
**CC BY-NC-SA 4.0**: share and adapt for non-commercial purposes, credit Sean Wong and *The One-Person
Company OS*, and license derivatives alike. Both full texts are in [`LICENSE`](./LICENSE). No part of this
kit is a warranty of fitness for your business; the sample data is invented, and the security controls are
described honestly, including where they are not yet implemented.
