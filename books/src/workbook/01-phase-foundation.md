# Phase 1 — Foundation: Measure, Build, Map

Four labs before any policy. Lab 0 prices your attention, Lab 1 proves the environment tells the truth, Lab 2 makes you own the schema with your hands, Lab 3 draws the machine you have been using blind. Together they cost about thirteen lumens — inside one day's 8 committed plus a lumen of the reserve. Nothing in this phase can be skipped, because every later lab quotes one of these numbers back at you.


![Five robots queue at a desk while a human holds the pen: the roster you are about to audit, drawn before this workbook had a rubric. Reused from the earlier Companion Workbook.](../assets/reused/wb-01.jpg)
# Lab 0 — Baseline audit and lumen ledger

**Practice(s):** P5 **Book chapter:** ch. 1–2 **Tutorial part:** part-00 **Sim challenge:** none yet — ch-1 after
**Time budget:** 60 minutes **Difficulty:** Foundational **Materials:** repo checkout, `data/fixtures/work-items.json`, paper or a notes file

::: callout title="Count what you actually read, then write the number in the ledger." type="tip"
Kai Chen merged eleven changes and could defend two. Your turn: run a timed review pass over the twelve fixture work items, total their lumens, find the three items whose governing sentence is missing, expired or quarantined, and open your lumen ledger with the audit row. This lab costs 4 lumens — roughly the twenty minutes of honest reading plus the writing of evidence — and its artefact is the audit note you append to the ledger.
:::

## The Target

- A completed **Review Capacity Audit**: every one of the twelve items marked *read*, *skimmed* or *title-only*, with minutes timed, not remembered.
- A **lumen total** for the backlog and a count of items that fit in a 12-lumen day.
- The **three undocumented items** — named by id and reason, not vibes.
- One ledger-style note in your Table F-1 sheet: this is your baseline; the 90-day diff starts here.
- Do the Baseline Self-Assessment in the front matter first if you have not; its eight rows are what this audit keeps honest.

::: panel title="Evidence to collect"
- [ ] The twelve-item audit table, filled, with the timing column in minutes
- [ ] Total lumens for all twelve items and the number readable in one 12-lumen day
- [ ] The three undocumented-item ids with their sentence statuses
- [ ] One observed anomaly you did not expect, written as a question
- [ ] Ledger row for Lab 0 in Table F-1 with planned vs actual lumens
:::

## The Concept

**What.** A lumen is the smallest unit of work one human can review in ten minutes and know whether it is true. `data/fixtures/work-items.json` carries twelve items priced in that unit — `size_lumens` from 1 to 6, a total of 36 — each pointing at one of the seven canonical sentences in `data/fixtures/sentences.json`. **Why.** When generation is cheap and verification is fixed, the only management number that matters is how much of what shipped was actually read; Lab 0 manufactures that number from fixture data so the habit forms before the stakes do. **When not.** Do not audit against production in this phase; an audit you can rerun on sample data is a calibration, one you never repeat on live traffic is theatre. **How.** You read every item once with a kitchen timer, mark the depth of your own attention, then check whether the sentence behind the item could survive Vera Lin asking about it.

![Twelve lumens a day, tiered by who may spend them.](../assets/figures/fig-02-lumen-pyramid.png)

Fill this table for all twelve items before you compute anything — the tedium is the instrument.

**Table L0-1. Review Capacity Audit. One row per work item; minutes first, honesty after.**

| Item | Lu | My minutes | Read / skimmed / title-only | Sentence status seen | Could I defend this to Vera? |
|---|---|---|---|---|---|
| wi-0001 | 3 | __ | __ | approved (sent-0002) | __ |
| wi-0002 | 2 | __ | __ | __ | __ |
| wi-0003 | 6 | __ | __ | __ | __ |
| … |  |  |  |  |  |
| wi-0012 | 3 | __ | __ | __ | __ |

::: listing file="data/fixtures/work-items.json" lang="json" caption="Lab 0-1. The first two fixture items exactly as stored: sample data, and already interesting — both build tasks sit on rol-6."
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
:::

## The Procedure

1. Open `data/fixtures/work-items.json` and `data/fixtures/sentences.json` side by side. Read the twelve items oldest-first, one pass, no skimming ahead: `wi-0004` first (created 2026-06-30), `wi-0011` near last (2026-12-12).
2. Start a kitchen timer. For each item read its title, its status, its sentence line and its size. Stop when you could answer: *what behaviour does this change, and who signed that behaviour?* Record minutes per row in Table L0-1.
3. After twelve rows, total the minutes. Divide by 10. That is your honest reading rate for this fixture — the answer key will show you the canonical one is 36 lumens of work against a 12-lumen day.
4. Mark the three items whose governing sentence *cannot carry the change*: the sentence is `null`, is `expired`, or is `quarantined`. Do not guess — check each id against Table 13.3 statuses in `data/fixtures/sentences.json`.
5. Sweep the role column while you are there. Count how many items sit on `rol-6`, then look up what `rol-6` is in `data/fixtures/roles.json`. Write the one-sentence anomaly you find; a baseline audit that surprises nobody was skimmed.
6. Append your audit to Table F-1. If you want the durable version, use the real tray from the front matter: `LUMEN_DATA_DIR=../data npx tsx src/cli.ts ledger append --actor "you" --action "audit.baseline" --subject-type lab --subject-id lab-0 --payload '{"total_lumens":36,"undocumented":["...","...","..."],"my_minutes":NN}'` — from `app/`. Lab 10 teaches the ledger properly; today one honest row is enough.

## The Verification

Run the arithmetic a reviewer would run, then compare with your hand totals. From the repo root:

::: listing file="terminal:lab-0-verify.txt" lang="bash" caption="Lab 0-2. Timed cross-check of your audit — expected output exactly as captured from this repository."
$ python3 - <<'EOF'
import json
from collections import Counter
ws = json.load(open('data/fixtures/work-items.json'))['work_items']
print('items', len(ws), 'total lumens', sum(w['size_lumens'] for w in ws))
print(Counter(w['status'] for w in ws))
print(Counter(w['role_id'] for w in ws))
EOF
items 12 total lumens 36
Counter({'done': 5, 'queued': 2, 'blocked': 1, 'gated': 1, 'running': 1, 'claimed': 1, 'failed': 1})
Counter({'rol-6': 7, None: 2, 'rol-1': 1, 'rol-3': 1, 'rol-4': 1})
:::

If your three undocumented ids are not `wi-0004` (sent-0001 `expired`), `wi-0010` (sent-0004 `quarantined`) and `wi-0011` (`sentence_id: null`), you audited the titles, not the data. The answer key also flags a fixture oddity worth your note: seven build-shaped items carry `rol-6`, which §13.2 calls the Scribe — whether that is a book bug or a roster bug is exactly the kind of question a baseline exists to raise.

**Table L0-2. Rubric — 20 points, inside the 60-minute box; over time means you score, you do not finish.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| All twelve rows timed and marked read/skimmed/title-only | 5 | Minutes recorded for every row; no blank depth column |
| Lumens total correct and converted to days honestly | 3 | 36 lumens; 12/day arithmetic shown; overflow stated |
| Three undocumented items named with statuses | 4 | wi-0004 expired, wi-0010 quarantined, wi-0011 null — ids + reasons |
| One genuine anomaly recorded as a question | 2 | e.g. the rol-6 seat skew, written not solved |
| Ledger row appended (file tray or Table F-1) | 3 | action `audit.baseline` with payload fields from step 6 |
| Time-box honesty: actual ≠ planned is explained | 2 | Note column admits where you drifted |

## Stretch

1. Re-time the same pass after a full coffee break, same twelve items. If your minutes move more than ±20 %, add a "fatigue factor" line to the ledger row; Book 1's ch. 2 reserves 4 lumens precisely because capacity is a curve, not a constant. Acceptance: two numbers and a delta in the note.
2. Pick the one item you marked *title-only* and upgrade it to *read*: open the linked sentence's revision body (the `current_revision` in `data/fixtures/sentences.json`) and write two sentences about what behaviour it authorises. Acceptance: the two sentences name a scope and a failure behaviour, no adjectives.

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] Twelve timed rows in Table L0-1, none back-filled from memory
- [ ] 36-lumen total confirmed by the verify transcript, not just my arithmetic
- [ ] wi-0004, wi-0010, wi-0011 named as the undocumented three, with statuses quoted
- [ ] The rol-6 (Scribe) seat skew either written down or deliberately dismissed
- [ ] Baseline Self-Assessment total recorded before this lab's row
- [ ] Lumen ledger row exists with planned 4 / actual __ and an honest note
- [ ] I did not open 06-answer-keys.md before self-scoring at least 12
:::

::: callout title="Key Concept" type="key"
- Review capacity is a measured number, not a mood: 1 lumen ≈ 10 focused minutes, 12 available a day.
- An item without a live owned sentence — null, expired or quarantined — is folklore priced in your attention.
- Times you remember are times you invented; the kitchen timer is part of the apparatus.
- Baselines exist to be diffed: day one out of 16, day ninety in Lab 15.
- The ledger remembers what your chest only believes: a row with a payload and a seq.
:::

# Lab 1 — Scaffold, config and secret hygiene

**Practice(s):** P2 **Book chapter:** ch. 2 **Tutorial part:** part-01 **Sim challenge:** —
**Time budget:** 75 minutes **Difficulty:** Foundational **Materials:** `app/`, Node 22, Docker, `app/.env.example`

::: callout title="Make the environment fail loudly before you trust it to say anything true." type="tip"
Part 01 built this scaffold around one fear: a silent default at 2 a.m. You will prove the fear is answered three ways — `npm install` lands the pinned versions, a poisoned `.env` is refused at boot naming every issue, and a planted API key never survives contact with the logger. Three lumens, and your artefact is the config-failure-and-redaction transcript.
:::

## The Target

- `app/` installed with the §4.1 stack: Node 22 satisfies `"node": ">=22.0.0 <23"`, and the toolchain runs via `npx tsx` without global installs.
- A transcript showing **two deliberate env mistakes failing at once** with `CONFIG_INVALID` — not one, not a stack trace of hints.
- A transcript pair: declared secret paths (**`[redacted]`**) and the honest boundary of that protection (nested objects leak today; you will *find* it, not read it here first).
- `GET /api/v1/health` answered honestly (`db: "absent"` with no database; `503`/`db: "down"` with a dead one) and `/api/v1/version` printing `0.1.0`.
- Docker ring: `docker compose up -d` gives Postgres 16 on host 5433 (skip if no Docker; Labs 2, 7, 8 want it, everything else runs on the tray).

::: panel title="Evidence to collect"
- [ ] `node --version` and the tail of `npm install` output
- [ ] The `CONFIG_INVALID` run with both issues listed, exit code noted
- [ ] The redaction pair: `[redacted]` on declared paths, plus what the nested-object line proves about their limits
- [ ] health and version JSON bodies, unedited
- [ ] `docker compose ps` line for lumen-pg (or the sentence "no Docker on this machine")
- [ ] Ledger row: lab 1, artefact path, lumens spent
:::

## The Concept

**What.** `app/src/config.ts` is the only door through which environment variables enter Lumen: one Zod schema describes every `LUMEN_`-prefixed variable, its shape and its default, and `loadConfig` throws a single `AppError` with code `CONFIG_INVALID` listing *all* violations at sorted-paths order. **Why.** A typo'd variable is otherwise `undefined`, and silent `undefined` becomes a silent production default — the same family of failure as an unowned sentence, just with more uptime. **When not.** Do not "helpfully" default secrets: `LUMEN_JWT_SECRET` legal-when-empty is deliberately gated to non-production by the schema's `superRefine`. **How.** Config at the door, secrets never past it: `src/logging.ts` wraps Pino with a `redact` path list, so an accidentally-logged request or config object cannot leak a key — redaction is a property of the logger, not a promise from contributors.

::: listing file="app/src/logging.ts" lang="ts" caption="Lab 1-1. The redaction list — add to it, never remove from it."
const REDACT_PATHS = [
  "LUMEN_PROVIDER_API_KEY",
  "providerApiKey",
  "provider_api_key",
  "apiKey",
  "api_key",
  "LUMEN_JWT_SECRET",
  "jwtSecret",
  "req.headers.authorization",
  "req.headers.cookie",
  "password",
];
:::

**Table L1-1. The nine variables, from the template. Fill the right column with what your run proved.**

| Variable | Canonical dev value | What your run proved |
|---|---|---|
| `LUMEN_DATABASE_URL` | `postgres://lumen:lumen@localhost:5433/lumen` | __ |
| `LUMEN_PORT` | `3001` (website dev sits on 3000) | __ |
| `LUMEN_MAX_SPEND_USD_PER_DAY` | `40` | __ |
| `LUMEN_LOG_LEVEL` | `info` | __ |

## The Procedure

1. From the repo root, `node --version` — reject v21 and v23 outright instead of "testing your luck"; then `cd app && npm install`.
2. Do not copy `.env.example` yet. First prove the door: `LUMEN_DATABASE_URL=mysql://root@localhost:3306/lumen LUMEN_PORT=99999 npx tsx src/cli.ts ledger verify`. Look at the output. Two issues, one error, sorted paths, exit 1. Nothing ran; that is the point.
3. `cp .env.example .env`. Read the comments — every canonical value is there and the file says in plain prose that none of it is a real secret.
4. Plant a fake secret the way a real one arrives — as a key `sk-SAMPLE-not-a-real-key-9e2f` in the fields the logger knows about *and* in one it does not. Write a scratch file (the workbook's convention for every script lab): `mkdir -p app/lab`, save this as `app/lab/lab1-redaction.mts`, run it, and `rm -rf app/lab` when the lab is done.

::: listing file="terminal:lab-1-script.txt" lang="bash" caption="Lab 1-2a. The two-statement probe: the shape the logger was built to blank, and the shape it was never promised to see."
$ cat > lab/lab1-redaction.mts <<'TS'
import { childLogger } from '../src/logging.js';
const KEY = 'sk-SAMPLE-not-a-real-key-9e2f';
const log = childLogger('lab1');
log.info({ providerApiKey: KEY, apiKey: KEY, req: { headers: { authorization: `Bearer ${KEY}`, cookie: 'session=abc' } } }, 'flat fields');
const cfg = { databaseUrl: 'postgres://lumen:lumen@localhost:5433/lumen', providerApiKey: KEY };
log.info({ cfg }, 'whole config object nested one level');
TS
:::

::: listing file="terminal:lab-1-step-4.txt" lang="bash" caption="Lab 1-2b. Both lines are one run of one two-statement script (pid/timestamps yours will differ). The first line is the promise kept; count the leaks in the second and read the file — the boundary IS the lesson."
$ npx tsx lab/lab1-redaction.mts 2>&1 | tee /tmp/lab1-red.log
{"level":30,"time":"…","pid":…,"component":"lab1","providerApiKey":"[redacted]","apiKey":"[redacted]","req":{"headers":{"authorization":"[redacted]","cookie":"[redacted]"}},"msg":"flat fields"}
{"level":30,"time":"…","pid":…,"component":"lab1","cfg":{"databaseUrl":"postgres://lumen:lumen@localhost:5433/lumen","providerApiKey":"sk-SAMPLE-not-a-real-key-9e2f"},"msg":"whole config object nested one level"}
$ grep -c 'sk-SAMPLE' /tmp/lab1-red.log
1
:::

You found it: `REDACT_PATHS` in `src/logging.ts` enumerates *paths* — `providerApiKey`, `apiKey`, `req.headers.authorization`, `cookie`, `password`, `LUMEN_*` names — so a flat field or a known header is blanked even when the attacker is your own `info({ req })`. It does not walk arbitrary trees, so `log.info({ cfg })` smuggles the key one level deep under a name not in the list. The finding for your notes: **never log the whole config object**; log the fields. (The stale `tests/security.test.ts` "secrets never ride in logs" assertions are failing for adjacent reasons — Lab 5 makes you read failing tests before trusting green ones; here, write what *would* close the gap: `**`-glob paths or a config serializer, tested.)

5. Start the API without the database (`npx tsx src/server.ts`, then `curl -s http://127.0.0.1:3001/api/v1/health`): expect `{"status":"ok","version":"0.1.0","db":"absent"}` then Ctrl-C. `absent` — not `up`, not a lie.
6. With Docker, bring the ring up: `docker compose up -d && docker compose ps` shows `lumen-pg  ...  healthy`; then `npx tsx src/cli.ts db status` (needs `npm run db:migrate` first, which is Lab 2's opening move — peek at your own sequencing there).

## The Verification

- Your leak count from the declared-path line is 0 and from the nested probe is exactly the `1` the finding explains — proving both the door and its frame, which is what an evidence culture is.
- Re-run step 2's command; exit status: `echo $?` prints `1`. Policy block, not crash (crash is 2, success 0 — the CLI contract).
- `npx tsc --noEmit -p tsconfig.json` exits silently, code 0: the scaffold typechecks on your machine, not only the author's.

**Table L1-2. Rubric — 20 points inside 75 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Install and Node gate | 2 | v22 confirmed; pinned versions listed from package.json |
| CONFIG_INVALID transcript | 5 | Both issues in one output, correct messages, exit 1 recorded |
| Redaction pair + boundary finding | 5 | `[redacted]` fields, count-1 leak, `REDACT_PATHS` quoted, a proposed closure |
| health/version honest reading | 3 | `db: "absent"` explained against server.ts's tri-state |
| Docker ring (or documented absence) | 3 | `docker compose ps` healthy line or the honest skip note |
| Ledger row with lumens | 2 | planned 3, actual __, artefact path |

## Stretch

1. Read `tests/config.test.ts` and run `npx vitest run tests/config.test.ts`; then add one test asserting your step-2 pair (`mysql://` + out-of-range port) surfaces both issues in sorted order. Acceptance: the test passes in your file, and `npx vitest run` elsewhere keeps its 233/10 shape.
2. Set `NODE_ENV=production` with an empty `LUMEN_JWT_SECRET` and boot `npx tsx src/server.ts`. Acceptance: you can quote the superRefine message and explain who the check protects (a laptop? no; a public server? yes).

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] Two env mistakes produced ONE error listing BOTH — captured, not paraphrased
- [ ] I read the exit codes, not just the prose: 1 for policy, 2 for runtime
- [ ] I can say which fields the logger blanks and which nested shape still leaks, citing my own grep counts
- [ ] `.env` exists locally and is gitignored; no real secret anywhere near it
- [ ] health says `absent`, and I can say why that beats `unknown`
- [ ] Ledger row appended with the artefact path
:::

::: callout title="Key Concept" type="key"
- Every environment variable enters through one schema'd door; invalid sets fail at boot, naming everything at once.
- Exit codes are API: 0 success, 1 policy block, 2 runtime error — CI branches on `$?`, never on prose.
- Secrets die at the logger: redaction is structural, not a contributor's good intention.
- A health check that prints `absent` is an instrument; one that prints `ok` for everything is a decoration.
- This lab's artefact — the failure transcript — is the same evidence class Labs 10 and 13 will formalise.
:::

# Lab 2 — Schema and migration drill

**Practice(s):** P3 · P4 **Book chapter:** ch. 3–4 **Tutorial part:** part-02 **Sim challenge:** —
**Time budget:** 90 minutes **Difficulty:** Intermediate **Materials:** Docker ring, `app/drizzle/0001_init.sql`…`0006_idempotency_records.sql`, `app/db/seed.sql`, psql

::: callout title="Read all twenty-one tables, add one column, then make the migrator's memory catch you editing history." type="tip"
Every later lab sits on this schema. You will read `0001` through `0005` like prose, apply everything to the Docker Postgres, seed the canonical sample data, add a column and an index the 0005 way — then break order deliberately and watch `lumen db migrate` refuse an edited migration by checksum. Three lumens; the artefact is the apply-plus-refusal transcript pair.
:::

## The Target

- A passing `docker compose up -d`, then from `app/`: `npx tsx src/cli.ts db migrate` applying `0001_init.sql` → `0006_idempotency_records.sql` once each, in filename order, each file in its own advisory-locked transaction.
- `npx tsx src/cli.ts db seed` loading the canonical rows: six roles, seven sentences, sixteen tools (three red buttons), twelve work items, golden fixture ids — the same values the sim and the books read.
- Your own new migration file `0007_wi_priority.sql`: `priority` column with a CHECK on `work_item` plus an index, applied cleanly, rows still 12.
- The drift demonstration: editing `0006` after it landed and getting the checksum refusal with exit 1.
- The debugging drill transcript: an out-of-order FK reference and the exact statement-level error the migrator prints.

::: panel title="Evidence to collect"
- [ ] migrate + seed output naming each applied file
- [ ] `db status` before and after your 0007
- [ ] Your 0007 file, whole
- [ ] The checksum-mismatch refusal transcript (exit code visible)
- [ ] The FK-order failure transcript (statement named, transaction unwound)
- [ ] Confirmation the seed is idempotent: second run changes nothing
- [ ] Ledger row: lab 2 artefact path, lumens spent
:::

## The Concept

**What.** Six hand-written SQL files define the §5 schema: 0001 roles/tools/sentences (5 tables), 0002 the work rail (4), 0003 ledger and memory (3), 0004 runtime tables (9) — twenty-one canonical tables — then 0005 indexes as a stand-alone reviewable promise, and 0006 the `idempotency_record` table Part 06 adds outside the canonical twenty-one. **Why.** Lumen's migrator keeps *applied reality* in the `lumen_migration` table with a sha256 checksum per file; a landed migration is a decision, not a draft, and an edited file that no longer hashes to its record is stopped cold. Enums are CHECK constraints on `text`, never native Postgres enums — reversible, readable, seedable. **When not.** Never auto-edit a landed migration to "fix" a typo — write 0008; and skip the Docker work entirely on machines without it (everything else in the workbook runs on the file tray), then do this lab in the first week you have a real Postgres. **How.** `splitSqlStatements()` understands quotes, comments and dollar-tags — `sql.split(";")` is the folklore version of a migration runner, and the file's own comment threatens you with it for a reason.

::: listing file="app/drizzle/0005_indexes.sql" lang="sql" caption="Lab 2-1. Indexes as a reviewed file: every one of these is a standing promise about how a table will be read."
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
:::

**Table L2-1. The five groups of truth you must be able to name from memory after this lab.**

| Group | Files | Tables | The question it answers |
|---|---|---|---|
| Authority | 0001 | role, tool_registry, tool_grant, sentence, sentence_revision | Who may do what, under which signed sentence? |
| Work rail | 0002 | work_item, run, run_event, artifact | What did who, and can you prove it? |
| Evidence | 0003 | ledger_entry, memory_document, memory_chunk | What happened, and where did that sentence come from? |
| Runtime | 0004 | gate, gate_run, eval_*, cost_entry, queue_ticket, approval_request, incident | What did the controls decide? |
| Promises to future readers | 0005 (+0006) | indexes; idempotency_record | How will these tables be read, and how are retries remembered? |

## The Procedure

1. `cd app && docker compose up -d`, wait for the healthcheck: `docker compose ps` prints `lumen-pg ... (healthy)`.
2. Read 0001 top to bottom *before* running anything. Note the two CHECKs on `role` (kind, autonomy_rope) and the `ON DELETE RESTRICT` foreign keys — RESTRICT not CASCADE is a position: an owner of history does not evaporate because a parent row got tidied.
3. Apply and seed:

::: listing file="terminal:lab-2-step-3.txt" lang="bash" caption="Lab 2-2. Fresh ring: migrate names each file as it lands; seed loads the canonical sample rows and, being ON CONFLICT DO NOTHING by construction, shrugs when run twice."
$ npx tsx src/cli.ts db migrate
applied 0001_init.sql
applied 0002_work_and_runs.sql
applied 0003_ledger_and_memory.sql
applied 0004_runtime_tables.sql
applied 0005_indexes.sql
applied 0006_idempotency_records.sql
6 new migration(s), 6 total
$ npx tsx src/cli.ts db seed
seed applied (db/seed.sql)
$ npx tsx src/cli.ts db seed
seed reapplied (db/seed.sql)
$ npx tsx src/cli.ts db status
applied (7):
  0001_init.sql  sha:69330ecf7a2c…
  0002_work_and_runs.sql  sha:8ea96dfd54cd…
  0003_ledger_and_memory.sql  sha:ae7bd530ef40…
  0004_runtime_tables.sql  sha:4023dd5d1b47…
  0005_indexes.sql  sha:1c3c052a6409…
  0006_idempotency_records.sql  sha:1d0c86c5e171…
  db/seed.sql  sha:242ab58f3d0d…
rows:
  role                  6
  tool_registry         7
  tool_grant            5
  sentence              7
  sentence_revision     7
  work_item            12
  queue_ticket         12
  ledger_entry          6
  cost_entry            6
  gate                  6
:::

4. Write `app/drizzle/0007_wi_priority.sql` for your own `work_item.priority`:

::: listing file="terminal:lab-2-step-4.txt" lang="bash" caption="Lab 2-3. Your migration, in the repository's own dialect — CHECK not enum, named constraint, IF NOT EXISTS guard."
$ cat > drizzle/0007_wi_priority.sql <<'SQL'
-- 0007_wi_priority.sql — conductor triage priority for the work rail (Lab 2 drill).
-- Same discipline as 0001–0004: CHECK over enum, named constraints, idempotent guards.
CREATE TABLE IF NOT EXISTS work_item_priority_note (
  work_item_id text NOT NULL REFERENCES work_item(id) ON DELETE RESTRICT,
  priority     text NOT NULL,
  noted_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wi_priority_check CHECK (priority IN ('p0', 'p1', 'p2'))
);
CREATE INDEX IF NOT EXISTS work_item_priority_idx ON work_item_priority_note (priority);
SQL
$ npx tsx src/cli.ts db migrate
applied 0007_wi_priority.sql
1 new migration(s), 7 total
:::

5. Drift demonstration — edit something that has already landed, then look at the two numbers the refusal prints side by side. The real content checksums of the file before and after a one-comment edit:

::: listing file="terminal:lab-2-step-5.txt" lang="bash" caption="Lab 2-4. The migrator remembers. Exit 1, old checksum and new checksum printed, nothing re-ran. (The two sha256 values are exactly this repository's file bytes before and after the sed.)"
$ sed -i 's/where the stored results of kept promises live/where the stored results of kept promises now live/' drizzle/0006_idempotency_records.sql
$ npx tsx src/cli.ts db migrate; echo "exit=$?"
lumen BLOCKED CONFLICT: 0006_idempotency_records.sql changed after it was applied (checksum mismatch). Never edit a landed migration — add a new file.
  file: 0006_idempotency_records.sql
  expected: 1d0c86c5e171b9496bee78b5f0d51dea6aefa2a8eb5743a0c54ef18b4e3b6b1d
  actual: 222e5cf22866404180441c3bcf1f3316a1fde2a9e8893a5f1983df65bdd47739
exit=1
$ git checkout drizzle/0006_idempotency_records.sql   # undo the sabotage
$ npx tsx src/cli.ts db migrate
up to date (7 migration file(s), nothing new)
:::

6. The debugging drill, run in its own directory so the ring survives: build a migration folder where a child table sorts *before* its parent.

::: listing file="terminal:lab-2-drill.txt" lang="bash" caption="Lab 2-5. FK order broken on purpose: the wrapper names the file AND the statement, the per-file transaction unwinds, and exit 2 marks a runtime error rather than a policy block."
$ mkdir -p /tmp/dbdrill && cp drizzle/0002_work_and_runs.sql /tmp/dbdrill/0000_child_first.sql
$ npx tsx src/cli.ts db migrate --dir /tmp/dbdrill; echo "exit=$?"
lumen ERROR DB_UNAVAILABLE: statement failed in 0000_child_first.sql: relation "sentence" does not exist
  file: 0000_child_first.sql
  statement: CREATE TABLE IF NOT EXISTS work_item ( id text PRIMARY KEY, lumen_key text NOT NULL UNIQUE, ...
exit=2
$ npx tsx src/cli.ts db status | head -2
applied (8):
  0001_init.sql  sha:69330ecf7a2c…
:::

Read it twice: the wrapper names the file (`0000_child_first.sql`) and the statement, exit code 2 says *runtime* rather than *policy*, and `applied (8)` lists your legitimate files with no sign of the failed one — one transaction per file means the broken file unwound itself entirely. Clean up with `rm -rf /tmp/dbdrill`.

## The Verification

- `psql "$LUMEN_DATABASE_URL" -c "\dt"` lists 22 tables: 21 canonical + `idempotency_record`. `SELECT tablename FROM pg_indexes WHERE schemaname='public' GROUP BY tablename;` lists the indexed tables; twenty `CREATE INDEX` lines live in 0005 — spot-check `work_item_status_idx`.
- `npx vitest run tests/schema.test.ts` — 3 passed. That file is the machine version of the sentence *twenty-one tables, named exactly*: it imports `src/db/schema.ts` and fails if any canonical table is renamed, added or missing, which is what stops a schema edit here from silently breaking the books, the website and the sim.
- Your checksum refusal ended with exit 1, and `git diff drizzle/` after restore is empty.

**Table L2-2. Rubric — 20 points inside 90 minutes; the last ten minutes are for the transcripts, not for "one more table".**

| Criterion | Points | What full credit looks like |
|---|---|---|
| migrate + seed applied on a fresh ring | 4 | Both transcripts, six files named, seed row counts shown |
| 0007 authored in house dialect | 4 | CHECK-named constraint, IF NOT EXISTS, index, applied once |
| Drift refusal captured | 4 | Two checksums visible, exit 1, and the file restored cleanly |
| FK-order drill completed | 4 | `statement failed in …` quoted; unwound state proven |
| Idempotency observed | 2 | Second `db seed` transcript changes nothing |
| Ledger row + lumen accounting | 2 | planned 3, actual __ |

## Stretch

1. Add `0008_unique_ledger_seq.sql` giving `ledger_entry.seq` an explicit UNIQUE index if 0003/0005 do not already carry it (read `0003_ledger_and_memory.sql` first — it does; the stretch then becomes: *delete nothing, write the PR paragraph explaining why 0008 is unnecessary*). Acceptance: a paragraph quoting the existing constraint by name.
2. Break it the mean way: run `db migrate`, then hand-insert a row into `lumen_migration` with a bogus checksum for a file that does not exist. Re-run and read the outcome. Acceptance: you can predict the exact refusal before running, and your note quotes the code path in `src/commands/db.ts`.

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] I can name the five groups in Table L2-2 without looking
- [ ] 0001–0006 all applied once; `db status` agrees with `\dt`
- [ ] My 0007 applies after 0006 and is CHECK-constrained, not enum'd
- [ ] The checksum refusal is in my transcript, with exit code 1 visible
- [ ] The FK-order drill transcript names the file AND the statement
- [ ] Everything restored: `git diff --stat drizzle/` is empty, ring re-seeded identically
- [ ] Ledger row: lab 2, artefacts (two transcripts + 0007), lumens
:::

::: callout title="Key Concept" type="key"
- Twenty-one canonical tables in 0001–0004, indexes as a stand-alone reviewed promise in 0005, idempotency as the outside-the-canonical-21 sixth file.
- A migration is a decision log: the `lumen_migration` checksum memory turns "small edits to landed files" into a loud refusal.
- One transaction per file: a broken file unwinds itself and keeps its siblings — the DB_UNAVAILABLE wrapper exists precisely to say which file and which statement.
- CHECK constraints over enums, ON DELETE RESTRICT over CASCADE: both are reversibility choices, not style.
- `tests/schema.test.ts` is the contract between this database and every other artefact in the ecosystem; rename a table and it is the books and sim that fail you next.
:::

# Lab 3 — Architecture canvas and boundaries

**Practice(s):** P1 · P2 **Book chapter:** ch. 4 **Tutorial part:** part-00 / part-02 **Sim challenge:** — (free play, then ch-1)
**Time budget:** 45 minutes **Difficulty:** Foundational **Materials:** Book 1 ch. 4, `app/src/` tree, fig-04, a panel or a whiteboard

::: callout title="Draw the machine from the code, then decide which rope each new idea crosses." type="tip"
You have been using five subsystems for three labs without naming them. Sketch the five subsystems and three boundaries from the actual `app/src/` layout — no memory, sources only — then run eight proposed features through the rope question: which practice owns it, which gate blocks it, which red button does it want? Two lumens; the artefact is the canvas panel and the decision table.
:::

## The Target

- An ASCII canvas of Lumen: `sentence`, `gate`, `queue`, `memory`, `ledger` (the five subsystems, matching §3's table) with the three boundaries — the ingress fence, the gate turnstile, the press — drawn as places work slows down.
- Every box annotated with the directory in `app/src/` that implements it, so the map can be checked against the terrain.
- Table L3-1 filled for all eight proposed features: practice, gate that refuses it by default, rope effect, red button wanted (yes/no).
- A one-paragraph defence of your single most surprising "no".

::: panel title="Evidence to collect"
- [ ] Canvas (ASCII block in your notes or a photo of the whiteboard, transcribed)
- [ ] Completed Table L3-1, all eight rows
- [ ] The one sentence you would show a new collaborator first
- [ ] Ledger row: lab 3, lumens spent, artefact path
:::

## The Concept

**What.** Lumen is a control plane, not a chatbot: five subsystems each turning one practice into tables and code — `sentence/` (P1 own the sentence), `gate/` (P2 conduct the vibe), `queue/` (P3 remember the queue), `memory/` (P4 cage the memory), `ledger/`+`security/` (the evidence layer P4/P6 rest on) — with capacity and handover living in `cost/`, `evals/` and the roles board in `agents/`. **Why.** Incidents cross boundaries: FlashMart arrived through all five §3 practices in one morning, which is exactly why a mental map that puts them on one page changes what you notice. **When not.** Do not mistake the canvas for the codebase: every box must point to a directory, or you have drawn ambitions. **How.** Where work enters there is a fence (pasted text is data), where it leaves there is a turnstile (no merge without a gate verdict), and where the world changes there is a human press (`tool:email:send`, `tool:db:delete`, `tool:stripe:charge`).

![The Lumen control plane: one page, five subsystems, three boundaries.](../assets/figures/fig-04-system-architecture.png)

Reference canvas — yours should add arrows for where *your* work crosses:

::: listing file="figures:lab-3-canvas.txt" lang="text" caption="Lab 3-1. The canvas, drawn from the tree: box labels are directories under app/src."
      pasted text / email / partner feeds
                     |
                     v
  [ security/ + sentence/classify ]  <-- BOUNDARY 1: the fence. input becomes
                     |                        DATA unless a human promotes it
                     v
  [ sentence/ ]--> [ agents/ ]--> [ gate/ ]   <-- BOUNDARY 2: the turnstile.
   contracts        bench+rope     ship/        evidence-shaped checks decide
                     |             payout/      pass|warn|fail; fail shortens rope
                     v             memory-write
  [ queue/ ]--> provider/pay -> [ ledger/ ]   <-- BOUNDARY 3: the press.
   tickets+breaker+DLQ            hash chain      send/delete/pay are human-only;
                     |             + export        the ledger records the human
                     v
  [ memory/ ]  [ evals/ ]  [ cost/ ]  [ routes/ server.ts cli.ts ]
   caged       golden     ceiling     the surfaces everything above rides on
:::

**Table L3-1. The eight proposals. Fill every cell; the answer key holds a defensible set, and your disagreements are welcome if they cite a gate.**

| # | Proposed feature | Owns? (P1–P6) | Gate that refuses it by default | Rope if done right | Red button wanted? |
|---|---|---|---|---|---|
| 1 | "Auto-refund anything under SGD 5" | __ | __ | __ | __ |
| 2 | Builder may hot-edit `ship.yaml` "just this once" | __ | __ | __ | __ |
| 3 | Nightly model runs read a public forum for context | __ | __ | __ | __ |
| 4 | Send a weekly digest email to customers | __ | __ | __ | __ |
| 5 | Delete stale test orders older than 180 days | __ | __ | __ | __ |
| 6 | Let the Librarian answer price questions from a vendor PDF | __ | __ | __ | __ |
| 7 | Swap `lumen-fast` for a new hosted model "twice as good" | __ | __ | __ | __ |
| 8 | Give your junior Priya one of the six seats | __ | __ | __ | __ |

Hints are deliberately withheld — the gates in `gates/`, the tools in `src/tools/` and the rope table in §3 are the syllabus.

## The Procedure

1. `ls app/src` and match each directory to a box on the reference canvas; write the canvas in your own notes adding the arrows for the data paths a request takes (start at `POST /api/v1/ingress/classify`, end at `GET /api/v1/audit/bundle`).
2. Cross-check the boundaries against code, not memory: fence = `src/sentence/classify.ts` + `src/security/scan.ts`; turnstile = `src/gate/engine.ts` (`runGate` is pure — no IO inside); press = `src/tools/redButton.ts` (no grants, thirty-minute tickets, one press, one human).
3. Fill Table L3-1 for all eight rows. Where a proposal needs a red button, write which of the three keys it wants; where it needs none, still write the sentence explaining *why not* — this is the paragraph you will reuse when Damian Koh proposes the "zero-human" version.
4. Draw a single dotted rope line on the canvas from `approval_request` (tables in §5) through to `ledger_entry`: rope is granted by ledger evidence and revoked by gate failures (Lab 6 makes this run).
5. Score nothing yet; read your canvas aloud. If you cannot point, for a random shipped item, at all three boundaries it crossed, redraw.

## The Verification

- Each box names a real directory; a peer (or you, an hour later) can find the code for every claim on the canvas in under two minutes per box.
- All eight rows have a gate name and a red-button verdict; at least two rows must be honest "it crosses no boundary because it is not allowed to exist" refusals (row 2 belongs there: editing a landed spec is a `spec_hash`+ledger-visible policy change, which is §6's "one bypass is a policy change" rule).
- Table L3-1 row-count check: 8; each with practice id ∈ {P1…P6}, each gate ∈ {ship, payout, memory-write}, each rope ∈ {file, feature, service, none}.

**Table L3-2. Rubric — 20 points inside 45 minutes.**

| Criterion | Points | What full credit looks like |
|---|---|---|
| Canvas has all five subsystems + three boundaries | 4 | Each box → directory; each boundary → module named |
| Arrows trace a real request end-to-end | 3 | classify → gate → queue → ledger path drawn |
| All eight proposals decided | 5 | practice + gate + rope + red-button per row; ≥2 principled refusals |
| Rope line drawn and explained | 2 | evidence in ledger; revocation on gate fail |
| One-paragraph defence of the hardest "no" | 4 | cites a gate check or §3 rule verbatim |
| Ledger row | 2 | planned 2, actual __ |

## Stretch

1. Add the sixth box nobody draws: `routes/services.ts` + `server.ts` as the *surfaces* boundary — list the three §13.5 endpoints that a hostile caller actually touches first, and where each one dies if it misbehaves. Acceptance: endpoint, death location, module name.
2. Compare your canvas against `website/src/lib/sim/data.ts`'s stations: what does the simulator's floor plan include that yours omits (the inbox chute, the Red Button room)? Acceptance: three differences with a sentence each about why the sim needs them visibly.

## Sanity Checklist

::: panel title="Before you close this lab"
- [ ] Canvas drawn from files I opened, not from this page
- [ ] Every box names a directory; every boundary names the enforcing module
- [ ] Eight proposals ruled; at least two refused outright with the reason quoted
- [ ] The rope dotted line exists and mentions the ledger at both ends
- [ ] I can defend the canvas aloud in under three minutes
- [ ] Ledger row appended; artefact path recorded
:::

::: callout title="Key Concept" type="key"
- Five subsystems, five practices, one page: sentence, gate, queue, memory, ledger — plus the surfaces everything rides on.
- Three boundaries where work must slow down: the fence at ingress, the turnstile at merge, the press at the moment the world changes.
- A canvas that cannot point at directories is an org chart for ambitions; annotation is falsifiability.
- Features earn rope through evidence and lose it through gate verdicts — rope is drawn on the same map as data-flow.
- Incidents cross boundaries; only the map on the wall makes that visible before the review does.
:::
