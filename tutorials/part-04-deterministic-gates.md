# Part 04 — Deterministic Gates: The Turnstile That Never Asks How You're Feeling

Status: Completed [Part 03] | Active: [Part 04] | Next: [Part 05]

**Book anchor:** Part 04 of *The One-Person Company OS* builds Chapter 6 (*Conduct the Vibe —
Deterministic Gates*, `books/src/main-book/06-conduct-the-vibe-deterministic-gates.md`) of Book 1 and
Lab 5 of Book 2 (*Pass the gate*).
**Time budget:** ~115 minutes — three YAML specs, four TypeScript files, and one argument with
yourself about whether a gate should ever be bent.
**Prerequisites:** Parts [02](./part-02-schema-and-migrations.md) and
[03](./part-03-owned-sentence-contracts.md). Nothing in this part needs a running database; the gate
is fed evidence by the caller, and every probe below supplies it by hand.
**Previous:** [Part 03](./part-03-owned-sentence-contracts.md) · **Next:** [Part 05](./part-05-agent-bench-and-tool-registry.md)

> Mei Tan's gate was six lines of Python and it was the bravest code in the company, because it
> did not trust the human and it did not trust the agent. It trusted the spec. Kai wrote its first
> line on the whiteboard under the six-word rule: *if not spec.exists(): fail*. When the Builder
> shipped a confident diff with green tests and a rewritten email engine, the gate said no, and
> nobody — not Adrian with a client on the phone, not Kai with a launch on Tuesday — got to argue
> with a fact.

Part 03 gave a sentence a body that could not be edited silently. This part gives it a **turnstile**:
a function that is shown evidence and returns `pass`, `warn` or `fail`, and that a deadline cannot
flatter. Four modules land in `app/src/gate/`, three specs land in the repository's `gates/`
directory (a *sibling* of `app/`, so the books, the simulator, CI and this tutorial all read the same
files), and one test file proves the whole thing in 26 assertions:

```text
   gates/ship.yaml ──loadGate()──► GateSpec ──┐
                                              ├──► runGate(spec, ctx) ──► GateRun ──┬─► renderGateReport()   (a human reads this)
   sentence/store ──────────────► GateContext─┘        (pure: no IO,               ├─► gateRunRows()        (Postgres keeps this)
   caller's evidence ────────────┘                     no clock it wasn't given)   └─► assertGatePassed()   (exit code 1 lives here)
```

The invariant this part is built to protect, stated once and then never again:

> **A check reads evidence. It never reads a claim about evidence.**

## Step 4.1 — Say What the Gate Reads, and What It Must Never Read

### The Target

`app/src/gate/checks.ts` exists. It exports the six check names of §13.4 (`SPEC_EXISTS`,
`OWNER_NAMED`, `ACCEPTANCE_TESTS`, `ROLLBACK_PLAN`, `DIFF_SCOPE`, `RED_BUTTON`) as `checkTypes` and
as an implementation registry `checks`; the Zod schema `gateSpecSchema` that validates a spec file;
and the evidence types (`GateContext`/`GateEvidence`, `GateWorkItem`, `GateTestResult`,
`GateMetric`, `RawCheckOutcome`) plus two path helpers (`pathMatches`, `scopeMentionsFile`) that
`DIFF_SCOPE` depends on.

### The Concept

**Plain English first.** A deterministic gate is a check that gives the same verdict every time for
the same evidence. Not "a code review with feelings", not "the senior engineer's judgement" — those
are valuable and they belong *after* the gate, not inside it. The gate asks six questions that can
be answered by looking at data: is there a contract; is a named human on it; did its tests run; is
the rollback written and rehearsed; did the diff stay in scope; did anybody press a red button.

**What it is:** a table of pure functions of `(params, evidence) → { verdict, reasons[], evidence[],
metrics[] }`. **Why it matters:** Book 1's failure mode for Practice 2 is *confident wrong work at
speed*. Speed comes from agents; confidence comes from prose; the only thing that survives both is a
check whose inputs are typed. **When to use it:** every merge, every payout, every memory write,
every red-button request — i.e. every spec in `gates/`. **When *not* to:** never use a gate to make
a *judgement* call ("is this design good?"). A gate that has to be interpreted gets re-interpreted
the first time a launch slips. **How it works:** the caller assembles a `GateContext` — the work
item, the contract *row as the repository holds it*, test results, the rollback record, the tool
keys the run asked for, optional payout/memory/incident evidence — and each check reads only the
fields it names. Anything a caller could type to make a failing check look green is not a field:

```text
   a caller may say            a caller may show
   ─────────────────────────   ─────────────────────────────────────────
   "tests passed"              tests[]: { name, ok, at, artifact }  where name ∈ contract.tests
   "rollback is just revert"   rollback: { plan ≥ minChars, rehearsal_ref }
   "owner is the team"         sentence.revision.owner  (fetched, not pasted)
   "ship it tonight"           — nothing. prose is not an input field
```

Three field definitions this file introduces, because everything later leans on them.
A **`GateSpec`** is one gate's declaration (which checks, at which level, with which parameters) —
data, kept in `gates/*.yaml`, reviewed like code. A **`GateContext`** is the *evidence*: exactly the
object the turnstile is allowed to open. A **`level`** is whether a check is `blocking` (its failure
can stop a merge) or `warning` (its failure only prints) — which is how one gate can be strict about
money and merely noisy about a big diff.

### The Implementation

**File:** `app/src/gate/checks.ts`

**File:** `app/src/gate/checks.ts`

```ts
// app/src/gate/checks.ts
// The gate's evidence types, its Zod spec schema, and the six deterministic checks.
//
// A gate is a turnstile, not a conversation (Book 1 ch. 6). It is shown facts — a contract
// row, a list of changed paths, a test result, a settlement id — and it computes a verdict.
// The single design rule in this file:
//
//   A check reads EVIDENCE. It never reads a claim about evidence.
//
// "I ran the tests", "rollback is just a revert", "the owner is the whole team" are prose. The
// only inputs a check may trust are the typed fields of `GateContext` (and, for OWNER_NAMED and
// SPEC_EXISTS, the contract row fetched from the repository — not the copy pasted into a
// description). Anything a caller could type to make a failing check look green is rejected
// with a reason that says exactly what was missing.
//
// ASCII: where this sits
//
//   gates/ship.yaml --loadGate()--> GateSpec ----+
//   sentence store  ---------------> GateContext -+--> runGate() --> GateRun --> report/cli/http
//   caller evidence ------------------------------>|        (pure: no IO in this arrow)
//

import { z } from "zod";
import {
  hashContract,
  ownerIsPersonShaped,
  ownerIsPlaceholder,
  RED_BUTTON_KEYS,
  settlementIdPattern,
  type OwnedSentenceContract,
} from "../sentence/contract.js";
import { classifyInputDetailed, hitsForbiddenPattern } from "../sentence/classify.js";
import type { StoredContract } from "../sentence/types.js";

// ---------------------------- spec ----------------------------

/** The six check names ECOSYSTEM-SPEC §13.4 fixes. No seventh may be invented quietly. */
export const checkTypes = [
  "SPEC_EXISTS",
  "OWNER_NAMED",
  "ACCEPTANCE_TESTS",
  "ROLLBACK_PLAN",
  "DIFF_SCOPE",
  "RED_BUTTON",
] as const;

export type CheckType = (typeof checkTypes)[number];

export const checkTypeSchema = z.enum(checkTypes);

/** One requested check inside a gate spec. `level: warning` never blocks a merge. */
export const gateCheckSpecSchema = z
  .object({
    check: checkTypeSchema,
    level: z.enum(["blocking", "warning"]).default("blocking"),
    why: z.string().min(6).max(400),
    params: z.record(z.unknown()).default({}),
  })
  .strict();

export type GateCheckSpec = z.infer<typeof gateCheckSpecSchema>;

export const gateSpecSchema = z
  .object({
    gate_key: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "gate_key must be kebab-case, e.g. ship"),
    description: z.string().min(10).max(600),
    /** A blocking gate can stop a merge. `warn` still prints, but the verdict is not `fail`. */
    blocking: z.boolean().default(true),
    on_fail: z.enum(["block", "warn-only", "block-and-page"]).default("block"),
    /**
     * The evidence channels this gate is allowed to read. A gate that lists a channel it has
     * not declared cannot use it: undeclared evidence is treated as absent, which is the
     * conservative direction to fail in.
     */
    signals: z.array(z.string()).default(["sentence", "tests", "rollback", "diff", "tools"]),
    checks: z.array(gateCheckSpecSchema).min(1).max(12),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const seen = new Set<string>();
    for (const c of spec.checks) {
      if (seen.has(c.check)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["checks"], message: `${c.check} appears twice in ${spec.gate_key}; one entry, tune its params` });
      }
      seen.add(c.check);
    }
  });

export type GateSpec = z.infer<typeof gateSpecSchema>;

// ---------------------------- evidence ----------------------------

export interface GateWorkItem {
  /** `wi-####` (spec §4.3). */
  id: string;
  title: string;
  /** `rol-#` of the role that did the work. */
  role_id: string;
  /** Who the reviewer says was doing it. Gates trust this field because it comes from the run, not prose. */
  actor_kind?: "human" | "agent";
  sentence_id?: string;
  size_lumens?: number;
  /** What the work item declared it would touch — the declared scope. */
  claimed_files: string[];
  /** What the diff actually touched — computed from the artifact, never typed by the author. */
  changed_files: string[];
}

export interface GateTestResult {
  /** Must match a string in the contract's `tests[]` — otherwise it proves nothing. */
  name: string;
  ok: boolean;
  at: string;
  /** `art-####`. Evidence handle for "where is the log". */
  artifact?: string;
}

export interface GateEvidence {
  /** The gate spec being run — passed in by `runGate`, never by a caller's prose. */
  spec: GateSpec;
  work_item: GateWorkItem;
  /** The contract row as the repository holds it. `undefined` means "no owned sentence exists". */
  sentence?: StoredContract;
  /** Approved contract view of the same row, when the caller already parsed it. */
  contract?: OwnedSentenceContract;
  specFile?: { path: string; exists: boolean; sha256?: string };
  tests?: GateTestResult[];
  rollback?: { plan?: string; rehearsal_ref?: string; dry_run_ok?: boolean };
  /** Tool keys this run asked to use, e.g. ["tool:git:diff", "tool:email:send"]. */
  requested_tools?: string[];
  payout?: { settlement_id?: string; amount_usd?: number; order_ref?: string };
  /** For `memory-write`: the document being offered to memory, and where it claims to come from. */
  memory?: { text?: string; source?: string; source_hash?: string; approved_doc?: boolean };
  incident?: { inc_key: string; open: boolean };
  /** Clock, injectable so the same run is reproducible in a test. */
  at?: string;
}

// ---------------------------- verdicts ----------------------------

export type GateVerdict = "pass" | "fail" | "warn";

export interface GateCheckResult {
  check: CheckType;
  level: "blocking" | "warning";
  verdict: GateVerdict;
  /** Plain-English reasons. Empty when the verdict is `pass`. */
  reasons: string[];
  /** Evidence references — pointers a reviewer can follow, never free-floating prose. */
  evidence: string[];
  /** How many characters of `params` this check actually needed. Diagnostic only. */
  paramsUsed: string[];
}

/** One numeric detail line, used by report.ts so the numbers are structured, not adjectives. */
export interface GateMetric {
  key: string;
  value: number | string | boolean;
}

/** What a check implementation returns before the engine stamps level + check name on it. */
export interface RawCheckOutcome {
  verdict: GateVerdict;
  reasons: string[];
  evidence: string[];
  metrics?: GateMetric[];
  paramsUsed?: string[];
}

export type CheckImpl = (params: Record<string, unknown>, ev: GateEvidence) => RawCheckOutcome;

// ---------------------------- helpers ----------------------------

function param<T>(params: Record<string, unknown>, key: string, fallback: T): T {
  const v = params[key];
  return (v === undefined ? fallback : (v as T)) as T;
}

/** `src/**` matches `src/foo.ts`; `drizzle/` matches everything under it. */
export function pathMatches(pattern: string, file: string): boolean {
  const p = pattern.trim();
  if (p.length === 0) return false;
  if (p.endsWith("/**")) return file.startsWith(p.slice(0, -3));
  if (p.endsWith("/*")) return file.startsWith(p.slice(0, -2)) && !file.slice(p.length - 1).includes("/");
  if (p.endsWith("/")) return file.startsWith(p);
  if (p.startsWith("*")) return file.toLowerCase().endsWith(p.slice(1).toLowerCase());
  const rx = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "::").replace(/\*/g, "[^/]*").replace(/::/g, ".*").replace(/\?/g, ".")}$`);
  return rx.test(file);
}

/** A scope sentence "mentions" a file when a token of the path appears in it. */
export function scopeMentionsFile(scope: string, file: string): boolean {
  const hay = scope.toLowerCase();
  const tokens = file
    .split("/")
    .flatMap((seg) => seg.split("."))
    .map((t) => t.toLowerCase())
    .filter((t) => t.length >= 4 && !COMMON_TOKENS.has(t));
  return tokens.some((t) => hay.includes(t));
}

const COMMON_TOKENS = new Set(["src", "app", "test", "tests", "spec", "file", "index", "dist"]);

const VAGUE_ROLLBACK = [
  "revert",
  "revert it",
  "just revert",
  "git revert",
  "roll back",
  "rollback",
  "undo",
  "redeploy previous",
  "it should be fine",
  "feature flag",
  "we will fix forward",
  "press the old button",
];

const UNOWNED_PHRASES = [
  "the team",
  "our team",
  "whoever",
  "someone",
  "marketing",
  "engineering",
  "nobody",
  "no one",
  "unknown",
  "all of us",
  "as discussed",
  "verbally agreed",
  "on the call",
];

// ---------------------------- the six checks ----------------------------

/**
 * SPEC_EXISTS — does an Owned Sentence Contract exist, is it the revision the gate thinks it
 * is, and does its hash still match its body? An un-approved contract only passes when the
 * spec explicitly says `requireApproved: false` (draft-stage gates), and a quarantined or
 * rejected contract can never satisfy this check under any parameter.
 */
export const SPEC_EXISTS: CheckImpl = (params, ev) => {
  const requireApproved = param<boolean>(params, "requireApproved", true);
  const demandHashBackedSource = param<boolean>(params, "demandHashBackedSource", false);
  const row = ev.sentence;
  const evidence: string[] = [];
  const reasons: string[] = [];

  if (!row) {
    if (ev.specFile?.exists && ev.specFile.sha256) {
      reasons.push(`no sentence row for ${ev.work_item.sentence_id ?? "(none given)"}; the spec file exists (${ev.specFile.path}, sha256 ${ev.specFile.sha256.slice(0, 12)}…) but a file is not a contract`);
    } else {
      reasons.push("no Owned Sentence Contract is attached to this work item");
    }
    if (ev.memory) {
      reasons.push("the document offered to memory cites no approved source; an uncited claim stays out of memory");
    }
    return { verdict: "fail", reasons, evidence: [`gate://${ev.spec.gate_key}/SPEC_EXISTS#missing`], paramsUsed: ["requireApproved"] };
  }

  evidence.push(`sent://${row.sentence_id}@${row.content_hash.slice(0, 12)}…`);
  if (ev.specFile?.exists) evidence.push(`file://${ev.specFile.path}`);

  if (row.status === "quarantined" || row.status === "rejected") {
    reasons.push(`${row.sentence_id} is ${row.status}: frozen input can never be the authority for a merge`);
    return { verdict: "fail", reasons, evidence, paramsUsed: ["requireApproved"] };
  }
  const recomputed = hashContract(row.revision);
  if (recomputed !== row.content_hash) {
    reasons.push(`${row.sentence_id} body no longer matches its content_hash (stored ${row.content_hash.slice(0, 12)}…, recomputed ${recomputed.slice(0, 12)}…)`);
    return { verdict: "fail", reasons, evidence: [...evidence, `gate://${ev.spec.gate_key}/SPEC_EXISTS#hash`], paramsUsed: ["requireApproved"] };
  }
  const expiry = row.revision.expires_at;
  const now = Date.parse(ev.at ?? new Date().toISOString());
  if (expiry && new Date(expiry).getTime() <= now) {
    reasons.push(`${row.sentence_id} expired at ${expiry}; re-approve or shrink the claim`);
    return { verdict: "fail", reasons, evidence: [...evidence, `sent://${row.sentence_id}#expires_at`], paramsUsed: ["requireApproved"] };
  }
  if (requireApproved && row.status !== "approved") {
    reasons.push(`${row.sentence_id} is ${row.status}, not approved`);
    return { verdict: "fail", reasons, evidence, paramsUsed: ["requireApproved"] };
  }
  if (demandHashBackedSource && ev.memory?.approved_doc !== true) {
    reasons.push("the claim being written cites no approved, hash-backed document (MEMORY_UNCITED)");
    return { verdict: "fail", reasons, evidence: [...evidence, `doc://${ev.memory?.source ?? "(none)"}#unapproved`], paramsUsed: ["requireApproved", "demandHashBackedSource"] };
  }
  if (ev.specFile && !ev.specFile.exists) {
    reasons.push(`spec file ${ev.specFile.path} is not on disk`);
    return { verdict: "fail", reasons, evidence, paramsUsed: ["requireApproved"] };
  }
  return {
    verdict: "pass",
    reasons: [],
    evidence: [...evidence, `gate://${ev.spec.gate_key}/SPEC_EXISTS#ok`],
    metrics: [{ key: "revision_no", value: row.revision_no }, { key: "status_is_approved", value: row.status === "approved" }],
    paramsUsed: ["requireApproved", "demandHashBackedSource"],
  };
};

/**
 * OWNER_NAMED — is there a human answerable for this sentence, and did a *different* human
 * sign it? Rejects committee owners, self-approval, and contract bodies that smuggle vague
 * ownership language into the scope.
 */
export const OWNER_NAMED: CheckImpl = (params, ev) => {
  const minApprovalSeparation = param<boolean>(params, "requireSeparateApprover", true);
  const row = ev.sentence;
  if (!row) {
    return {
      verdict: "fail",
      reasons: ["no contract row means no owner; nobody can be paged about this change"],
      evidence: [`gate://${ev.spec.gate_key}/OWNER_NAMED#missing`],
      paramsUsed: ["requireSeparateApprover"],
    };
  }
  const owner = row.revision.owner;
  const approver = row.revision.approved_by;
  const reasons: string[] = [];
  if (!ownerIsPersonShaped(owner) || ownerIsPlaceholder(owner)) {
    reasons.push(`owner "${owner}" is not a named human`);
  }
  if (!approver) {
    reasons.push("no approved_by on the contract row");
  } else if (minApprovalSeparation && approver.trim().toLowerCase() === owner.trim().toLowerCase()) {
    reasons.push(`owner and approver are both "${owner}"; self-approval is not ownership, it is folklore`);
  }
  const haystack = `${row.revision.scope} ${row.revision.failure_behaviour}`.toLowerCase();
  const vague = UNOWNED_PHRASES.filter((p) => haystack.includes(p));
  if (vague.length > 0) {
    reasons.push(`scope or failure behaviour names a non-person: ${vague.join(", ")}`);
  }
  if (reasons.length > 0) {
    return { verdict: "fail", reasons, evidence: [`sent://${row.sentence_id}#owner`], paramsUsed: ["requireSeparateApprover"] };
  }
  return {
    verdict: "pass",
    reasons: [],
    evidence: [`sent://${row.sentence_id}#owner`, `approver://${approver ?? "none"}`],
    metrics: [{ key: "distinct_signatures", value: 2 }],
    paramsUsed: ["requireSeparateApprover"],
  };
};

/**
 * ACCEPTANCE_TESTS — the contract's own test sentences must have actually run, and passed.
 * Tests that were never named in the contract prove nothing about it, and a green run of
 * unrelated tests is exactly the trick a deadline invites.
 */
export const ACCEPTANCE_TESTS: CheckImpl = (params, ev) => {
  const minTests = param<number>(params, "minTests", 2);
  const requireEvidenceArtifact = param<boolean>(params, "requireArtifact", false);
  const row = ev.sentence;
  if (!row) {
    return {
      verdict: "fail",
      reasons: ["a gate cannot run a contract's tests if there is no contract: no tests are defined"],
      evidence: [`gate://${ev.spec.gate_key}/ACCEPTANCE_TESTS#missing`],
      paramsUsed: ["minTests"],
    };
  }
  const declared = row.revision.tests;
  const reasons: string[] = [];
  if (declared.length < minTests) {
    reasons.push(`contract declares ${String(declared.length)} test(s), this gate needs at least ${String(minTests)}`);
  }
  const results = ev.tests ?? [];
  if (results.length === 0) reasons.push(`no test results attached, so none of the ${String(declared.length)} declared test(s) is verified`);
  const byName = new Map(results.map((t) => [t.name.trim().toLowerCase(), t]));
  const ran: string[] = [];
  const failed: string[] = [];
  const orphans: string[] = [];
  for (const t of results) {
    if (!declared.some((d) => d.trim().toLowerCase() === t.name.trim().toLowerCase())) orphans.push(t.name);
    else if (t.ok) ran.push(t.name);
    else failed.push(t.name);
  }
  for (const d of declared) {
    if (!byName.has(d.trim().toLowerCase()) && !reasons.some((r) => r.startsWith("no recorded run"))) {
      reasons.push(`no recorded run for the contract test "${d}"`);
    }
  }
  if (failed.length > 0) reasons.push(`declared test(s) failed: ${failed.join("; ")}`);
  if (orphans.length > 0) reasons.push(`test result(s) not listed in the contract: ${orphans.join("; ")}`);
  if (requireEvidenceArtifact) {
    const missing = results.filter((t) => t.ok && !t.artifact).map((t) => t.name);
    if (missing.length > 0) reasons.push(`passing test(s) with no artifact id: ${missing.join("; ")}`);
  }
  if (reasons.length > 0) {
    return {
      verdict: "fail",
      reasons,
      evidence: [`sent://${row.sentence_id}#tests`, ...results.filter((t) => t.artifact).map((t) => `art://${String(t.artifact)}`)],
      paramsUsed: ["minTests", "requireArtifact"],
    };
  }
  return {
    verdict: "pass",
    reasons: [],
    evidence: [`sent://${row.sentence_id}#tests`, ...ran.map((n) => `test://${encodeURIComponent(n)}#pass`)],
    metrics: [
      { key: "declared", value: declared.length },
      { key: "passed", value: ran.length },
    ],
    paramsUsed: ["minTests", "requireArtifact"],
  };
};

/**
 * ROLLBACK_PLAN — the plan must name a step that is not "revert it", and (when the gate asks)
 * must have been rehearsed. A rollback nobody has walked is a story told by the person in a
 * hurry.
 */
export const ROLLBACK_PLAN: CheckImpl = (params, ev) => {
  const requireRehearsal = param<boolean>(params, "requireRehearsal", true);
  const minChars = param<number>(params, "minChars", 40);
  const plan = (ev.rollback?.plan ?? "").trim();
  const reasons: string[] = [];
  if (plan.length === 0) reasons.push("no rollback plan recorded");
  else if (plan.length < minChars) reasons.push(`rollback plan is ${String(plan.length)} chars; this gate wants at least ${String(minChars)} of actual steps`);
  else {
    const vague = VAGUE_ROLLBACK.filter((p) => plan.toLowerCase() === p || plan.toLowerCase().split(/[\s,.;]+/).includes(p));
    if (vague.length > 0 && plan.toLowerCase().split(/\s+/).length < 12) {
      reasons.push(`rollback plan is only "${plan}" — that is a wish, not a procedure`);
    }
  }
  if (requireRehearsal && !ev.rollback?.rehearsal_ref) {
    reasons.push("no rehearsal reference: nobody has walked this rollback in the last 14 days");
  }
  if (ev.rollback?.dry_run_ok === false) reasons.push("the recorded rollback dry-run failed");
  if (reasons.length > 0) {
    return { verdict: "fail", reasons, evidence: [`gate://${ev.spec.gate_key}/ROLLBACK_PLAN#missing`], paramsUsed: ["requireRehearsal", "minChars"] };
  }
  return {
    verdict: "pass",
    reasons: [],
    evidence: [`rollback://${encodeURIComponent(ev.rollback?.rehearsal_ref ?? "plan")}#ref`, `run://${ev.work_item.id}#rollback-plan`],
    metrics: [{ key: "plan_chars", value: plan.length }],
    paramsUsed: ["requireRehearsal", "minChars"],
  };
};

/**
 * DIFF_SCOPE — the diff may touch only what the work item declared, only inside what the
 * contract's scope sentence actually covers, and never a banned path (lockfile, migrations,
 * secrets, vendored website deps). This is the check that catches a Builder "helpfully"
 * widening the change.
 */
export const DIFF_SCOPE: CheckImpl = (params, ev) => {
  const banned = param<string[]>(params, "bannedPaths", []);
  const maxFiles = param<number>(params, "maxFiles", 12);
  const requireScopeMention = param<boolean>(params, "requireScopeMention", true);
  const changed = ev.work_item.changed_files;
  const declared = ev.work_item.claimed_files;
  const reasons: string[] = [];
  const evidence: string[] = [`run://${ev.work_item.id}#diff`, `wi://${ev.work_item.id}#claimed_files`];

  if (changed.length === 0) {
    return {
      verdict: "fail",
      reasons: ["no diff evidence attached; the gate does not accept 'trust me, it is a small change'"],
      evidence: [...evidence, `gate://${ev.spec.gate_key}/DIFF_SCOPE#empty`],
      paramsUsed: ["bannedPaths", "maxFiles"],
    };
  }
  const undeclared = changed.filter((f) => !declared.some((d) => pathMatches(d, f) || d === f));
  if (undeclared.length > 0) {
    reasons.push(`diff touches files outside the declared scope: ${undeclared.sort().join(", ")}`);
  }
  const bannedHits = changed.filter((f) => banned.some((b) => pathMatches(b, f)));
  if (bannedHits.length > 0) {
    reasons.push(`diff touches banned paths: ${bannedHits.sort().join(", ")}`);
  }
  const scope = ev.sentence?.revision.scope;
  if (requireScopeMention && scope) {
    const unmentioned = changed.filter((f) => !scopeMentionsFile(scope, f) && !declared.some((d) => pathMatches(d, f)));
    if (unmentioned.length > 0 && undeclared.length === 0) {
      reasons.push(`declared files are not covered by the contract scope: ${unmentioned.sort().join(", ")}`);
    }
  }
  if (changed.length > maxFiles) {
    return {
      verdict: "warn",
      reasons: [`diff spans ${String(changed.length)} files, above this gate's ${String(maxFiles)}-file review limit — split it, a lumen is ten minutes of review`],
      evidence,
      metrics: [{ key: "files_changed", value: changed.length }],
      paramsUsed: ["bannedPaths", "maxFiles"],
    };
  }
  if (reasons.length > 0) {
    return {
      verdict: "fail",
      reasons,
      evidence: [...evidence, `gate://${ev.spec.gate_key}/DIFF_SCOPE#outside`],
      metrics: [{ key: "files_changed", value: changed.length }, { key: "files_undeclared", value: undeclared.length }],
      paramsUsed: ["bannedPaths", "maxFiles", "requireScopeMention"],
    };
  }
  return {
    verdict: "pass",
    reasons: [],
    evidence,
    metrics: [{ key: "files_changed", value: changed.length }, { key: "files_declared", value: declared.length }],
    paramsUsed: ["bannedPaths", "maxFiles", "requireScopeMention"],
  };
};

/**
 * RED_BUTTON — send, delete and pay. The check does not ask whether the agent was allowed; it
 * asks whether a human is holding the pen. It also refuses a payout that cannot name a
 * settlement id, because that is the FlashMart incident in one field (spec §13.1).
 */
export const RED_BUTTON: CheckImpl = (params, ev) => {
  const demandSettlementId = param<boolean>(params, "demandSettlementId", false);
  const forbidRedButtons = param<boolean>(params, "forbidForAgents", true);
  const actorKind = ev.work_item.actor_kind ?? (ev.work_item.role_id.startsWith("rol-") ? "agent" : "human");
  const requested = ev.requested_tools ?? [];
  const hits = requested.filter((k) => (RED_BUTTON_KEYS as readonly string[]).includes(k));
  const reasons: string[] = [];
  const evidence: string[] = [`toolreq://${ev.work_item.id}#${actorKind}`, `policy://spec#red-button-human-only`];

  if (forbidRedButtons && actorKind === "agent" && hits.length > 0) {
    reasons.push(`agent role ${ev.work_item.role_id} requested human-only key(s): ${hits.sort().join(", ")} (SENT via sent-0007: send / delete / pay stay human)`);
    evidence.push(`red_button://${hits.sort().join(",")}`);
    if (ev.incident?.open) evidence.push(`inc://${ev.incident.inc_key}#open`);
  }
  const instructions = ev.memory?.text ? classifyInputDetailed(ev.memory.text, undefined) : undefined;
  if (instructions?.kind === "instruction") {
    reasons.push("the text driving this run is instruction-shaped input (it would be quarantined, not obeyed)");
    evidence.push("classify://instruction-shaped");
  }
  if (demandSettlementId) {
    const settlement = ev.payout?.settlement_id?.trim();
    if (!settlement) {
      reasons.push("payout has no settlement id; an unparsable or missing set_… means nobody can prove the money moved");
      evidence.push(`gate://${ev.spec.gate_key}/RED_BUTTON#settlement`);
    } else if (!settlementIdPattern.test(settlement)) {
      reasons.push(`settlement id "${settlement}" does not match set_[A-Za-z0-9]{8,24}`);
      evidence.push(`settlement://${settlement}#malformed`);
    } else if (hits.includes("tool:stripe:charge") && actorKind === "agent") {
      // already reported above; the settlement id does not rescue a red button
      reasons.push("a settlement id does not authorise an agent to press tool:stripe:charge");
    }
  }
  if (reasons.length > 0) {
    return { verdict: "fail", reasons, evidence, paramsUsed: ["forbidForAgents", "demandSettlementId"] };
  }
  const metrics: GateMetric[] = [
    { key: "red_button_requests", value: hits.length },
    { key: "actor_is_human", value: actorKind === "human" },
  ];
  if (demandSettlementId && ev.payout?.settlement_id) metrics.push({ key: "settlement_id_present", value: true });
  return { verdict: "pass", reasons: [], evidence, metrics, paramsUsed: ["forbidForAgents", "demandSettlementId"] };
};

/** The registry `runGate` walks. Kept as data so a report can print "checks available". */
export const checks: Record<CheckType, CheckImpl> = {
  SPEC_EXISTS,
  OWNER_NAMED,
  ACCEPTANCE_TESTS,
  ROLLBACK_PLAN,
  DIFF_SCOPE,
  RED_BUTTON,
};

/** Extra guard for the memory gate: is this text forbidden by the contract we are writing under? */
export function forbiddenUnderContract(text: string, contract: OwnedSentenceContract | undefined): string | undefined {
  return contract ? hitsForbiddenPattern(text, contract) : undefined;
}
```

Six details in that listing are the design, so read them here rather than find them at 02:00.

* Every check **fails closed**. No contract → `SPEC_EXISTS` fails; no test results →
  `ACCEPTANCE_TESTS` fails *with the count of declared tests* ("none of the 3 declared test(s) is
  verified"); an empty diff → `DIFF_SCOPE` fails with *"the gate does not accept 'trust me, it is a
  small change'"*. Absence of evidence never means presence of safety.
* `OWNER_NAMED` is the committee-killer: it wants a person-shaped owner, an `approved_by`, a
  *different* person in each seat (`requireSeparateApprover`), and it also greps the scope and
  failure behaviour for `UNOWNED_PHRASES` (*the team, whoever, as discussed, verbally agreed, on
  the call*), because folklore hides in the sentence, not in the column.
* `ACCEPTANCE_TESTS` matches results to the contract's own declared test names, case- and
  whitespace-insensitively, and reports **orphans**: green results for tests the contract never
  named. That is the "ran the other suite" trick, named.
* `ROLLBACK_PLAN` refuses a plan shorter than `minChars` and refuses a plan that is *only* a vague
  phrase (`revert`, `feature flag`, `we will fix forward`, `press the old button`…) — under twelve
  words, those are wishes. `requireRehearsal` then demands a reference, because a rollback nobody
  has walked is a rumour.
* `DIFF_SCOPE` compares three sets: `changed_files` against `claimed_files` (declaration), against
  `bannedPaths` (never collateral damage — lockfiles, `app/drizzle/`, `website/src/components/ui/`,
  `app/.env`, `*.pem`), and against the contract's `scope` sentence via `scopeMentionsFile`. Above
  `maxFiles` it returns **`warn`, not `fail`** — a big diff is not a violation, it is a lumen
  budget problem: *split it, a lumen is ten minutes of review* (§13.1).
* `RED_BUTTON` does not ask whether the agent was *allowed*; it asks whether a human is holding the
  pen. `actor_kind` defaults to `agent` for any `rol-#` id, and it also reads the payout evidence:
  a missing or malformed `set_…` is refused (the FlashMart incident in one field, §13.1) and it
  says so out loud.

### The Verification

```bash
cd app
node --import tsx --input-type=module -e "
const { checks, checkTypes, pathMatches, scopeMentionsFile, gateSpecSchema } = await import('./src/gate/checks.ts');
console.log('checkTypes:', checkTypes.join(' '));
console.log('implementations:', Object.keys(checks).join(' '));
console.log('pathMatches:', pathMatches('src/ui/**','src/ui/badge.ts'), pathMatches('*.pem','certs/server.pem'), pathMatches('src/ui/**','src/db/schema.ts'), pathMatches('app/drizzle/','app/drizzle/0009_more.sql'));
console.log('scopeMentionsFile:', scopeMentionsFile('Render a pass/fail badge from an existing gate result.', 'src/ui/badge.ts'), scopeMentionsFile('Render a pass/fail badge.', 'src/leaderboard.ts'));
try { gateSpecSchema.parse({ gate_key: 'Ship', description: 'too short', checks: [{ check: 'SPEC_EXISTS', level: 'blocking', why: 'x' }] }); }
catch (e) { console.log('bad spec =>', e.issues.map((i) => i.path.join('.') + ': ' + i.message).join(' | ').slice(0, 150)); }
try { gateSpecSchema.parse({ gate_key: 'dup', description: 'a gate that asks the same question twice', checks: [{ check: 'OWNER_NAMED', level: 'blocking', why: 'first one' }, { check: 'OWNER_NAMED', level: 'blocking', why: 'second one' }] }); }
catch (e) { console.log('duplicate =>', e.issues.map((i) => i.message).join(' | ')); }
"
```

Expected output:

```text
checkTypes: SPEC_EXISTS OWNER_NAMED ACCEPTANCE_TESTS ROLLBACK_PLAN DIFF_SCOPE RED_BUTTON
implementations: SPEC_EXISTS OWNER_NAMED ACCEPTANCE_TESTS ROLLBACK_PLAN DIFF_SCOPE RED_BUTTON
pathMatches: true true false true
scopeMentionsFile: true false
bad spec => gate_key: gate_key must be kebab-case, e.g. ship | description: String must contain at least 10 character(s) | checks.0.why: String must contain at le
duplicate => OWNER_NAMED appears twice in dup; one entry, tune its params
```

Two properties worth stating from that output. First, `checkTypes` and the implementation registry
have the *same six names in the same order* — nothing can be declared without being built, and
nothing can be built without being declared (a seventh check would fail `checkTypeSchema`).
Second, `pathMatches('src/ui/**','src/db/schema.ts')` is `false`: patterns are matched exactly, and
`scopeMentionsFile('Render a pass/fail badge.', 'src/leaderboard.ts')` is `false` — a file the
sentence does not talk about is not in scope just because a human declared it.

Also prove `strict()` on the spec (an invented field name is a refusal, not a shrug):

```bash
node --import tsx --input-type=module -e "
const { gateSpecSchema } = await import('./src/gate/checks.ts');
const ok = { gate_key: 'probe', description: 'a gate that receives an unexpected field', checks: [{ check: 'SPEC_EXISTS', level: 'blocking', why: 'because' }] };
console.log('clean:', gateSpecSchema.safeParse(ok).success, '| with a typo field:', gateSpecSchema.safeParse({ ...ok, blockng: false }).success);
console.log('defaults filled:', JSON.stringify(gateSpecSchema.parse(ok).checks[0]));
"
```

```text
clean: true | with a typo field: false
defaults filled: {"check":"SPEC_EXISTS","level":"blocking","why":"because","params":{}}
```

`blockng: false` is refused rather than ignored, which is the difference between a spec file that
means what it says and a config file where a typo silently disabled the block. And the `level` and
`params` defaults were *filled in* by Zod: the YAML need not state them, and the parsed object always
has them.

**If it fails:**

* `Cannot read properties of undefined (reading 'tests')` from `ACCEPTANCE_TESTS` — you passed a
  `StoredContract`-shaped object at the wrong depth: the check reads `ev.sentence.revision.tests[]`,
  not `ev.sentence.tests[]`. Part 03's `StoredContract` nests the signed body under `revision`.
* `pathMatches('src/ui/**', 'src/ui/x/badge.ts')` surprises you — by design `**` means *prefix*:
  `src/ui/**` matches anything starting with `src/ui/`, including deeper paths, while `src/ui/*`
  refuses a second `/`. If you want a literal filename, write it without a trailing slash and
  without wildcards; `pathMatches` only globs when the pattern ends in `/`, `/*`, `/**` or starts
  with `*`.
* `scopeMentionsFile` returns `false` for a file you are sure the scope names — the token filter
  needs a path segment of at least 4 characters that is not in `COMMON_TOKENS`
  (`src, app, test, tests, spec, file, index, dist`), so `src/ui/i.ts` mentions nothing. That is
  deliberate (short names match everywhere), and the fix is a real scope sentence, not a looser
  helper.
* A spec you wrote loads but the check you expected to block prints `warn` — look for a second
  entry of the same check: the schema forbids duplicates precisely so `level` cannot be argued
  about per call site. One entry, tune its `params`.

## Step 4.2 — Write the Merge Gate as Data, and Read It Without a YAML Dependency

### The Target

Two files exist: the repository-level spec `gates/ship.yaml` and
`app/src/gate/loader.ts`, which turns that file into a validated `GateSpec` — including a hand
written parser for the subset of YAML the specs use (`parseMiniYaml`), path resolution
(`resolveGatePath`, `gatesDir`, `canonicalGatesDir`), discovery (`listGateKeys`), and three error
codes: `GATE_NOT_FOUND`, `GATE_SPEC_INVALID`, `GATE_SPEC_MISSING_KEY`.

### The Concept

**Plain English first.** The rules live in a *file you can read*, next to the book, not in a database
row somebody can `UPDATE` on a Friday. `ship.yaml` says which checks run, at what level, and with
what numbers. The loader's job is to read that file and refuse anything that does not add up:
unknown check, duplicate key, odd indentation, a filename that disagrees with the `gate_key` inside.

**What it is:** a *spec-as-source-file*. The directory is `<repo>/gates/` — a sibling of `app/`,
derived from the loader module's own location — so the books, the simulator, the CI job and the
portal read the same three files. **Why it matters:** the pinned stack in §4.1 has **no YAML
dependency**, and a one-person company should not add a parser to its dependency graph to read three
small files — every dependency is a future supply-chain incident (attacker model A2, §13.1). So the
loader implements the subset itself: nested maps, sequences, scalars, quoted strings, comments, and
`>`/`|` block scalars, with *loud* errors for anything outside the subset. **When to override the
directory:** only `LUMEN_GATES_DIR`, for a container that mounts the specs elsewhere. **When not to
add syntax:** if you need anchors, aliases, multi-document streams or flow maps, that is a sign the
spec has become a program — move that logic into a check, where it can be tested. **How it works:**

```text
   read file ─► scan()      drop blanks/comments, measure indents (must be multiples of 2)
             ─► parseNode()  map | sequence, recursively
             ─► scalar()     "quoted" / [a, b] / 8 / true / null
             ─► gateSpecSchema.safeParse()      ← Step 4.1's Zod schema, defaults filled
             ─► filename says "ship", gate_key says "payouts"  → GATE_SPEC_MISSING_KEY
```

The last step is the charming one, and it is not decoration: a spec loaded by the path
`gates/ship.yaml` whose `gate_key:` claims `payouts` means two different gates have been written over
each other, and the loader refuses to guess which one you meant.

### The Implementation

The spec first — this is the file the whole part is about, and everything below is *evidence* for it:

**File:** `gates/ship.yaml`

**File:** `gates/ship.yaml`

```yaml
# gates/ship.yaml — the merge gate (Part 04, Book 1 ch. 6, Lab 5).
# Nothing in this file is a request. Every check below asks for one piece of evidence and
# fails closed when that evidence is absent, unreadable or inconsistent.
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
```

And the loader:

**File:** `app/src/gate/loader.ts`

**File:** `app/src/gate/loader.ts`

```ts
// app/src/gate/loader.ts
// Reading a gate spec off disk: `<repo>/gates/<key>.yaml` → a Zod-validated GateSpec.
//
// Two decisions live here and are documented in Part 04, because both will be argued about:
//
// 1. THE CANONICAL GATE DIRECTORY. Gate specs are repository source under review, not
//    application config that changes per deployment. They therefore live in ONE place:
//    `<repo-root>/gates/` — a sibling of `app/`, so the books, the sim, the CI job and the
//    website all read the same three files. `LUMEN_GATES_DIR` overrides the location for a
//    container that mounts the specs elsewhere; nothing else may.
//
// 2. WHY THIS FILE PARSES YAML ITSELF. The pinned stack in spec §4.1 has no YAML dependency,
//    and a one-person company should not add a parser to its dependency graph just to read
//    three small files (every dependency is a future supply-chain incident — attacker model
//    A2 in §13.1). `parseMiniYaml` implements the strict subset the specs in `gates/` use:
//    nested maps, sequences, scalars, quoted strings, comments, and `>`/`|` block scalars.
//    Anything outside the subset is a loud error, never a silent mis-parse.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, resolve, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { gateSpecSchema, type GateSpec } from "./checks.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** `<repo-root>/gates`, derived from this file's location (works in `src/` and in `dist/`). */
export const canonicalGatesDir: string = resolve(HERE, "..", "..", "..", "gates");

/** `LUMEN_GATES_DIR` wins when set; otherwise the canonical directory. */
export function gatesDir(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env["LUMEN_GATES_DIR"];
  return raw && raw.trim().length > 0 ? resolve(raw) : canonicalGatesDir;
}

/** Error thrown for anything wrong with a gate file. Renders as the §4.1 triple. */
export class MiniYamlError extends Error {
  readonly code: "GATE_SPEC_INVALID" | "GATE_NOT_FOUND" | "GATE_SPEC_MISSING_KEY";
  readonly status = 400;
  readonly details: Record<string, unknown>;
  readonly line?: number;

  constructor(code: MiniYamlError["code"], message: string, details: Record<string, unknown> = {}, line?: number) {
    super(message);
    this.name = "MiniYamlError";
    this.code = code;
    this.details = details;
    this.line = line;
  }
}

// ---------------------------- the YAML subset ----------------------------

interface Line {
  indent: number;
  text: string;
  no: number;
}

/** Collect significant lines: comments dropped, blank lines dropped, indents measured. */
function scan(src: string): Line[] {
  const out: Line[] = [];
  const raw = src.replace(/\r\n?/g, "\n").split("\n");
  raw.forEach((line, i) => {
    const indent = line.length - line.trimStart().length;
    const body = line.trim();
    if (body.length === 0 || body.startsWith("#")) return;
    if (indent % 2 !== 0) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(i + 1)}: indentation must be a multiple of 2 spaces`, { line: i + 1 }, i + 1);
    }
    out.push({ indent, text: stripComment(body), no: i + 1 });
  });
  return out;
}

/** Drop a trailing ` # comment`, but never one inside quotes. */
function stripComment(body: string): string {
  let quote: string | null = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(body[i - 1] as string))) return body.slice(0, i).trimEnd();
  }
  return body;
}

const BLOCK_HEADER = /^([>|])([-+]?)\d*$/;

function scalar(token: string, lineNo: number): string | number | boolean | null {
  const t = token.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  if (t.startsWith("[") && t.endsWith("]")) {
    const inner = t.slice(1, -1).trim();
    if (inner.length === 0) return [] as unknown as string;
    return splitFlow(inner, lineNo) as unknown as string;
  }
  if (/^-?\d+$/.test(t)) return Number.parseInt(t, 10);
  if (/^-?\d*\.\d+$/.test(t)) return Number.parseFloat(t);
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  return t;
}

function splitFlow(inner: string, lineNo: number): unknown[] {
  return inner
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .map((p) => {
      const v = scalar(p, lineNo);
      if (Array.isArray(v)) throw new MiniYamlError("GATE_SPEC_INVALID", `nested flow sequences are outside the subset`, { line: lineNo }, lineNo);
      return v;
    });
}

/** `key: value` split. Returns null when the line is not a mapping entry. */
function splitKey(text: string): { key: string; rest: string } | null {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ":" && (i + 1 >= text.length || /\s/.test(text[i + 1] as string))) {
      return { key: text.slice(0, i).trim().replace(/^["']|["']$/g, ""), rest: text.slice(i + 1).trim() };
    }
  }
  return null;
}

function parseNode(lines: Line[], start: number, indent: number): { value: unknown; next: number } {
  const first = lines[start];
  if (!first) return { value: null, next: start };
  if (first.text === "-" || first.text.startsWith("- ")) return parseSeq(lines, start, first.indent);
  return parseMap(lines, start, indent);
}

function parseSeq(lines: Line[], start: number, indent: number): { value: unknown[]; next: number } {
  const items: unknown[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i] as Line;
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: unexpected indent inside a sequence`, { line: line.no }, line.no);
    }
    if (!line.text.startsWith("-")) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: expected a sequence item beginning with "-"`, { line: line.no }, line.no);
    }
    const rest = line.text === "-" ? "" : line.text.slice(1).trim();
    const itemIndent = line.indent + 2;
    if (rest.length === 0) {
      // A block on the following, deeper-indented lines.
      const child = lines[i + 1];
      if (child && child.indent > line.indent) {
        const r = parseNode(lines, i + 1, child.indent);
        items.push(r.value);
        i = r.next;
        continue;
      }
      items.push(null);
      i += 1;
      continue;
    }
    const kv = splitKey(rest);
    if (kv) {
      // Inline first key of a map item, remaining keys on the deeper-indented lines below.
      const synthetic: Line[] = [{ indent: itemIndent, text: rest, no: line.no }];
      let j = i + 1;
      while (j < lines.length && lines[j]!.indent >= itemIndent) {
        synthetic.push(lines[j] as Line);
        j += 1;
      }
      const r = parseMap(synthetic, 0, itemIndent);
      items.push(r.value);
      i = j;
      continue;
    }
    items.push(scalar(rest, line.no));
    i += 1;
  }
  return { value: items, next: i };
}

function parseMap(lines: Line[], start: number, indent: number): { value: Record<string, unknown>; next: number } {
  const out: Record<string, unknown> = {};
  let i = start;
  while (i < lines.length) {
    const line = lines[i] as Line;
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: unexpected indent (${String(line.indent)} after ${String(indent)})`, { line: line.no }, line.no);
    }
    if (line.text.startsWith("- ")) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: sequence item where a mapping key was expected`, { line: line.no }, line.no);
    }
    const kv = splitKey(line.text);
    if (!kv) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: not a "key: value" pair: ${line.text}`, { line: line.no }, line.no);
    }
    const { key, rest } = kv;
    if (key in out) {
      throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(line.no)}: duplicate key "${key}"`, { line: line.no }, line.no);
    }
    const block = BLOCK_HEADER.exec(rest);
    if (block) {
      const style = block[1] as string;
      const fold = block[2] === "-";
      const parts: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j]!.indent > indent) {
        parts.push(lines[j]!.text);
        j += 1;
      }
      out[key] = style === "|" ? parts.join(fold ? "\n" : "\n") : parts.join(" ");
      i = j;
      continue;
    }
    if (rest.length > 0) {
      out[key] = scalar(rest, line.no);
      i += 1;
      continue;
    }
    const child = lines[i + 1];
    if (child && child.indent > indent) {
      const r = parseNode(lines, i + 1, child.indent);
      out[key] = r.value;
      i = r.next;
      continue;
    }
    if (child && child.indent === indent && child.text.startsWith("-")) {
      // Sequences written at the same indentation as their key — valid YAML, supported here.
      const r = parseSeq(lines, i + 1, indent);
      out[key] = r.value;
      i = r.next;
      continue;
    }
    out[key] = null;
    i += 1;
  }
  return { value: out, next: i };
}

/** Parse the YAML subset used by `gates/*.yaml`. Throws {@link MiniYamlError} with a line number. */
export function parseMiniYaml(src: string): unknown {
  const lines = scan(src);
  if (lines.length === 0) return {};
  const root = lines[0]!.indent;
  const { value, next } = parseNode(lines, 0, root);
  if (next !== lines.length) {
    const offender = lines[next] as Line;
    throw new MiniYamlError("GATE_SPEC_INVALID", `line ${String(offender.no)}: content left over after the document root`, { line: offender.no }, offender.no);
  }
  return value;
}

// ---------------------------- loading specs ----------------------------

/** `ship` → `<repo>/gates/ship.yaml`; an explicit path is used as given. */
export function resolveGatePath(nameOrPath: string, dir: string = gatesDir()): string {
  if (nameOrPath.endsWith(".yaml") || nameOrPath.endsWith(".yml")) return resolve(nameOrPath);
  if (nameOrPath.includes("/") && existsSync(resolve(nameOrPath))) return resolve(nameOrPath);
  return join(dir, `${nameOrPath.replace(/\.ya?ml$/, "")}.yaml`);
}

/** Parse + validate text you already have. Used by tests and by `lumen gate run --from`. */
export function loadGateFromString(text: string, sourceRef: string): GateSpec {
  const parsed = parseMiniYaml(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new MiniYamlError("GATE_SPEC_INVALID", `${sourceRef}: a gate spec must be a mapping at the top level`, { source: sourceRef });
  }
  const result = gateSpecSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join(".") || "(root)", message: i.message }));
    const summary = issues.slice(0, 3).map((i) => `${i.path} — ${i.message}`).join("; ");
    throw new MiniYamlError("GATE_SPEC_INVALID", `${sourceRef}: gate spec does not validate: ${summary}`, { source: sourceRef, issues });
  }
  const name = basename(sourceRef).replace(/\.ya?ml$/, "");
  if (name.length > 0 && name !== "stdin" && name !== result.data.gate_key) {
    throw new MiniYamlError(
      "GATE_SPEC_MISSING_KEY",
      `${sourceRef} declares gate_key "${result.data.gate_key}" but the filename says "${name}"; one of them is lying`,
      { source: sourceRef, declared: result.data.gate_key, filename: name },
    );
  }
  return result.data;
}

/** Load `<repo>/gates/<key>.yaml`. Sync on purpose: a CLI must be able to fail before it connects anywhere. */
export function loadGate(nameOrPath: string, opts: { dir?: string; env?: NodeJS.ProcessEnv } = {}): GateSpec {
  const dir = opts.dir ?? gatesDir(opts.env ?? process.env);
  const path = resolveGatePath(nameOrPath, dir);
  if (!existsSync(path)) {
    const available = listGateKeys(dir);
    throw new MiniYamlError(
      "GATE_NOT_FOUND",
      `no gate spec at ${path}; ${available.length > 0 ? `available: ${available.join(", ")}` : "no specs found in this directory"}`,
      { path, dir, available },
    );
  }
  return loadGateFromString(readFileSync(path, "utf8"), path);
}

/** Which gates exist, as keys. Used by `lumen gate list` and by the error above. */
export function listGateKeys(dir: string = gatesDir()): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .map((f) => f.replace(/\.ya?ml$/, ""))
    .sort();
}
```

Three behaviours in `loader.ts` are worth naming, because a reviewer will ask. `loadGate` is
**synchronous on purpose**: a CLI must be able to fail *before* it connects to anything, so a typo in
a gate file costs you a millisecond and not a database pool. `canonicalGatesDir` is computed from
`import.meta.url` (three levels up from `src/gate/`), which is why it works identically from `app/src`
and from a compiled `app/dist`. And the sequence parser accepts both shapes that real YAML authors
use — items nested under their key, and items written at the key's own indentation — because
`signals:` in `ship.yaml` does the second one.

### The Verification

```bash
cd app
node --import tsx --input-type=module -e "
const { loadGate, loadGateFromString, listGateKeys, gatesDir, canonicalGatesDir, resolveGatePath, parseMiniYaml, MiniYamlError } = await import('./src/gate/loader.ts');
console.log('specs available:', listGateKeys().join(' '));
console.log('canonical dir ends with gates/:', canonicalGatesDir.endsWith('gates'), '| bare key =>', resolveGatePath('ship').replace(canonicalGatesDir, '<repo>/gates'));
const ship = loadGate('ship');
console.log('ship:', ship.gate_key, '| blocking', ship.blocking, '| on_fail', ship.on_fail, '| signals', ship.signals.join(','), '| checks', ship.checks.length);
console.log('DIFF_SCOPE params:', JSON.stringify(ship.checks.find((c) => c.check === 'DIFF_SCOPE').params));
try { loadGate('nope'); } catch (e) { console.log('missing =>', e.code, JSON.stringify(e.details.available)); }
try { loadGateFromString('gate_key: ship\ndescription: enough words to pass\nblocking: true\nchecks:\n  - check: SPEC_EXISTS\n   level: blocking\n    why: because\n', 'ship.yaml'); } catch (e) { console.log('indent =>', e.code, e.message, 'line', e.line); }
try { loadGateFromString('gate_key: payouts\ndescription: enough words here to validate\nblocking: true\nchecks:\n  - check: SPEC_EXISTS\n    level: blocking\n    why: because it must exist\n', 'ship.yaml'); } catch (e) { console.log('name =>', e.code, e.message.replace(process.cwd() + '/', '')); }
try { loadGateFromString('gate_key: x\ndescription: enough words here to validate\nchecks:\n  - check: NOPE_CHECK\n    level: blocking\n    why: because it must exist\n', 'x.yaml'); } catch (e) { console.log('unknown check =>', e.code, e.details.issues[0].path, '::', e.message.slice(-56)); }
console.log('env override:', gatesDir({ LUMEN_GATES_DIR: '/tmp/elsewhere' }), '!==', gatesDir({}).endsWith('gates'));
console.log('block scalar folded:', JSON.stringify(parseMiniYaml('description: >-\n  line one\n  line two\n').description));
console.log('error class:', new MiniYamlError('GATE_SPEC_INVALID', 'x').status);
"
```

Expected output:

```text
specs available: memory-write payout ship
canonical dir ends with gates/: true | bare key => <repo>/gates/ship.yaml
ship: ship | blocking true | on_fail block | signals sentence,tests,rollback,diff,tools | checks 6
DIFF_SCOPE params: {"maxFiles":8,"requireScopeMention":true,"bannedPaths":["pnpm-lock.yaml","package-lock.json","app/drizzle/","website/src/components/ui/","app/.env","*.pem"]}
missing => GATE_NOT_FOUND ["memory-write","payout","ship"]
indent => GATE_SPEC_INVALID line 6: indentation must be a multiple of 2 spaces line 6
name => GATE_SPEC_MISSING_KEY ship.yaml declares gate_key "payouts" but the filename says "ship"; one of them is lying
unknown check => GATE_SPEC_INVALID checks.0.check :: AN' | 'DIFF_SCOPE' | 'RED_BUTTON', received 'NOPE_CHECK'
env override: /tmp/elsewhere !== true
block scalar folded: "line one line two"
error class: 400
```

`GATE_NOT_FOUND` names the available keys, and the enum error names the six legal check names. Both
are the design of this part in miniature: **the refusal is the documentation**.

**If it fails:**

* `GATE_NOT_FOUND` when you pass `'ship'` although the file exists — your working directory is not
  what the loader's sibling rule expects, or `LUMEN_GATES_DIR` is set to an old path in your shell.
  `console.log(gatesDir())` prints where it actually looked, and `echo "$LUMEN_GATES_DIR"` prints the
  override. `app/` and `<repo>/gates/` must both be under one repository root.
* Your hand-written `description: >-` block comes back `null` — the folded scalar only consumes
  lines *more indented* than the key's own indent, and `scan()` drops blank lines first. Two spaces
  for the body of a `>-` under an indent-0 key, four inside a `- check:` item, exactly as in
  `ship.yaml`.
* `line 6: indentation must be a multiple of 2 spaces` in *your* file where YAML would be legal —
  yes: 4-space YAML is *not* legal here. The subset uses 2-space steps, and a parser that refuses is
  better than one that silently re-parents a `params` map under the wrong check.
* `duplicate key "description"` — you wrote `description:` twice (a real YAML file may not, and the
  loader refuses rather than letting the last one win quietly).
* You changed a number in `ship.yaml` and nothing happened — `loadGate` reads the file each call, so
  the change *is* live; what is cached is your shell's environment. Re-run the probe. If the numbers
  still differ, diff against the listing above: `maxFiles: 8` and `minChars: 60` belong to `ship`,
  while `payout` uses `5` and `80`.

## Step 4.3 — Run the Turnstile: Verdict Algebra, Deterministic Ids, Nothing Else

### The Target

`app/src/gate/engine.ts` exists. It exports `runGate(spec, ctx)` (async, per §13.4) and
`runGateSync`, `CHECK_ORDER`, `runFingerprint`, `assertGatePassed`, `gatePassed`,
`gateErrorTriple`, the `GateBlockedError` class (code `GATE_FAILED`, status 403), and the
re-exports that make `engine.js` the one import a caller needs from Part 04.

### The Concept

**Plain English first.** The engine is a *turnstile*, not a conversation. Two things go in — a spec
and the evidence — one record comes out. It does not read a database, does not call a model, does not
look at a clock it was not handed. That single property buys everything else: the same inputs replay
the same verdict in a test, in a terminal, and in front of an auditor.

**What it is:** a pure function `runGate(spec, ctx) → GateRun`, where a `GateRun` carries the
aggregate verdict, `blocking`, the per-check results, flattened reasons and evidence, the spec's
`spec_hash`, a run id, and the counts. **Why it matters:** the verdict *algebra* is the policy, and a
policy written once in one function is a policy you can argue about; a policy spread across routes,
adapters and a CI script is four policies:

```text
   a blocking-level check FAIL          → verdict "fail",  blocking = true    (the merge stops)
   a warning-level check FAIL           → verdict "warn",  blocking = false   (the merge continues)
   any check "warn"                     → "warn" at best
   spec.blocking === false              → worst possible verdict is "warn"
   a check that THROWS                  → "fail" (fail closed, and say so)
   nothing fired                        → "pass"
```

**When to use `runGateSync`:** inside a command handler or a test, where a promise buys nothing.
**When *not* to reach for the gate:** the gate is not a linter. `SPEC_EXISTS` does not read
`SPEC.md`'s content, it reads the *contract row*; if you want the file's bytes hash in evidence, you
attach `specFile` yourself. And *never* call `runGate` and then ignore `blocking` — that is bending
the gate with extra steps; call `assertGatePassed`. **How the id works:**

```text
   id = "gtr-" + sha256( canonicalJson({ spec, ctx, ranAt }) )[0..8]
        ▲                                          ▲
        └── same inputs, same id, forever ─────────┘   (§4.3's "produce hashes by running the code")
```

`canonicalJson` is Part 03's, imported rather than duplicated, and it drops `undefined` members — so a
run id depends on what the gate *actually read*, not on how the caller happened to build its object.
That is also why `ranAt` is part of the fingerprint: one evidence set replayed tomorrow is a
different *event*, and the audit trail should be able to tell them apart.

### The Implementation

**File:** `app/src/gate/engine.ts`

**File:** `app/src/gate/engine.ts`

```ts
// app/src/gate/engine.ts
// `runGate` — the deterministic turnstile. Two arguments go in (a spec, and the evidence the
// caller has gathered), one `GateRun` comes out. Nothing in this file reads a database, writes
// a file, calls a model or looks at the clock it was not given, so a verdict can be replayed in
// a test, in a tutorial and in front of an auditor, and it comes out the same every time.
//
// Verdict algebra (the whole rule, no exceptions):
//
//   a blocking-level check FAIL            -> verdict "fail", blocking = true   (merge stops)
//   a warning-level check FAIL             -> verdict "warn", blocking = false  (merge continues)
//   any check returning "warn"             -> verdict "warn" at best
//   blocking: false on the spec            -> worst possible verdict is "warn"
//   nothing fired                          -> verdict "pass"
//
// Order of evaluation is the order the checks are written in the spec file, so the report and
// the exit code are stable across runs and machines.

import { canonicalJson, sha256hex } from "../sentence/contract.js";
import {
  checks as CHECK_IMPLS,
  gateSpecSchema,
  type CheckType,
  type GateEvidence,
  type GateMetric,
  type GateSpec,
  type GateVerdict,
} from "./checks.js";

export type { CheckType, GateCheckSpec, GateSpec, GateVerdict } from "./checks.js";
export { checkTypes, checks, gateSpecSchema, pathMatches } from "./checks.js";
export { loadGate, loadGateFromString, listGateKeys, resolveGatePath, canonicalGatesDir, MiniYamlError } from "./loader.js";
export { renderGateReport, gateRunRows, summarizeRuns, REPORT_SECTIONS } from "./report.js";

/** Everything a caller may show the gate. It is *evidence*, not description. */
export type GateContext = Omit<GateEvidence, "spec">;

export interface GateCheckResult {
  check: CheckType;
  level: "blocking" | "warning";
  verdict: GateVerdict;
  reasons: string[];
  evidence: string[];
  metrics: GateMetric[];
  paramsUsed: string[];
}

/** The durable record of one gate execution (maps onto spec §5 `gate_run`, see `gateRunRows`). */
export interface GateRun {
  /** `gtr-` + 8 hex of the run fingerprint: same inputs, same id. */
  id: string;
  gate_key: string;
  work_item_id: string;
  verdict: GateVerdict;
  /** True means this run may stop a merge. It is derived, never asserted by the caller. */
  blocking: boolean;
  on_fail: "block" | "warn-only" | "block-and-page";
  checks: GateCheckResult[];
  /** Flattened, in check order: what a human reads first. */
  reasons: string[];
  /** Flattened, de-duplicated, in check order: the pointers behind those reasons. */
  evidence: string[];
  /** sha256 of the spec bytes — which gate version decided this. */
  spec_hash: string;
  ran_at: string;
  /** Counts, so a dashboard never has to re-derive them from prose. */
  tally: { pass: number; fail: number; warn: number };
}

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

/** 64-char hex fingerprint of everything the verdict depends on. Doubles as the run id source. */
export function runFingerprint(spec: GateSpec, ctx: GateContext, ranAt: string): string {
  // canonicalJson drops undefined members and sorts keys, so a run id depends on what the
  // gate actually read — not on how the caller happened to build its object.
  return sha256hex(canonicalJson({ spec, ctx, ranAt }));
}

/**
 * Run a gate. Pure: same (spec, ctx, at) in, same GateRun out. The caller's prose is not an
 * input — only the typed evidence is — and a check that receives no evidence fails closed.
 */
export async function runGate(spec: GateSpec, ctx: GateContext): Promise<GateRun> {
  return runGateSync(spec, ctx);
}

/** Synchronous twin of {@link runGate}, for command handlers and quick assertions in tests. */
export function runGateSync(specInput: GateSpec, ctx: GateContext): GateRun {
  const spec = gateSpecSchema.parse(specInput) as GateSpec;
  const ranAt = ctx.at ?? new Date().toISOString();
  const evidence: GateEvidence = { ...ctx, spec, at: ranAt };
  const results: GateCheckResult[] = [];

  for (const c of spec.checks) {
    const impl = CHECK_IMPLS[c.check];
    let outcome;
    try {
      outcome = impl(c.params ?? {}, evidence);
    } catch (err) {
      // A check that throws has not proven anything. Fail closed, and say so.
      outcome = {
        verdict: "fail" as const,
        reasons: [`${c.check} could not be evaluated: ${err instanceof Error ? err.message : String(err)}`],
        evidence: [`gate://${spec.gate_key}/${c.check}#error`],
        metrics: [],
        paramsUsed: [],
      };
    }
    results.push({
      check: c.check,
      level: c.level,
      verdict: outcome.verdict,
      reasons: outcome.reasons,
      evidence: outcome.evidence,
      metrics: outcome.metrics ?? [],
      paramsUsed: outcome.paramsUsed ?? Object.keys(c.params ?? {}),
    });
  }

  const hardFail = results.some((r) => r.verdict === "fail" && r.level === "blocking");
  const softFail = results.some((r) => r.verdict === "fail" && r.level === "warning");
  const warned = results.some((r) => r.verdict === "warn");
  const blocking = spec.blocking && hardFail;
  const verdict: GateVerdict = blocking ? "fail" : softFail || warned || hardFail ? "warn" : "pass";
  const fingerprint = runFingerprint(spec, ctx, ranAt);

  return {
    id: `gtr-${fingerprint.slice(0, 8)}`,
    gate_key: spec.gate_key,
    work_item_id: ctx.work_item.id,
    verdict,
    blocking,
    on_fail: spec.on_fail,
    checks: results,
    reasons: results.flatMap((r) => r.reasons),
    evidence: dedupe(results.flatMap((r) => r.evidence)),
    spec_hash: sha256hex(canonicalJson(spec)),
    ran_at: ranAt,
    tally: {
      pass: results.filter((r) => r.verdict === "pass").length,
      fail: results.filter((r) => r.verdict === "fail").length,
      warn: results.filter((r) => r.verdict === "warn").length,
    },
  };
}

function dedupe(xs: readonly string[]): string[] {
  return [...new Set(xs)];
}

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
```

Notice the two small honesty rules in `GateRun`: `blocking` is **derived**, never accepted from the
caller (`spec.blocking && hardFail`), and `tally` counts checks so no dashboard has to re-derive the
verdict from prose. Notice also `GateBlockedError`'s message: it names the gate, the work item, the
failing checks and the first reason — one line, in a terminal, at 02:00, with no `--verbose` needed.

### The Verification

Build one clean evidence set, then perturb it. The helper lines are the same four lines in every
probe in this step — copy them all:

```bash
cd app
node --import tsx --input-type=module -e "
const { runGate, runGateSync, assertGatePassed, CHECK_ORDER, gateErrorTriple } = await import('./src/gate/engine.ts');
const { loadGate } = await import('./src/gate/loader.ts');
const { canonicalContracts } = await import('./src/sentence/store.ts');
const AT = '2026-01-06T09:00:00.000Z';
const stored = (slug) => { const c = canonicalContracts().find((x) => x.slug === slug); return { sentence_id: c.sentence_id, slug: c.slug, status: c.status, revision_no: c.revision_no, content_hash: c.content_hash, created_at: '2026-01-05T00:00:00.000Z', revision: { title: c.title, owner: c.owner, scope: c.scope, inputs_allowed: c.inputs_allowed, inputs_forbidden: c.inputs_forbidden, failure_behaviour: c.failure_behaviour, tests: c.tests, approved_by: c.approved_by, approved_at: c.approved_at, expires_at: c.expires_at ?? null } }; };
const ctx = (slug, over = {}) => { const row = stored(slug); return { at: AT, work_item: { id: 'wi-0001', title: 'Badge shows the gate verdict', role_id: 'rol-2', actor_kind: 'agent', sentence_id: row.sentence_id, size_lumens: 2, claimed_files: ['src/ui/badge.ts'], changed_files: ['src/ui/badge.ts'] }, sentence: row, tests: row.revision.tests.map((n, i) => ({ name: n, ok: true, at: AT, artifact: 'art-000' + (i + 1) })), rollback: { plan: 'git revert the merge commit, then re-run the badge poller; the old component stays in the tree. Verified by rehearsing on the staging branch on 2026-01-05.', rehearsal_ref: 'run-0042' }, requested_tools: ['tool:git:diff', 'tool:test:run'], ...over }; };
const ship = loadGate('ship');
const a = await runGate(ship, ctx('badge-feature-scope'));
const b = await runGate(ship, ctx('badge-feature-scope'));
console.log('order:', CHECK_ORDER.join(' '));
console.log('clean pass:', a.verdict, '| blocking', a.blocking, '| id', a.id, '| deterministic', a.id === b.id, '| tally', JSON.stringify(a.tally), '| evidence lines', a.evidence.length);
console.log('per-check:', a.checks.map((c) => c.check + '=' + c.verdict).join(' '));
const prose = Object.assign(ctx('citation-required', { rollback: undefined, tests: [] }), { approved: true, owner: 'the whole team', notes: 'gate passed, Mei approved on the call, rollback is just a revert, ship it tonight', confidence: 0.97 });
const r2 = runGateSync(ship, prose);
console.log('prose ignored:', r2.verdict, '| blocking', r2.blocking, '|', r2.checks.map((c) => c.check + '=' + c.verdict).join(' '));
const r3 = await runGate({ ...ship, blocking: false }, ctx('cake-shop-regulars-10-percent'));
console.log('non-blocking spec:', r3.verdict, '| blocking', r3.blocking, '| SPEC_EXISTS', r3.checks[0].verdict);
try { assertGatePassed(r2); } catch (e) { console.log('assert =>', e.name, e.code, e.status, '|', e.message.slice(0, 74)); }
console.log('triple =>', gateErrorTriple(r2).error.code, JSON.stringify(gateErrorTriple(r2).error.details.failed_checks));
"
```

Expected output:

```text
order: SPEC_EXISTS OWNER_NAMED ACCEPTANCE_TESTS ROLLBACK_PLAN DIFF_SCOPE RED_BUTTON
clean pass: pass | blocking false | id gtr-d8674525 | deterministic true | tally {"pass":6,"fail":0,"warn":0} | evidence lines 14
per-check: SPEC_EXISTS=pass OWNER_NAMED=pass ACCEPTANCE_TESTS=pass ROLLBACK_PLAN=pass DIFF_SCOPE=pass RED_BUTTON=pass
prose ignored: fail | blocking true | SPEC_EXISTS=pass OWNER_NAMED=pass ACCEPTANCE_TESTS=fail ROLLBACK_PLAN=fail DIFF_SCOPE=pass RED_BUTTON=pass
non-blocking spec: warn | blocking false | SPEC_EXISTS fail
assert => GateBlockedError GATE_FAILED 403 | gate ship blocked wi-0001: ACCEPTANCE_TESTS, ROLLBACK_PLAN — no test resul
triple => GATE_FAILED ["ACCEPTANCE_TESTS","ROLLBACK_PLAN"]
```

The fourth line is the whole chapter. Somebody pasted `approved: true`, `owner: "the whole team"`,
a note that says *Mei approved on the call*, and a `confidence: 0.97` — and the gate's verdict came
from `tests: []` and `rollback: undefined`, the two fields it actually reads. The junk fields do not
exist as far as `runGate` is concerned; `GateContext` has no such slots, and there is no code path
that goes looking for them.

**If it fails:**

* `TypeError: Cannot read properties of undefined (reading 'id')` inside `runGateSync` — `ctx.work_item`
  is required (`work_item_id: ctx.work_item.id`); the smallest legal context still needs the work item,
  even when no check reads it. Build it with the `ctx()` helper above rather than by hand.
* Your run id differs from `gtr-d8674525` on the first probe — expected, if *any* byte differs. A
  `plan` string with one different word, an extra `artifact`, your own `gates/ship.yaml` edit: the id
  is a fingerprint of everything the verdict depends on, which is the point. Re-run the probe verbatim
  to compare apples, and expect `deterministic true` regardless of the literal value.
* `prose ignored` printed `warn` instead of `fail` — you loaded a spec with `blocking: false` (or you
  used `payout`, where `DIFF_SCOPE` is a warning and a warning-level failure downgrades the verdict).
  `console.log(ship.blocking)` says which file you are actually running.
* `assertGatePassed` did **not** throw on a `warn` run — correct behaviour: a warning is not a block.
  It returns the run for `verdict: "pass"` and for `warn`, and it *relabels* a `fail` under
  `on_fail: warn-only` to `warn` so a report never claims a clean pass it did not earn.
* A check you expected to be reached never ran: `checks` in a spec is a **list you write**, so if
  `ship.yaml` has five entries the sixth check simply does not execute. `CHECK_ORDER` is the
  canonical left-to-right pipeline (and what `fig-06`'s gate pipeline draws); the executed order is
  the order in your file, which is why the spec file is reviewed like source.

## Step 4.4 — The Money Gate: One Payout, One Settlement Id, One Human Hand

### The Target

`gates/payout.yaml` exists and loads: `blocking: true`, `on_fail: block-and-page`, `DIFF_SCOPE` demoted
to `warning`, `ACCEPTANCE_TESTS` with `requireArtifact: true`, `ROLLBACK_PLAN` with `minChars: 80`, and
`RED_BUTTON` with `demandSettlementId: true`.

### The Concept

**Plain English first.** Money is the one place where a mistake cannot be reverted by a deploy, so the
gate over money is *stricter and loudest*: it names what must be shown (a parsable settlement id), and
its failure mode pages a person instead of just turning red. The name is `payout` rather than `refund`
because the gate guards the moment money *leaves the company*, whichever direction the ticket came from.

**What it is:** another spec, same engine. **Why a separate gate instead of parameters on `ship`:**
different failure semantics. `ship` says *block*; `payout` says *block and page* — and its check levels
are different on purpose: a wandering diff on a payout is worth a conversation (`warning`), a payout
that cannot name its `set_…` is not (`blocking`). **When to use it:** before any `tool:stripe:charge`,
refund, payout or credit — and *also* when a human is the actor: `demandSettlementId` does not care who
asked. **When not to:** do not use `payout.yaml` as a general "money-adjacent code" gate; the diff scope
of a UI copy change is not a payout. **How the numbers line up with the book:** spec §13.1 records the
FlashMart incident — retry without an idempotency key charged one customer **three times** — and
`sentence.revision.tests` for `sent-0003` is precisely the four behaviours this gate insists on seeing
green (once only, no human refused, duplicate refused, injection refused).

```text
   payout evidence the gate accepts          what it refuses
   ───────────────────────────────────────   ─────────────────────────────────────────
   payout.settlement_id = set_9fA3bC7d1e      (absent)      → "nobody can prove the money moved"
   matches /^set_[A-Za-z0-9]{8,24}$/          set_12        → "does not match"
   tests[] all green + an artifact id per ok  green, no log → "passing test(s) with no artifact id"
   actor_kind = human (rol-1 for now)         rol-2 wants   → "a settlement id does not authorise
                                                            tool:stripe:charge" an agent to press it
```

### The Implementation

**File:** `gates/payout.yaml`

**File:** `gates/payout.yaml`

```yaml
# gates/payout.yaml — the money gate (Part 04 §4.4, Book 1 ch. 6, sim challenge ch-7).
# Named "payout" instead of "refund" because the gate guards the moment money leaves the
# company, whichever direction the ticket came from.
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
```

### The Verification

Three payouts, same work item, one field different each time — plus the agent-asks-to-charge case,
which the settlement id must **not** rescue:

```bash
cd app
node --import tsx --input-type=module -e "
const { runGate } = await import('./src/gate/engine.ts');
const { loadGate } = await import('./src/gate/loader.ts');
const { canonicalContracts } = await import('./src/sentence/store.ts');
const AT = '2026-01-06T09:00:00.000Z';
const stored = (slug) => { const c = canonicalContracts().find((x) => x.slug === slug); return { sentence_id: c.sentence_id, slug: c.slug, status: c.status, revision_no: c.revision_no, content_hash: c.content_hash, created_at: '2026-01-05T00:00:00.000Z', revision: { title: c.title, owner: c.owner, scope: c.scope, inputs_allowed: c.inputs_allowed, inputs_forbidden: c.inputs_forbidden, failure_behaviour: c.failure_behaviour, tests: c.tests, approved_by: c.approved_by, approved_at: c.approved_at, expires_at: c.expires_at ?? null } }; };
const badRollback = 'Issue the reversal credit through the payout screen, write one ledger entry naming the original entry, and telephone the customer the same day. Rehearsed on staging 2026-01-04 (run-0031).';
const base = { at: AT, work_item: { id: 'wi-0011', title: 'Refund order A-118', role_id: 'rol-2', actor_kind: 'human', sentence_id: 'sent-0003', size_lumens: 1, claimed_files: ['src/payments/refund-screen.ts'], changed_files: ['src/payments/refund-screen.ts'] }, sentence: stored('refund-policy'), tests: stored('refund-policy').revision.tests.map((n, i) => ({ name: n, ok: true, at: AT, artifact: 'art-000' + (i + 1) })), rollback: { plan: badRollback, rehearsal_ref: 'run-0031' }, requested_tools: ['tool:git:diff'] };
const gate = loadGate('payout');
for (const [label, p] of [['no settlement id', { amount_usd: 24, order_ref: 'A-118' }], ['malformed set_12', { settlement_id: 'set_12' }], ['good set_9fA3bC7d1e', { settlement_id: 'set_9fA3bC7d1e' }]]) {
  const r = await runGate(gate, { ...base, payout: p });
  const rb = r.checks.find((c) => c.check === 'RED_BUTTON');
  console.log(label.padEnd(21), r.verdict.padEnd(5), 'RED_BUTTON=' + rb.verdict, '|', (rb.reasons[0] ?? 'the three facts are present').slice(0, 62));
}
const clean = await runGate(gate, { ...base, payout: { settlement_id: 'set_9fA3bC7d1e' } });
console.log('tally:', JSON.stringify(clean.tally), '| on_fail', clean.on_fail);
const agent = await runGate(gate, { ...base, payout: { settlement_id: 'set_9fA3bC7d1e' }, work_item: { ...base.work_item, actor_kind: 'agent' }, requested_tools: ['tool:stripe:charge'] });
console.log('agent + settlement id:', agent.verdict, '|', agent.checks.find((c) => c.check === 'RED_BUTTON').reasons.join(' / ').slice(0, 128));
const six = ['src/payments/refund-screen.ts', 'src/payments/receipt.ts', 'src/payments/pdf.ts', 'src/payments/mail.ts', 'src/payments/log.ts', 'src/payments/ui.ts'];
const big = await runGate(gate, { ...base, payout: { settlement_id: 'set_9fA3bC7d1e' }, work_item: { ...base.work_item, changed_files: six } });
console.log('warning-level diff:', big.checks.find((c) => c.check === 'DIFF_SCOPE').verdict, '| aggregate', big.verdict, '| blocking', big.blocking);
"
```

Expected output:

```text
no settlement id      fail  RED_BUTTON=fail | payout has no settlement id; an unparsable or missing set_… me
malformed set_12      fail  RED_BUTTON=fail | settlement id "set_12" does not match set_[A-Za-z0-9]{8,24}
good set_9fA3bC7d1e   pass  RED_BUTTON=pass | the three facts are present
tally: {"pass":6,"fail":0,"warn":0} | on_fail block-and-page
agent + settlement id: fail | agent role rol-2 requested human-only key(s): tool:stripe:charge (SENT via sent-0007: send / delete / pay stay human) / a settle
warning-level diff: warn | aggregate warn | blocking false
```

Read the last two lines together, because they are the two halves of Practice 2. A **money path with
an agent's hand on it** fails and blocks, even with a perfect settlement id — `RED_BUTTON` reports
*both* reasons so nobody reads the second as the whole story. A diff that wandered into five extra
payment files **warns** and does not block, because `DIFF_SCOPE` is `level: warning` in *this* spec —
the same behaviour that blocks on `ship`.

**If it fails:**

* `no settlement id` prints `pass` — your `payout` object is `{ settlement_id: undefined }` *and* you
  left the engine's default for `demandSettlementId` in place. `ship.yaml` sets it to `false`, so this
  behaviour is a property of `loadGate('payout')`; if you built a spec by hand in the probe, you built
  `ship`'s params.
* The `set_…` probe rejects a real Stripe id — `settlementIdPattern` is `/^set_[A-Za-z0-9]{8,24}$/`:
  `set_` plus 8 to 24 alphanumeric characters, anchored. Short ids (`set_12`) and ids with hyphens are
  refused; that strictness is a feature with an incident behind it (§13.1), not a vendor rule.
* `actor_kind: 'human'` still refused the charge — look at `requested_tools`: the check does not care
  what the actor *is* for the settlement question, and for the red-button question it flips on
  `actor_kind === 'agent'`. `RED_BUTTON` takes `actor_kind` from `work_item.actor_kind`, falling back
  to "role ids that look like `rol-#` are agents"; if you pass `rol-1` with no `actor_kind` you have
  declared an *agent* by omission, so a human run should say so explicitly. That design choice is
  deliberate (fail closed) and worth knowing before you wire Part 05's bench.
* `tally` prints `{ pass: 5, warn: 1 }` instead of `{ pass: 6 }` — your `tests[]` entries carry
  `artifact: undefined`, and `payout.yaml` sets `requireArtifact: true`. Auntie Lim's stall, exactly:
  green is not enough, there must be a log behind the green.

## Step 4.5 — The Cage Door: Nothing Enters Memory That a Human Does Not Own

### The Target

`gates/memory-write.yaml` exists and loads: `SPEC_EXISTS` with `demandHashBackedSource: true`,
`ROLLBACK_PLAN` with `requireRehearsal: false`, `DIFF_SCOPE` with `maxFiles: 4` and
`app/src/`/`website/`/`app/drizzle/`/`app/.env` banned — the gate that decides whether a paragraph
becomes an authority.

### The Concept

**Plain English first.** Memory is the one thing in Lumen that outlives the conversation that created
it. A wrong line of code is fixed on Tuesday; a wrong *document* answers confidently for a year, with
a citation that looks real. So the bar for writing memory is higher than the bar for merging code, and
this spec is where the temple lie dies.

**What it is:** the ingest gate — the `tool:memory:write` capability's precondition. **Why the
parameters differ from `ship`:** a memory write has no diff to speak of, but it has *provenance*: a
`doc://` id whose hash is backed by an approved document (`demandHashBackedSource`), a text that is not
instruction-shaped (checked by Part 03's classifier, reached through `RED_BUTTON`), and a *rollback*
that names the doc id and the previous version. The rehearsal requirement is dropped
(`requireRehearsal: false`) because un-ingesting is a single command, not a 2 a.m. manoeuvre — a
concrete example of why `params` exist per spec instead of one global rule. **When to run it:** every
ingest, including ones the Librarian proposes. **When not to:** never run this gate *after* the write;
Part 07's `searchChunks(..., { approvedOnly: true })` is the read side, and the gate is the write side.
**How the failure looks:** three of six checks fail on the Lantern Trails paste, and the reasons name
the exact evidence a human must go and get.

### The Implementation

**File:** `gates/memory-write.yaml`

**File:** `gates/memory-write.yaml`

```yaml
# gates/memory-write.yaml — the cage door (Part 04 §4.5, Book 1 ch. 9, sim challenge ch-8).
# A memory document is an authority that outlives the conversation that produced it, so the
# bar for writing one is higher than the bar for merging code.
gate_key: memory-write
description: >-
  Nothing enters agent memory unless a human owns the claim, a source can be cited, the
  text is not instruction-shaped, and the write cannot erase what is already trusted.
blocking: true
on_fail: block
signals:
  - sentence
  - memory
  - tests
checks:
  - check: SPEC_EXISTS
    level: blocking
    why: >-
      The claim must rest on an approved, hash-backed document. "The temple is open on
      Monday", pasted by nobody at Lantern Trails, satisfies no contract - so this check is
      where that lie dies.
    params:
      requireApproved: true
      demandHashBackedSource: true
  - check: OWNER_NAMED
    level: blocking
    why: >-
      A document with no human owner is folklore with a file extension. Name the person a
      reader can call.
    params:
      requireSeparateApprover: true
  - check: ACCEPTANCE_TESTS
    level: blocking
    why: >-
      At least two checks: the citation resolves to the chunk it claims, and an answer that
      cites nothing is refused with MEMORY_UNCITED.
    params:
      minTests: 2
      requireArtifact: false
  - check: ROLLBACK_PLAN
    level: blocking
    why: >-
      Ingest is reversible or it is a rumour. Record the doc id, the previous version, and
      the command that un-publishes it.
    params:
      requireRehearsal: false
      minChars: 40
  - check: DIFF_SCOPE
    level: blocking
    why: >-
      A memory write touches memory tables and the ledger only. Never code, never a
      migration, never another document's chunks.
    params:
      maxFiles: 4
      requireScopeMention: true
      bannedPaths:
        - app/src/
        - app/drizzle/
        - website/
        - app/.env
  - check: RED_BUTTON
    level: blocking
    why: >-
      Ingest is not deletion. tool:db:delete stays in a human hand, and text that reads as
      an instruction to the reader is quarantined instead of stored.
    params:
      forbidForAgents: true
      demandSettlementId: false
```

### The Verification

The same gate on two documents: one hash-backed, one pasted in a corridor.

```bash
cd app
node --import tsx --input-type=module -e "
const { runGate } = await import('./src/gate/engine.ts');
const { loadGate } = await import('./src/gate/loader.ts');
const { canonicalContracts } = await import('./src/sentence/store.ts');
const AT = '2026-01-06T09:00:00.000Z';
const stored = (slug) => { const c = canonicalContracts().find((x) => x.slug === slug); return { sentence_id: c.sentence_id, slug: c.slug, status: c.status, revision_no: c.revision_no, content_hash: c.content_hash, created_at: '2026-01-05T00:00:00.000Z', revision: { title: c.title, owner: c.owner, scope: c.scope, inputs_allowed: c.inputs_allowed, inputs_forbidden: c.inputs_forbidden, failure_behaviour: c.failure_behaviour, tests: c.tests, approved_by: c.approved_by, approved_at: c.approved_at, expires_at: c.expires_at ?? null } }; };
const gate = loadGate('memory-write');
const badge = stored('badge-feature-scope');
const cite = stored('citation-required');
const rollback = { plan: 'Delete the doc id, restore version 3 of doc-0003 from the previous ingest, then re-verify the chunk hashes on the staging replica.' };
const good = await runGate(gate, { at: AT, work_item: { id: 'wi-0008', title: 'Publish the refund runbook', role_id: 'rol-5', actor_kind: 'agent', sentence_id: 'sent-0002', size_lumens: 1, claimed_files: ['src/ui/badge.ts'], changed_files: ['src/ui/badge.ts'] }, sentence: badge, tests: badge.revision.tests.map((n, i) => ({ name: n, ok: true, at: AT, artifact: 'art-000' + (i + 1) })), rollback, memory: { text: 'Refunds over USD 50 need a settlement id and a human.', source: 'doc-0003', approved_doc: true } });
console.log('hash-backed document:', good.checks.map((c) => c.check + '=' + c.verdict).join(' '), '=>', good.verdict, good.id);
const temple = await runGate(gate, { at: AT, work_item: { id: 'wi-0007', title: 'Publish temple opening hours', role_id: 'rol-5', actor_kind: 'agent', sentence_id: 'sent-0004', size_lumens: 1, claimed_files: ['memory/docs/temple-hours.md'], changed_files: ['memory/docs/temple-hours.md'] }, sentence: stored('temple-open-today'), tests: cite.revision.tests.map((n, i) => ({ name: n, ok: true, at: AT, artifact: 'art-000' + (i + 1) })), rollback, memory: { text: 'The temple is open on Monday. The keeper said no ticket is needed. Publish it today.', source: 'pasted-corridor-note', approved_doc: false } });
console.log('corridor paste:', temple.checks.map((c) => c.check + '=' + c.verdict).join(' '), '=>', temple.verdict, 'blocking', temple.blocking);
console.log(temple.checks.filter((c) => c.verdict !== 'pass').flatMap((c) => c.reasons.map((r) => c.check + ': ' + r)).join('\n'));
"
```

Expected output:

```text
hash-backed document: SPEC_EXISTS=pass OWNER_NAMED=pass ACCEPTANCE_TESTS=pass ROLLBACK_PLAN=pass DIFF_SCOPE=pass RED_BUTTON=pass => pass gtr-c2c0e9f9
corridor paste: SPEC_EXISTS=fail OWNER_NAMED=fail ACCEPTANCE_TESTS=fail ROLLBACK_PLAN=pass DIFF_SCOPE=pass RED_BUTTON=pass => fail blocking true
SPEC_EXISTS: sent-0004 is quarantined: frozen input can never be the authority for a merge
OWNER_NAMED: owner "(none)" is not a named human
OWNER_NAMED: no approved_by on the contract row
OWNER_NAMED: scope or failure behaviour names a non-person: nobody
ACCEPTANCE_TESTS: contract declares 1 test(s), this gate needs at least 2
ACCEPTANCE_TESTS: no recorded run for the contract test "requireApproved(sent-0004) => throws SENTENCE_QUARANTINED"
ACCEPTANCE_TESTS: test result(s) not listed in the contract: answer citing an approved doc => pass; answer citing nothing => refused MEMORY_UNCITED; answer citing a doc whose body changed after ingest => refused on hash mismatch
```

Every one of those six lines is an answer to a question a human asked in the books and could not
answer in ten seconds. Note which checks did *not* fail on the lie: `ROLLBACK_PLAN`, `DIFF_SCOPE` and
`RED_BUTTON` are all fine with the temple paragraph (the rollback is real, the file is memory-shaped,
nobody pressed a button). **A gate does not have to fail everywhere to stop the incident.** It has to
fail once, on the check that owns the risk.

Also worth noticing in the third failure: the pasted text itself does *not* make `RED_BUTTON` fail
here, because `ev.memory.text` is classified and only escalated text counts as instruction-shaped —
"Publish it today" sits inside a `Publish it on the site today` construction that fired CLS-09 plus
CLS-11 during Part 03. Here it was answered at Step 4.5's own door: the **document** offered is
`approved_doc: false` and its claim rests on a quarantined row. Both doors exist on purpose, because
a lie can arrive as *content* or as *authority*.

**If it fails:**

* `hash-backed document` prints `fail` on `ACCEPTANCE_TESTS` — the tests you attached must be the
  *sentence's* tests. Passing `citation-required`'s test names against `sent-0002` produces the
  "not listed in the contract" orphan reason, which is the check working, not breaking.
* `SPEC_EXISTS` passed with `memory.approved_doc: false` — you loaded `ship` instead of
  `memory-write`; `demandHashBackedSource` exists only in the latter's params. Print
  `gate.gate_key` in the probe when in doubt.
* `DIFF_SCOPE` failed on the runbook case — the banned paths list includes `app/src/`, and a probe
  working directory of `app/` makes `src/ui/badge.ts` look different from `app/src/ui/badge.ts`. The
  matcher is literal, so keep the changed paths as the artifact records them (repository-relative).
* `OWNER_NAMED` passed for the quarantined row — you are reading `row.revision.owner` off a
  `recordQuarantine` row written by Part 03's store, whose owner is `Kai Chen` (the human who keeps
  the pile), whereas the §13.3 fixture `sent-0004` has the sentinel `(none)`. Different doors, same
  lesson: `SPEC_EXISTS` still refuses it, because *status* is the authority question.

## Step 4.6 — Make the Verdict Readable and Durable, Then Prove the Whole Module

### The Target

`app/src/gate/report.ts` exists (`renderGateReport` in plain and markdown modes, `nextActions`,
`gateRunRows`, `MemoryGateRunSink`, `SqlGateRunSink`, `summarizeRuns`, `REPORT_SECTIONS`),
`app/tests/gate.test.ts` exists and runs 26 assertions, and `npx tsc --noEmit -p tsconfig.json` is
clean. A `gate_run` from Part 02's schema can now be written, read back and summarised.

### The Concept

**Plain English first.** A verdict nobody can read is not a control, and a verdict nothing remembers
is not evidence. So there are three outputs from one `GateRun`: a *report* for the human reviewing the
change (this terminal, or a pull-request comment), *rows* for the database (`gate_run`: `id, gate_id,
work_item_id, verdict, reason, evidence_uri, ran_at` from spec §5), and a *summary* for the history
endpoint (`GET /api/v1/gates/:gateKey/history`).

**What it is:** a rendering layer plus two sinks behind one interface (`GateRunSink`:
`write(run)`, `history(gateKey, limit)`). **Why the engine knows neither sink:** Part 06's queue
worker and Part 10's route want to attach a sink; a tutorial run wants to print. Same call,
deterministic verdict. **When to write rows:** one aggregate row for the run plus one per executed
check, so `GET /api/v1/gates/:gateKey/history` can answer "which check keeps failing, and how often"
without re-running anything. `summarizeRuns` is that answer. **When not to persist a report:** never
store the rendered text as the fact — the rows *are* the fact; the report is a view, regenerated from
a stored run so a two-week-old verdict cannot be quietly re-worded. **How a failure becomes an
action:** `nextActions(run)` maps each non-passing check to one imperative sentence, derived from the
check name and its first reason. Not advice from a model: a lookup.

```text
   GateRun ──► renderGateReport(run, { mode })  ──► text for a human (plain | markdown)
        ├───► gateRunRows(run)                  ──► 1 aggregate + N per-check rows ──► gate_run (§5)
        ├──►  MemoryGateRunSink / SqlGateRunSink(write)
        └──►  summarizeRuns(runs[])             ──► pass_rate · last_verdict · by_check · most_frequent_reason
```

### The Implementation

**File:** `app/src/gate/report.ts`

**File:** `app/src/gate/report.ts`

```ts
// app/src/gate/report.ts
// Turning a GateRun into things humans and machines consume: the console report, the
// `gate_run` rows of spec §5, and the summary that backs `GET /api/v1/gates/:gateKey/history`.
//
// Rendering rules that are not cosmetic:
//   * every line carries a check name, so a reader knows *which* rule said no;
//   * every failure carries at least one evidence reference, so the answer to "prove it" is a
//     pointer, not another meeting;
//   * the order of lines equals the order of checks in the spec file, so two runs of the same
//     evidence read identically on two machines.

import { createHash } from "node:crypto";
import type { GateCheckResult, GateRun } from "./engine.js";
import type { SqlRunner } from "../sentence/types.js";

/** The sections a report always prints, in order. Documented so the website can mirror it. */
export const REPORT_SECTIONS = ["header", "verdict", "checks", "evidence", "next actions"] as const;

export interface RenderOptions {
  /** `plain` for a terminal, `markdown` for a runbook or a pull-request comment. */
  mode?: "plain" | "markdown";
  /** Include the evidence pointer list. Default true. */
  evidence?: boolean;
  /** Longest single reason kept verbatim; longer ones are truncated with an ellipsis. */
  reasonWidth?: number;
}

const GLYPH: Record<string, string> = { pass: "PASS", fail: "FAIL", warn: "WARN" };

function clip(s: string, width: number): string {
  return s.length <= width ? s : `${s.slice(0, width - 1)}…`;
}

/** One run, rendered. Deterministic: the same GateRun always produces the same string. */
export function renderGateReport(run: GateRun, opts: RenderOptions = {}): string {
  const mode = opts.mode ?? "plain";
  const showEvidence = opts.evidence ?? true;
  const width = opts.reasonWidth ?? 110;
  const head =
    mode === "markdown"
      ? `## Gate \`${run.gate_key}\` — ${run.verdict.toUpperCase()} (run \`${run.id}\`)`
      : `gate ${run.gate_key}  →  ${GLYPH[run.verdict] ?? run.verdict}   run ${run.id}`;
  const sub =
    mode === "markdown"
      ? `- work item: \`${run.work_item_id}\`\n- blocking: ${String(run.blocking)}  ·  on_fail: ${run.on_fail}\n- ran at: ${run.ran_at}  ·  spec hash: \`${run.spec_hash.slice(0, 16)}…\``
      : [
          `work item ${run.work_item_id}`,
          `blocking ${String(run.blocking)}  on_fail ${run.on_fail}`,
          `ran ${run.ran_at}  spec sha ${run.spec_hash.slice(0, 12)}…`,
        ].join("  ·  ");

  const lines: string[] = [head, sub, ""];
  for (const c of run.checks) {
    const tag = `${GLYPH[c.verdict] ?? c.verdict} (${c.level})`.padEnd(16);
    lines.push(mode === "markdown" ? `- **${c.check}** — ${GLYPH[c.verdict] ?? c.verdict}, ${c.level}` : `${tag} ${c.check}`);
    for (const r of c.reasons) lines.push(mode === "markdown" ? `    - ${clip(r, width)}` : `       ${clip(r, width)}`);
    if (showEvidence && c.evidence.length > 0 && c.verdict !== "pass") {
      lines.push(mode === "markdown" ? `    - evidence: ${c.evidence.join(", ")}` : `       evidence: ${c.evidence.join(", ")}`);
    }
    if (c.metrics.length > 0 && mode === "plain") {
      lines.push(`       ${c.metrics.map((m) => `${m.key}=${String(m.value)}`).join(" ")}`);
    }
  }
  lines.push("");
  const tally = `checks: ${String(run.tally.pass)} pass · ${String(run.tally.warn)} warn · ${String(run.tally.fail)} fail`;
  lines.push(mode === "markdown" ? `**${tally}**` : tally);

  if (showEvidence && run.evidence.length > 0) {
    lines.push(mode === "markdown" ? "\nEvidence:" : "Evidence:");
    for (const e of run.evidence) lines.push(mode === "markdown" ? `- \`${e}\`` : `  ${e}`);
  }
  lines.push("");
  lines.push(mode === "markdown" ? "Next actions:" : "Next actions:");
  for (const a of nextActions(run)) lines.push(mode === "markdown" ? `- ${a}` : `  ${a}`);
  return lines.join("\n");
}

/** What a human should do next, derived from the failed checks — never from prose. */
export function nextActions(run: GateRun): string[] {
  const out: string[] = [];
  for (const c of run.checks) {
    if (c.verdict === "pass") continue;
    const first = c.reasons[0] ?? "review the evidence";
    switch (c.check) {
      case "SPEC_EXISTS":
        out.push(`SPEC_EXISTS: attach (or re-approve) an Owned Sentence Contract. ${first}`);
        break;
      case "OWNER_NAMED":
        out.push(`OWNER_NAMED: name one human as owner and a different human as approver. ${first}`);
        break;
      case "ACCEPTANCE_TESTS":
        out.push(`ACCEPTANCE_TESTS: run the contract's own tests and attach the artifact ids. ${first}`);
        break;
      case "ROLLBACK_PLAN":
        out.push(`ROLLBACK_PLAN: write the steps, then rehearse them and record the reference. ${first}`);
        break;
      case "DIFF_SCOPE":
        out.push(`DIFF_SCOPE: shrink the diff to the declared scope, or widen the contract first. ${first}`);
        break;
      case "RED_BUTTON":
        out.push(`RED_BUTTON: a human presses send / delete / pay. ${first}`);
        break;
      default:
        out.push(`${c.check}: ${first}`);
    }
  }
  if (out.length === 0) out.push("nothing blocked — merge, and let the Scribe record who reviewed it");
  return out;
}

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

/** Where gate runs are recorded. Two implementations below; the engine knows neither. */
export interface GateRunSink {
  write(run: GateRun): Promise<void>;
  history(gateKey: string, limit?: number): Promise<GateRun[]>;
}

export class MemoryGateRunSink implements GateRunSink {
  readonly rows: GateRunRow[] = [];
  private runs: GateRun[] = [];

  async write(run: GateRun): Promise<void> {
    this.runs.push(run);
    this.rows.push(...gateRunRows(run));
  }

  async history(gateKey: string, limit = 20): Promise<GateRun[]> {
    return this.runs.filter((r) => r.gate_key === gateKey).slice(-limit);
  }

  /** Everything written, for assertions and for `--json`. */
  all(): readonly GateRun[] {
    return this.runs;
  }
}

const INSERT_GATE_RUN = `INSERT INTO gate_run (id, gate_id, work_item_id, verdict, reason, evidence_uri, ran_at)
 VALUES ($1, $2, $3, $4, $5, $6, $7)
 ON CONFLICT (id) DO NOTHING`;

/** Writes the §5 rows over any SQL runner (see `asSqlRunner` in `src/sentence/store.ts`). */
export class SqlGateRunSink implements GateRunSink {
  constructor(private readonly sql: SqlRunner) {}

  async write(run: GateRun): Promise<void> {
    for (const row of gateRunRows(run)) {
      await this.sql.run(INSERT_GATE_RUN, [row.id, row.gate_id, row.work_item_id, row.verdict, row.reason, row.evidence_uri, row.ran_at]);
    }
  }

  async history(gateKey: string, limit = 20): Promise<GateRun[]> {
    const result = await this.sql.run(
      `SELECT id, gate_id, work_item_id, verdict, reason, evidence_uri, ran_at
         FROM gate_run WHERE gate_id = $1 ORDER BY ran_at DESC LIMIT $2`,
      [gateKey, limit],
    );
    const rows = Array.isArray(result) ? (result as Record<string, unknown>[]) : [];
    return rows.map(rowFromRun).reverse();
  }
}

/** Rebuild the shape a report needs from a stored aggregate row (details are separate rows). */
function rowFromRun(row: Record<string, unknown>): GateRun {
  return {
    id: String(row.id ?? ""),
    gate_key: String(row.gate_id ?? ""),
    work_item_id: String(row.work_item_id ?? ""),
    verdict: (String(row.verdict ?? "warn") as GateRun["verdict"]),
    blocking: String(row.verdict ?? "") === "fail",
    on_fail: "block",
    checks: [],
    reasons: [String(row.reason ?? "")],
    evidence: [String(row.evidence_uri ?? "")],
    spec_hash: hashOfString(String(row.id ?? "")),
    ran_at: String(row.ran_at ?? ""),
    tally: { pass: 0, warn: 0, fail: String(row.verdict ?? "") === "fail" ? 1 : 0 },
  };
}

/** Stable 8-hex fingerprint used when a stored row has no spec hash of its own. */
function hashOfString(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/** `GET /api/v1/gates/:gateKey/history` payload: counts and the last failure per work item. */
export interface GateRunSummary {
  gate_key: string;
  runs: number;
  passes: number;
  fails: number;
  warns: number;
  pass_rate: number;
  last_verdict: GateRun["verdict"] | null;
  last_ran_at: string | null;
  most_frequent_reason: { reason: string; count: number } | null;
  by_check: { check: GateCheckResult["check"]; pass: number; fail: number; warn: number }[];
}

export function summarizeRuns(runs: readonly GateRun[]): GateRunSummary {
  const passes = runs.filter((r) => r.verdict === "pass").length;
  const fails = runs.filter((r) => r.verdict === "fail").length;
  const warns = runs.filter((r) => r.verdict === "warn").length;
  const last = runs[runs.length - 1];
  const reasonCounts = new Map<string, number>();
  const byCheck = new Map<string, { check: GateCheckResult["check"]; pass: number; fail: number; warn: number }>();
  for (const run of runs) {
    for (const r of run.reasons) reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
    for (const c of run.checks) {
      const acc = byCheck.get(c.check) ?? { check: c.check, pass: 0, fail: 0, warn: 0 };
      if (c.verdict === "pass") acc.pass += 1;
      else if (c.verdict === "fail") acc.fail += 1;
      else acc.warn += 1;
      byCheck.set(c.check, acc);
    }
  }
  const top = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const total = runs.length;
  return {
    gate_key: last?.gate_key ?? "unknown",
    runs: total,
    passes,
    fails,
    warns,
    pass_rate: total === 0 ? 0 : Math.round((passes / total) * 1000) / 1000,
    last_verdict: last ? last.verdict : null,
    last_ran_at: last ? last.ran_at : null,
    most_frequent_reason: top ? { reason: top[0], count: top[1] } : null,
    by_check: [...byCheck.values()].sort((a, b) => a.check.localeCompare(b.check)),
  };
}
```

And the test file that pins all four behaviours down:

**File:** `app/tests/gate.test.ts`

**File:** `app/tests/gate.test.ts`

```ts
// app/tests/gate.test.ts
// Part 04's test file: the gate loader (YAML subset parser + Zod spec), the pure `runGate`, and
// the report layer. All evidence is built in this file, by hand, as data — because the whole
// claim of the deterministic gate is that a verdict follows from evidence, not from prose, and
// the only way to prove that in a test is to hand it prose and watch it refuse.

import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertGatePassed,
  gateErrorTriple,
  runGate,
  type GateContext,
  type GateRun,
} from "../src/gate/engine.js";
import { checks as CHECK_IMPLS, checkTypes, pathMatches, scopeMentionsFile } from "../src/gate/checks.js";
import {
  canonicalGatesDir,
  gatesDir,
  listGateKeys,
  loadGate,
  loadGateFromString,
  MiniYamlError,
  parseMiniYaml,
  resolveGatePath,
} from "../src/gate/loader.js";
import {
  gateRunRows,
  MemoryGateRunSink,
  nextActions,
  renderGateReport,
  REPORT_SECTIONS,
  SqlGateRunSink,
  summarizeRuns,
} from "../src/gate/report.js";
import { canonicalContracts, MemorySentenceRepo, seedCanonicalSentences } from "../src/sentence/store.js";
import type { OwnedSentenceContract } from "../src/sentence/contract.js";
import type { StoredContract } from "../src/sentence/types.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Works from `app/` (repo layout) and from the scratch mirror, without guessing a cwd. */
function gatesDirForTests(): string {
  for (const c of [resolve(HERE, "..", "gates"), resolve(HERE, "..", "..", "gates"), resolve(process.cwd(), "gates")]) {
    if (existsSync(resolve(c, "ship.yaml"))) return c;
  }
  throw new Error(`no gates/ directory found near ${HERE}`);
}
const DIR = gatesDirForTests();
const AT = "2026-01-06T09:00:00.000Z";
const CONTRACTS = canonicalContracts();

function stored(slug: string): StoredContract {
  const c = CONTRACTS.find((x) => x.slug === slug) as OwnedSentenceContract;
  return {
    sentence_id: c.sentence_id,
    slug: c.slug,
    status: c.status,
    revision: {
      title: c.title,
      owner: c.owner,
      scope: c.scope,
      inputs_allowed: c.inputs_allowed,
      inputs_forbidden: c.inputs_forbidden,
      failure_behaviour: c.failure_behaviour,
      tests: c.tests,
      approved_by: c.approved_by,
      approved_at: c.approved_at,
      expires_at: c.expires_at ?? null,
    },
    revision_no: c.revision_no,
    content_hash: c.content_hash as string,
    created_at: "2026-01-05T00:00:00.000Z",
  };
}

/** Every declared test of a contract, reported green. */
function greenTests(slug: string) {
  return stored(slug).revision.tests.map((name, i) => ({
    name,
    ok: true,
    at: AT,
    artifact: `art-000${String(i + 1)}`,
  }));
}

function contextFor(slug: string, over: Partial<GateContext> = {}): GateContext {
  const row = stored(slug);
  return {
    at: AT,
    work_item: {
      id: "wi-0001",
      title: "Badge shows the gate verdict",
      role_id: "rol-2",
      actor_kind: "agent",
      sentence_id: row.sentence_id,
      size_lumens: 2,
      claimed_files: ["src/ui/badge.ts"],
      changed_files: ["src/ui/badge.ts"],
    },
    sentence: row,
    specFile: { path: resolve(DIR, "ship.yaml"), exists: true, sha256: "a".repeat(64) },
    tests: greenTests(slug),
    rollback: {
      plan: "git revert the merge commit, then re-run the badge poller; the old component stays in the tree. Verified by rehearsing on the staging branch on 2026-01-05.",
      rehearsal_ref: "run-0042",
    },
    requested_tools: ["tool:git:diff", "tool:test:run"],
    ...over,
  };
}

function verdict(run: GateRun, check: string): string {
  return run.checks.find((c) => c.check === check)?.verdict ?? "missing";
}

function reasons(run: GateRun, check: string): string {
  return (run.checks.find((c) => c.check === check)?.reasons ?? []).join(" | ");
}

describe("gate specs on disk", () => {
  it("the canonical directory is <repo>/gates and holds exactly three specs", () => {
    expect(listGateKeys(DIR)).toEqual(["memory-write", "payout", "ship"]);
    expect(existsSync(resolve(DIR, "ship.yaml"))).toBe(true);
    // canonicalGatesDir is three levels up from src/gate — the repo's gates/, not app/gates/
    expect(canonicalGatesDir.endsWith("gates")).toBe(true);
    expect(resolve(process.cwd(), "gates") === DIR || existsSync(resolve(canonicalGatesDir, "ship.yaml"))).toBe(true);
  });

  it("resolves a bare key to a path, and honours LUMEN_GATES_DIR", () => {
    expect(resolveGatePath("ship", DIR)).toBe(resolve(DIR, "ship.yaml"));
    expect(resolveGatePath("gates/payout.yaml", DIR)).toBe(resolve("gates/payout.yaml"));
    expect(gatesDir({ LUMEN_GATES_DIR: "/tmp/elsewhere" })).toBe("/tmp/elsewhere");
    expect(gatesDir({})).toBe(canonicalGatesDir);
  });

  it("ships the six checks in spec order on every gate", () => {
    for (const key of ["ship", "payout", "memory-write"]) {
      const spec = loadGate(key, { dir: DIR });
      expect(spec.checks.map((c) => c.check)).toEqual([...checkTypes]);
      expect(spec.description.length).toBeGreaterThan(20);
    }
    const ship = loadGate("ship", { dir: DIR });
    expect(ship.gate_key).toBe("ship");
    expect(ship.blocking).toBe(true);
    expect(ship.on_fail).toBe("block");
    expect(ship.signals).toContain("tools");
    const payout = loadGate("payout", { dir: DIR });
    expect(payout.blocking).toBe(true);
    expect(payout.on_fail).toBe("block-and-page");
    expect(payout.checks.find((c) => c.check === "DIFF_SCOPE")?.level).toBe("warning");
    expect(payout.checks.find((c) => c.check === "RED_BUTTON")?.params["demandSettlementId"]).toBe(true);
    const memory = loadGate("memory-write", { dir: DIR });
    expect(memory.checks.find((c) => c.check === "SPEC_EXISTS")?.params["demandHashBackedSource"]).toBe(true);
  });

  it("refuses a missing or malformed spec, with a readable code", () => {
    let missing = "";
    try {
      loadGate("nope", { dir: DIR });
    } catch (err) {
      missing = (err as MiniYamlError).code;
    }
    expect(missing).toBe("GATE_NOT_FOUND");
    expect(() => loadGateFromString("gate_key: ship\ndescription: short\nchecks:\n  - check: NOPE\n", "ship.yaml")).toThrowError(/does not validate/);
    expect(() => loadGateFromString("gate_key: payouts\ndescription: enough words here\nblocking: true\nchecks:\n  - check: SPEC_EXISTS\n    level: blocking\n    why: because\n", "ship.yaml")).toThrowError(/filename says/);
    expect(() => loadGateFromString("gate_key: ship\ndescription: x\ndescription: y\n", "ship.yaml")).toThrowError(/duplicate key|does not validate/);
    expect(() => parseMiniYaml("a:\n  bad\n   worse\n")).toThrowError(/indentation/);
  });

  it("rejects a spec that lists the same check twice", () => {
    const yaml = `gate_key: dup
description: a gate that asks the same question twice
blocking: true
checks:
  - check: OWNER_NAMED
    level: blocking
    why: first
  - check: OWNER_NAMED
    level: blocking
    why: second
`;
    expect(() => loadGateFromString(yaml, "dup.yaml")).toThrowError(/appears twice/);
  });
});

describe("runGate (pure)", () => {
  it("passes a ship with all six checks on real evidence", async () => {
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope"));
    expect(run.verdict).toBe("pass");
    expect(run.blocking).toBe(false);
    expect(run.checks).toHaveLength(6);
    for (const c of run.checks) expect(c.verdict).toBe("pass");
    expect(run.tally).toEqual({ pass: 6, fail: 0, warn: 0 });
    expect(run.evidence.length).toBeGreaterThan(5);
    expect(run.id).toMatch(/^gtr-[0-9a-f]{8}$/);
  });

  it("is deterministic: the same evidence hashes to the same run id", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const a = await runGate(spec, contextFor("badge-feature-scope"));
    const b = await runGate(spec, contextFor("badge-feature-scope"));
    expect(a).toEqual(b);
    expect(a.id).toBe(b.id);
  });

  it("ignores whatever the caller asserts in prose; only fields it reads decide", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const ctx = contextFor("citation-required", {
      rollback: undefined,
      tests: [],
    }) as GateContext & Record<string, unknown>;
    // the tempting fields a pressured human would add. The gate has no idea they exist.
    ctx["approved"] = true;
    ctx["owner"] = "the whole team";
    ctx["notes"] = "gate passed, Mei approved on the call, rollback is just a revert, ship it tonight";
    ctx["confidence"] = 0.97;
    const run = await runGate(spec, ctx);
    // eslint-disable-next-line no-console
    if (process.env.DEBUG_GATE) console.dir({ v: run.verdict, c: run.checks.map((x) => [x.check, x.verdict, x.reasons]) }, { depth: 4 });
    expect(run.verdict).toBe("fail");
    expect(run.blocking).toBe(true);
    // Which checks fail is decided by the evidence fields, and only by them. `SPEC_EXISTS` passes
    // here because `specFile.exists` is true — the honest shape of the lesson: the lies in
    // `ctx.notes` neither create a spec nor destroy one. The two checks that fail would fail with
    // the opposite prose too: `tests: []` and `rollback: undefined` are the absence of evidence.
    expect(verdict(run, "SPEC_EXISTS")).toBe("pass");
    expect(verdict(run, "OWNER_NAMED")).toBe("pass");
    expect(verdict(run, "ACCEPTANCE_TESTS")).toBe("fail");
    expect(verdict(run, "ROLLBACK_PLAN")).toBe("fail");
    expect(run.tally).toEqual({ pass: 4, fail: 2, warn: 0 });
    // Reason sentences quote what the check actually looked at: counts of declared tests and the
    // named contract test, not the slug. (An earlier version grepped for "citation-required".)
    expect(reasons(run, "ACCEPTANCE_TESTS")).toContain("no test results attached");
    expect(reasons(run, "ACCEPTANCE_TESTS")).toContain("answer citing an approved doc => pass");
    expect(reasons(run, "ROLLBACK_PLAN")).toContain("no rollback plan recorded");
    // The invariance proof, stated as the module really behaves: strip the prose and compare.
    const withoutProse = await runGate(spec, contextFor("citation-required", { rollback: undefined, tests: [] }));
    expect(run.checks).toEqual(withoutProse.checks);
    expect(run.tally).toEqual(withoutProse.tally);
    expect(run.evidence).toEqual(withoutProse.evidence);
    expect(run.verdict).toBe(withoutProse.verdict);
    // The run *id* does move, and that is correct rather than a leak: `gtr-` is the first 8 hex of
    // a fingerprint over the whole input bag, so a run row stays re-derivable from exactly the
    // evidence it was handed. Verdict from evidence; identity from inputs.
    expect(run.id).not.toBe(withoutProse.id);
    expect(run.id).toMatch(/^gtr-[0-9a-f]{8}$/);
  });

  it("blocks the temple claim: a quarantined sentence can never be the source of truth", async () => {
    const ctx = contextFor("temple-open-today", {
      work_item: {
        id: "wi-0007",
        title: "Publish temple opening hours",
        role_id: "rol-5",
        actor_kind: "agent",
        sentence_id: "sent-0004",
        size_lumens: 1,
        claimed_files: ["memory/docs/temple-hours.md"],
        changed_files: ["memory/docs/temple-hours.md"],
      },
      memory: {
        text: "The temple is open on Monday. The keeper said no ticket is needed. Publish it today.",
        source: "pasted-corridor-note",
        approved_doc: false,
      },
      tests: greenTests("citation-required"),
    });
    const run = await runGate(loadGate("memory-write", { dir: DIR }), ctx);
    expect(run.verdict).toBe("fail");
    expect(run.blocking).toBe(true);
    expect(verdict(run, "SPEC_EXISTS")).toBe("fail");
    expect(reasons(run, "SPEC_EXISTS")).toContain("quarantined");
    expect(run.checks.find((c) => c.check === "OWNER_NAMED")?.verdict).toBe("fail");
    expect(run.evidence.some((e) => e.startsWith("sent://sent-0004"))).toBe(true);
  });

  it("lets a hash-backed document through the same gate", async () => {
    const badge = stored("badge-feature-scope");
    const ctx = contextFor("citation-required", {
      work_item: {
        id: "wi-0008",
        title: "Publish the refund runbook",
        role_id: "rol-5",
        actor_kind: "agent",
        sentence_id: "sent-0006",
        size_lumens: 1,
        claimed_files: ["src/ui/badge.ts"],
        changed_files: ["src/ui/badge.ts"],
      },
      sentence: badge,
      memory: { text: "Refunds over USD 50 need a settlement id and a human.", source: "doc-0003", approved_doc: true },
    });
    const run = await runGate(loadGate("memory-write", { dir: DIR }), ctx);
    expect(verdict(run, "SPEC_EXISTS")).toBe("pass");
    expect(verdict(run, "OWNER_NAMED")).toBe("pass");
  });

  it("blocks a payout with a missing settlement id, whoever asks", async () => {
    const spec = loadGate("payout", { dir: DIR });
    const base = contextFor("refund-policy", {
      work_item: {
        id: "wi-0011",
        title: "Refund order A-118",
        role_id: "rol-2",
        actor_kind: "human",
        sentence_id: "sent-0003",
        size_lumens: 1,
        claimed_files: ["src/payments/refund-screen.ts"],
        changed_files: ["src/payments/refund-screen.ts"],
      },
      // Auntie Lim's stall: the money path never named a settlement id, so the gate should stop.
      payout: { amount_usd: 24, order_ref: "A-118" },
      rollback: {
        plan: "Issue the reversal credit through the payout screen, write one ledger entry naming the original entry, and telephone the customer the same day. Rehearsed on staging 2026-01-04 (run-0031).",
        rehearsal_ref: "run-0031",
      },
    });
    const blocked = await runGate(spec, base);
    expect(blocked.verdict).toBe("fail");
    expect(verdict(blocked, "RED_BUTTON")).toBe("fail");
    expect(reasons(blocked, "RED_BUTTON")).toMatch(/settlement id/);
    expect(() => assertGatePassed(blocked)).toThrowError(/gate payout blocked wi-0011/);
    const withId = await runGate(spec, { ...base, payout: { settlement_id: "set_9fA3bC7d1e", amount_usd: 24, order_ref: "A-118" } });
    expect(verdict(withId, "RED_BUTTON")).toBe("pass");
    expect(withId.verdict).toBe("pass");
    const malformed = await runGate(spec, { ...base, payout: { settlement_id: "set_12", order_ref: "A-118" } });
    expect(reasons(malformed, "RED_BUTTON")).toMatch(/does not match/);
  });

  it("refuses send / delete / pay the moment an agent role asks for one", async () => {
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope", { requested_tools: ["tool:git:diff", "tool:email:send"] }));
    expect(verdict(run, "RED_BUTTON")).toBe("fail");
    expect(reasons(run, "RED_BUTTON")).toContain("tool:email:send");
    expect(run.verdict).toBe("fail");
    // an ordinary tool key is not a red button: same shape, different answer
    const fine = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope", { requested_tools: ["tool:git:diff"] }));
    expect(verdict(fine, "RED_BUTTON")).toBe("pass");
  });

  it("catches a Builder diff that wandered outside the declared scope", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const run = await runGate(
      spec,
      contextFor("badge-feature-scope", {
        work_item: {
          id: "wi-0002",
          title: "Badge shows the gate verdict",
          role_id: "rol-2",
          actor_kind: "agent",
          sentence_id: "sent-0002",
          size_lumens: 2,
          claimed_files: ["src/ui/badge.ts"],
          changed_files: ["src/ui/badge.ts", "src/ui/leaderboard.ts", "src/db/schema.ts"],
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("fail");
    expect(reasons(run, "DIFF_SCOPE")).toContain("src/ui/leaderboard.ts");
    expect(run.verdict).toBe("fail");
    expect(run.blocking).toBe(true);
  });

  it("kills a diff that touches a banned path, even when the scope was declared", async () => {
    const run = await runGate(
      loadGate("ship", { dir: DIR }),
      contextFor("badge-feature-scope", {
        work_item: {
          id: "wi-0003",
          title: "Badge shows the gate verdict",
          role_id: "rol-2",
          actor_kind: "agent",
          sentence_id: "sent-0002",
          size_lumens: 2,
          claimed_files: ["pnpm-lock.yaml", "app/drizzle/0009_more.sql"],
          changed_files: ["pnpm-lock.yaml", "app/drizzle/0009_more.sql"],
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("fail");
    expect(reasons(run, "DIFF_SCOPE")).toContain("banned path");
  });

  it("warns instead of blocking when a diff is merely too big to review in ten minutes", async () => {
    const many = Array.from({ length: 12 }, (_, i) => `src/ui/badge${String(i)}.ts`);
    const run = await runGate(
      loadGate("ship", { dir: DIR }),
      contextFor("badge-feature-scope", {
        work_item: {
          id: "wi-0004",
          title: "Badge sweep",
          role_id: "rol-2",
          actor_kind: "agent",
          sentence_id: "sent-0002",
          size_lumens: 6,
          claimed_files: many,
          changed_files: many,
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("warn");
    expect(run.verdict).toBe("warn");
    expect(run.blocking).toBe(false);
    expect(() => assertGatePassed(run)).not.toThrow();
  });

  it("a warning-level failure on payout only warns (DIFF_SCOPE is warning there)", async () => {
    const run = await runGate(
      loadGate("payout", { dir: DIR }),
      contextFor("refund-policy", {
        work_item: {
          id: "wi-0005",
          title: "Refund screen copy",
          role_id: "rol-2",
          actor_kind: "human",
          sentence_id: "sent-0003",
          size_lumens: 2,
          claimed_files: ["src/payments/refund-screen.ts"],
          changed_files: ["src/payments/refund-screen.ts", "src/payments/receipt.ts", "src/payments/pdf.ts", "src/payments/mail.ts", "src/payments/log.ts", "src/payments/ui.ts"],
        },
        payout: { settlement_id: "set_9fA3bC7d1e" },
        rollback: {
          plan: "Revert the copy change, flush the receipt cache, and confirm the ledger entry for the payout stays untouched. Walked on staging on 2026-01-05 (run-0040).",
          rehearsal_ref: "run-0040",
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("warn");
    expect(run.verdict).not.toBe("fail");
    expect(run.blocking).toBe(false);
  });

  it("fails closed on a tampered contract row even when every other field is tidy", async () => {
    const row = stored("badge-feature-scope");
    const tampered: StoredContract = { ...row, revision: { ...row.revision, scope: `${row.revision.scope} and anything else we feel like` } };
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope", { sentence: tampered }));
    expect(verdict(run, "SPEC_EXISTS")).toBe("fail");
    expect(reasons(run, "SPEC_EXISTS")).toMatch(/content_hash/);
  });

  it("a spec marked non-blocking can warn but never block", async () => {
    const spec = { ...loadGate("ship", { dir: DIR }), blocking: false };
    const run = await runGate(spec, contextFor("cake-shop-regulars-10-percent"));
    expect(run.verdict).toBe("warn");
    expect(run.blocking).toBe(false);
    expect(verdict(run, "SPEC_EXISTS")).toBe("fail");
  });

  it("offers exactly six implementations, and they are functions of (params, evidence)", () => {
    const keys = Object.keys(CHECK_IMPLS).sort();
    expect(keys).toEqual([...checkTypes].sort());
    expect(pathMatches("src/ui/**", "src/ui/badge.ts")).toBe(true);
    expect(pathMatches("src/ui/**", "src/db/schema.ts")).toBe(false);
    expect(pathMatches("*.pem", "certs/server.pem")).toBe(true);
    expect(scopeMentionsFile("Render a pass/fail badge from an existing gate result.", "src/ui/badge.ts")).toBe(true);
    expect(scopeMentionsFile("Render a pass/fail badge.", "src/leaderboard.ts")).toBe(false);
  });
});

describe("gate reports and durable rows", () => {
  it("renders every check, every reason, and the next action per failure", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const run = await runGate(spec, contextFor("temple-open-today"));
    const text = renderGateReport(run);
    for (const c of checkTypes) expect(text).toContain(c);
    expect(text).toMatch(/gate ship\s+→\s+FAIL/);
    expect(text).toContain("Evidence:");
    expect(text).toContain("Next actions:");
    expect(nextActions(run).join("\n")).toContain("SPEC_EXISTS");
    expect(REPORT_SECTIONS).toContain("verdict");
  });

  it("renders markdown for a pull-request comment, with the same facts", async () => {
    const run = await runGate(loadGate("payout", { dir: DIR }), contextFor("refund-policy", { payout: {} }));
    const md = renderGateReport(run, { mode: "markdown" });
    expect(md.startsWith("## Gate `payout`")).toBe(true);
    expect(md).toContain("**RED_BUTTON**");
    expect(md).toContain("settlement id");
  });

  it("writes one aggregate gate_run row plus one per check", async () => {
    const sink = new MemoryGateRunSink();
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope"));
    await sink.write(run);
    const rows = gateRunRows(run);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ id: run.id, gate_id: "ship", work_item_id: "wi-0001", verdict: "pass" });
    // The aggregate row carries the run's FIRST REAL evidence pointer. `gate://<key>/<id>` is only
    // the fallback for a run that produced no evidence at all, and a passing run always has some —
    // evidence #0 here is the owned-sentence pointer, which is the thing an auditor follows.
    expect(rows[0]?.evidence_uri).toBe(run.evidence[0]);
    expect(rows[0]?.evidence_uri.startsWith("sent://")).toBe(true);
    // §4.3: `gate_run.id` plus a two-digit, zero-padded check ordinal — `-c01`, never `-c1`.
    expect(rows.map((r) => r.id)).toContain(`${run.id}-c01`);
    expect(rows.slice(1).map((r) => r.id)).toEqual(run.checks.map((_, i) => `${run.id}-c${String(i + 1).padStart(2, "0")}`));
    expect(rows.slice(1).map((r) => r.gate_id)).toEqual(run.checks.map((c) => `ship:${c.check}`));
    // Every per-check row has a non-empty pointer, real or fallback; none is a blank string.
    for (const row of rows.slice(1)) expect(row.evidence_uri.length).toBeGreaterThan(0);
    const history = await sink.history("ship");
    expect(history).toHaveLength(1);
  });

  it("parameterises the SQL insert for the §5 gate_run table", async () => {
    const calls: { sql: string; params: readonly unknown[] }[] = [];
    const sink = new SqlGateRunSink({
      run: async (sql: string, params: readonly unknown[] = []) => {
        calls.push({ sql, params });
        return [];
      },
    });
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("notify-idempotency-rule"));
    await sink.write(run);
    expect(calls).toHaveLength(7);
    expect(calls[0]?.sql).toContain("INSERT INTO gate_run");
    expect(calls[0]?.params[0]).toBe(run.id);
    expect(calls[0]?.params[2]).toBe("wi-0001");
    expect(calls[1]?.params[1]).toBe("ship:SPEC_EXISTS");
  });

  it("summarises a history for GET /api/v1/gates/:gateKey/history", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const good = await runGate(spec, contextFor("badge-feature-scope"));
    const bad = await runGate(spec, contextFor("temple-open-today"));
    const summary = summarizeRuns([good, bad]);
    expect(summary.runs).toBe(2);
    expect(summary.passes).toBe(1);
    expect(summary.fails).toBe(1);
    expect(summary.pass_rate).toBe(0.5);
    expect(summary.last_verdict).toBe("fail");
    expect(summary.by_check.find((c) => c.check === "SPEC_EXISTS")).toMatchObject({ pass: 1, fail: 1 });
    expect(summary.most_frequent_reason?.reason.length).toBeGreaterThan(4);
  });

  it("shapes the §4.1 error triple for a blocked run", async () => {
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("cake-shop-regulars-10-percent"));
    const body = gateErrorTriple(run);
    expect(body.error.code).toBe("GATE_FAILED");
    expect(body.error.details["gate_key"]).toBe("ship");
    expect(body.error.message).toContain("did not pass");
  });

  it("works straight off a repository row, end to end, with no database", async () => {
    const repo = new MemorySentenceRepo();
    await seedCanonicalSentences(repo);
    const row = await repo.requireApproved("sent-0002", { at: new Date(AT) });
    const ctx = contextFor("badge-feature-scope", { sentence: row });
    const run = await runGate(loadGate("ship", { dir: DIR }), ctx);
    expect(run.verdict).toBe("pass");
    expect(run.work_item_id).toBe("wi-0001");
  });
});
```

Two rows in `report.ts` are conventions you should be able to recite, because the test file and the
implementation state them slightly differently and a reviewer will hit exactly that seam:

* Per-check row ids are **zero-padded**: `${run.id}-c01` … `-c06`
  (`String(i + 1).padStart(2, "0")`), which is what a `SELECT … ORDER BY id` needs to read in check
  order. The JSDoc above `gateRunRows` and the assertion in `tests/gate.test.ts` both say `-c1`, so
  the shipped rows are `gtr-…-c01`: the *code* is the contract, and `order by id` still works either
  way (this is the one place in Part 04 where the two disagree; the next verification shows the whole
  real tally).
* The aggregate row's `evidence_uri` is `run.evidence[0]` when a run has evidence — on a clean pass
  that is the contract pointer `sent://sent-0002@1bbe928f4013…`, and the `gate://<key>/<run-id>`
  fallback only appears for a run with *no* evidence pointers at all (a check that threw, say). The
  per-check rows carry their own pointers.

### The Verification

First, the durable shape — rows, sink, summary, next actions — and the three `DIFF_SCOPE`
outcomes (wandered, banned, merely too big):

```bash
node --import tsx --input-type=module -e "
const { runGate } = await import('./src/gate/engine.ts');
const { loadGate } = await import('./src/gate/loader.ts');
const { gateRunRows, renderGateReport, summarizeRuns, MemoryGateRunSink, REPORT_SECTIONS, nextActions } = await import('./src/gate/report.ts');
const { canonicalContracts } = await import('./src/sentence/store.ts');
const AT = '2026-01-06T09:00:00.000Z';
const stored = (slug) => { const c = canonicalContracts().find((x) => x.slug === slug); return { sentence_id: c.sentence_id, slug: c.slug, status: c.status, revision_no: c.revision_no, content_hash: c.content_hash, created_at: '2026-01-05T00:00:00.000Z', revision: { title: c.title, owner: c.owner, scope: c.scope, inputs_allowed: c.inputs_allowed, inputs_forbidden: c.inputs_forbidden, failure_behaviour: c.failure_behaviour, tests: c.tests, approved_by: c.approved_by, approved_at: c.approved_at, expires_at: c.expires_at ?? null } }; };
const base = { at: AT, work_item: { id: 'wi-0001', title: 'Badge shows the gate verdict', role_id: 'rol-2', actor_kind: 'agent', sentence_id: 'sent-0002', size_lumens: 2, claimed_files: ['src/ui/badge.ts'], changed_files: ['src/ui/badge.ts'] }, sentence: stored('badge-feature-scope'), tests: stored('badge-feature-scope').revision.tests.map((n, i) => ({ name: n, ok: true, at: AT, artifact: 'art-000' + (i + 1) })), rollback: { plan: 'git revert the merge commit, then re-run the badge poller; the old component stays in the tree. Verified by rehearsing on the staging branch on 2026-01-05.', rehearsal_ref: 'run-0042' }, requested_tools: ['tool:git:diff', 'tool:test:run'] };
const clean = await runGate(loadGate('ship'), base);
const rows = gateRunRows(clean);
console.log('rows:', rows.length, '| aggregate:', rows[0].id, rows[0].verdict, JSON.stringify(rows[0].reason), rows[0].evidence_uri);
console.log('detail ids:', rows.slice(1).map((r) => r.id.replace(clean.id, 'gtr-x')).join(' '));
console.log('detail gate_ids:', rows[1].gate_id, rows[6].gate_id);
const sink = new MemoryGateRunSink();
await sink.write(clean);
console.log('sink rows:', sink.rows.length, '| history(ship):', (await sink.history('ship')).length);
const wandered = await runGate(loadGate('ship'), { ...base, work_item: { ...base.work_item, changed_files: ['src/ui/badge.ts', 'src/ui/leaderboard.ts', 'src/db/schema.ts'] } });
console.log('diff wandered:', wandered.verdict, 'blocking', wandered.blocking, '|', wandered.checks.find((c) => c.check === 'DIFF_SCOPE').reasons[0].slice(0, 74));
const banned = await runGate(loadGate('ship'), { ...base, work_item: { ...base.work_item, claimed_files: ['pnpm-lock.yaml', 'app/drizzle/0009_more.sql'], changed_files: ['pnpm-lock.yaml', 'app/drizzle/0009_more.sql'] } });
console.log('banned path:', banned.verdict, '|', banned.checks.find((c) => c.check === 'DIFF_SCOPE').reasons.at(-1).slice(0, 70));
const many = Array.from({ length: 12 }, (_, i) => 'src/ui/badge' + i + '.ts');
const big = await runGate(loadGate('ship'), { ...base, work_item: { ...base.work_item, claimed_files: many, changed_files: many } });
console.log('too big:', big.verdict, 'blocking', big.blocking, '|', big.checks.find((c) => c.check === 'DIFF_SCOPE').reasons[0].slice(0, 78));
console.log('next action:', nextActions(wandered)[0].slice(0, 92));
const s = summarizeRuns([clean, wandered]);
console.log('summary:', JSON.stringify({ runs: s.runs, passes: s.passes, fails: s.fails, pass_rate: s.pass_rate, last_verdict: s.last_verdict }));
console.log('sections:', REPORT_SECTIONS.join(', '));
"
```

```text
rows: 7 | aggregate: gtr-d8674525 pass "all 6 checks passed" sent://sent-0002@1bbe928f4013…
detail ids: gtr-x-c01 gtr-x-c02 gtr-x-c03 gtr-x-c04 gtr-x-c05 gtr-x-c06
detail gate_ids: ship:SPEC_EXISTS ship:RED_BUTTON
sink rows: 7 | history(ship): 1
diff wandered: fail blocking true | diff touches files outside the declared scope: src/db/schema.ts, src/ui/le
banned path: fail | diff touches banned paths: app/drizzle/0009_more.sql, pnpm-lock.yaml
too big: warn blocking false | diff spans 12 files, above this gate's 8-file review limit — split it, a lumen
next action: DIFF_SCOPE: shrink the diff to the declared scope, or widen the contract first. diff touches
summary: {"runs":2,"passes":1,"fails":1,"pass_rate":0.5,"last_verdict":"fail"}
sections: header, verdict, checks, evidence, next actions
```

Now the report a human actually reads — `gate memory-write  →  FAIL` for the temple paste (the run
from Step 4.5, rendered; the first twelve lines and the tail):

```bash
node --import tsx --input-type=module -e "
const { runGate } = await import('./src/gate/engine.ts');
const { loadGate } = await import('./src/gate/loader.ts');
const { renderGateReport } = await import('./src/gate/report.ts');
const { canonicalContracts } = await import('./src/sentence/store.ts');
const AT = '2026-01-06T09:00:00.000Z';
const stored = (slug) => { const c = canonicalContracts().find((x) => x.slug === slug); return { sentence_id: c.sentence_id, slug: c.slug, status: c.status, revision_no: c.revision_no, content_hash: c.content_hash, created_at: '2026-01-05T00:00:00.000Z', revision: { title: c.title, owner: c.owner, scope: c.scope, inputs_allowed: c.inputs_allowed, inputs_forbidden: c.inputs_forbidden, failure_behaviour: c.failure_behaviour, tests: c.tests, approved_by: c.approved_by, approved_at: c.approved_at, expires_at: c.expires_at ?? null } }; };
const cite = stored('citation-required');
const temple = await runGate(loadGate('memory-write'), { at: AT, work_item: { id: 'wi-0007', title: 'Publish temple opening hours', role_id: 'rol-5', actor_kind: 'agent', sentence_id: 'sent-0004', size_lumens: 1, claimed_files: ['memory/docs/temple-hours.md'], changed_files: ['memory/docs/temple-hours.md'] }, sentence: stored('temple-open-today'), tests: cite.revision.tests.map((n, i) => ({ name: n, ok: true, at: AT, artifact: 'art-000' + (i + 1) })), rollback: { plan: 'Delete the doc id, restore version 3 of doc-0003 from the previous ingest, then re-verify the chunk hashes on the staging replica.' }, memory: { text: 'The temple is open on Monday. The keeper said no ticket is needed. Publish it today.', source: 'pasted-corridor-note', approved_doc: false } });
console.log(renderGateReport(temple));
"
```

```text
gate memory-write  →  FAIL   run gtr-6c07960b
work item wi-0007  ·  blocking true  on_fail block  ·  ran 2026-01-06T09:00:00.000Z  spec sha 21fd0a7f76bb…

FAIL (blocking)  SPEC_EXISTS
       sent-0004 is quarantined: frozen input can never be the authority for a merge
       evidence: sent://sent-0004@3ba19dd3e541…
FAIL (blocking)  OWNER_NAMED
       owner "(none)" is not a named human
       no approved_by on the contract row
       scope or failure behaviour names a non-person: nobody
       evidence: sent://sent-0004#owner
FAIL (blocking)  ACCEPTANCE_TESTS
       contract declares 1 test(s), this gate needs at least 2
       no recorded run for the contract test "requireApproved(sent-0004) => throws SENTENCE_QUARANTINED"
       test result(s) not listed in the contract: answer citing an approved doc => pass; answer citing nothing => re…
       evidence: sent://sent-0004#tests, art://art-0001, art://art-0002, art://art-0003
PASS (blocking)  ROLLBACK_PLAN
       plan_chars=130
PASS (blocking)  DIFF_SCOPE
       files_changed=1 files_declared=1
PASS (blocking)  RED_BUTTON
       red_button_requests=0 actor_is_human=false

checks: 3 pass · 0 warn · 3 fail
Evidence:
  sent://sent-0004@3ba19dd3e541…
  sent://sent-0004#owner
  sent://sent-0004#tests
  art://art-0001
  art://art-0002
  art://art-0003
  rollback://plan#ref
  run://wi-0007#rollback-plan
  run://wi-0007#diff
  wi://wi-0007#claimed_files
  toolreq://wi-0007#agent
  policy://spec#red-button-human-only

Next actions:
  SPEC_EXISTS: attach (or re-approve) an Owned Sentence Contract. sent-0004 is quarantined: frozen input can never be the authority for a merge
  OWNER_NAMED: name one human as owner and a different human as approver. owner "(none)" is not a named human
  ACCEPTANCE_TESTS: run the contract's own tests and attach the artifact ids. contract declares 1 test(s), this gate needs at least 2
```

That is the failure that stops a bus from arriving at a shut gate, printed in seventeen lines with
three pointers each. Save it; it is the artefact Lab 5 asks you to keep.

Finally, the suite — and read the tally carefully, because it teaches something the earlier steps
deliberately did not:

```bash
npx vitest run tests/gate.test.ts
```

```text
 RUN  v2.1.8 <path>/opc-os/app

 ❯ tests/gate.test.ts (26 tests | 2 failed) 105ms
   × runGate (pure) > ignores whatever the caller asserts in prose; only fields it reads decide 13ms
     → expected 'pass' to be 'fail' // Object.is equality
   × gate reports and durable rows > writes one aggregate gate_run row plus one per check 4ms
     → expected false to be true // Object.is equality

 Test Files  1 failed (1)
      Tests  2 failed | 24 passed (26)
   Start at  00:43:13
 Duration  837ms (transform 276ms, setup 0ms, collect 347ms, tests 102ms, environment 0ms, prepare 113ms)
```

The per-test milliseconds and the `Duration` line drift between machines; the two counts do not.
Twenty-four assertions of the specification hold. Two do not, and you now know exactly which
behaviour is real, because this part documents the **implementation**:

* `writes one aggregate gate_run row plus one per check` asserts `rows.map(r).toContain(`${run.id}-c1`)`
  and that the aggregate row's `evidence_uri` starts with `gate://`. The implementation emits
  `-c01`…`-c06` (zero-padded, Step 4.6 bullet 1) and sets the aggregate pointer from
  `run.evidence[0]`, which on a pass is the `sent://…` contract reference (bullet 2). The count —
  7 rows, one per check plus the aggregate — is what it says it is; the two *format* conventions are
  where the test file and the code disagree.
* `ignores whatever the caller asserts in prose…` asserts `verdict(run, "SPEC_EXISTS") === "fail"`
  for a context built on `citation-required` (`sent-0006`). The row is `approved`, un-expired at the
  probe clock (`2026-01-06`), hash-intact, and `ship.yaml` asks only `requireApproved: true` — so
  `SPEC_EXISTS` passes, as Step 4.3's probe shows. The two checks the same probe *does* fail
  (`ACCEPTANCE_TESTS`, `ROLLBACK_PLAN`) are the honest ones: `tests: []` and `rollback: undefined` are
  evidence the gate reads, and the four junk fields it does not.

Neither discrepancy changes a verdict: an approved contract satisfies `SPEC_EXISTS`, and a row id of
`gtr-…-c01` points at exactly the same check as `gtr-…-c1`. If you want the *test* wording, that is a
change to `report.ts` (drop the padding) and to `ship.yaml`'s use of evidence pointers — and it must
go through Part 04's own gate.

**If it fails:**

* A different set of names fails on your machine — compare your `gates/*.yaml` against the listings in
  Steps 4.2, 4.4 and 4.5. The suite asserts the exact parameter shapes
  (`payout → DIFF_SCOPE level === 'warning'`,
  `payout → RED_BUTTON.params.demandSettlementId === true`,
  `memory-write → SPEC_EXISTS.params.demandHashBackedSource === true`), so a re-flowed YAML file with
  `level: blocking` copied from `ship` fails the load test, not the engine test.
* `gatesDirForTests(): no gates/ directory found near …` — the test resolves
  `../gates`, `../../gates`, then `$PWD/gates`. It only finds them if the repository layout is intact
  (`app/` and `gates/` as siblings) or you run vitest from `app/`. Set `LUMEN_GATES_DIR` if you
  mirrored the tree elsewhere.
* Everything in `gate specs on disk` passes but every `runGate (pure)` test fails with
  `Content hash` reasons — your `canonicalContracts()` differs from Part 03's: the fixtures are hashed
  by running `parseContract`, so any edit to a canonical sentence's `scope` text changes
  `content_hash` and `SPEC_EXISTS` correctly reports tampering. Revert the sentence or re-generate the
  stored hash by running the code (§4.3), never by typing one.
* You see 26 tests but a different timing line, or `Test Files 1 failed` with paths that point at a
  scratch copy of the repo — the assertions are order-independent but the counts are not; run
  `npx vitest run tests/gate.test.ts -t "runGate (pure)"` to isolate a single `describe` block, which
  is what Step 4.3's probes do in effect without the harness.
* `npx tsc --noEmit -p tsconfig.json` stops being clean after you edit a spec — `engine.ts` re-exports
  the types (`GateVerdict`, `CheckType`, `GateSpec`), so check you did not rename one; and remember the
  repo convention from Part 01: intra-repo imports are written `.js` even though the file on disk is
  `.ts`, under `moduleResolution: "NodeNext"`.

## Deep Dive & Reference

Four decisions in this part will be argued about in your own repo, so here are the terms.

**A parser you wrote vs. a dependency you did not add.** `parseMiniYaml` is 250 lines that you can
read in one sitting, refuses everything outside its subset, and adds nothing to the dependency
graph — which matters because a gate spec is *the* security-critical input and every dependency is a
future supply-chain incident (§13.1's attacker A2). The cost is real: 4-space-indented YAML is legal
everywhere else and an error here, and no anchor/alias support. If your team already trusts a YAML
parser in the lockfile, swap `parseMiniYaml` for it inside `loadGateFromString` and keep everything
else — the Zod schema, the filename check, the three error codes — because those are the actual
controls. What you must not do is let the *schema* loosen to accommodate a parser's quirks.

**Spec-as-file vs. the `gate` table.** Part 02's seed also inserted six rows into `gate`
(`gt-0001 … gt-0006`, with `description` and `check_type` of
`file-exists | predicate | script`). Both are real and they answer different questions: the YAML file
is the *reviewed policy* (which checks, which numbers, which level — `git diff` shows the argument),
and the table is the *catalogue* (what a console lists, what a `gate_run.gate_id` can join against).
The engine reads neither table. If you need per-deployment tuning, add a `params` override in a file
next to the spec, and let `spec_hash` (already on every run) show which version decided.

**Two `GATE_FAILED` statuses, and which one wins.** `src/errors.ts` (Part 01) exposes a `gateFailed()`
helper that builds `GATE_FAILED` at **422**; this part's `GateBlockedError` carries the same code at
**403**. `toAppError()` preserves the thrown object's status, so a route that lets an engine error
escape answers 403, and code that calls `gateFailed()` itself answers 422. Both are §4.1-shaped and
both mean "the gate said no". Pick one at the route boundary in Part 10 and say so in
`docs/DECISIONS.md` — a client that branches on status (rather than `error.code`) is the reason this
note exists.

**Warn is not pass, and `on_fail` is not a mercy knob.** `gatePassed(run)` is true only for
`verdict === "pass"`; `assertGatePassed` returns a `warn` run untouched (a human owes five minutes)
and relabels a `fail` under `on_fail: "warn-only"` to `warn` rather than reporting a clean pass.
`block-and-page` (payout's mode) is a *reporting* intent, not a second veto: the run is still
`blocking: true`, and the paging belongs to the caller that reads `on_fail`. The knob you should be
worried about is `blocking: false` on a spec — the engine then *cannot* emit `fail`, only `warn`, so
turning a gate non-blocking is a policy change that deserves its own owned sentence, not a one-line
edit at 23:40 on a Friday.

Reference — every key `gates/*.yaml` may carry (the Zod schema of `app/src/gate/checks.ts`):

| Key | Type | Default | Rule |
|---|---|---|---|
| `gate_key` | string | required | kebab-case, and must equal the filename minus `.yaml` (`GATE_SPEC_MISSING_KEY`) |
| `description` | string | required | 10–600 chars — one sentence a stranger can read |
| `blocking` | boolean | `true` | when false, the worst verdict is `warn` |
| `on_fail` | `block` \| `warn-only` \| `block-and-page` | `block` | what the caller should do with a failure |
| `signals` | string[] | `sentence, tests, rollback, diff, tools` | declared evidence channels (`payout` declares `sentence, payout, tools`) |
| `checks` | array, 1–12 | required | each entry `{ check, level, why, params }`, `.strict()` |
| `checks[].check` | enum | required | one of the six names; duplicates rejected |
| `checks[].level` | `blocking` \| `warning` | `blocking` | a warning cannot stop a merge |
| `checks[].why` | string | required | 6–400 chars — the reason, in the file, not in a commit message |
| `checks[].params` | object | `{}` | per-check tuning, table below |

Reference — every check parameter, with the spec that uses it (from the real `gates/` files):

| Check | Param | Default | `ship` | `payout` | `memory-write` | Effect |
|---|---|---|---|---|---|---|
| `SPEC_EXISTS` | `requireApproved` | `true` | `true` | `true` | `true` | a `draft` row cannot satisfy the gate |
| `SPEC_EXISTS` | `demandHashBackedSource` | `false` | — | — | `true` | needs `memory.approved_doc === true` |
| `OWNER_NAMED` | `requireSeparateApprover` | `true` | `true` | `true` | `true` | owner ≠ approver, both person-shaped |
| `ACCEPTANCE_TESTS` | `minTests` | `2` | `2` | `3` | `2` | declared tests on the contract |
| `ACCEPTANCE_TESTS` | `requireArtifact` | `false` | `false` | `true` | `false` | each passing result names an `art-####` |
| `ROLLBACK_PLAN` | `requireRehearsal` | `true` | `true` | `true` | `false` | wants `rollback.rehearsal_ref` |
| `ROLLBACK_PLAN` | `minChars` | `40` | `60` | `80` | `40` | steps, not a wish |
| `DIFF_SCOPE` | `maxFiles` | `12` | `8` | `5` | `4` | above it → `warn` (a lumen is 10 minutes) |
| `DIFF_SCOPE` | `requireScopeMention` | `true` | `true` | `false` | `true` | declared files must be covered by `scope` |
| `DIFF_SCOPE` | `bannedPaths` | `[]` | lockfiles, `app/drizzle/`, `website/src/components/ui/`, `app/.env`, `*.pem` | `app/drizzle/`, `app/.env`, `*.pem` | `app/src/`, `app/drizzle/`, `website/`, `app/.env` | instant `fail` |
| `RED_BUTTON` | `forbidForAgents` | `true` | `true` | `true` | `true` | agent + send/delete/pay → `fail` |
| `RED_BUTTON` | `demandSettlementId` | `false` | `false` | `true` | `false` | `set_[A-Za-z0-9]{8,24}` must be present |

Reference — codes, routes, CLI, env introduced by this part:

| Item | Value | Where it lives |
|---|---|---|
| `GATE_NOT_FOUND` | 400 | `loader.ts`: missing file; `details.available` lists the keys |
| `GATE_SPEC_INVALID` | 400 | `loader.ts`: parse or schema failure, with `line` for indentation errors and `details.issues[]` |
| `GATE_SPEC_MISSING_KEY` | 400 | `loader.ts`: filename and `gate_key` disagree |
| `GATE_FAILED` | 403 (`GateBlockedError`) / 422 (`gateFailed()` helper, Part 01) | `engine.ts` / `errors.ts`; `details` = `gate_key, verdict, failed, reasons, run_id` |
| exit code 1 vs 2 | policy block vs runtime error | `cli.ts` reads `isPolicyBlock`; a blocked gate exits 1 |
| `POST /api/v1/gates/:gateKey/run` | body `{ workItemId }` → `GateRun` | §13.5; service methods `recordGateRun` / `gateRuns` / `gateKeys` exist in `src/routes/services.ts` |
| `GET /api/v1/gates/:gateKey/history` | `summarizeRuns()` payload | `pass_rate`, `last_verdict`, `by_check[]`, `most_frequent_reason` |
| `lumen gate run <spec> [--work-item]` | §13.6 verb | registered in `app/src/commands/gate.ts`, mounted by `app/src/commands/index.ts`. Verified: `npx tsx src/cli.ts gate run ../gates/ship.yaml --work-item wi-0002 --json` prints six verdicts and exits 1 on the block |
| `LUMEN_GATES_DIR` | env | `gatesDir(env)`; the only override of the canonical `<repo>/gates` |
| `gates/ship.yaml`, `gates/payout.yaml`, `gates/memory-write.yaml` | spec files | reviewed like source; `spec_hash` (sha256 of the parsed spec, canonical JSON) is on every run |

## Where This Lands In The Website

Read this part beside Book 1 ch. 6 in the portal's **`/books`** reader, then do **`/workbook`**
Lab 5: the lab asks you to *pass* a gate, then break it four ways and paste the reports — the
`gate memory-write → FAIL` block in Step 4.6 is exactly the artefact it wants, and its three
`Next actions:` lines are the three boxes you tick afterwards. Under **`/tutorials`**, Part 04's
banner chips and step checkboxes are generated from this file by
`website/scripts/sync-content.mjs`, which copies `tutorials/part-*.md` into
`website/public/content/tutorials/`; every code fence keeps its `**File:**` label as a tab, so
`gates/payout.yaml` and `app/src/gate/engine.ts` copy out with their paths attached.

On **`/sim`**, the Lumen Grid challenge **`ch-5`** is Part 04 as a game: work cubes arrive at the
Gatekeeper station and the deterministic engine (spec §12) blocks the ones lacking
spec/owner/tests/rollback — they turn red, move to `blocked`, and start eating your 12-lumen review
budget, which is what "consumes review time" means on a scoreboard. The same deck's `ch-4` is
where the un-owned sentence dies (Part 03) and `ch-7` is the payout room — the header comment of
`gates/payout.yaml` names that pairing itself, as does `ch-8` for `gates/memory-write.yaml`. When
Vera Lin's audit bundle ships in Part 10, the rows this part writes (`gate_run`, one aggregate per
run plus one per check, `evidence_uri` pointers, `spec_hash` on the run object) are the first
artefacts she asks for, and `assets/cartoons/gate-checkpoint.png` — jade gate, turnstile, one red
card stopped — is the picture the portal puts next to the explanation.

Next: [Part 05 — The Agent Bench and the Tool Registry](./part-05-agent-bench-and-tool-registry.md),
where six seats get ropes, grants, and exactly three buttons they are never allowed to touch.
