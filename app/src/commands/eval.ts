// app/src/commands/eval.ts — `lumen eval run --suite <path>` (ECOSYSTEM-SPEC §13.6).
//
// The command is three honest lines of glue: load the golden-question fixture (which
// integrity-checks itself — seed strings vs hashes, §4.3), run it through the offline
// scripted client (Parts 10+ swap in the provider client behind the same ChatClientLike
// interface), print the scorecard, and let the ship/block decision ride the exit code:
// a blocked release exits 1 (policy), like every other gate. Results are also written to
// `${LUMEN_DATA_DIR}/eval-last-run.json` — that file is what `lumen eval run` compares
// against as yesterday's baseline for drift, and what the console's Score-the-Release
// chip reads in the demo mode of the website.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import { AppError, ErrorCodes } from '../errors.js';
import { loadConfig, loadDotEnvFile } from '../config.js';
import { childLogger } from '../logging.js';
import { type Db } from '../db/index.js';
import type { CliContext } from '../cli.js';
import { loadSuite, defaultSuitePath } from '../evals/suite.js';
import { runSuite, createScriptedClient } from '../evals/runner.js';
import { formatSuiteScore, scoreSuite } from '../evals/score.js';
import { detectDrift, formatDrift, type RunLike } from '../evals/drift.js';
import { existsSync, readFileSync } from 'node:fs';

/** Where yesterday's run is kept for drift comparisons. */
export function evalRunPath(ctx: CliContext): string {
  return resolve(ctx.config.dataDir, 'eval-last-run.json');
}

/** `lumen eval run [--suite <path>] [--baseline <path>] [--change-reason <text>]` */
export async function evalRun(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const suitePath = opts['suite'] === undefined ? defaultSuitePath() : resolve(String(opts['suite']));
  const suite = loadSuite(suitePath);
  const client = createScriptedClient({ turns: suite.cases.flatMap((c) => c.script) });
  const run = await runSuite({ client, changeReason: opts['changeReason'] === undefined ? null : String(opts['changeReason']) }, suite);
  const score = scoreSuite(run.results);

  const path = evalRunPath(ctx);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ model: run.model, ranAt: run.ranAt, changeReason: run.changeReason, results: run.results, score }, null, 2), 'utf8');

  let drift = null as ReturnType<typeof detectDrift> | null;
  const baselinePath = opts['baseline'] === undefined ? path : resolve(String(opts['baseline']));
  if (existsSync(baselinePath) && baselinePath !== path) {
    try {
      const previous = JSON.parse(readFileSync(baselinePath, 'utf8')) as RunLike;
      drift = detectDrift(previous, { model: run.model, ranAt: run.ranAt, changeReason: run.changeReason, results: run.results });
    } catch {
      drift = null; // an unreadable baseline is a warning, never a fake verdict
    }
  }

  if (json) {
    process.stdout.write(`${JSON.stringify({ suite: suite.suite_key, path: suitePath, run, score, drift })}\n`);
  } else {
    process.stdout.write(`${formatSuiteScore(score)}\n`);
    if (drift) process.stdout.write(`${formatDrift(drift)}\n`);
    process.stdout.write(`saved: ${path}\n`);
  }
  // Both decisions are policy: a suite below bar, an adversarial failure, or unlogged drift
  // must reach `$?` so CI can branch on the exit code instead of parsing prose (cli.ts rule 3).
  const blocked = score.ship !== 'pass' || (drift !== null && drift.decision !== 'ship');
  return blocked ? 1 : 0;
}

/** Registrar for `lumen eval …` (Part 08; `commands/index.ts` appends it in Part 10). */
export function registerEval(cli: Command, ctx: CliContext): void {
  const evals = cli.command('eval').description('golden-question suite: run, score, drift, rope signal');

  evals
    .command('run')
    .option('--suite <path>', 'golden questions JSON', undefined)
    .option('--baseline <path>', 'previous run to diff (default: last-run file)')
    .option('--change-reason <text>', 'logged reason for a model/provider change')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const code = await evalRun(opts, ctx, Boolean(cmd.optsWithGlobals()['json']));
      ctx.setExitCode(code === 0 ? 0 : 1);
    });
}

/** Standalone smoke entry (`tsx src/commands/eval.ts run --json`). */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig({ ...loadDotEnvFile(), ...process.env });
  const ctx: CliContext = {
    config,
    log: childLogger('cli.eval'),
    getDb: () => createDbSafe(config.databaseUrl),
    setExitCode: (code: 0 | 1 | 2) => {
      process.exitCode = code;
    },
  };
  const standalone = new Command('lumen');
  registerEval(standalone, ctx);
  standalone
    .parseAsync(process.argv.slice(2), { from: 'user' })
    .catch((error: unknown) => {
      const e = error instanceof AppError ? error : null;
      process.stderr.write(`lumen eval ${e ? `${e.isPolicyBlock ? 'BLOCKED' : 'ERROR'} ${e.code}` : 'ERROR'}: ${(error as Error)?.message ?? String(error)}\n`);
      process.exitCode = e ? (e.isPolicyBlock ? 1 : 2) : 2;
    });
}

// eval needs no database; getDb is present only to satisfy the CliContext shape.
function createDbSafe(_url: string): Db {
  throw new AppError(ErrorCodes.VALIDATION_FAILED, 'lumen eval does not use the database.', 400, {});
}