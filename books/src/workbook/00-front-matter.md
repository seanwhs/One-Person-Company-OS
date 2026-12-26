# How to Use This Workbook

This is the bench next to the book. Book 1 — *The One-Person Company OS — Architect, Automate and Operate an AI-Native Team of One* — explains why one-person companies break and what the six practices do about it. This workbook makes you break things on purpose, in a safe room, and keeps the receipts. Sixteen labs, five phases, one answer key file. The cover promise is the whole method: *Do the labs. Break the system on purpose. Keep the receipts.*

![A sunlit shophouse bench mid-repair, worksheets spread out, a cake box waiting below.](../assets/cartoons/workbench-day.png)

## What you need on the desk

**The repository.** Every lab runs against `opc-os/` — the same tree that holds the books, the tutorials, the Lumen reference implementation in `app/`, the three gate specs in `gates/`, and the shared fixtures in `data/fixtures/`. There is no separate practice dataset and no mock console: when a lab says "tamper a ledger row," you edit a real file the real verifier re-derives.

**Node 22 and npm.** `app/package.json` pins `"node": ">=22.0.0 <23"`. Check before you start:

- `node --version` must print `v22.x`.
- From `app/`: `npm install`, then `npx tsx src/cli.ts --help` must print the `lumen` command list.

**Docker (for half the labs).** `app/docker-compose.yml` runs the one stateful service — PostgreSQL 16 on host port 5433 (`docker compose up -d`, healthcheck `pg_isready -U lumen -d lumen`). Labs 2, 7 and 8 use the real database; every other lab runs offline against the file tray (`LUMEN_DATA_DIR`) or the in-memory engines, because Lumen's CLI ships `--engine file | memory` precisely so the practice survives a laptop on a bus.

**Your attention, budgeted.** Review capacity here is measured the same way the book measures it: 1 lumen ≈ 10 focused minutes of one human reading evidence, **12 lumens per day**, 8 committed and 4 reserved. Each lab states its lumen cost. A lab you finish at midnight by reading your own transcript twice has cost four lumens whether or not you felt focused.

## The lumen ledger

Copy this table — onto paper, into a note, or into your `ledger.jsonl` via `lumen ledger append`; all three are honest. Every lab line you complete gets a row, because of the one rule this workbook enforces above all others.

**Table F-1. The lumen ledger template. One row per lab, plus a row per incident that ate your reserve.**

| Date | Item (lab / wi-#### / inc-####) | Planned lumens | Actual lumens | Evidence artefact | Ledger seq | Honest note |
|---|---|---|---|---|---|---|
| 2026-__-__ | Lab __ | __ | __ | file or transcript name | __ | one line, no spin |
|  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |

> **No lab is done until its evidence is in the ledger.**

That sentence is the whole discipline. A lab "finished" without its artefact — no transcript pasted, no ledger seq recorded, no worksheet filled — is a memory, and memories are not evidence. Vera Lin does not ask what you did; she asks which row proves it. When you append a lab's evidence with the real ledger (`lumen ledger append`), you are not simulating bookkeeping: you are writing the same hash-chained `ledger_entry` rows that Lab 10 will tamper with and the fire drill in Lab 14 will audit.

## How the answer keys work — and when to peek

`06-answer-keys.md` holds, for every lab: the correct verdicts, real command transcripts captured from this repository, sample ledger rows, a 0–5 self-assessment rubric with what each score means, and the interpretation — what an auditor would make of your result. Do not treat the key as a spoiler; treat it as Mei Tan standing behind you. The house rule:

1. Attempt the lab to your time-box, fully, evidence included.
2. Score your own work against the lab's 20-point rubric before peeking. Your score goes in the ledger note column.
3. If your self-score is **12 or above**, open the key and diff — your artefacts, not your vibes — against the worked answer.
4. If it is below 12, reread the lab's Concept, redo the failing procedure steps, re-score, and only then open the key. Repeat-peeking without repeat-doing is how a workbook becomes reading.

Some labs are judgement-based: worksheets, interview scripts, the customer message you would have sent during Lab 8's outage. The key never answers "your answer will vary" without a rubric; every judgement item ships with a model answer plus the criteria that make an answer passable, good, or exemplary.

**Table F-2. Scoring bands for the 20-point rubric in every lab.**

| Band | Points | What it means | Do this next |
|---|---|---|---|
| Ship-it | 17–20 | Verdicts correct, evidence in the ledger, time-box respected | Go to the next lab; do the Stretch |
| Solid | 12–16 | The system proved the lesson; a step or table is thin | Patch the gap in 15 minutes, then move on |
| Debt | 7–11 | You saw something work but cannot prove it | Redo the Verification section cold, timer on |
| Reading, not doing | 0–6 | Output exists; evidence does not | Reset, read The Concept again, run it tomorrow in the 8 committed lumens |

Sixteen labs at 20 points each is 320. Your phase gates (§13.1's 30/60/90 rhythm) care about patterns, not totals: three consecutive labs scored Debt means the practice, not you, is the problem — reread that chapter of Book 1 before the next phase.

## The workbook and the portal

On the Lumen Learning Portal's Workbook route, every `- [ ]` checklist line below becomes a real checkbox, every worksheet becomes an editable input saved to your browser, the rubrics auto-score, and your progress syncs the sim challenges. The paper path works identically; the portal just saves your fingers.

# Baseline Self-Assessment

Do this on day one, before Lab 0, and again at day 90 (Lab 15). It is eight questions about your current company — not about this repository — scored 0, 1 or 2. The rows are the eight failure checks the source book keeps returning to; the scale is deliberately coarse so you answer honestly rather than negotiating.

**Table B-1. Baseline self-assessment. 2 = the control fully exists and you can prove it today; 1 = it exists informally or proved itself once; 0 = absent or the opposite is true.**

| # | Control | 0 | 1 | 2 | Yours |
|---|---|---|---|---|---|
| 1 | No unowned sentences: every behaviour-changing instruction has one named human owner, and you can show the register | Many are folklore | Some signed, register fuzzy | Every one owned, register in hand | __ |
| 2 | PRs reviewed same day: nothing you merged today was read only by the machine that wrote it | Merges wait days or never happen | Mostly same-day for small diffs | Every merge same day, evidence cited | __ |
| 3 | No retry without an idempotency key: any payment, email or write that retries carries a key | Never checked | Some paths keyed | All side-effect paths keyed and tested | __ |
| 4 | Memory retrieval cites evidence: any answer you ship traces to a hash-backed document, or refuses | Answers come from vibes | Cites exist for important ones | Every assertion carries `[doc@ver#cNNNN:hash8]` or was refused | __ |
| 5 | Red button held by humans: `tool:email:send`, `tool:db:delete`, `tool:stripe:charge` are unreachable by agents at any rope | An agent has pressed one | Technically human, practically rubber-stamped | Never grantable, ticket-gated, logged (sent-0007 style) | __ |
| 6 | Review capacity is planned: a per-day lumen budget (the default 12) exists and the queue waits instead of borrowing your sleep | No number exists | A number is implied, rarely written | Daily, written, defended against interruption | __ |
| 7 | 30-day cost is known: cost per outcome for the last 30 days within ±10 %, and a daily ceiling is enforced before spend | No idea | Weekly, remembered loosely | Daily, ceiling enforced, ±10 % known | __ |
| 8 | Second reviewer named: a person who passes your gate review exists, not hypothetical | Only you | Someone could, never has | Named, rehearsal-dated, runbook read | __ |

Total your eight rows out of **16**. Bands: **0–5 chaos** — start with Labs 0–1 and Book 1 chapters 1–2, and postpone anything customer-critical to your agents until Lab 6 is done. **6–9 shaky** — run the whole Foundation phase this fortnight. **10–13 conductor-in-training** — go straight to Contracts and Runtime; your risk is half-built controls, not missing ones. **14–16 graduated** — you are auditing, not learning: Labs 14 and 15 are yours, and Book 1 chapter 15's evidence trail is the reading. Write the total in the first row of the Table F-1 lumen ledger with the honest note column telling yourself why that number, and keep the sheet. The graduation interview in Lab 15 begins by diffing day-one here against day-ninety.

# The Lab Map

Chapters, tutorial parts and sim challenges follow `docs/ECOSYSTEM-SPEC.md` §7 and §12; the sim's eight guided challenges carry ids `ch-1`…`ch-8` in `website/src/lib/sim/data.ts`.

**Table M-1. All sixteen labs, in order.**

| Lab | Title | Time | Book chapter | Tutorial part | Sim challenge | Deliverable artefact |
|---|---|---|---|---|---|---|
| 0 | Baseline audit and lumen ledger | 60 min | ch. 1 | part-00 | ch-1 (after) | Filled ledger table + audit note |
| 1 | Scaffold, config and secret hygiene | 75 min | ch. 2 | part-01 | — | Config-failure + redaction transcript |
| 2 | Schema and migration drill | 90 min | ch. 3 | part-02 | — | Applied migration + drift-failure transcript |
| 3 | Architecture canvas and boundaries | 45 min | ch. 4 | part-00 / part-02 | Free play | ASCII canvas + rope-decision table |
| 4 | Owned Sentence Contracts | 75 min | ch. 5 | part-03 | ch-2 | Three contracts + classify hit table |
| 5 | The six gates | 90 min | ch. 6 | part-04 | ch-3 | Six single-reason gate outputs + new gate file |
| 6 | Tool registry and rope | 75 min | ch. 7 | part-05 | ch-4 | Grant/refusal transcript + rope-change history |
| 7 | Idempotency under burst | 90 min | ch. 8 | part-06 | ch-5 | Duplicate-collapse proof |
| 8 | Breaker, shed and dead-letter | 75 min | ch. 8 | part-06 | ch-5 | DLQ drain table + outage apology draft |
| 9 | The memory cage | 60 min | ch. 9 | part-07 | ch-6 | Cite-or-refuse + tamper-caught transcript |
| 10 | Ledger forensics | 60 min | ch. 9 / ch. 15 | part-07 | ch-6 | Audit bundle + first-broken-seq capture |
| 11 | Golden questions and drift | 60 min | ch. 10 | part-08 | ch-7 | Scored suite run + drift block |
| 12 | Cost and capacity clinic | 60 min | ch. 11 / ch. 2 | part-08 | ch-4 · ch-1 | Cost-per-outcome table + rebalanced day |
| 13 | Injection assault | 75 min | ch. 12 | part-09 | ch-7 | Honest assault report |
| 14 | Fire drill | 45 min | ch. 13 | part-09 | ch-8 | Six-incident drill log + 5-Whys |
| 15 | Micro-team graduation | 90 min | ch. 14–16 | part-10 / part-11 | ch-8 | Evidence pack + interview transcript |

Phase files group the labs: foundation (0–3), contracts (4–6), runtime (7–9), economics (10–12), growth (13–15). Do phases in order — Lab 5's gate refuses exactly the packets Lab 4 taught you to write or refuse, and Lab 13 gets boring without Labs 5 and 6 behind it.

# Materials and Safety Notes

Four rules, printed bluntly because labs get enthusiastic.

**Never run a drill against production.** Everything here targets `app/`'s own PostgreSQL at `postgres://lumen:lumen@localhost:5433/lumen` (your laptop container, host port 5433 chosen so a real Postgres on 5432 is never disturbed), or the file tray under `LUMEN_DATA_DIR` (default `../data`). When Lab 7 floods a queue, it floods a queue *on your machine*. If you ever point `LUMEN_DATABASE_URL` at anything that holds real customer rows, stop the lab and buy the version of this book with a warning label it does not need.

**Every fixture is sample data.** The sentences in `data/fixtures/sentences.json`, the twelve work items in `data/fixtures/work-items.json`, the 30 golden questions in `data/fixtures/golden-questions.json`, the 24 attack cases in `app/tests/fixtures/injection-cases.json`, Uncle Seng Huat's morning rail in `data/samples/hawker-orders.csv`, Auntie Lim's refund policy in `data/samples/refund-policy-v3.md` — all generated for the ecosystem. Numbers like FlashMart's 200,000 notifications, the 4,000 requests/minute throttle, the screenshot shared 4,000 times in 18 hours and the 3 h 10 min containment come from Book 1's case study and are stored as `inc-0001` in `app/src/routes/services.ts` for your drills, not for your accounting.

**The red button stays human.** `tool:email:send`, `tool:db:delete` and `tool:stripe:charge` are refused by code in this repository — `assertGrantableTo` in `app/src/tools/redButton.ts` throws before any grant row is written, and the `RED_BUTTON` gate check blocks any agent run that *asked*. Every drill where an agent wants to press something ends, correctly, in a refusal logged against a ticket id. You will be tempted to relax one check to watch a green path. Record the temptation in the ledger instead; the failure transcripts are the curriculum.

**Test state is honest state.** `npx vitest run` currently reports **233 passed and 10 failed** — eight failures in `tests/security.test.ts`, two in `tests/gate.test.ts`. Those are stale assertions that lag the current scanner and gate code, not mysteries; Labs 5 and 13 have you read each failure name before believing any green. `npx tsc --noEmit -p tsconfig.json` is clean, and `python3 tools/check-book-markup.py books/src/workbook` must return zero errors on anything you write into `books/src/workbook/`.

::: callout title="Key Concept" type="key"
- Sixteen labs, one rule: nothing is done until its evidence is in the ledger.
- The materials are this repository — real code, real fixtures, real refusals; sample data, clearly labelled.
- Your budget is 12 lumens a day, 8 committed and 4 reserved; every lab prices itself in that unit.
- Answer keys are a reviewer, not a spoiler: self-score against the rubric first, peek with a reason logged.
- Drills happen in the laptop ring — Postgres 5433 or the file tray — and the red buttons stay human even when you beg.
:::
