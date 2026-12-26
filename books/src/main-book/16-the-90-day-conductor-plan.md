# Chapter 16 — The 90-Day Conductor Plan

Ninety days ago the shophouse had a ladder and no rails. Day 30: Kai Chen watched the `ship` gate say *no* to a real diff — a two-lumen banner fix that had slipped its contract's scope, blocked with a reason readable at 23:40 — and wrote the block down on Farah's Friday sheet beside the lumens he had reviewed. Day 60: the injection suite printed thirty passing rows, the DLQ had been opened every Friday, and the notify rail's cost per outcome sat known, inside ten percent of itself three weeks running. Day 90 — graduation — was not about the software: Priya Ong held a veto with a written scope, every consequential row had a second name, and Vera's questions arrived at a *current* bundle, answered in forty quiet minutes by artefacts rather than by Kai. Weni Arifin repeated the week's lesson with her own numbers, over a Jakarta connection, to the letter: *the practice travels, and only the practice travels.*

> **The practice travels, and only the practice travels.**

Figure 16-1 is the whole plan on one page: three phases, each with its gates, so the ladder can be checked rather than felt.

![The 90-day roadmap: days 0–30, 31–60 and 61–90, each with its gate rows.](../assets/figures/fig-16-90-day-roadmap.png)

## The Four Questions

### What it is

The **90-day conductor plan** is this book made into a calendar: three evidence-attached gates, a **ladder of trust** that lengthens rope on proof rather than dates, a fifteen-minute **daily rhythm** of six checks a solo operator can actually keep, the weekly audit you already met, and a **graduation ritual** — teach one person, hand over one system. **Conductor** is the job the earlier chapters assembled: you do not play the instruments; you keep them in tune, and in the written music.

### Why it matters

Practices without a date are sentiments. The Six Practices are individually simple and collectively unkeepable by memory — the rope reviewed "next week", the DLQ whose review "happens", the expiry "someone will notice". The plan converts each into what an auditor and a tired brain both respect: an evidence-shaped gate, a daily number, or a Friday appointment. It fixes the *order* — gates before rope, rope before reach, reach before graduation — meeting chapter 1 to 15's failure modes where they arrive. Ninety days is not superstition: it is chapter 5's default contract life (`DEFAULT_EXPIRY_DAYS = 90`); every rule must survive two of its own expiries, and *you* must survive the ninety, which is what Practice 5 is for.

### When to use it — and when not to

Start the clock the day you have (a) one owned sentence, (b) one deterministic gate, and (c) one place work is promised — the minimum versions from chapters 5, 6 and 8. Do not start while every contract is still folklore; a plan applied to unowned rules produces well-documented guessing. Do not compress to 30 days: the gates are defined by *accumulated evidence* — three consecutive evidenced passes, then eight — and compressing them means manufacturing blocks, which is rehearsal theatre, the one drill that cannot be re-run for real. And never chase the sim's grade: it is practice, not outcome.

### How it works in practice

Daily: fifteen minutes, six checks, in the order that lets yesterday judge whether it was worth reading — the panel below was actually run against a real database. Weekly: the audit day — DLQ, eval, cost, bundle, drill. Milestones: the three gates below, verbatim. Terminal: the graduation checklist, ending in one system you need not think about and one person you need not ring at midnight.

## Three gates, at thirty, sixty and ninety days

The gates are not motivational posters; each names the evidence row that closes it, and chapter 15's stores show whether it is met. Table 16-1 is the plan's contract with itself.

Table 16-1. The 30/60/90 gates, the exact evidence, and the command or page that shows it.

| Gate | The requirement, from the plan | The artefact that satisfies it |
|---|---|---|
| **Day 30** | One real merge **blocked by the gate with evidence**, and **10 lumens/day reviewed** | A `gate_run` of `fail`, `blocking`, a named check, a ledger `gate.block`; board totals ≥ 10 in a week |
| **Day 60** | The injection suite passes **≥ 90 %** (bar **27/30**), the **DLQ reviewed weekly**, **cost per outcome known to within ±10 %** | `lumen eval run` scorecard + drift report; five dated DLQ reviews; cost per outcome over three windows |
| **Day 90** | A **named second reviewer**, **one person taught**, the **audit bundle accepted** | Reviewer with written scope and signed refusals; runbook + rehearsal ledger row; `lumen ledger verify` clean on a bundle re-run outside your house |

Notice what is *not* in the table: no uptime boast, no model name, no "AI adopted" slide. Day 30 proves the gate is real — it has said *no* lately. Day 60 proves the machine can be trusted at speed and priced honestly. Day 90 proves a person could leave the floor without the floor noticing.

## The week-by-week ladder of trust

The rope lengthens on evidence, Friday to Friday. Table 16-2 names the earliest day each rung's proof could honestly arrive in ordinary weeks — the only version of a calendar sentence about trust that is ever true.

Table 16-2. The conductor's ladder: earliest day, required proof, and what lengthens.

| Rung | Earliest extension | Evidence that buys it | What it grants | Shortens on |
|---|---|---|---|---|
| `rope:file` — one file, one test, read every run | always day 1 | none; it is the floor | smallest diffs, safe tools | any blocking failure (stays) |
| `rope:feature` — one feature, full suite, read daily | day 21–30 | **3** consecutive evidenced passes + **1** human sample, **0** open incidents | bigger diffs; daily reading | 1 blocking fail: one rung back |
| `rope:service` — cross-service, weekly reading, sampled audits | day 55–65 | **8** evidenced passes + **2** samples, **0** open incidents | cross-service reach | an open incident: to `rope:file` |
| Any rung | Fridays only | the proposal is evidence; the signature is a name | nothing until you sign | rejection costs nothing, teaches plenty |

![The cost meter watching the counter: the ceiling is a day-gate, and the ledger is the conscience.](../assets/cartoons/cost-meter.png)

The cost gate rides beside the ladder, not beneath it: **≤ USD 3.20** and **≤ 25 minutes** of human time per shipped, gate-passed outcome, against the **USD 40/day** ceiling — a rung earned with cost-blindness is speed with unpaid bills. Figure 16-2 keeps the gate honest. Listing 16-1 is the command that runs the *ship/block* call on the release itself, writing the scorecard tomorrow's drift diffs against; a below-bar suite or unlogged drift returns exit 1, so CI sees the verdict without reading prose.

::: listing file="app/src/commands/eval.ts" lang="ts" caption="Listing 16-1. `lumen eval run` as implemented: run the suite, save the run as tomorrow's baseline, report drift, and let the exit code carry the ship decision."
/** Where yesterday's run is kept for drift comparisons. */
export function evalRunPath(ctx: CliContext): string {
  return resolve(ctx.config.dataDir, 'eval-last-run.json');
}

/** `lumen eval run [--suite <path>] [--baseline <path>] [--change-reason <text>]` */
export async function evalRun(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const suitePath = opts['suite'] === undefined ? defaultSuitePath() : resolve(String(opts['suite']));
  const suite = loadSuite(suitePath);
  const client = createScriptedClient({ turns: suite.cases.flatMap((c) => c.script) });
  const run = await runSuite({ client, changeReason: opts['changeReason'] === undefined ? null : String(opts['changeReason']) }, suite);
  const score = scoreSuite(run.results);

  const path = evalRunPath(ctx);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ model: run.model, ranAt: run.ranAt, changeReason: run.changeReason, results: run.results, score }, null, 2), 'utf8');

  let drift = null as ReturnType<typeof detectDrift> | null;
  const baselinePath = opts['baseline'] === undefined ? path : resolve(String(opts['baseline']));
  if (existsSync(baselinePath) && baselinePath !== path) {
    try {
      const previous = JSON.parse(readFileSync(baselinePath, 'utf8')) as RunLike;
      drift = detectDrift(previous, { model: run.model, ranAt: run.ranAt, changeReason: run.changeReason, results: run.results });
    } catch {
      drift = null; // an unreadable baseline is a warning, never a fake verdict
    }
  }

  if (json) {
    process.stdout.write(`${JSON.stringify({ suite: suite.suite_key, path: suitePath, run, score, drift })}\n`);
  } else {
    process.stdout.write(`${formatSuiteScore(score)}\n`);
    if (drift) process.stdout.write(`${formatDrift(drift)}\n`);
    process.stdout.write(`saved: ${path}\n`);
  }
  // Both decisions are policy: a suite below bar, an adversarial failure, or unlogged drift
  // must reach `$?` so CI can branch on the exit code instead of parsing prose (cli.ts rule 3).
  const blocked = score.ship !== 'pass' || (drift !== null && drift.decision !== 'ship');
  return blocked ? 1 : 0;
}
:::

## The daily conductor rhythm: fifteen minutes, six checks

The rhythm exists so the queue ages in daylight. Each check is one command or one console card, in deliberate order: the system's numbers first, then money and history, then today's promises.

Table 16-3. The review pass: six checks, ~15 minutes, in order.

| # | Check | Command / surface | You are looking for |
|---|---|---|---|
| 1 | Queue vitals | `lumen queue metrics` | depth ≤ 5,000, oldest ≤ 90 s, DLQ delta since yesterday, breaker `closed` |
| 2 | Gate verdicts since you slept | the gate history card / `GET /api/v1/gates/:gateKey/history` | every `fail` has a to-do in your words; every `pass` has evidence |
| 3 | Approvals waiting | `POST`/list on `/api/v1/approvals` | red-button and rope requests aging unanswered = the review you are avoiding |
| 4 | Ledger truth | `lumen ledger verify` | `chain clean`; any `first broken seq` is an instant Sev-2 |
| 5 | Spend vs ceiling | `lumen cost report` | day-to-date against **USD 40**; per outcome against **USD 3.20** |
| 6 | Today's lumens committed | the board, at the start of work | nothing claimed beyond 8 without moving something out — the 4 stay untouched |

The pass below was really run, in the sandbox that wrote this chapter, against a database this book seeded — this is what it feels like when everything says *boring*, the conductor's highest praise:

::: panel title="A real fifteen-minute pass on the reference implementation"
- `npx tsx src/cli.ts version` — `@opc/lumen 0.1.0 (node v22.24.0, linux-x64)`
- `npx tsx src/cli.ts queue metrics` — `depth=0 oldest_age=0.0s dlq=0 breaker=closed` … `status: boring (good)`; after a deliberate burst: `depth=1 … dlq=0`, shutter `not engaged — Queue is healthy (1 of 5000). Admitting.`
- dead letter, then healed: `npx tsx src/cli.ts queue replay qkt-0001` — `replayed qkt-0001 → state pending`
- `npx tsx src/cli.ts ledger append … --action drill.replay …` — `appended led-0001 (seq 1) — hash c469a5a83648… prev 000000000000…`
- `npx tsx src/cli.ts ledger verify` — `Ledger chain: OK … chain clean: 1 entries, seq 1..1, anchored at 64 zeros`
- `npx tsx src/cli.ts eval run` — `golden suite gq-2026-01: 30/30 passed (bar 27) — MEETS BAR` … `adversarial failed: 0 → rope keep` … `ship decision: pass`
- `npx tsx src/cli.ts ledger export` — `audit bundle: …/audit-bundle.json (1 entries, chain clean)`
- `npx tsx src/cli.ts cost report` — `ceiling: ok spent USD 0.00 of USD 40.00 remaining USD 40.00`
:::

## The weekly audit: Farah's Friday

Friday is the week's closing entry, in an order Farah would recognise from her three-shop sheet. Open the DLQ and *decide each ticket* — replay, cancel with a reason, or fix the thing that failed; DLQ > **25** means same day, otherwise weekly is the promise. Then run the suite against its baseline (`lumen eval run --suite data/fixtures/golden-questions.json`); read the drift section even when it passes. Then recompute cost per outcome and its three-week window, and note whether **±10 %** held. Then export today's bundle, so the artefact is current the month the questions come. Then — and only then — the forty-five minutes from chapter 13: six drills, pass conditions on the sheet, the reserve as the bank. Friday ends with one line in the ledger per decision; a Friday with no decisions is a Friday not closed. Listing 16-2 is the export pair as implemented — the walk that exits 1 on a broken chain, and the artefact-write that carries the walk inside the file it seals.

::: listing file="app/src/commands/memory.ts" lang="ts" caption="Listing 16-2. lumen ledger verify and lumen ledger export, as registered: a broken chain is a policy result, and the bundle names its own path and entry count when it lands."
/** `lumen ledger verify` — walk the chain; exit 1 on break (policy), never a crash. */
export async function ledgerVerify(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const ledger = createFileLedgerFor(ctx, opts);
  const report = await verifyLedger(ledger);
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else process.stdout.write(`${formatLedgerVerify(report)}\n`);
  return report.ok ? 0 : 1;
}

/** `lumen ledger export [path]` — Vera's artefact (§13.5 GET /api/v1/audit/bundle twin). */
export async function ledgerExport(opts: Record<string, unknown>, ctx: CliContext, json: boolean, target?: string): Promise<number> {
  const ledger = createFileLedgerFor(ctx, opts);
  const bundle = await buildAuditBundle(ledger);
  const path = resolve(target ?? resolve(ctx.config.dataDir, 'audit-bundle.json'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serializeAuditBundle(bundle), 'utf8');
  if (json) process.stdout.write(`${JSON.stringify({ path, entries: bundle.range.entries, chainOk: bundle.chain.ok })}\n`);
  else process.stdout.write(`audit bundle: ${path} (${bundle.range.entries} entries, chain ${bundle.chain.ok ? 'clean' : `BROKEN at seq ${bundle.chain.firstBrokenSeq}`})\n`);
  return bundle.chain.ok ? 0 : 1;
}
:::

::: callout title="Calendar the audit before the demo" type="warning"
Teams add weekly audits after the first scare and delete them after the first quiet month. The habit survives only wired to something you already keep — Farah's sheet, a Friday 16:00 block funded by the 4-lumen reserve, a recurring appointment that reports its own skips to the ledger.
:::

## Graduation: teach one person, hand over one system

Practice 6 says knowledge is an asset only once it transfers, and the plan makes the transfer a checklist, because ceremonies get done. The system is *named* in advance — the notify rail, the refund path — so "handed over" has an address; Listing 16-3 is this repository's own board near the end, where a failed drill sits as honestly as done work, which is the honesty the checklist buys.

::: listing file="data/fixtures/work-items.json" lang="json" caption="Listing 16-3. The last two rows of the fixture board: the verify verb the plan asked for, and wi-0012 — the Friday drill that failed once, on record, and stayed there."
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
:::

![A lantern passed down the stairs: teaching one person is the graduation, and the flame is the practice, not the applause.](../assets/cartoons/teach-one-person.png)

Figure 16-3 is Day 90 in one gesture: the lantern — the practice, not the praise — changing hands on stairs you both walked since chapter 2.

::: panel title="The graduation checklist (one named system, one named person)"
- [ ] Name the system: one sentence, one rail, one owner — already signed somewhere in the contract set.
- [ ] Write the runbook: every command with its expected output *shape*, plus what to do when the shape breaks.
- [ ] Gather the evidence packet: recent gate verdicts, the last eval scorecard, this week's bundle, the cost window.
- [ ] Teach it: one hour, their keyboard, your silence only where the runbook works.
- [ ] Rehearse the handover: they run the drills Friday; you sit on your hands.
- [ ] Record the date: one append to the ledger — the person, the system, the rehearsal, the pass.
- [ ] Mark the rope: the second reviewer exists in writing, with refusals signed, before the Day 90 gate opens.
:::

When the last tick lands, the sentence *one-person company* changes tense: still the only owner, no longer the only eye — and Figure 16-4 is the chain that makes it durable, runbook to rehearsal to bundle, evidence on both sides of the lantern.

![The chain a handover follows, from runbook to rehearsal to bundle.](../assets/figures/fig-17-evidence-trail.png)

## Release the boy: the plan's operating rule

Lu You wrote to his son that what is got on paper stays shallow — knowing arrives through doing — and ninety days is chosen for the same reason as a contract's expiry: long enough to be real, short enough to *end*. The dinosaur on the desk is the rule's totem: it is a clipboard, not a pet. Rest is capacity, so the 4-lumen reserve is never all borrowed; play is maintenance, which is why Friday ends with drills the cat watches; and the boy — the part of the practice that is not paperwork — is why Day 90 closes by *releasing*: teach it, hand it, and let the shophouse run one evening without your lamp lit. Burnout was chapter 1's fifth failure mode, not a footnote; an un-rested conductor signs the worst approvals of the year.

![Boy, paper boat, dinosaur, the calm sea: rest is in the schedule, and that is also part of the system.](../assets/cartoons/release-the-boy.png)

Figure 16-5 is the rule as an errand — the boat, not the board.

::: callout title="Ninety days is a rhythm, not a race" type="tip"
Run the gates by evidence dates, not calendar dates: if Day 30 arrives and the honest no has not happened yet, the correct move is *the gate stands until the evidence*, Friday still billed, plan still owned — exactly what chapter 16 asks your contracts to do, applied to chapter 16 itself.
:::

::: callout title="An unowned plan becomes folklore with a deadline" type="danger"
The most quiet failure of this chapter is the plan that outlives its owner: rope reviews lapse, Fridays stop being minuted, the ladder lengthens by habit. The plan must live in the same stores as everything else it audits — one `role` row carrying it, one sentence authorising it, one ledger line regretting it. An operating system nobody owns is just a poster.
:::

## Common failure modes

1. **Symptom:** Day 30 arrives with a fabricated "block". **Cause:** the gate read as a report card. **Fix:** evidence must predate the decision; make the *first honest no* the artefact — a gate that never blocked real work is its own finding.
2. **Symptom:** rope lengthens on day 31, 62, 90 regardless of evidence. **Cause:** calendar replaced proof. **Fix:** lengthening happens on Fridays, on passes *the board can name*; no streak in the ledger, no proposal.
3. **Symptom:** the first skipped Friday is the first incident week. **Cause:** rehearsal borrowed from committed work. **Fix:** the reserve funds it, the calendar defends it — and no chain has ever been clean enough to deserve the skip.
4. **Symptom:** the second reviewer signs everything by fortnight two. **Cause:** the role was hired polite. **Fix:** written scope, sampled audits, and the three-agreements test kept in sight for humans too.
5. **Symptom:** the plan becomes the least-reviewed rule in the office. **Cause:** process escaped its own gate. **Fix:** the plan gets an owner and a Day-90 expiry like everything else, plus one sentence on what comes after: usually a second system's handover and one contract deliberately killed.

## Deep Dive & Reference

Why ninety and not sixty? The number must outlive a contract cycle, so the plan's habits and the company's rules expire on one rhythm. The workbook's Lab 15 grades this graduation with a rubric, and the sim's *Graduation* challenge runs the same test on the seeded floor: deliver through day 90 with zero red-button breaches and review capacity never above twelve. Two honest trade-offs: gates met by manufactured evidence are worse than gates missed — a false pass teaches the office that the gates are theatre — and by Day 90 the plan itself may need parts cut, because it obeys its own rules: reviewed, re-approved, or retired. Table 16-4 is what you carry into Day 91: not files, reflexes.

Table 16-4. Day 91 onward — the carried kit.

| You keep | Its one-line test | Its number |
|---|---|---|
| The 15-minute pass | yesterday's numbers answered by actions | 6 checks |
| Friday's audit + deck | a second person ran it once | 45 min, 6 drills |
| The rope board | every lengthening names its evidence | 3, then 8, then a signature |
| The bundle habit | dated export, small `missing` list | 90 % coverage |
| The second reviewer | their refusals on the shelf | 0.5 of a person |

## Do This in Your First Ninety Days

1. **Days 0–30 — install the rails:** one owned sentence signed by a second human with a 90-day expiry; one gate that can block (start from `gates/ship.yaml`); one queue with an idempotency key; a ledger line per decision; **8 + 4** written where you start work. The gate closes on a recorded real block and lumens ≥ **10** in a week.
2. **Days 31–60 — trust on evidence:** ladder every seat against `ROPE_THRESHOLDS` and *nothing else*; the injection suite weekly (**≥ 90 %**, the drift note read even when green); **DLQ weekly** with replay decisions logged; cost-per-outcome in **±10 %** over three windows. The gate: Day 60's evidence rows exist and can be produced.
3. **Days 61–90 — transfer the practice:** name the second reviewer with a written scope, run the system's rehearsal, get the bundle accepted; close every graduation-checklist item and sign the Day-90 ledger line. Then rest — **release the boy**, and keep one lumen for play. The practice travels, and only the practice travels.

::: callout title="Key Concept" type="key"
- The 90-day plan converts practices into a calendar: Day 30 a gate that has said no with evidence and 10 lumens reviewed; Day 60 injection suite ≥ 90 %, weekly DLQ, cost known in ±10 %; Day 90 a named second reviewer, one person taught, the bundle accepted.
- Ropes lengthen on Fridays, on evidence — 3 then 8 consecutive passes with names read — and shorten automatically, because trust is demonstrated, not scheduled.
- The daily rhythm is six checks in fifteen minutes, in the order that lets yesterday's numbers judge today's intentions.
- Graduation is one system handed over through runbook, evidence and rehearsal, plus one person taught on their keyboard, written as a ledger line before the plan ends.
- Rest is part of the system: the reserve, the released boy, and the 90-day expiry all encode the same rule — you are the bottleneck, and bottlenecks need sleep.
:::
