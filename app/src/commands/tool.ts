// app/src/commands/tool.ts — `lumen tool list | show | grant | revoke` (§13.6, Part 05).
//
// The two questions a least-privilege registry must answer from the shell: *what exists and who
// holds it*, and *can I change that without lying to the audit*. Grants are decided by
// `tools/grant.ts` — one code path for CLI, HTTP and the bench — so the red buttons stay
// ungrantable here too: `tool grant rol-2 tool:email:send` refuses with the same
// RED_BUTTON_LOCKED / RED_BUTTON_HUMAN_ONLY errors as any adapter, exiting 1 on the policy
// block. Rows persist to a JSON tray under LUMEN_DATA_DIR (this process is short-lived; the
// grants must not be).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Command } from "commander";
import { AppError, ErrorCodes } from "../errors.js";
import type { CliContext } from "../cli.js";
import { DefaultToolEnv, listTools } from "../tools/registry.js";
import { MemoryGrantStore, grantTool, listGrants, revokeGrant, MIN_REASON_CHARS, type Grant } from "../tools/grant.js";
import { SIX_ROLES } from "../agents/bench.js";

/** Where granted rows live between CLI invocations. */
export function toolStatePath(ctx: CliContext): string {
  return resolve(ctx.config.dataDir, "tool-grants.json");
}

/**
 * A one-shot environment over the tray: the canonical six seats are published via the same
 * port bench.ts uses (`ToolEnv.refreshRoles`), and every write flushes the file.
 */
export function openToolEnv(ctx: CliContext): { env: DefaultToolEnv; flush: () => void } {
  const path = toolStatePath(ctx);
  const rows: Grant[] = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Grant[]) : [];
  const store = new MemoryGrantStore(rows);
  const env = new DefaultToolEnv(store);
  env.refreshRoles(SIX_ROLES.map((r) => ({ id: r.id, name: r.name, kind: r.kind })));
  const flush = (): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(store.snapshot(), null, 2), "utf8");
  };
  return { env, flush };
}

export function registerTool(cli: Command, ctx: CliContext): void {
  const tool = cli.command("tool").description("least-privilege tool registry: list, show, grant, revoke");

  tool
    .command("list")
    .description("the registry, with risk and human-only flags")
    .option("--role <rol-#>", "also show this role's grants (live first)")
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const { env } = openToolEnv(ctx);
      const tools = listTools();
      const grants = opts["role"] !== undefined ? await listGrants(String(opts["role"]), new Date(), env) : [];
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ tools, grants })}\n`);
      } else {
        for (const t of tools) process.stdout.write(`${t.key.padEnd(20)} ${t.risk.padEnd(12)}${t.humanOnly ? "human-only" : "          "}${t.adapter}\n`);
        if (grants.length > 0) {
          process.stdout.write(`grants for ${String(opts["role"])}:\n`);
          for (const g of grants) process.stdout.write(`  ${g.id}  ${g.toolKey.padEnd(20)}${g.live ? "live    " : "dead    "}${g.grantedBy}  ${g.reason}\n`);
        }
      }
      ctx.setExitCode(0);
    });

  tool
    .command("show")
    .description("one capability, exactly as the registry rates it")
    .argument("<key>", "tool key, e.g. tool:read:code")
    .action((key: string, _opts: unknown, cmd: Command) => {
      const found = listTools().find((t) => t.key === key);
      if (!found) throw new AppError(ErrorCodes.TOOL_UNKNOWN, `no tool ${key} in the registry`, 404, { key });
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify(found)}\n`);
      } else {
        process.stdout.write(`${found.key}  risk=${found.risk}  human_only=${String(found.humanOnly)}  audited=${String(found.audited)}\n  ${found.description}\n  adapter: ${found.adapter}\n`);
      }
      ctx.setExitCode(0);
    });

  tool
    .command("grant")
    .description("grant a registered tool to a seat (red buttons are refused by construction)")
    .argument("<role>", "rol-2 …")
    .argument("<key>", "tool key")
    .requiredOption("--by <name>", "a named human, not a queue")
    .requiredOption("--reason <text>", `at least ${MIN_REASON_CHARS} readable characters of what and why`)
    .option("--days <n>", "lifetime (defaults 7; ceiling 30; high risk 1)")
    .action(async (role: string, key: string, opts: Record<string, unknown>, cmd: Command) => {
      const { env, flush } = openToolEnv(ctx);
      const grant = await grantTool(
        {
          roleId: role,
          toolKey: key,
          grantedBy: String(opts["by"]),
          reason: String(opts["reason"]),
          ...(opts["days"] !== undefined ? { days: Number(opts["days"]) } : {}),
        },
        env,
      );
      flush();
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, grant })}\n`);
      } else {
        process.stdout.write(`${grant.id}: ${grant.roleId} ← ${grant.toolKey} until ${grant.expiresAt} (${grant.grantedBy}: ${grant.reason})\n`);
      }
      ctx.setExitCode(0);
    });

  tool
    .command("revoke")
    .description("end a grant with a name attached; history keeps the row")
    .argument("<grt-id>", "grant id")
    .requiredOption("--by <name>", "a named human")
    .action(async (id: string, opts: Record<string, unknown>, cmd: Command) => {
      const { env, flush } = openToolEnv(ctx);
      const revoked = await revokeGrant(id, String(opts["by"]), env);
      flush();
      if (cmd.optsWithGlobals()["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, grant: revoked })}\n`);
      } else {
        process.stdout.write(`${revoked.id} revoked by ${String(revoked.revokedBy)} at ${String(revoked.revokedAt)}; the row stays for the auditor\n`);
      }
      ctx.setExitCode(0);
    });
}
