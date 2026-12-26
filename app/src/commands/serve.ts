// app/src/commands/serve.ts — `lumen serve` (§13.6, Part 10).
//
// One verb: start the API from the CLI, honouring the three program flags the surface is
// defined by. `--database-url` (via ctx.getDb, lazy — a dead Postgres degrades `/health`, it
// does not refuse to boot), `--port`/`LUMEN_PORT`, `--json` for the startup line CI greps. The
// reads mount through the same `routes/console.ts` as `server.ts` does; the in-memory services
// implementation is what makes the documented `curl http://127.0.0.1:3001/api/v1/sentences`
// work with no database running. The command stays alive until SIGINT/SIGTERM, because a server
// that exits is a server that died; bind or boot failures propagate → exit 2.

import { Command } from "commander";
import { AppError, toAppError } from "../errors.js";
import { loadConfig, loadDotEnvFile } from "../config.js";
import { childLogger } from "../logging.js";
import { buildApp } from "../server.js";
import { createInMemoryServices } from "../routes/services.js";
import type { CliContext } from "../cli.js";

export function registerServe(cli: Command, ctx: CliContext): void {
  cli
    .command("serve")
    .description("start the Lumen HTTP API (default port 3001; LUMEN_PORT or --port) and the read console")
    .option("--port <n>", "override LUMEN_PORT for this run")
    .option("--host <iface>", "bind address (default 127.0.0.1; use 0.0.0.0 inside a container)")
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      if (opts["port"] !== undefined && (!/^\d+$/.test(String(opts["port"])) || Number(opts["port"]) < 1 || Number(opts["port"]) > 65_535)) {
        throw new AppError("VALIDATION_FAILED", `--port must be an integer between 1 and 65535, got ${String(opts["port"])}`, 400, {});
      }
      const config = loadConfig({
        ...loadDotEnvFile(),
        ...process.env,
        ...(opts["port"] !== undefined ? { LUMEN_PORT: String(opts["port"]) } : {}),
      });
      const log = childLogger("cli.serve");
      // Same contract as `server.ts`: the handle is built lazily and `ping` inside /health
      // answers db:"down" honestly if nothing is there — an instrument, not a decoration.
      const db = ctx.getDb();
      try {
        const services = createInMemoryServices();
        const app = buildApp({ config, db, services });
        const host = opts["host"] !== undefined ? String(opts["host"]) : process.env["LUMEN_HOST"] ?? "127.0.0.1";
        await app.listen({ port: config.port, host });
        const address = app.server.address();
        const url = typeof address === "object" && address !== null ? `http://${address.address}:${String(address.port)}` : `http://${host}:${String(config.port)}`;
        if (cmd.optsWithGlobals()["json"]) {
          process.stdout.write(`${JSON.stringify({ ok: true, url, services: services.engine })}\n`);
        } else {
          process.stdout.write(`lumen api listening on ${url} (reads over the ${services.engine} service port; /health reports the database honestly)\n`);
        }
        await new Promise<void>((resolveStop) => {
          const stop = (_signal: string): void => {
            log.info({ signal: _signal }, "shutting down");
            void app.close().then(() => resolveStop());
          };
          process.once("SIGINT", () => stop("SIGINT"));
          process.once("SIGTERM", () => stop("SIGTERM"));
        });
        ctx.setExitCode(0);
      } catch (err) {
        const e = toAppError(err);
        log.error({ code: e.code, cause: e.details }, e.message);
        throw new AppError(e.code, e.message, e.status, e.details);
      }
    });
}
