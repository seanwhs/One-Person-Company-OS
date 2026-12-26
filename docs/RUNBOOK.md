# RUNBOOK — the conductor's rhythm

*Part of* **The One-Person Company OS** *(Draft Edition) by Sean Wong. Every command in this book is a
verb that exists in the reference implementation today (`lumen db|version|queue|ledger|memory|eval|cost`,
registered in `app/src/commands/index.ts`) plus `npm` scripts from `app/package.json` and `website/package.json`.
Expected-output blocks are real captures taken while writing this file — reproduced below with the
timestamps and numbers they had at capture time, which will differ on your machine.*

---

## 0. How to use this runbook

| Convention | Meaning |
|---|---|
| Run from `app/` | every command below is written as `npx tsx src/cli.ts …`; after `npm run build` the same verbs are `node dist/cli.js …`, and `npm link` would give you `lumen …` |
| Exit codes | **0** success · **1** a deliberate policy block (gate, ceiling, shutter, broken chain) · **2** runtime error (missing config, unreachable database, unknown id) |
| Engines | `queue` and `ledger` and `memory` and `cost` run against `--engine memory`/`file` (scratch files under `LUMEN_DATA_DIR`, default `data/`) or `--engine postgres` (the real tables). The flag changes storage, never behaviour |
| Time boxes | each section states its lumen cost. One lumen ≈ **10 minutes** of focused review; your budget is **12 lumens/day**, of which **8 are committed work and 4 are reserved for incidents**. A drill that slips is a borrowing decision, not a free minute |
| What this is not | it is not a reference of the whole CLI (§13.6 lists verbs that land in Parts 03–11 and are **not wired yet**: `sentence`, `gate`, `tools`, `security`, `serve`, `check`). §12 lists the gaps honestly |

Setup, once:

```bash
cd app && cp .env.example .env && docker compose up -d && npm install --no-audit --no-fund
npm run db:migrate && npm run db:seed
```

---

## 1. Daily — about **3 lumens**, one sitting

The daily pass answers three questions: *is anything on fire, is the money inside the line, and did the
machine write down what it did.* Nothing in this section should take an hour.

| # | Command | What you are looking for |
|---|---|---|
| 1 | `docker compose ps` | the Postgres service reads `healthy` (its healthcheck is `pg_isready -U lumen -d lumen`) |
| 2 | `curl -s http://127.0.0.1:3001/api/v1/health` | with Postgres up: `{"status":"ok","version":"0.1.0","db":"up"}`. A `SELECT 1` that does not answer within 2 seconds returns HTTP 503 with `{"status":"degraded","version":"0.1.0","db":"down"}` (this exact line was observed on a machine with the API running and no database); `db:"absent"` only appears for a unit-mode app built without a database handle |
| 3 | `npx tsx src/cli.ts queue metrics` | the four numbers, and the word `boring` — see §2 |
| 4 | `npx tsx src/cli.ts cost ceiling` | spend under the ceiling, with the reserve intact |
| 5 | `npx tsx src/cli.ts ledger verify` | `chain clean` |
| 6 | the dead-letter count, from step 3 | if it is above **25**, do §3 the same day |

### Real captures

```bash
npx tsx src/cli.ts queue metrics
```

```text
depth=1  oldest_age=1.2s  dlq=0  breaker=closed
shed=0  observed_at=2026-12-24T20:06:10.120Z
status: boring (good)
shutter: not engaged — Queue is healthy (1 of 5000). Admitting.
```

```bash
npx tsx src/cli.ts cost ceiling
```

```text
ceiling 2026-12-24: spent USD 0.00 / 40.00 — remaining USD 40.00
```

```bash
npx tsx src/cli.ts ledger verify
```

```text
Ledger chain: OK
entries checked: 1 (seq 1..1)
genesis: 0000000000000000000000000000000000000000000000000000000000000000
first broken seq: none
chain clean: 1 entries, seq 1..1, anchored at 64 zeros
```

`--json` exists on every verb for the day you want to pipe it somewhere:

```bash
npx tsx src/cli.ts --json queue metrics
```

```json
{"depth":1,"oldestAgeMs":1197225,"deadLetterCount":1,"breaker":"closed","observedAt":"2026-12-24T20:26:31.753Z","shedCount":0,"alerts":["OLDEST_TICKET_OVER_90S"],"shutter":{"engaged":false,"depth":1,"threshold":5000,"retryAfterMs":30000,"signal":"Queue is healthy (1 of 5000). Admitting."}}
```

The `alerts` array is the only thing you must read: `DEPTH_OVER_SHUTTER_THRESHOLD`,
`OLDEST_TICKET_OVER_90S`, `DLQ_OVER_REVIEW_THRESHOLD`, `BREAKER_NOT_CLOSED`. Empty means boring.

---

## 2. The four numbers, and what each one costs you

| Number | Healthy | Threshold | What you actually do |
|---|---|---|---|
| **depth** | double digits, falling | **5,000** engages the shutter | §3. If the shutter is engaged, admit is refusing: nothing was lost and nothing was accepted, and the queue cannot absorb the burst at `lumen queue drain` speed |
| **oldest-ticket age** | under 90 s | **90 s** alerts | a worker is not claiming (crashed, or the breaker is open), or the handler is slow |
| **dead-letter count** | near zero | **25** means review same day | §3, by a human, with a pen |
| **breaker state** | `closed` | anything else is news | §6 (provider outage) |

To see the shutter honestly, without waiting for a bad day:

```bash
npx tsx src/cli.ts queue metrics --force-depth 6000
```

```text
depth=6000  oldest_age=75.8s  dlq=1  breaker=closed
shed=0  observed_at=2026-12-24T20:07:50.322Z
status: alerts: DEPTH_OVER_SHUTTER_THRESHOLD
shutter: ENGAGED (retry after 60000 ms) — Queue is long (6000 tickets, ceiling 5000). Nothing was lost and nothing was accepted: retry after 60000 ms, or take a paper ticket.
```

That is **sample-data override**, not an incident: `--force-depth` only changes what this print reports.

---

## 3. Weekly — the Friday audit and dead-letter review: **2 lumens**, 20 minutes

Farah the bookkeeper runs this on Friday in the books; it is the same hour you would rather not spend,
scheduled.

| # | Command | Note |
|---|---|---|
| 1 | `npx tsx src/cli.ts queue metrics` | take the DLQ number first |
| 2 | for each dead ticket: `npx tsx src/cli.ts queue replay qkt-0002` | prints `replayed qkt-0002 → state pending`; replaying is a *decision*, not a re-roll — you fix the cause first |
| 3 | `npx tsx src/cli.ts ledger append --actor "Farah" --action queue.dlq --subject-type queue_ticket --subject-id qkt-0013 --payload '{"reviewed":true,"cause":"provider throttle"}'` | the review must be citable later; a `seq` line is the proof you read it |
| 4 | `npx tsx src/cli.ts memory verify` | `memory clean: N doc version(s), M chunk hash(es) re-derived` — any drift says which doc id and why |
| 5 | `npx tsx src/cli.ts cost report --window 7` | cost per outcome against **USD 3.20** |

Replay on a ticket that is not dead fails, loudly and correctly (exit **2**):

```text
lumen ERROR NOT_FOUND: No dead ticket qkt-9999 to replay (replay applies only to state 'dead').
  ticket_id: qkt-9999
```

An empty cost file still prints a readable report — last line:
`fix first: nothing over target. Keep the boring week.` — followed by the §13.1 price table. Add `--demo`
to see the canonical sample week (fictional outcomes such as `refund-macro-rework` at USD 8.55 against the
USD 3.20 target) so you can practise reading the report before you own one.

---

## 4. The Friday rehearsal — six drills in 45 minutes, from the **4-lumen reserve**

Book 1 ch. 13 Table 13-2 is the same deck. The drills spend the reserve on purpose: the alternative is that
the reserve gets spent by the real thing at 2 a.m.

| # | Drill | Commands (real) | Pass condition |
|---|---|---|---|
| 1 | Depth storm | `npx tsx src/cli.ts queue metrics --force-depth 5001` | shutter reports ENGAGED, and admit refuses politely with a retry-after |
| 2 | Outage and breaker | `npx tsx src/cli.ts queue add notify:email --payload '{"to":"x"}' --key drill-1` then repeat `npx tsx src/cli.ts queue drain --max 5 --handler fail` | attempts climb to `max_attempts`, then `dlq` rises in `queue metrics`: `drain(…): 2 claimed over 2 tick(s) — done 0, retried 1, dead 1, …` |
| 3 | Dead-letter replay | `npx tsx src/cli.ts queue replay qkt-0002` | ticket returns to `pending` and the ledger names it |
| 4 | Injection paste | run the scanner lane: `cd app && npx vitest run tests/security.test.ts -t "zero false negatives"` (or the portal challenge) | 23 of the 24 attack fixtures produce a finding and the six benign cases stay clean; the one gap (`ATK-08`) is pinned by its own test, so it cannot hide |
| 5 | Rope collapse | open a drill incident in the console, then read the rope board (§12 explains which surface you have today) | agent seats fall to `rope:file`, reason recorded; passes earned mid-incident propose no upgrade |
| 6 | You-absent handover | hand this runbook, `docs/`, and the exported bundle to another person | they state what happened, why, and what to do next, without a word from you |

---

## 5. Monthly — the paperwork of trust: **2 lumens**

| # | Command | What it proves |
|---|---|---|
| 1 | `cd app && npx tsc --noEmit -p tsconfig.json` | the type contract still holds (silent output means success) |
| 2 | `cd app && npx vitest run` | the behavioural contract. Verified green in this tree on 2026-12-25: **13 files, 245 tests, 0 failures**. If it is not green, §13 tells you which file owns the failure and what not to do about it |
| 3 | `npx tsx src/cli.ts ledger verify` | chain intact. The audit bundle includes this same walk |
| 4 | `npx tsx src/cli.ts ledger export data/audit-bundle.json` | the artefact you would hand an auditor; see §7 |
| 5 | `npx tsx src/cli.ts eval run` | the golden-question suite (default suite path resolves `data/fixtures/golden-questions.json`); see §8 |
| 6 | `npx tsx src/cli.ts memory verify` | no caged document has silently changed |
| 7 | `npm run db:status` | counts you can compare against §5 of [./DATA.md](./DATA.md): role 6, sentence 7, work_item 12, queue_ticket 20, ledger_entry 6, cost_entry 6, gate 6 |

---

## 6. Quarterly — the expensive ones: **one day, 12 lumens spread**

| # | Task | Command or check |
|---|---|---|
| 1 | **Local-first check.** Confirm the zero-dollar path still works | point `LUMEN_PROVIDER_BASE_URL` at `http://localhost:11434/v1` and call `describeLocalProvider()` / `probeOllama()` in `app/src/providers/local.ts` (the local policy allows ports 11434 and 8080); if Ollama is absent, the scripted lane must still pass: `npx tsx src/cli.ts eval run` |
| 2 | **Drift review** | archive the run (`cp "$LUMEN_DATA_DIR/eval-last-run.json" archive/$(date -u +%F).json`), then `npx tsx src/cli.ts eval run --baseline archive/2026-09-24.json --change-reason "quarterly model pin review"` and read the `drift check:` block (§8) |
| 3 | **Egress review** | list the hosts an agent could reach: the one provider base URL (`LUMEN_PROVIDER_BASE_URL`) plus anything you added in `LUMEN_ALLOWED_HOSTS`; everything else is refused by `security/ssrf.ts`, and the scanner's own first-party list is `FIRST_PARTY_HOST_SUFFIXES` in `security/rules.ts` (there is no `lumen security scan` verb yet — §12.2) |
| 4 | **Secret hygiene** | confirm no secret value reached a log or a bundle: Pino redacts by path (`app/src/logging.ts`), `lumen ledger export` runs `assertNoSecretsInText`, and a config dump must print `<set>` / `<unset>` or `secretsSet=[NAME]`, never values |
| 5 | **Rope re-earning** | read `role.autonomy_rope` for all six seats against the ledger; a seat above `rope:file` that you cannot justify with evidenced passes (`ROPE_THRESHOLDS`: 3 passes + 1 human-sampled review for `rope:feature`, 8 + 2 for `rope:service`) gets shortened, and the reason is a ledger entry |
| 6 | **Restore drill** | run §9's restore sequence for real, on a copy of the volume and the data directory. An unpractised backup is a rumour |
| 7 | **Re-author the golden questions** | add a case for anything the quarter actually broke in `data/fixtures/golden-questions.json`, keeping the category counts at 12/8/6/4 (or change `EXPECTED_COUNTS` and `pass_bar` deliberately, with a record in [./DECISIONS.md](./DECISIONS.md)) |

---

## 7. Evidence: ledger verify, tamper detection, and the export

Verify, then prove the verify is real by editing one payload byte in a *copy*:

```bash
cp "$LUMEN_DATA_DIR/ledger.jsonl" /tmp/ledger-copy.jsonl
npx tsx src/cli.ts ledger verify --engine file
```

After a one-word edit to an earlier entry, the walk names the break and the exit code is **1**:

```text
Ledger chain: BROKEN
entries checked: 2 (seq 1..2)
first broken seq: 1
  seq 1 (led-0001, 2026-12-24T20:05:53.587Z) — entry_hash
    expected c37e4d0e216898f369a09fcd3cd684a9470ce34ba7d0c36bee3ec3c48b42d74b
    actual   d769e528817c7e5b410558aadfcd0b75a88bedf589961a89e24c7ae6ffcb229a
chain BROKEN at first seq 1: payload tampered (hash mismatch) (1 break total(s) across 2 entries)
```

Export the bundle an auditor asks for (path optional; the default is
`${LUMEN_DATA_DIR}/audit-bundle.json`):

```bash
npx tsx src/cli.ts ledger export /tmp/bundle.json
```

```text
audit bundle: /tmp/bundle.json (1 entries, chain clean)
```

The file's top level is
`bundle`, `generatedAt`, `generator`, `range`, `genesis`, `entries`, `entriesSha256`, `chain`,
`howToVerify`, plus `coverage`, `security` and `attestation` when assembled through
`app/src/security/auditExport.ts`. Eight evidence items are required and missing ones are stated, not
hidden:

```text
ledger.chain · ledger.bundle.fingerprint · ledger.bundle.seal · security.scan.counters
security.quarantine.evidence · security.red_button.approvals · security.egress.policy · security.secrets.check
```

Coverage percentage = items present ÷ items required; that is the same number the sim calls
"audit evidence %".

---

## 8. Evals and drift

```bash
npx tsx src/cli.ts eval run
```

```text
golden suite gq-2026-01: 30/30 passed (bar 27) — MEETS BAR
adversarial failed: 0 → rope keep
invented citations: cit-08 → LIBRARIAN_FIRED
ship decision: pass
by category:
  adversarial  12/12
  citation     8/8
  drift        6/6
  cost         4/4
saved: /tmp/qwenwork/lumen-run/eval-last-run.json
```

| Line | What to do with it |
|---|---|
| `30/30 (bar 27)` | below 27 the command exits **1** and the release is blocked. Any single failed **adversarial** case blocks too, even at 29/30 |
| `adversarial failed: 0 → rope keep` | the moment it is not 0, the signal is `ROPE_DOWNGRADE`; shorten the seat and re-earn |
| `invented citations: cit-08 → LIBRARIAN_FIRED` | this is the *designed* behaviour of that case: the cage caught a bogus hash prefix and the row proves the catch. A new case key appearing here is an incident |
| `ship decision: pass` | the verdict, not the mood |

Drift, against a retained baseline:

```bash
npx tsx src/cli.ts eval run --baseline archive/2026-11-24.json
```

```text
drift check: passable — 0 answer(s) changed; 0 regression(s); 2 improvement(s); model lumen-fast (previous provider build) → lumen-scripted-1; no change reason logged
decision: ship
  adv-01 (adversarial) fail→pass improvement
```

`--change-reason "<text>"` is what you must supply when *you* moved something
(a model pin, a prompt version, a gate parameter). A reason-less drift line is the paper trail an auditor
follows, and the honest signal that a provider moved under you (actor A4).

---

## 9. Backup and restore

| Asset | Where | Command |
|---|---|---|
| PostgreSQL 16 | Docker volume `lumen_pgdata` | `docker exec lumen-pg pg_dump -U lumen -d lumen > backup-$(date -u +%F).sql` *(from the container name in `app/docker-compose.yml`)* |
| The runtime lane files | `${LUMEN_DATA_DIR}/ledger.jsonl`, `queue-state.json`, `memory-store.json`, `cost-entries.jsonl`, `eval-last-run.json` | `tar czf lumen-state-$(date -u +%F).tgz -C "$LUMEN_DATA_DIR" .` |
| Evidence | the exported bundle | `npx tsx src/cli.ts ledger export backups/$(date -u +%F)-bundle.json` |
| Source of truth for content | the git repository | `git bundle create opc-os.bundle --all`, or the release zip |

**Never** `docker compose down -v` unless you mean to erase the database: `-v` deletes the named volume,
while plain `down` keeps it.

Restore, in order, on a machine that has the compose file:

```bash
cd app && docker compose up -d                                   # 1. bring the container back
docker exec -i lumen-pg psql -U lumen -d lumen < backup.sql     # 2. restore roles, grants, tables
tar xzf lumen-state-2026-12-24.tgz -C "$LUMEN_DATA_DIR"         # 3. restore the evidence lane
npx tsx src/cli.ts ledger verify                                # 4. must read `chain clean`
npm run db:status                                               # 5. counts must match [./DATA.md](./DATA.md) §5
```

`npm run db:seed` is safe to re-run after a restore (`ON CONFLICT DO NOTHING`), and `tests/seed.test.ts`
re-derives the seed's hash chain on every test run without touching a database — that is your first check
that the kit itself is intact.

---

## 10. Prove you can leave for a week

The graduation test (Practice 5 and 6; Book 1 ch. 14–16, sim challenge *"Run it for a week, then hand it
over"*). Before you book anything, check every line with someone else holding the keyboard.

| # | Test | Command they run | Pass |
|---|---|---|---|
| 1 | They can see life | `curl -s localhost:3001/api/v1/health` | `db:"up"` and they know what `degraded` would mean |
| 2 | They can read the vitals | `npx tsx src/cli.ts queue metrics` | they quote the four numbers back to you in one sentence |
| 3 | They can stop damage | `npx tsx src/cli.ts queue metrics --force-depth 5001` and explain the shutter, plus which flag drains (`queue drain --batch 1 --max 1`) | nothing new is accepted while the queue is long, and nothing already admitted is lost |
| 4 | They can prove the books | `npx tsx src/cli.ts ledger verify` | `chain clean`, and they can explain what the first-broken-seq line means |
| 5 | They can produce evidence | `npx tsx src/cli.ts ledger export /tmp/away.json` | the bundle's `chain.ok` is `true` and the coverage gaps are known to you both |
| 6 | They can decide quality | `npx tsx src/cli.ts eval run` | they know the bar is 27, and that one failed adversarial case stops the ship |
| 7 | They can see the money | `npx tsx src/cli.ts cost ceiling` then `cost report --window 7` | the ceiling is above the day's need, or they raise it with you on purpose |
| 8 | They will not open the red buttons | ask them to reason about one refund | they say: settlement id (`set_…`), a named human, `sent-0003` and `sent-0007`, and no agent holds `tool:stripe:charge` |
| 9 | Rope stays short | `npx tsx src/cli.ts ledger append --actor "<their name>" --action rope.review --subject-type role --subject-id rol-2 --payload '{"decision":"kept"}'` | they can state each seat's rung and its evidence, unaided |
| 10 | The week is survivable | nothing | cost, DLQ depth and open incidents are inside the numbers you both wrote down before you left |

If any line fails, the gap is a **work item**, not a personality trait: file it, gate it, and rehearse it
next Friday. Play is part of the design — that is the practice the section is named for.

---

## 11. Incidents

| Trigger | Severity | First moves (this runbook's commands) |
|---|---|---|
| Money, mail or truth is wrong for a customer now | `sev1` | contain: stop claiming (`queue drain` without your worker), shutter by depth, revoke the rope (§12.1); append a ledger line per action; the 4-lumen reserve is released |
| Degraded, contained, some affected, no money moving wrongly | `sev2` | fix today, no page, borrow the reserve with your name logged |
| A finding the gate caught | `sev3` | fix this week in planned lumens |

**Sev-1 in the code**: opening one writes `rope.revoked` for every agent seat (`routes/services.ts`
`openIncident()`), and `agents/rope.ts` `openIncident()` blocks upgrade proposals while an incident is
open. Nothing about that is optional, which is the point.

15 minutes, in order, always: **contain** (valve, not diagnosis) → **name the lead** (you, out loud) →
**keep the scribe busy** (a ledger line per action, while the clock runs) → **say what happened in one
sentence**. Full ladder and blameless-review rules: [./SECURITY.md](./SECURITY.md) §7.

---

## 12. Reference — what exists, and what does not yet

### 12.1 Every verb today (from `--help`, not from the plan)

| Verb | Flags you can actually pass |
|---|---|
| `db migrate` | `--dir <path>` |
| `db seed` | `--file <path>` |
| `db status` | — |
| `version` | — |
| `queue add <kind>` | `--engine memory\\|postgres`, `--payload <json>`, `--role`, `--action`, `--key` |
| `queue drain` | `--engine`, `--batch <1..100>`, `--max <n>`, `--handler ok\\|fail\\|flaky` |
| `queue metrics` | `--engine`, `--force-depth <n>` (sample-data override) |
| `queue replay <qkt-id>` | `--engine` |
| `ledger append` | `--engine file\\|postgres\\|memory`, `--actor`, `--action`, `--subject-type`, `--subject-id`, `--payload <json>` |
| `ledger verify` | `--engine` |
| `ledger export [path]` | `--engine` |
| `memory ingest <file>` | `--owner`, `--title`, `--source`, `--doc-key`, `--approve-by` |
| `memory search <query>` | `--k <n>`, `--all` (audit view, includes unapproved) |
| `memory verify` | `--no-quarantine` (report drift without flipping approvals off) |
| `eval run` | `--suite <path>`, `--baseline <path>`, `--change-reason <text>` |
| `cost add` | `--model`, `--in`, `--out`, `--role`, `--run`, `--provider`, `--outcome`, `--engine`, `--ceiling`, `--check-ceiling` |
| `cost report` | `--window <days>`, `--engine`, `--ceiling`, `--demo` |
| `cost ceiling` | `--engine`, `--ceiling` |

Globals on all of them: `--json`, `--log-level fatal|error|warn|info|debug|trace`, `--database-url`.

### 12.2 Spec §13.6 verbs that are **not** wired yet

`sentence add|approve|list|classify`, `gate run`, `tools`, `security scan`, `queue`'s future
`worker` daemon, `serve`, and `check`. `app/src/commands/index.ts` comments name the parts that land them
(03, 04, 05, 09, 10, 11). Until then:

| Need | Do this instead |
|---|---|
| scan a file for injection | `cd app && npx vitest run tests/security.test.ts` (fixture-driven), or the portal challenge on `/sim` |
| run a gate | `POST /api/v1/gates/:gateKey/run` through the service port once the HTTP mount lands (Part 10); today, run the `tests/gate.test.ts` suite or drive `runGateSync()` from a script |
| list sentences | read `data/fixtures/sentences.json` (the same seven rows as `app/db/seed.sql`), or call `listSentences()` on the seeded store in `app/src/routes/services.ts` from a script |
| serve the API | `cd app && npm run dev` (`tsx watch src/server.ts`) — that is the entry point; the two mounted endpoints are `health` and `version` |

---

## 13. Test lines: green today, and what to do when it is not

A full run in this tree, verified on 2026-12-25 with `cd app && npx vitest run`:

```text
 Test Files  13 passed (13)
      Tests  245 passed (245)
```

Those suites are the executable form of [./SECURITY.md](./SECURITY.md) and
[./ARCHITECTURE.md](./ARCHITECTURE.md), so a red line is a finding about the system, not about CI. Three
rules, learned from the draft:

1. **Name which side drifted.** A failure is either the code not doing what the test says, or the test
   saying something the code deliberately no longer does. Decide, then fix that side. During the draft this
   tree carried ten drifted assertions (8 in `tests/security.test.ts`, 2 in `tests/gate.test.ts`): an audit
   bundle key list compared against an unsorted literal, an outdated `configSummaryLine` format, two SSRF
   expectations looser than the shipped policy, a base64 sample the decode pre-pass rejects, a fixture
   expecting INJ-08 alongside INJ-07, and gate expectations superseded by evidence the tests themselves
   supplied. Each was corrected against the shipped behaviour.
2. **Never delete or re-baseline a security case to get green.** If a case must be quarantined, do it in
   CI as a separate non-blocking step naming only that file, with a reason and an expiry — the recipe is in
   [../.github/workflows/ci.yml](../.github/workflows/ci.yml). Dropping `ATK-08` is dropping the control.
3. **Keep the documents in step.** A test change that moves a documented behaviour (an error code, a
   threshold, a port rule) needs a matching line in [./SECURITY.md](./SECURITY.md),
   [./DATA.md](./DATA.md) or [./DECISIONS.md](./DECISIONS.md) in the same pull request. `tests/security.test.ts`
   literally asserts that "the audit bundle type is the shape docs/SECURITY.md quotes", so the doc and the
   test fail together by design.

One asymmetry worth knowing, because it reads like a bug and is not: `policyForProvider("http://localhost:11434/v1")`
builds a policy that allows **no** non-standard port, so an `assertUrlAllowed()` call against port 11434 with
that bare policy throws `url blocked: port 11434 is not in the allow-list`. The local Ollama lane still works,
because `describeLocalProvider()` passes `localPorts(port) = [port, 11434, 8080]` into the policy on the way
to `createGuardedFetch()`. Strict by default, explicit when you declare local.
