// app/src/commands/queue.ts
// `lumen queue add | drain | metrics | replay` (ECOSYSTEM-SPEC §13.6).
//
// Two engines, one port:
//   --engine memory    the paper-ticket tray for demos, CI and zero-dollar laptops
//                      (src/queue/fake.ts), persisted between commands to
//                      `${LUMEN_DATA_DIR}/queue-state.json` via serialize()/hydrate();
//   --engine postgres  the real durable queue — queue_ticket + idempotency_record,
//                      claimed with SELECT … FOR UPDATE SKIP LOCKED (claim.ts).
// Both paths run through the SAME breaker, idempotency, shutter and dead-letter objects;
// the flag changes storage, never behaviour. That symmetry is the payoff of the port
// design, and the reason half this file's tests need no database.
//
// Exit codes are cli.ts's job: an AppError with a policy status (403/409/422/429, or
// 404/400 for user mistakes handled there) propagates; we only setExitCode(0|1) on the
// happy/soft paths. `drain --handler fail` and a shed `add` are policy outcomes → 1.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import { AppError, ErrorCodes } from '../errors.js';
import { loadConfig, loadDotEnvFile } from '../config.js';
import { childLogger } from '../logging.js';
import { createDb, type Db } from '../db/index.js';
import type { CliContext } from '../cli.js';
import {
  asSqlClient,
  createPostgresQueueStore,
  rowsOf,
  type ClaimedTicket,
  type NewTicket,
  type QueueStore,
} from '../queue/claim.js';
import { createFakeQueueStore, type FakeQueueStore } from '../queue/fake.js';
import { Breaker, type BreakerState } from '../queue/breaker.js';
import { formatQueueMetrics, alertsFor, queueMetrics } from '../queue/metrics.js';
import { admitThroughShutter, assessShutter } from '../queue/shutter.js';
import { drainQueue, replayDeadLetter } from '../queue/worker.js';

/** Where the memory tray lives between CLI invocations (one file; sample state, not evidence). */
export function queueStatePath(ctx: CliContext): string {
  return resolve(ctx.config.dataDir, 'queue-state.json');
}

/** The engine handle: a store, this process's breaker, save-back, and a replay path. */
export interface QueueEngine {
  store: QueueStore;
  breaker: Breaker;
  /** memory engine writes the tray after each command; postgres IS the persistence. */
  flush(): Promise<void>;
  label: string;
  replayTicket(id: string): Promise<{ id: string; state: string }>;
}

/**
 * A `qkt-####` generator that knows what the tray already holds. The store's default
 * generator is a process-local counter, which is exactly right for one worker in one
 * process and wrong across CLI invocations: `lumen queue add` twice in two shells would
 * re-issue `qkt-0001` and the fake store would (correctly, loudly) refuse to overwrite.
 * Seeding from the highest id on the tray makes each CLI process continue where the paper
 * tickets stopped.
 */
function trailingSerial(id: string): number {
  const tail = id.slice(id.lastIndexOf('-') + 1);
  const n = Number(tail);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** File-backed memory engine (hydrate if a tray exists, seed an empty one otherwise). */
export function createFileQueueEngine(path: string): QueueEngine {
  const counter = { serial: 0 };
  const fake: FakeQueueStore = createFakeQueueStore({
    nextId: () => {
      counter.serial = (counter.serial + 1) % 10000;
      return `qkt-${String(counter.serial).padStart(4, '0')}`;
    },
  });
  if (existsSync(path)) {
    try {
      fake.hydrate(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new AppError(
        ErrorCodes.VALIDATION_FAILED,
        `queue-state.json at ${path} is unreadable by this build: ${(error as Error).message}. Delete the file to start with an empty tray.`,
        500,
        { path },
      );
    }
    counter.serial = fake.allTickets().reduce((max, t) => Math.max(max, trailingSerial(t.id)), 0);
  }
  return {
    store: fake,
    breaker: new Breaker(),
    async flush(): Promise<void> {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, fake.serialize(), 'utf8');
    },
    label: `memory:${path}`,
    async replayTicket(id) {
      const ticket = fake.ticketById(id);
      if (!ticket) throw replayNotFound(id);
      const revived = await replayDeadLetter(fake, ticket);
      return { id: revived.id, state: revived.state };
    },
  };
}

/** Postgres engine over the shared `Db` handle (Db already speaks unsafe()/query()). */
export function createDbQueueEngine(db: Db): QueueEngine {
  const client = asSqlClient(db);
  if (!client) {
    throw new AppError(
      ErrorCodes.DB_UNAVAILABLE,
      'Db handle exposes no unsafe()/query(); the Postgres queue engine needs the raw client.',
      500,
    );
  }
  return {
    store: createPostgresQueueStore(client),
    breaker: new Breaker(),
    async flush(): Promise<void> {
      /* the database is the persistence */
    },
    label: 'postgres:queue_ticket',
    async replayTicket(id) {
      const rows = rowsOf(
        await db.unsafe(
          [
            'UPDATE queue_ticket SET',
            "  state = 'pending', attempts = 0, next_retry_at = now(),",
            '  updated_at = now(), last_error = NULL',
            "WHERE id = $1 AND state = 'dead'",
            'RETURNING id, state',
          ].join('\n'),
          [id],
        ),
      );
      const row = rows[0];
      if (!row) throw replayNotFound(id);
      return { id: String(row['id']), state: String(row['state']) };
    },
  };
}

function replayNotFound(id: string): AppError {
  return new AppError(
    ErrorCodes.NOT_FOUND,
    `No dead ticket ${id} to replay (replay applies only to state 'dead').`,
    404,
    { ticket_id: id },
  );
}

async function engineFrom(opts: Record<string, unknown>, ctx: CliContext): Promise<QueueEngine> {
  const engine = String(opts['engine'] ?? 'memory');
  if (engine === 'memory') return createFileQueueEngine(queueStatePath(ctx));
  if (engine === 'postgres') return createDbQueueEngine(ctx.getDb());
  throw new AppError(ErrorCodes.VALIDATION_FAILED, `--engine must be memory | postgres, got "${engine}".`, 400, { engine });
}

function parsePayload(raw: unknown): Record<string, unknown> {
  if (raw === undefined) return { note: 'queue add demo payload — sample data' };
  const text = String(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `--payload is not valid JSON: ${(error as Error).message}`, 400, {
      got: text.slice(0, 120),
    });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, '--payload must be one JSON object.', 400, {});
  }
  return parsed as Record<string, unknown>;
}

/** `lumen queue add <kind> [--payload <json>] [--role] [--action] [--key] [--engine]` */
async function queueAdd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const kind = String(opts['kind']);
  const engine = await engineFrom(opts, ctx);
  const input: NewTicket = {
    kind,
    payload: parsePayload(opts['payload']),
    role: opts['role'] === undefined ? 'cli' : String(opts['role']),
    action: opts['action'] === undefined ? kind : String(opts['action']),
    idempotencyKey: opts['key'] === undefined ? undefined : String(opts['key']),
  };
  const counters = await engine.store.counters(engine.store.now().toISOString());
  const admission = await admitThroughShutter(engine.store, input, { depth: counters.pending + counters.inFlight });
  if (json) {
    process.stdout.write(
      `${JSON.stringify({
        admitted: admission.admitted,
        ticket_id: admission.ticket?.id ?? null,
        state: admission.ticket?.state ?? null,
        shed: admission.shed ?? null,
      })}\n`,
    );
  } else if (admission.admitted) {
    process.stdout.write(`admitted ${admission.ticket?.id} (${kind}) — ${admission.assessment.signal}\n`);
  } else {
    process.stdout.write(`SHED ${admission.ticket?.id}: ${admission.assessment.signal}\n`);
  }
  await engine.flush();
  return admission.admitted ? 0 : 1;
}

/** `lumen queue drain [--engine] [--batch N] [--max N] [--handler ok|fail|flaky]` */
async function queueDrain(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const simulate = String(opts['handler'] ?? 'ok');
  if (!['ok', 'fail', 'flaky'].includes(simulate)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, '--handler must be ok | fail | flaky.', 400, { got: simulate });
  }
  const handler = async (ticket: ClaimedTicket) => {
    if (simulate === 'fail') throw new Error('simulated permanent provider failure (sample data)');
    // flaky = "fails its first attempt, succeeds on the retry after the backoff".
    // `ticket.attempts` is the count BEFORE this attempt, so 0 means first try.
    // Keying the dice on the row keeps the demo deterministic — no hidden RNG.
    if (simulate === 'flaky' && ticket.attempts === 0) throw new Error('simulated transient timeout (sample data)');
    return { simulated: simulate, kind: ticket.kind };
  };
  const report = await drainQueue(
    { store: engine.store, workerId: `cli-${process.pid}`, handler, breaker: engine.breaker, batch: Number(opts['batch'] ?? 25) },
    { maxTickets: Number(opts['max'] ?? 1000) },
  );
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else {
    process.stdout.write(
      `drain(${engine.label}): ${report.processed} claimed over ${report.ticks} tick(s) — done ${report.done}, retried ${report.retried}, dead ${report.dead}, breaker-deferred ${report.breakerDeferred}, in-progress-deferred ${report.inProgressDeferred} (stopped: ${report.stoppedBy})\n`,
    );
  }
  await engine.flush();
  // Dead letters are a human's to-do, not this command's failure; exit 1 says
  // "look at the DLQ", which a Friday rehearsal greps for.
  return report.dead > 0 ? 1 : 0;
}

/** `lumen queue metrics [--engine] [--force-depth N (demo override)]` — the four numbers. */
async function queueMetricsCmd(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const metrics = await queueMetrics(engine.store, engine.breaker);
  if (opts['forceDepth'] !== undefined) {
    const demo = Number(opts['forceDepth']);
    if (!Number.isFinite(demo) || demo < 0) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, '--force-depth must be a number ≥ 0 (sample-data demo override).', 400, {});
    }
    metrics.depth = demo;
  }
  const assessment = assessShutter({ depth: metrics.depth });
  const alerts = alertsFor(metrics);
  if (json) process.stdout.write(`${JSON.stringify({ ...metrics, alerts, shutter: assessment })}\n`);
  else {
    process.stdout.write(`${formatQueueMetrics(metrics)}\n`);
    process.stdout.write(
      `shutter: ${assessment.engaged ? `ENGAGED (retry after ${assessment.retryAfterMs} ms)` : 'not engaged'} — ${assessment.signal}\n`,
    );
  }
  return alerts.length > 0 ? 1 : 0;
}

/** `lumen queue replay <qkt-id> [--engine]` */
async function queueReplay(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const engine = await engineFrom(opts, ctx);
  const result = await engine.replayTicket(String(opts['qktId']));
  process.stdout.write(json ? `${JSON.stringify(result)}\n` : `replayed ${result.id} → state ${result.state}\n`);
  await engine.flush();
  return 0;
}

/** Registrar — `commands/index.ts` appends `registerQueue` to `commandModules` (Part 10). */
export function registerQueue(cli: Command, ctx: CliContext): void {
  const queue = cli.command('queue').description('tickets, drain, the four numbers, dead-letter replay');

  queue
    .command('add')
    .argument('<kind>', 'ticket kind, e.g. notify:email')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .option('--payload <json>', 'ticket payload, one JSON object')
    .option('--role <role>', 'part of the idempotency key material', 'cli')
    .option('--action <action>', 'part of the idempotency key material')
    .option('--key <key>', 'explicit caller-chosen idempotency key')
    .action(async (kind: string, opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueAdd({ ...opts, kind }, ctx, Boolean(global['json'])));
    });

  queue
    .command('drain')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .option('--batch <n>', 'tickets claimed per tick (1..100)', '25')
    .option('--max <n>', 'stop after N tickets', '1000')
    .option('--handler <mode>', 'ok | fail | flaky — simulated provider (sample data)', 'ok')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueDrain(opts, ctx, Boolean(global['json'])));
    });

  queue
    .command('metrics')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .option('--force-depth <n>', 'demo-only depth override (sample data)')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueMetricsCmd(opts, ctx, Boolean(global['json'])));
    });

  queue
    .command('replay')
    .argument('<qkt-id>', 'dead ticket to re-queue for a human-fixed retry')
    .option('--engine <engine>', 'memory | postgres', 'memory')
    .action(async (qktId: string, opts: Record<string, unknown>, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      ctx.setExitCode(await queueReplay({ ...opts, qktId }, ctx, Boolean(global['json'])));
    });
}

/** Run this file directly (`tsx src/commands/queue.ts metrics …`) before Part 10 wires the CLI. */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig({ ...loadDotEnvFile(), ...process.env });
  const ctx: CliContext = {
    config,
    log: childLogger('cli.queue'),
    getDb: () => createDb(config.databaseUrl),
    setExitCode: (code: 0 | 1 | 2) => {
      process.exitCode = code;
    },
  };
  const standalone = new Command('lumen');
  registerQueue(standalone, ctx);
  standalone
    .parseAsync(process.argv.slice(2), { from: 'user' })
    .then(async () => {
      process.exitCode = process.exitCode ?? 0;
    })
    .catch((error: unknown) => {
      const e = error instanceof AppError ? error : null;
      if (e) {
        process.stderr.write(`lumen queue ${e.isPolicyBlock ? 'BLOCKED' : 'ERROR'} ${e.code}: ${e.message}\n`);
        process.exitCode = e.isPolicyBlock ? 1 : 2;
      } else {
        process.stderr.write(`lumen queue ERROR: ${(error as Error)?.message ?? String(error)}\n`);
        process.exitCode = 2;
      }
    });
}

/** Type re-exports kept for consumers that branch on breaker state read from the CLI. */
export type { BreakerState };
