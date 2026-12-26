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
