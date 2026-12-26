// app/src/commands/agents.ts — `lumen agents …` (§13.6, Part 05).
//
// The bench is the AI-native team of one: six seats, their rope board, their grants. The verbs
// are read-side only, on purpose — a CLI that could *raise a rope* would be the bypass this
// whole system refuses to have. Rope moves on evidence signed by a human (agents/rope.ts), and
// tools move through `lumen tool grant`; here you see what both of them currently say.
// FakeProvider answers every invocation so the whole domain demos with no network.

import { Command } from "commander";
import type { CliContext } from "../cli.js";
import { createBench } from "../agents/bench.js";
import { promptGuardViolations, SYSTEM_PROMPTS } from "../agents/prompts.js";
import { isGranted } from "../tools/grant.js";
import { FakeProvider } from "../providers/fake.js";

function freshBench() {
  return createBench({ provider: new FakeProvider({ defaultModel: "lumen-local" }), seedGrants: true });
}

export function registerAgents(cli: Command, ctx: CliContext): void {
  const agents = cli.command("agents").description("the six-seat bench: roster, rope board, prompts, grant checks");

  agents
    .command("bench")
    .description("one-line-per-seat roster with rope, fired state and live grants")
    .action((_opts: unknown, cmd: Command) => {
      const bench = freshBench();
      const snap = bench.snapshot();
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify(snap)}\n`);
      } else {
        for (const r of snap.roles) {
          process.stdout.write(`${r.id} ${r.key.padEnd(11)} ${r.kind.padEnd(6)} ${r.rope.padEnd(13)} grants=${String(r.grants)}${r.fired ? " FIRED" : ""}\n`);
        }
        process.stdout.write(`review: ${String(snap.reviewUsed)} of ${String(snap.reviewCap)} lumens/day (4 reserved for incidents)\n`);
      }
      ctx.setExitCode(0);
    });

  agents
    .command("rope")
    .description("the rope board: level, streak, pending approvals, open incidents per seat")
    .action((_opts: unknown, cmd: Command) => {
      const bench = freshBench();
      const rows = bench.rope.summary(new Date());
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ roles: rows })}\n`);
      } else {
        for (const r of rows) {
          process.stdout.write(`${r.roleId}  ${r.level.padEnd(13)} streak=${String(r.streak)} agreements=${String(r.agreements)} incidents=${String(r.openIncidents)} pending=${r.pending.join(",") || "-"}${r.fired ? " FIRED" : ""}\n  ${r.label}\n`);
        }
      }
      ctx.setExitCode(0);
    });

  agents
    .command("prompts")
    .description("which prompt version is running, and whether the untrusted-data guards are intact")
    .action((_opts: unknown, cmd: Command) => {
      const violations = promptGuardViolations();
      const rows = SYSTEM_PROMPTS.map((p) => ({ role: p.roleKey, version: p.version, purpose: p.purpose }));
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ prompts: rows, guard_violations: violations })}\n`);
      } else {
        for (const r of rows) process.stdout.write(`${r.role.padEnd(11)} ${r.version.padEnd(18)} ${r.purpose}\n`);
        process.stdout.write(violations.length === 0 ? "guards: every prompt carries the untrusted-data fence\n" : `guards: ${String(violations.length)} violation(s) — see --json\n`);
      }
      // A missing fence is a policy failure, not a crash: exit 1 so CI notices.
      ctx.setExitCode(violations.length === 0 ? 0 : 1);
    });

  agents
    .command("check-grant")
    .description("answer one question the registry owns: does this seat hold this tool right now?")
    .argument("<role>", "rol-#")
    .argument("<key>", "tool key")
    .action((role: string, key: string, _opts: unknown, cmd: Command) => {
      const bench = freshBench();
      const live = isGranted(role, key, new Date(), bench.env);
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ role_id: role, tool_key: key, granted: live })}\n`);
      } else {
        process.stdout.write(`${role} ${live ? "holds" : "does not hold"} ${key} at this instant\n`);
      }
      // Refusal to grant is the registry doing its job: a clean "no" exits 0 (the answer came
      // back); only operator errors propagate. Which seat holds what is auditable, not moral.
      ctx.setExitCode(0);
    });
}
