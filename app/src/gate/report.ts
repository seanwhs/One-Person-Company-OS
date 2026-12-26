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
