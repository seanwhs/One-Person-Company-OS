// app/src/commands/cost.ts — `lumen cost report | add | ceiling` (ECOSYSTEM-SPEC §13.6,
// the numbers of §13.1, the table fig-11 prints in Book 1 ch. 11).
//
// Storage follows the same two-engine rule as the queue:
//   --engine file      JSON-lines under `${LUMEN_DATA_DIR}/cost-entries.jsonl` — the
//                      ledger of a laptop; no server, works in CI, is what the tutorial
//                      commands below write;
//   --engine postgres  the §5 cost_entry table via the shared Db handle.
// The money itself is always computed by cost/meter.ts at the §13.1 prices from the
// tokens in the row — this file never invents a number.
//
// The ceiling is enforced, not admired: `cost add --check-ceiling` throws
// SPEND_CEILING_REACHED (policy block → exit 1) once the UTC day's spend has reached
// LUMEN_MAX_SPEND_USD_PER_DAY (default USD 40), and `cost ceiling --enforce` answers the
// same question for scripts that gate a batch of runs.

import { existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import { AppError, ErrorCodes } from '../errors.js';
import { loadConfig, loadDotEnvFile } from '../config.js';
import { childLogger } from '../logging.js';
import { createDb, type Db } from '../db/index.js';
import type { CliContext } from '../cli.js';
import {
  costIdForSerial,
  costIdSerial,
  createInMemoryCostStore,
  recordUsage,
  type CostEntryRecord,
  type CostStore,
} from '../cost/meter.js';
import { assertCeiling, checkCeiling, ceilingFromEnv } from '../cost/ceiling.js';
import { costReport, renderCostReport } from '../cost/report.js';
import { rowsOf } from '../queue/claim.js';

/** File-backed cost store: append lines, read them all. One day per file would be overkill here. */
export function createFileCostStore(path: string): CostStore {
  const read = (): CostEntryRecord[] => {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as CostEntryRecord);
  };
  // The id counter in `meter.ts` lives in a process, and `lumen cost add` is one short
  // process per row. Ask the file what it already holds so the second run appends
  // `cst-0002`, not a second `cst-0001`.
  let next: number | null = null;
  return {
    now: () => new Date(),
    nextId(): string {
      if (next === null) next = read().reduce((max, e) => Math.max(max, costIdSerial(e.id)), 0);
      next += 1;
      return costIdForSerial(next);
    },
    async addCostEntry(entry: CostEntryRecord): Promise<void> {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf8');
    },
    async listCostEntries(): Promise<CostEntryRecord[]> {
      return read();
    },
  };
}

/** The §5 cost_entry table over Db. Numeric usd arrives as a string from Postgres. */
export function createSqlCostStore(db: Db): CostStore {
  return {
    now: () => new Date(),
    // Ids come from the table, not from this process: `cst-####` is zero-padded, so MAX() over
    // text is the highest serial. Two writers racing for one id collide on the primary key and
    // the second INSERT is refused loudly — which is the correct failure, not a silent renumber.
    async nextId(): Promise<string> {
      const rows = rowsOf(await db.unsafe("SELECT COALESCE(MAX(id), 'cst-0000') AS last FROM cost_entry"));
      return costIdForSerial(costIdSerial(String(rows[0]?.['last'] ?? 'cst-0000')) + 1);
    },
    async addCostEntry(entry) {
      await db.unsafe(
        [
          'INSERT INTO cost_entry',
          '  (id, at, role_id, run_id, provider, model, tokens_in, tokens_out, usd, outcome_key)',
          'VALUES ($1,$2::timestamptz,$3,$4,$5,$6,$7,$8,$9,$10)',
        ].join('\n'),
        [
          entry.id,
          entry.at,
          entry.roleId,
          entry.runId,
          entry.provider,
          entry.model,
          entry.tokensIn,
          entry.tokensOut,
          String(entry.usd),
          entry.outcomeKey,
        ],
      );
    },
    async listCostEntries() {
      const rows = rowsOf(
        await db.unsafe(
          'SELECT id, at, role_id, run_id, provider, model, tokens_in, tokens_out, usd, outcome_key FROM cost_entry ORDER BY at ASC',
        ),
      );
      return rows.map((r) => ({
        id: String(r['id']),
        at: r['at'] instanceof Date ? r['at'].toISOString() : String(r['at']),
        roleId: r['role_id'] === null ? null : String(r['role_id']),
        runId: r['run_id'] === null ? null : String(r['run_id']),
        provider: String(r['provider']),
        model: String(r['model']),
        tokensIn: Number(r['tokens_in']),
        tokensOut: Number(r['tokens_out']),
        usd: Number(r['usd']),
        outcomeKey: r['outcome_key'] === null ? null : String(r['outcome_key']),
      }));
    },
  };
}

function costStoreFrom(opts: Record<string, unknown>, ctx: CliContext): CostStore {
  const engine = String(opts['engine'] ?? 'file');
  if (engine === 'postgres') return createSqlCostStore(ctx.getDb());
  if (engine === 'memory') return createInMemoryCostStore();
  return createFileCostStore(resolve(ctx.config.dataDir, 'cost-entries.jsonl'));
}

/** `lumen cost add --model lumen-fast --in 1200000 --out 600000 [--outcome ...] [--check-ceiling]` */
export async function costAdd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const store = costStoreFrom(opts, ctx);
  const ceiling = opts['ceiling'] === undefined ? undefined : Number(opts['ceiling']);
  if (opts['checkCeiling']) {
    const status = await checkCeiling(store, { ceiling });
    assertCeiling(status.spentUsd, status.ceilingUsd, status.day);
  }
  const record = await recordUsage(store, {
    model: String(opts['model']),
    provider: String(opts['provider'] ?? 'cli'),
    roleId: opts['role'] === undefined ? undefined : String(opts['role']),
    runId: opts['run'] === undefined ? undefined : String(opts['run']),
    outcomeKey: opts['outcome'] === undefined ? undefined : String(opts['outcome']),
    tokensIn: Number(opts['in'] ?? 0),
    tokensOut: Number(opts['out'] ?? 0),
  });
  if (json) process.stdout.write(`${JSON.stringify(record)}\n`);
  else process.stdout.write(`${record.id}  ${record.model}  ${record.tokensIn}/${record.tokensOut} tokens  USD ${record.usd.toFixed(4)}${record.outcomeKey ? `  → ${record.outcomeKey}` : '  (untagged spend!)'}\n`);
  return 0;
}

/** `lumen cost report [--window 7] [--ceiling USD] [--demo]` — the cost-per-outcome table. */
export async function costReportCmd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  let store = costStoreFrom(opts, ctx);
  if (opts['demo']) {
    const existing = await store.listCostEntries();
    if (existing.length === 0) {
      const demo = withDemoEntries();
      demo.seed(DEMO_WEEK);
      store = demo;
    }
  }
  const report = await costReport(store, Number(opts['window'] ?? 7), {
    ceiling: opts['ceiling'] === undefined ? undefined : Number(opts['ceiling']),
  });
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else process.stdout.write(`${renderCostReport(report)}\n`);
  const over = report.outcomes.some((r) => !r.withinTarget) || report.ceiling.reached;
  return over ? 1 : 0;
}

/**
 * The canonical sample ledger (marked demo data in the store, and in every prose use of
 * these numbers): one week of the shophouse's six outcomes, the same seven rows
 * tests/cost.test.ts asserts and report.ts prints — see Part 08 §Step 5 and fig-11.
 */
export function withDemoEntries(demoDay: string = '2026-01-08'): CostStore & { seed(rows: readonly CostEntryRecord[]): void } {
  const base = createInMemoryCostStore(() => new Date(`${demoDay}T09:00:00.000Z`));
  return {
    ...base,
    seed(rows) {
      base.entries.push(...rows.map((r) => ({ ...r })));
    },
  };
}

/**
 * The canonical sample week (sample data — marked in prose wherever these rows are
 * printed; the same fourteen records tests/cost.test.ts asserts, with usd computed at
 * the §13.1 prices: frontier 2.50/10.00, fast 0.30/1.20, local 0.00 + 0.02 electricity
 * per 1M). Seven outcomes, one of them deliberately over the $3.20 target so the
 * "fix the leak" story is visible in the report, not merely described.
 */
export const DEMO_WEEK: readonly CostEntryRecord[] = Object.freeze(demoWeekRows());

function demoWeekRows(): CostEntryRecord[] {
  return [
    { id: 'cst-9001', at: '2026-01-08T01:40:00.000Z', roleId: 'rol-2', runId: 'run-0101', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 420000, tokensOut: 96000, usd: 0.2412, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9002', at: '2026-01-08T01:58:00.000Z', roleId: 'rol-3', runId: 'run-0102', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 300000, tokensOut: 36000, usd: 0.1332, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9003', at: '2026-01-08T02:10:00.000Z', roleId: 'rol-1', runId: 'run-0103', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 36000, tokensOut: 9000, usd: 0.18, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9004', at: '2026-01-08T02:14:00.000Z', roleId: 'rol-6', runId: 'run-0104', provider: 'ollama', model: 'lumen-local', tokensIn: 60000, tokensOut: 8000, usd: 0.00136, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9005', at: '2026-01-08T03:05:00.000Z', roleId: 'rol-1', runId: 'run-0141', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 180000, tokensOut: 40000, usd: 0.85, outcomeKey: 'incident-postmortem' },
    { id: 'cst-9006', at: '2026-01-08T03:09:00.000Z', roleId: 'rol-6', runId: 'run-0142', provider: 'ollama', model: 'lumen-local', tokensIn: 300000, tokensOut: 150000, usd: 0.009, outcomeKey: 'incident-postmortem' },
    { id: 'cst-9007', at: '2026-01-08T04:20:00.000Z', roleId: 'rol-2', runId: 'run-0161', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 1400000, tokensOut: 220000, usd: 5.7, outcomeKey: 'refund-macro-rework' },
    { id: 'cst-9008', at: '2026-01-08T04:41:00.000Z', roleId: 'rol-3', runId: 'run-0162', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 900000, tokensOut: 60000, usd: 2.85, outcomeKey: 'refund-macro-rework' },
    { id: 'cst-9009', at: '2026-01-08T05:02:00.000Z', roleId: 'rol-2', runId: 'run-0181', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 600000, tokensOut: 120000, usd: 0.324, outcomeKey: 'queue-runbook' },
    { id: 'cst-9010', at: '2026-01-08T05:04:00.000Z', roleId: 'rol-6', runId: 'run-0182', provider: 'ollama', model: 'lumen-local', tokensIn: 120000, tokensOut: 30000, usd: 0.003, outcomeKey: 'queue-runbook' },
    { id: 'cst-9011', at: '2026-01-08T06:12:00.000Z', roleId: 'rol-2', runId: 'run-0201', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 240000, tokensOut: 54000, usd: 0.1368, outcomeKey: 'citation-gate-tests' },
    { id: 'cst-9012', at: '2026-01-08T06:15:00.000Z', roleId: 'rol-1', runId: 'run-0202', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 8000, tokensOut: 2000, usd: 0.04, outcomeKey: 'citation-gate-tests' },
    { id: 'cst-9013', at: '2026-01-08T07:01:00.000Z', roleId: 'rol-5', runId: 'run-0221', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 96000, tokensOut: 48000, usd: 0.0864, outcomeKey: 'weekly-newsletter-draft' },
    { id: 'cst-9014', at: '2026-01-08T07:30:00.000Z', roleId: 'rol-5', runId: 'run-0241', provider: 'fake-test', model: 'lumen-fast', tokensIn: 300000, tokensOut: 90000, usd: 0.198, outcomeKey: 'eval-gq-2026-01' },
  ];
}

/** `lumen cost ceiling [--engine]` — report; with --enforce, a policy block when reached. */
export async function costCeiling(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const store = costStoreFrom(opts, ctx);
  const status = await checkCeiling(store, { ceiling: opts['ceiling'] === undefined ? ceilingFromEnv() : Number(opts['ceiling']) });
  if (json) process.stdout.write(`${JSON.stringify(status)}\n`);
  else {
    process.stdout.write(
      `ceiling ${status.day}: spent USD ${status.spentUsd.toFixed(2)} / ${status.ceilingUsd.toFixed(2)} — remaining USD ${status.remainingUsd.toFixed(2)}${status.reached ? '  REACHED' : ''}\n`,
    );
  }
  if (status.reached) {
    assertCeiling(status.spentUsd, status.ceilingUsd, status.day);
    return 1;
  }
  return 0;
}

/** Registrar for `lumen cost …` (Part 08). */
export function registerCost(cli: Command, ctx: CliContext): void {
  const cost = cli.command('cost').description('prices, daily totals, cost per outcome, the ceiling');

  cost
    .command('add')
    .requiredOption('--model <m>', 'lumen-frontier | lumen-fast | lumen-local')
    .option('--in <tokens>', 'input tokens', '0')
    .option('--out <tokens>', 'output tokens', '0')
    .option('--role <rol>', 'role id that spent it')
    .option('--run <run>', 'run id')
    .option('--provider <p>', 'provider label', 'cli')
    .option('--outcome <key>', 'the outcome this spend served')
    .option('--engine <e>', 'file | postgres | memory', 'file')
    .option('--ceiling <usd>', 'override LUMEN_MAX_SPEND_USD_PER_DAY')
    .option('--check-ceiling', 'throw SPEND_CEILING_REACHED before recording if the day is at cap', false)
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await costAdd(opts, ctx, Boolean(cmd.optsWithGlobals()['json'])));
    });

  cost
    .command('report')
    .option('--window <days>', 'trailing UTC days', '7')
    .option('--engine <e>', 'file | postgres | memory', 'file')
    .option('--ceiling <usd>', 'override LUMEN_MAX_SPEND_USD_PER_DAY')
    .option('--demo', 'with no recorded spend, show the canonical sample week (sample data)', false)
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await costReportCmd(opts, ctx, Boolean(cmd.optsWithGlobals()['json'])));
    });

  cost
    .command('ceiling')
    .option('--engine <e>', 'file | postgres | memory', 'file')
    .option('--ceiling <usd>', 'override LUMEN_MAX_SPEND_USD_PER_DAY')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const code = await costCeiling(opts, ctx, Boolean(cmd.optsWithGlobals()['json']));
      ctx.setExitCode(code === 0 ? 0 : 1);
    });
}

/** Standalone smoke entry (`tsx src/commands/cost.ts report --demo`). */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig({ ...loadDotEnvFile(), ...process.env });
  const ctx: CliContext = {
    config,
    log: childLogger('cli.cost'),
    getDb: () => createDb(config.databaseUrl),
    setExitCode: (code: 0 | 1 | 2) => {
      process.exitCode = code;
    },
  };
  const standalone = new Command('lumen');
  registerCost(standalone, ctx);
  standalone
    .parseAsync(process.argv.slice(2), { from: 'user' })
    .catch((error: unknown) => {
      const e = error instanceof AppError ? error : null;
      process.stderr.write(`lumen cost ${e ? `${e.isPolicyBlock ? 'BLOCKED' : 'ERROR'} ${e.code}` : 'ERROR'}: ${(error as Error)?.message ?? String(error)}\n`);
      process.exitCode = e ? (e.isPolicyBlock ? 1 : 2) : 2;
    });
}
