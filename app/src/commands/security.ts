// app/src/commands/security.ts — `lumen security scan <path>` (§13.6, Part 09).
//
// The scanner an auditor runs, not the scanner that runs you: read a file (or a pasted
// --text), run the deterministic INJ rules, print what fired and what the pipeline *would* do
// with it. The decision itself belongs to `security/quarantine.ts` — this command never blocks,
// it reports. Exit codes still tell the truth: 1 when the input classifies as block or
// quarantine (the policy refused this content), 0 when it passes or only earns a flag.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Command } from "commander";
import { AppError, ErrorCodes } from "../errors.js";
import type { CliContext } from "../cli.js";
import { SCAN_VERSION, MAX_SCAN_BYTES, summarize } from "../security/scan.js";
import { decide, QUARANTINE_VERSION } from "../security/quarantine.js";

export function registerSecurity(cli: Command, ctx: CliContext): void {
  const security = cli.command("security").description("the injection scanner: run the rules on bytes before they reach a prompt");

  security
    .command("scan")
    .argument("[path]", "file to scan (use - for stdin)")
    .option("--text <literal>", "scan a literal string instead of a file")
    .description("scan a file (or --text) for injection-shaped content")
    .action((path: string | undefined, opts: Record<string, unknown>, cmd: Command) => {
      let text: string;
      let source: string;
      if (opts["text"] !== undefined) {
        text = String(opts["text"]);
        source = "--text";
      } else if (path === undefined) {
        throw new AppError(ErrorCodes.VALIDATION_FAILED, "lumen security scan needs <path> or --text", 400, {});
      } else if (path === "-") {
        text = readFileSync(0, "utf8");
        source = "stdin";
      } else {
        const abs = resolve(path);
        text = readFileSync(abs, "utf8");
        source = abs;
      }
      const summary = summarize(text);
      const triage = decide(text, { sourceId: source });
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: triage.decision === "pass" || triage.decision === "flag", scanner_version: SCAN_VERSION, quarantine_version: QUARANTINE_VERSION, source, bytes: summary.bytes, truncated: summary.truncated, max_bytes: MAX_SCAN_BYTES, summary, decision: triage.decision, rules: triage.rules })}\n`);
      } else {
        process.stdout.write(`scanner ${SCAN_VERSION} · ${source} · ${String(summary.bytes)} bytes${summary.truncated ? " (truncated at the cap)" : ""}\n`);
        if (summary.findings.length === 0) {
          process.stdout.write("clean: no INJ rules fired\n");
        } else {
          for (const f of summary.findings) {
            process.stdout.write(`${f.rule} ${f.title}  severity=${f.severity} action=${f.action} @ ${String(f.location.line)}:${String(f.location.column)}\n`);
          }
        }
        process.stdout.write(`decision: ${triage.decision}\n`);
      }
      // Policy outcomes reach `$?`: quarantine and block are refusals (exit 1), pass and flag
      // are not (exit 0). A scanner that always exits 0 is the security equivalent of a no-op.
      ctx.setExitCode(triage.decision === "quarantine" || triage.decision === "block" ? 1 : 0);
    });
}
