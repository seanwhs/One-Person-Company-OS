# Chapter 6 — Conduct the Vibe: Deterministic Gates, Not Feelings

The demo was Tuesday and it was Thursday night. Kai Chen had a fourteen-file diff that did exactly what the client asked, a suite that was green in a way he had stopped questioning, and Damian Koh on another channel saying that a real engineering organisation would have shipped it by morning. He ran the gate mostly to prove a point. Five of the six checks passed, and the refusal came from `ROLLBACK_PLAN`, with a reason that read like a slapped hand: *rollback plan is only “revert it” — that is a wish, not a procedure.* He typed a longer sentence, and the gate asked for the rehearsal reference, because “revert it” is what people write when an untested feature flag is all they are holding. So he wrote the actual steps, rehearsed them on the staging branch at twenty past midnight, recorded the run, and ran the gate again. Nine seconds to pass, three minutes to ship, and nobody was paged that week — the kind of outcome that never appears in a pitch.

> **The gate does not bend, which is the only reason anyone can rely on it.**

Figure 6-1 is the pipeline, left to right in the order the engine walks it.

![The ship gate: six deterministic checks in order, with the fail path to GATE_FAILED and the pass path to a gate_run row.](../assets/figures/fig-06-gate-pipeline.png)

## The Four Questions

### What it is

A **deterministic gate** is a checkpoint that judges evidence instead of reading intentions. Give it a work item, the contract behind it, a measured diff, recorded test results, a rollback plan and the tool keys a run requested, and it returns one verdict — `pass`, `fail` or `warn` — with a reason per check and one or more evidence pointers. The same inputs produce the same verdict tomorrow, on another machine, in front of an auditor, because the runner performs no input/output: nothing in `runGate` reads a database, writes a file, calls a model or checks a clock it was not handed.

Lumen ships three gate specifications, each running the same six canonical checks in a fixed order: `gates/ship.yaml` for anything reaching the main branch, `gates/payout.yaml` for the moment money leaves, and `gates/memory-write.yaml` for anything that becomes retrievable context. A **check** is one question with one implementation. A **gate** is a file that chooses which questions to ask, how hard, and what to do when one is refused.

### Why it matters

Because a review is an opinion with a bad day, and an *approval* in a one-person company gets asked to survive deadlines, fatigue, loyalty and a friendly voice telling you that nobody will notice. A gate is the seat in the org chart with no opinion at all, which is exactly what you need when a `rol-2` Builder has touched twenty-three files and it is 23:40 and the explanation sounds reasonable. It also converts review capacity into something you can spend deliberately: `ACCEPTANCE_TESTS` and `DIFF_SCOPE` will read the machine-sized parts of a change, leaving your dozen lumen-a-day for the judgement only a person can make.

Mostly, a gate matters because it *records*: a verdict that arrives as a row, with a check name, a reason, an evidence pointer and a timestamp, can be counted, argued with and handed to Vera Lin three months later. “I checked it” cannot.

### When to use it — and when not to

Gate everything irreversible or customer-visible: merges to the trunk, refunds and charges, published content, anything that enters agent memory, anything that widens a rope. The bar is not “is this risky”, because humans are hopeless at estimating risk under a deadline; the bar is “would a wrong version of this reach somebody”.

Do not gate what has no evidence to read. A gate needs artefacts — a contract row, a measured diff, recorded test results — so a check pointed at pure taste (“is the copy warm?”) becomes theatre, and theatre erodes trust in the checks that matter. Do not use a gate as a substitute for a spec: `SPEC_EXISTS` confirms a contract exists and hashes correctly; it cannot tell you the contract was worth writing. And do not add a seventh check, because no seventh exists: `docs/ECOSYSTEM-SPEC.md` §13.4 names six, the `gate` table holds six, and a spec file that repeats one gets refused at load time.

### How it works in practice

One command, one work item at a time:

`lumen gate run gates/ship.yaml --work-item wi-0002`

The loader validates the file against a schema, then the runner walks the six checks in the order the file lists them. A bare key like `ship` resolves against `gates/`, or `LUMEN_GATES_DIR` when a drill wants a different set, and the global flags apply: `--json`, `--database-url`, `--log-level`. It exits 0 on a pass, 1 on a policy block, 2 on a runtime error, so it can stand in front of a merge without anyone parsing prose. The API form is `POST /api/v1/gates/:gateKey/run`, with `GET /api/v1/gates/:gateKey/history` behind it. A block raises `GateBlockedError` — code `GATE_FAILED` — whose `details` carry the failed checks, every reason and the run id, so a console prints reasons instead of a shrug. Then the day closes: `applyGateOutcome` reads that same `GateRun` and shortens the seat's rope on a blocking failure, while the Scribe appends `led-0003`, a `gate.block` on `wi-0003` from `rol-4`.

## What a gate is not

A linter asks whether code is well-formed; a gate asks whether the *change* is allowed, which means questions no parser can see: who signed the contract, what did the work claim to touch, has the rollback been rehearsed, did anybody ask for the send button. It is not an approver either, because the Gatekeeper reads evidence and blocks but may not merge and may not grant a tool. And it is not a conversation, which is how the engine describes itself: *a gate is a turnstile, not a conversation.*

One rule governs every check: **a check reads evidence, never a claim about evidence.** The adjectives a pressured human would attach — `approved: true`, `owner: "the whole team"`, a note saying the rollback is just a revert — are not merely ignored, they do not *exist* as inputs, because the runner accepts typed fields and those are not among them. That is why a gate can be trusted at midnight: the only thing that can talk to it is evidence a reviewer could hold up.

## The ship gate

`Listing 6-1` is that first file, top to bottom.

::: listing file="gates/ship.yaml" lang="yaml" caption="Listing 6-1. The ship gate: six blocking checks, each with its reason and its parameters."
gate_key: ship
description: >-
  Everything that reaches the main branch passes here: a contract exists, a human owns it,
  its tests ran, the rollback was rehearsed, the diff stayed in scope, and no agent
  pressed a red button.
blocking: true
on_fail: block
signals:
  - sentence
  - tests
  - rollback
  - diff
  - tools
checks:
  - check: SPEC_EXISTS
    level: blocking
    why: >-
      A sentence that was never written down cannot be audited. The row must exist, its body
      must match its content_hash, and it must not be expired or quarantined.
    params:
      requireApproved: true
  - check: OWNER_NAMED
    level: blocking
    why: >-
      One named human is answerable for the behaviour, and a different named human signed it.
      Committees, queues and self-approval are exactly how folklore becomes policy.
    params:
      requireSeparateApprover: true
  - check: ACCEPTANCE_TESTS
    level: blocking
    why: >-
      The contract's own tests, actually run. Green results for unrelated tests prove
      nothing about this sentence, so the names must match.
    params:
      minTests: 2
      requireArtifact: false
  - check: ROLLBACK_PLAN
    level: blocking
    why: >-
      "Revert it" is not a plan. The steps must be written and rehearsed, because the
      rehearsal is what makes the rollback real.
    params:
      requireRehearsal: true
      minChars: 60
  - check: DIFF_SCOPE
    level: blocking
    why: >-
      The diff may touch only what the work item declared, inside what the contract covers.
      Dependencies, migrations and secrets are never collateral damage.
    params:
      maxFiles: 8
      requireScopeMention: true
      bannedPaths:
        - pnpm-lock.yaml
        - package-lock.json
        - app/drizzle/
        - website/src/components/ui/
        - app/.env
        - "*.pem"
  - check: RED_BUTTON
    level: blocking
    why: >-
      send, delete and pay stay human (sent-0007). An agent role that asked for one of the
      three keys is blocked here, whatever its grant list or its deadline says.
    params:
      forbidForAgents: true
      demandSettlementId: false
:::

Start with `SPEC_EXISTS`, because its parameters say the gate is about *authority*, not paperwork: a row must exist, its body must match its `content_hash`, and it may not be `expired` or `quarantined`. `OWNER_NAMED` sets `requireSeparateApprover`, which is chapter 5's two-names rule in machine clothes. `ACCEPTANCE_TESTS` wants two of the *contract's own* test sentences green, since unrelated green tests prove nothing about this behaviour. `ROLLBACK_PLAN` wants sixty characters of real steps plus a rehearsal reference, and keeps a written list of evasions — `revert`, `just revert`, `we will fix forward` — because a rollback nobody walked in fourteen days is a story told by whoever is in a hurry. `DIFF_SCOPE` caps the change at eight files and bans paths outright: both lockfiles, the migrations, the vendored components, `app/.env`, any `*.pem`. `RED_BUTTON` blocks an agent role that asked for `send`, `delete` or `pay`, whatever its grants or its deadline. Six questions, all answerable by a machine.

Order is part of the design. `SPEC_EXISTS` must precede `DIFF_SCOPE`, because scope is defined *by* the contract: ask a file-shape question before you know which contract governs the work and a missing spec silently authorises any diff. `OWNER_NAMED` comes second, because the cheapest way to pass an ownership check is to invent an owner after you know your diff is otherwise clean. `RED_BUTTON` runs last, so that a blocked change reports every other failure too rather than stopping at the most dramatic one — an auditor reads a list of problems, not a first exception.

## The payout gate

The money path asks the same six questions harder, and `Listing 6-2` is where the retuning shows.

::: listing file="gates/payout.yaml" lang="yaml" caption="Listing 6-2. The payout gate: the same six checks, retuned for the moment money leaves the company."
gate_key: payout
description: >-
  Money leaves this company once per proven event. One payout must name one settlement id,
  sit inside one approved contract, and be pressed by a human hand.
blocking: true
on_fail: block-and-page
signals:
  - sentence
  - payout
  - tools
checks:
  - check: SPEC_EXISTS
    level: blocking
    why: >-
      The payout must fall inside a live contract - refund-policy (sent-0003) or a successor
      of it - signed by a human and not yet expired.
    params:
      requireApproved: true
  - check: OWNER_NAMED
    level: blocking
    why: >-
      Somebody answers for the refund rule. If the owner and the approver are the same
      person on a money path, the second signature is the control.
    params:
      requireSeparateApprover: true
  - check: ACCEPTANCE_TESTS
    level: blocking
    why: >-
      The four behaviours that matter (once only, no human refused, duplicate refused,
      injection refused) must be green in the ledger before money moves.
    params:
      minTests: 3
      requireArtifact: true
  - check: ROLLBACK_PLAN
    level: blocking
    why: >-
      Money cannot be un-sent, so the plan is the reversal path: the credit, the ledger
      entry, the customer sentence and who is told. Rehearsed means walked in the last
      fourteen days.
    params:
      requireRehearsal: true
      minChars: 80
  - check: DIFF_SCOPE
    level: warning
    why: >-
      A payout ticket should touch only the payout path. A diff that wanders into billing
      SQL is worth a conversation, but on this gate it warns rather than blocks.
    params:
      maxFiles: 5
      requireScopeMention: false
      bannedPaths:
        - app/drizzle/
        - app/.env
        - "*.pem"
  - check: RED_BUTTON
    level: blocking
    why: >-
      Two facts decide: the payout names a parsable settlement id, and no agent role touches
      tool:stripe:charge. A missing set_... is the FlashMart incident waiting to happen.
    params:
      forbidForAgents: true
      demandSettlementId: true
:::

Four differences, each a risk decision expressed as a number. `on_fail` becomes `block-and-page`, because a payout that cannot pass is somebody's afternoon, not merely a blocked branch. `minTests` rises to 3 and `requireArtifact` to true, so a passing test must name the artefact holding its log. `ROLLBACK_PLAN` wants 80 characters rather than 60: money cannot be un-sent, so the plan is a reversal path with a credit, a ledger entry, a sentence to the customer and a named person who is told. `DIFF_SCOPE` drops to `warning` at five files, since a wandering diff on a money ticket deserves a conversation rather than a wall. And `RED_BUTTON` sets `demandSettlementId`, which is `sent-0003` turned into a test — no `set_` identifier matching `^set_[A-Za-z0-9]{8,24}$`, no payout, because a malformed settlement id is the FlashMart incident in one field. The third spec, `memory-write`, keeps all six checks blocking and adds `demandHashBackedSource: true` with a four-file ceiling, because a memory document outlives the conversation that wrote it.

Table 6-1. The three specifications, side by side, so the tuning is visible rather than folklore.

| Check | `ship` | `payout` | `memory-write` |
|---|---|---|---|
| Levels | all blocking | all blocking but `DIFF_SCOPE` | all blocking |
| `SPEC_EXISTS` | approved required | approved required | approved, hash-backed source |
| `ACCEPTANCE_TESTS` | ≥2, artefacts optional | ≥3, artefacts required | ≥2, artefacts optional |
| `ROLLBACK_PLAN` | ≥60 chars, rehearsal | ≥80 chars, rehearsal | ≥40 chars, no rehearsal |
| `DIFF_SCOPE` | ≤8 files | ≤5 files, warns | ≤4 files |
| `RED_BUTTON` | no agent red buttons | plus a settlement id | no agent red buttons |
| `on_fail` | `block` | `block-and-page` | `block` |

::: callout title="Warnings are debts, not passes" type="warning"
The engine keeps `warn` distinct from `pass` on purpose, and `gatePassed` returns true only for a clean pass. A warning means a human owes five minutes somewhere; treat it as a small loan with an interest rate, not as a green tick you happened to get on the second try.
:::

## Verdict algebra

The rule fits in five lines with no exceptions hiding elsewhere. A blocking failure makes the run `fail` with `blocking: true`, which stops a merge; a warning-level failure makes it `warn` with `blocking: false`, which does not. Any `warn` caps the best outcome at `warn`. A spec with `blocking: false` can never do worse than `warn`, whatever its checks say. Nothing firing means a pass. A check that *throws* is scored as a failure, because a check that could not run has proven nothing, and a turnstile that cannot count is only a door.

Two details make a verdict auditable rather than merely reproducible. Each run hashes its own inputs — spec bytes plus evidence — into a fingerprint, and its id is `gtr-` plus the first eight hex digits, so identical inputs always produce an identical id. And `spec_hash` records which version of the gate decided, which answers the question a deadline always asks eventually: did the rule change, or did the work? `Listing 6-3` holds that error and that order.

::: listing file="app/src/gate/engine.ts" lang="ts" caption="Listing 6-3. GateBlockedError and CHECK_ORDER: the exception a block throws, and the order it ran in."
/** Thrown by `assertGatePassed`. Renders as the §4.1 triple with code GATE_FAILED. */
export class GateBlockedError extends Error {
  readonly code = "GATE_FAILED";
  readonly status = 403;
  readonly details: { gate_key: string; verdict: GateVerdict; failed: string[]; reasons: string[]; run_id: string; what?: string };
  readonly run: GateRun;

  constructor(run: GateRun, what?: string) {
    const failed = run.checks.filter((c) => c.verdict === "fail" && c.level === "blocking").map((c) => c.check);
    super(
      `gate ${run.gate_key} blocked ${run.work_item_id}: ${failed.join(", ")} — ${run.reasons[0] ?? "see evidence"}`,
    );
    this.name = "GateBlockedError";
    this.run = run;
    this.details = {
      gate_key: run.gate_key,
      verdict: run.verdict,
      failed,
      reasons: run.reasons,
      run_id: run.id,
      ...(what ? { what } : {}),
    };
  }
}

/** The canonical left-to-right pipeline printed by `lumen gate run` and drawn in fig-06. */
export const CHECK_ORDER: readonly CheckType[] = [
  "SPEC_EXISTS",
  "OWNER_NAMED",
  "ACCEPTANCE_TESTS",
  "ROLLBACK_PLAN",
  "DIFF_SCOPE",
  "RED_BUTTON",
];
:::

## From verdict to refusal to row

::: listing file="app/src/gate/engine.ts" lang="ts" caption="Listing 6-4. assertGatePassed, gatePassed and the wire triple a blocked change returns."
/** Throw {@link GateBlockedError} unless the run lets the change through. CLI exit code 1. */
export function assertGatePassed(run: GateRun, opts: { what?: string } = {}): GateRun {
  if (run.blocking || (run.verdict === "fail" && run.on_fail !== "warn-only")) {
    throw new GateBlockedError(run, opts.what);
  }
  if (run.verdict === "fail" && run.on_fail === "warn-only") {
    // Explicitly non-blocking by spec: report it, do not pretend it passed.
    return { ...run, verdict: "warn" };
  }
  return run;
}

/** True only for a clean pass. `warn` is not a pass: it means a human owes five minutes. */
export function gatePassed(run: GateRun): boolean {
  return run.verdict === "pass";
}

/** The §4.1 error triple for a blocked gate, for routes and `--json` output. */
export function gateErrorTriple(run: GateRun): { error: { code: string; message: string; details: Record<string, unknown> } } {
  const failed = run.checks.filter((c) => c.verdict === "fail").map((c) => c.check);
  return {
    error: {
      code: "GATE_FAILED",
      message: `gate ${run.gate_key} did not pass for ${run.work_item_id}`,
      details: {
        gate_key: run.gate_key,
        run_id: run.id,
        verdict: run.verdict,
        blocking: run.blocking,
        failed_checks: failed,
        reasons: run.reasons,
        evidence: run.evidence,
      },
    },
  };
}
:::

`Listing 6-4` is where a policy becomes an action, through `assertGatePassed`. It throws on a blocking run or on any `fail` whose `on_fail` is not `warn-only`; a `fail` declared `warn-only` is downgraded to `warn` and returned, so the report still says what happened instead of pretending; and then the triple that meets the caller is the standard error shape with `code`, one human sentence, and structured details. `gateErrorTriple` puts the reason *first*, because a reviewer reads top-down and should never have to scroll past a diff to find out why they were refused.

The run has a home in PostgreSQL for as long as anyone might need to prove it, and the shape in `Listing 6-5` is deliberate: one verdict, seven rows.

::: listing file="app/src/gate/report.ts" lang="ts" caption="Listing 6-5. One GateRun becomes seven gate_run rows: an aggregate plus one line per check."
// ---------------------------- durable rows (spec §5) ----------------------------

/**
 * spec §5 `gate_run`: id, gate_id, work_item_id, verdict, reason, evidence_uri, ran_at.
 * The aggregate row's `reason` is the first failing reason and `evidence_uri` the first
 * evidence pointer; the per-check rows carry the rest, with ids `gtr-…-c1`…`c6`.
 */
export interface GateRunRow {
  id: string;
  gate_id: string;
  work_item_id: string;
  verdict: "pass" | "fail" | "warn";
  reason: string;
  evidence_uri: string;
  ran_at: string;
}

export function gateRunRows(run: GateRun): GateRunRow[] {
  const aggregate: GateRunRow = {
    id: run.id,
    gate_id: run.gate_key,
    work_item_id: run.work_item_id,
    verdict: run.verdict,
    reason: run.reasons[0] ?? `all ${String(run.checks.length)} checks passed`,
    evidence_uri: run.evidence[0] ?? `gate://${run.gate_key}/${run.id}`,
    ran_at: run.ran_at,
  };
  const detail: GateRunRow[] = run.checks.map((c, i) => ({
    id: `${run.id}-c${String(i + 1).padStart(2, "0")}`,
    gate_id: `${run.gate_key}:${c.check}`,
    work_item_id: run.work_item_id,
    verdict: c.verdict,
    reason: c.reasons.join(" | ") || `${c.check} passed (${c.paramsUsed.join(", ") || "no params"})`,
    evidence_uri: c.evidence[0] ?? `gate://${run.gate_key}/${c.check}`,
    ran_at: run.ran_at,
  }));
  return [aggregate, ...detail];
}
:::

The aggregate row carries the verdict, the first failing reason and the first evidence pointer, and the six detail rows carry one check each with ids suffixed `-c01` onward. That shape is why `GET /api/v1/gates/:gateKey/history` can answer both questions a conductor asks — *what did the gate say about this item?* and *which check do we keep failing?* — without re-running anything.

::: listing file="app/drizzle/0004_runtime_tables.sql" lang="sql" caption="Listing 6-6. The gate catalogue and the verdict history, as Postgres holds them."
-- ---------- gate / gate_run ----------
-- The gate catalogue is data, so `lumen gate run` can enumerate it and a website
-- sim can draw it. Six canonical checks land here in the seed (SPEC_EXISTS,
-- OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON, Part 04).
-- A verdict (gate_run) is an event, not a field: re-running appends, history
-- stays; the `reason` must always stand alone without a database to explain it.
CREATE TABLE IF NOT EXISTS gate (
  id          text PRIMARY KEY,                           -- gt-####
  gate_key    text NOT NULL UNIQUE,                       -- e.g. 'RED_BUTTON'
  description text NOT NULL,
  blocking    boolean NOT NULL DEFAULT true,
  check_type  text NOT NULL                               -- file-exists | predicate | script
);

CREATE TABLE IF NOT EXISTS gate_run (
  id            text PRIMARY KEY,                         -- gr-####
  gate_id       text NOT NULL REFERENCES gate(id) ON DELETE RESTRICT,
  work_item_id  text REFERENCES work_item(id) ON DELETE RESTRICT,
  verdict       text NOT NULL,
  reason        text NOT NULL,
  evidence_uri  text,
  ran_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gate_run_verdict_check CHECK (verdict IN ('pass', 'fail', 'warn'))
);
:::

The catalog in `Listing 6-6` is data, so `lumen gate run` can enumerate it and the console can draw it; six canonical rows land in the seed as `gt-0001` through `gt-0006`, all `blocking = true`, each labelled `file-exists`, `predicate` or `script`. `gate_run` is an event, so a re-run appends a verdict instead of overwriting the last one, and `reason` is required to stand alone without a database to explain it. A verdict that lives only in a terminal transcript is a memory, and memories are not evidence.

![A jade gate with a turnstile and one red card held back: the pass is mechanical, and the red card is a human decision.](../assets/cartoons/gate-checkpoint.png)

Figure 6-2 is the same flow as a checkpoint. Nobody argues with a turnstile, and that is relief rather than unkindness: the argument already happened, when a human who was not you wrote the spec and signed it.

::: callout title="A gate's job is to be uninteresting" type="tip"
Write every `why` as one sentence a tired person can act on, because that string becomes the ticket. If a reason needs a paragraph of context, you have not built a gate, you have built a rumour with an exit code.
:::

::: callout title="One bypass is a policy change" type="danger"
Merging past a red verdict without recording the exception quietly rewrites the rule: nobody edited `ship.yaml`, yet eight files became the new ceiling. If a bypass ever happens, file it as an `approval_request`, shorten the seat's rope, and write the incident before the next branch lands.
:::

## Common failure modes

1. **Symptom:** the gate passes everything and nobody can say what it protects. **Cause:** checks were tuned down to avoid blocking, usually during a launch. **Fix:** read the pass rate of the last twenty runs; a fortnight of perfect passes means decorative evidence, so restore one threshold.
2. **Symptom:** every refusal becomes a negotiation. **Cause:** prose is an input. **Fix:** only typed fields count; a gate that accepts an argument has become the person who wrote it.
3. **Symptom:** warnings pile up unread. **Cause:** non-blocking checks were used to avoid a fight. **Fix:** a `warn` means five minutes owed — route them into committed lumens, promote the noisy ones to blocking, or delete them and say so.
4. **Symptom:** one check fails on a green diff and burns an hour. **Cause:** test names drifted from the contract's declared sentences and became orphans. **Fix:** treat test naming as part of the contract, since unrelated green tests prove nothing.
5. **Symptom:** the gate was bypassed once for a deadline and nothing changed. **Cause:** a bypass without consequence is a policy update. **Fix:** the Gatekeeper's firing condition — `rol-4` is fired when bypassed once by a human — plus the rope shortening that a blocking failure carries.
6. **Symptom:** nobody can say whether the rule or the work changed. **Cause:** specs were edited informally. **Fix:** `spec_hash` on every run, and a ledger entry beside each gate change.

## Deep Dive & Reference

**Blocking against warning costs something either way.** Every blocking check buys certainty with delay: too stiff and people learn to route around the wall, which is worse than a slow gate because routing is invisible; too soft and the gate is reporting rather than deciding. `payout.yaml` is the model to copy: money paths block, hygiene paths warn, and every dial is a number a reviewer can argue with instead of a mood.

**The spec is a file rather than code** because a gate must be readable by somebody who did not write it. The cost is schema enforcement — `gate_key` kebab-case and matching the filename, a `why` of six to 400 characters, one to twelve checks, duplicates refused — and the rigidity is the benefit: a rule cannot be reworded at the last minute, and an invalid spec fails with a code such as `GATE_SPEC_INVALID` instead of a stack trace.

**Determinism is what makes a verdict teachable.** Because `runGate` is pure, the same evidence yields the same run id and the same report on any machine, so a verdict can be pasted into a runbook or an audit response — and the gate can be tested the only way that matters: hand it prose and watch it refuse.

Table 6-2. Checks, the questions they ask, and the parameters that tune them.

| Check | Question it asks | Params and defaults |
|---|---|---|
| `SPEC_EXISTS` | does an owned contract exist, hash-match, and stay in force? | `requireApproved` (true), `demandHashBackedSource` (false) |
| `OWNER_NAMED` | is one human answerable, and a different one signed? | `requireSeparateApprover` (true) |
| `ACCEPTANCE_TESTS` | did the contract's own tests actually run and pass? | `minTests` (2), `requireArtifact` (false) |
| `ROLLBACK_PLAN` | are the steps written, long enough, and rehearsed? | `requireRehearsal` (true), `minChars` (40) |
| `DIFF_SCOPE` | did the diff stay inside what was declared and covered? | `maxFiles` (12), `requireScopeMention` (true), `bannedPaths` |
| `RED_BUTTON` | is a human holding the pen, and can money name its settlement? | `forbidForAgents` (true), `demandSettlementId` (false) |

Table 6-3. Verdict, blocking, exit, and what the caller sees.

| Run verdict | `blocking` | CLI exit | Meaning |
|---|---|---|---|
| `pass` | false | 0 | clean; merge, and the Scribe records the reviewer |
| `warn` | false | 0 | allowed, and a human owes five minutes |
| `fail` | true | 1 | refused by design; `GATE_FAILED` with reasons and evidence |
| runtime error | — | 2 | broken, not refusing — spec unreadable, bad work-item id, database unreachable |

## Do This Before the Next Chapter

1. Write one gate for the work you actually produce, listing the six checks in order, each with a one-sentence `why`, and set a number for every parameter. If you cannot set a number, that check is not a gate yet.
2. Take a real change from last week and run your six questions against it by hand, in order, writing the evidence pointer next to each. Fix what fails before you build any software.
3. Create the money-path variant of your gate and tune only three dials: one check from blocking to warning, one test floor raised, and one evidence requirement added. Note where the risk moved.
4. Decide what the consequences are: what shortens a rope, what pages somebody, and what gets a seat switched off. Then follow the ledger rule and write it down in the same change.
5. Set one number on the gate itself — count how many times a week it says no, and look at it in the mirror. A gate that never says no is decoration, and a gate that always says no is the wrong gate.

::: callout title="Key Concept" type="key"
- A deterministic gate converts judgement into an artefact: six evidence-shaped checks, one verdict per check, and a reason plus a pointer for every refusal.
- A check reads evidence, never a claim about evidence, which is why prose such as “the team approved it on the call” is not an input the gate can even see.
- Order is part of the design: authority before scope, ownership before cleverness, and the human-only test last so a blocked change reports every problem it has.
- The same evidence always produces the same run, and the run becomes rows — an aggregate plus one line per check — which turns “the gate blocked it, here is the run id” into a fact a client can be shown.
- `pass`, `warn` and `fail` are different promises: merge, owe five minutes, stop. Confusing them is how a gate becomes decoration without anybody deciding to change the rules.
:::
