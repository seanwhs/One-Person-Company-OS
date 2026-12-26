// app/src/cli.ts
// The `lumen` command: one commander (commander is the library that turns argv
// strings into typed subcommands) program shared by every module domain.
//
// Three rules this file owns for the whole series:
//   1. Flags first, then verbs. Every command supports `--json`, `--log-level`
//      and `--database-url` (spec §13.6) because they are program-level, not
//      feature-level; subcommand authors never re-declare them.
//   2. Modules register themselves. The domain files in src/commands/ are wired
//      in src/commands/index.ts — this file never learns the domain list by
//      hand. Landing a new domain is a one-line change there. The imports are
//      explicit rather than a filesystem scan (Part 02 explains why: scanners
//      are folklore; an import line is a sentence someone owns).
//   3. Exit codes carry meaning for a shell: 0 success, 1 policy block (the
//      system refused on purpose — a gate, a ceiling, an ungranted tool),
//      2 runtime error (crash, missing config, unreachable database). CI can
//      branch on `$?` without parsing prose.

import { Command } from "commander";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { loadConfig, loadDotEnvFile, LOG_LEVELS, type Config } from "./config.js";
import { childLogger } from "./logging.js";
import { AppError, ErrorCodes, renderErrorBody, toAppError } from "./errors.js";
import { createDb, type Db } from "./db/index.js";
import { registerCommands } from "./commands/index.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { name: string; version: string };

/** What a command module may reach: parsed config, a tagged logger, the database. */
export interface CliContext {
  config: Config;
  /** Logger tagged to the currently-running command, e.g. component "cli.db.migrate". */
  log: ReturnType<typeof childLogger>;
  /** Lazily construct a Db on first use; --database-url overrides LUMEN_DATABASE_URL. */
  getDb(): Db;
  /** Force the exit code. Convention (spec §13.6): 0 success, 1 policy block, 2 runtime error. */
  setExitCode(code: number): void;
}

/** Build the `lumen` program and start it. Returns the Command for tests. */
export function buildProgram(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Command {
  const config = loadConfig({ ...loadDotEnvFile(), ...env });
  let db: Db | null = null;
  let exitCode = 0;

  const cli = new Command("lumen");
  cli
    .description(
      "Lumen — the conductor console for a one-person company.\n" +
        "Exit codes: 0 success · 1 policy block · 2 runtime error.",
    )
    .version(pkg.version, "-V", "print Lumen version and exit")
    .showHelpAfterError("(add --help for usage)")
    .option("--json", "machine-readable output where supported", false)
    .option("--log-level <level>", `log level: ${LOG_LEVELS.join(" | ")}`)
    .option("--database-url <url>", "override LUMEN_DATABASE_URL for this run");

  const context: CliContext = {
    config,
    log: childLogger("cli"),
    getDb() {
      if (!db) db = createDb(cli.opts()["databaseUrl"] as string | undefined ?? config.databaseUrl);
      return db;
    },
    setExitCode(code) {
      exitCode = code;
    },
  };

  // Program flags are applied before any action runs, then handed to logging.
  cli.hook("preSubcommand", (cmd) => {
    const requested = cmd.opts()["logLevel"] as string | undefined;
    if (requested !== undefined) {
      if (!(LOG_LEVELS as readonly string[]).includes(requested)) {
        throw new AppError(
          ErrorCodes.VALIDATION_FAILED,
          `--log-level must be one of: ${LOG_LEVELS.join(", ")}`,
          400,
          { got: requested },
        );
      }
      // The child logger reads the level at child() time, so set it first.
      process.env.LUMEN_LOG_LEVEL = requested;
    }
    // Re-tag per-command component is done by each register; nothing else here.
  });

  registerCommands(cli, context);

  void cli
    .parseAsync([...argv], { from: "user" })
    .then(async () => {
      if (db) await db.close().catch(() => undefined);
      process.exitCode = exitCode;
    })
    .catch(async (err: unknown) => {
      const e = toAppError(err);
      const sink = childLogger("cli");
      if (e.isPolicyBlock) sink.warn({ code: e.code }, e.message);
      else sink.error({ code: e.code, cause: e.details }, e.message);
      if (cli.opts()["json"]) {
        process.stdout.write(`${JSON.stringify(renderErrorBody(e))}\n`);
      } else {
        const label = e.isPolicyBlock ? "BLOCKED" : "ERROR";
        process.stderr.write(`lumen ${label} ${e.code}: ${e.message}\n`);
        for (const [key, value] of Object.entries(e.details)) {
          process.stderr.write(`  ${key}: ${typeof value === "string" ? value : JSON.stringify(value)}\n`);
        }
      }
      if (db) await db.close().catch(() => undefined);
      process.exitCode = e.isPolicyBlock ? 1 : 2;
    });

  return cli;
}

/** Only runs when this file is the process entry point (`tsx src/cli.ts`, `lumen`). */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  buildProgram(process.argv.slice(2));
}
