// app/src/commands/gate.ts — `lumen gate run <spec> [--work-item …]` (§13.6).
//
// The deterministic gate from the shell: load the spec (`gates/<key>.yaml` via the canonical
// loader), assemble the EVIDENCE the caller can actually vouch for (one of the seeded demo
// work items or the flags here), run the pure engine, print the report. The exit code is the
// product: 0 passed (or explicitly warned), 1 the gate blocked — a policy outcome, the Tuesday
// the gate exists for — 2 the run itself broke (missing spec, bad flags), mapped by cli.ts from
// the thrown GATE_NOT_FOUND / VALIDATION_FAILED. Nothing in this file decides anything:
// `gate/engine.ts` does, and missing evidence fails closed exactly as it does in-process.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Command } from "commander";
import type { CliContext } from "../cli.js";
import { loadGate, resolveGatePath, gatesDir } from "../gate/loader.js";
import { runGateSync, type GateContext } from "../gate/engine.js";
import { renderGateReport } from "../gate/report.js";
import { sha256hex } from "../sentence/contract.js";
import type { StoredContract } from "../sentence/types.js";
import { openSentenceRepo } from "./sentence.js";

function parseList(raw: unknown): string[] {
  if (raw === undefined) return [];
  return String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** The seeded demo work items, so `--work-item wi-0001` means the same thing on every laptop. */
export const DEMO_GATE_ITEMS: Record<string, { title: string; sentenceId: string; roleId: string; sizeLumens: number; actor: "human" | "agent" }> = {
  "wi-0001": { title: "Render tier badge on the member profile", sentenceId: "sent-0002", roleId: "rol-2", sizeLumens: 2, actor: "agent" },
  "wi-0002": { title: "Refund one order under the signed policy", sentenceId: "sent-0003", roleId: "rol-2", sizeLumens: 2, actor: "human" },
  "wi-0003": { title: "Cite the hawker runbook in the queue alert", sentenceId: "sent-0006", roleId: "rol-5", sizeLumens: 1, actor: "agent" },
};

/** One gate run; returns the process exit code (0 pass/warn, 1 blocked). */
export async function gateRun(specArg: string, opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const dir = opts["dir"] !== undefined ? resolve(String(opts["dir"])) : gatesDir();
  const spec = loadGate(specArg, { dir });
  const gatePath = resolveGatePath(specArg, dir);

  const known = opts["workItem"] !== undefined ? DEMO_GATE_ITEMS[String(opts["workItem"])] : undefined;
  const item = known ?? {
    title: String(opts["title"] ?? "CLI gate probe"),
    sentenceId: String(opts["sentence"] ?? "sent-0002"),
    roleId: String(opts["role"] ?? "rol-2"),
    sizeLumens: Number(opts["lumens"] ?? 1),
    actor: (String(opts["actor"] ?? "agent") === "human" ? "human" : "agent") as "human" | "agent",
  };
  const sentenceId = String(opts["sentence"] ?? item.sentenceId);

  const { repo } = openSentenceRepo(ctx);
  // A sentence id that resolves to nothing is *absence of evidence*, which the gate fails
  // closed on. The command never invents a row to soften that.
  const row = (await repo.get(sentenceId)) as StoredContract | undefined;

  const files = parseList(opts["files"]);
  const changed = parseList(opts["changed"]).length > 0 ? parseList(opts["changed"]) : files;
  const at = new Date().toISOString();
  const evidence: GateContext = {
    at,
    work_item: {
      id: String(opts["workItem"] ?? "wi-cli"),
      title: item.title,
      role_id: item.roleId,
      actor_kind: item.actor,
      sentence_id: sentenceId,
      size_lumens: item.sizeLumens,
      claimed_files: files,
      changed_files: changed,
    },
    sentence: row,
    specFile: existsSync(gatePath) ? { path: gatePath, exists: true, sha256: sha256hex(readFileSync(gatePath, "utf8")) } : { path: gatePath, exists: false },
    tests: opts["testsOk"] === true && row ? row.revision.tests.map((name, i) => ({ name, ok: true, at, artifact: `art-cli-${String(i + 1)}` })) : [],
    rollback: opts["rollback"] !== undefined ? { plan: String(opts["rollback"]), rehearsal_ref: opts["rehearsal"] !== undefined ? String(opts["rehearsal"]) : undefined } : undefined,
    requested_tools: parseList(opts["tools"]),
    payout: opts["settlementId"] !== undefined ? { settlement_id: String(opts["settlementId"]), amount_usd: opts["amount"] !== undefined ? Number(opts["amount"]) : undefined } : undefined,
  };

  const run = runGateSync(spec, evidence);
  const blocked = run.blocking || (run.verdict === "fail" && spec.on_fail !== "warn-only");
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: !blocked, verdict: run.verdict, blocked, exit: blocked ? 1 : 0, run })}\n`);
  } else {
    process.stdout.write(`${renderGateReport(run)}\n`);
  }
  return blocked ? 1 : 0;
}

/** Registrar for `lumen gate …` (Part 04, verb list from §13.6). */
export function registerGate(cli: Command, ctx: CliContext): void {
  const gate = cli.command("gate").description("deterministic gates: run the spec, read the verdict");
  gate
    .command("run")
    .argument("<spec>", "gate key (ship | payout | memory-write) or path to a .yaml spec")
    .option("--work-item <id>", "one of the seeded demo work items (wi-0001…wi-0003)")
    .option("--sentence <sent-####>", "the owned sentence to present as evidence")
    .option("--files <a,b>", "claimed files (the declared scope)")
    .option("--changed <a,b>", "changed files (defaults to --files)")
    .option("--tests-ok", "report every contract test green, with artifacts")
    .option("--rollback <text>", "the written rollback plan")
    .option("--rehearsal <ref>", "where that plan was rehearsed (run/artifact ref)")
    .option("--tools <a,b>", "tool keys this run asked to use")
    .option("--settlement-id <set_…>", "payout gate evidence: the settlement id")
    .option("--amount <usd>", "payout amount, USD")
    .option("--dir <path>", "alternate gates directory (default: LUMEN_GATES_DIR or <repo>/gates)")
    .action(async (specArg: string, opts: Record<string, unknown>, cmd: Command) => {
      const json = Boolean(cmd.optsWithGlobals()["json"]);
      const code = await gateRun(specArg, opts, ctx, json);
      ctx.setExitCode(code === 1 ? 1 : 0);
    });
}
