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
