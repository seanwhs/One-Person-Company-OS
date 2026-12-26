// app/src/commands/memory.ts — and, in one file because Part 07 teaches them as one
// habit, `lumen ledger append | verify | export` (ECOSYSTEM-SPEC §13.6).
//
//   lumen memory ingest <file> --title --source --owner [--approve-by NAME] [--engine file|postgres]
//   lumen memory search <query> [--k N] [--all]
//   lumen memory verify [--no-quarantine]
//   lumen ledger append --actor --action --subject-type --subject-id --payload <json>
//   lumen ledger verify
//   lumen ledger export [path]
//
// Engines: the `file` engine is a JSON-lines tray under LUMEN_DATA_DIR so the whole
// memory+ledger practice is demoable on a laptop with no database (and is exactly what
// tests/evals.test.ts-style determinism rests on). The `postgres` engine stores in the
// §5 tables via raw SQL; note that §5's `memory_document` row holds the CURRENT version
// (doc_key unique) — full version history lives in the ledger anchors, which is the
// double-entry design Part 10's routes use as well.
//
// Exit codes: policy refusals (unapproved citation, broken chain) throw AppError and let
// cli.ts map them to 1; `ledger verify` failing prints the report and exits 1 — a broken
// chain is a policy event, not a crash.

import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Command } from 'commander';
import { AppError, ErrorCodes } from '../errors.js';
import { loadConfig, loadDotEnvFile } from '../config.js';
import { childLogger } from '../logging.js';
import { createDb, type Db } from '../db/index.js';
import type { CliContext } from '../cli.js';
import { type LedgerEntry, type JsonValue } from '../ledger/chain.js';
import {
  appendLedgerEntry,
  createInMemoryLedger,
  type LedgerStore,
} from '../ledger/append.js';
import { formatLedgerVerify, verifyLedger } from '../ledger/verify.js';
import { buildAuditBundle, serializeAuditBundle } from '../ledger/export.js';
import {
  approveDocument,
  createInMemoryMemoryStore,
  ingestDocument,
  type MemoryStore,
} from '../memory/ingest.js';
import { searchChunks } from '../memory/retrieve.js';
import { renderCite } from '../memory/cite.js';
import { verifyMemory } from '../memory/verify.js';
import { rowsOf } from '../queue/claim.js';
import type { MemoryDocRecord, MemoryChunkRecord } from '../memory/ingest.js';

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// file-backed stores (the laptop tray)
// ---------------------------------------------------------------------------

/** JSON-array memory store persisted to one file after every mutation. */
export function createFileMemoryStore(path: string): MemoryStore & { flush(): void } {
  const mem = createInMemoryMemoryStore();
  if (existsSync(path)) {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as { docs?: MemoryDocRecord[]; chunks?: MemoryChunkRecord[] };
    mem.docs.push(...(raw.docs ?? []));
    mem.chunks.push(...(raw.chunks ?? []));
  }
  const flush = (): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ docs: mem.docs, chunks: mem.chunks }), 'utf8');
  };
  return {
    ...mem,
    async putDocument(doc, chunks) {
      await mem.putDocument(doc, chunks);
      flush();
    },
    async setApproved(docId, approved) {
      await mem.setApproved(docId, approved);
      flush();
    },
    flush,
  };
}

/** Append-only JSON-lines ledger; appendFileSync *is* the whole write API here. */
export function createFileLedger(path: string): LedgerStore {
  const read = (): LedgerEntry[] => {
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as LedgerEntry);
  };
  return {
    async listEntries() {
      return read().sort((a, b) => a.seq - b.seq);
    },
    async appendEntry(entry) {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf8');
    },
  };
}

/** The §5-table ledger over the shared Db handle. INSERT only — there is no UPDATE here. */
export function createSqlLedger(db: Db): LedgerStore {
  return {
    async listEntries() {
      const rows = rowsOf(
        await db.unsafe(
          'SELECT id, seq, at, actor, action, subject_type, subject_id, payload, prev_hash, entry_hash FROM ledger_entry ORDER BY seq ASC',
        ),
      );
      return rows.map((r) => ({
        id: String(r['id']),
        seq: Number(r['seq']),
        at: r['at'] instanceof Date ? r['at'].toISOString() : String(r['at']),
        actor: String(r['actor']),
        action: String(r['action']),
        subjectType: String(r['subject_type']),
        subjectId: String(r['subject_id']),
        payload: (r['payload'] ?? {}) as JsonValue,
        prevHash: String(r['prev_hash']),
        entryHash: String(r['entry_hash']),
      }));
    },
    async appendEntry(entry) {
      await db.unsafe(
        [
          'INSERT INTO ledger_entry',
          '  (id, seq, at, actor, action, subject_type, subject_id, payload, prev_hash, entry_hash)',
          'VALUES ($1,$2,$3::timestamptz,$4,$5,$6,$7,$8::jsonb,$9,$10)',
        ].join('\n'),
        [
          entry.id,
          entry.seq,
          entry.at,
          entry.actor,
          entry.action,
          entry.subjectType,
          entry.subjectId,
          JSON.stringify(entry.payload ?? {}),
          entry.prevHash,
          entry.entryHash,
        ],
      );
    },
  };
}

// ---------------------------------------------------------------------------
// memory verbs
// ---------------------------------------------------------------------------

/** `lumen memory ingest <file>` — hash + chunk + owner-gate + ledger anchor, in one call. */
/** Returns the ingest facts (Part 10's POST /api/v1/memory/documents calls this). */
export async function memoryIngest(
  opts: Record<string, unknown>,
  file: string,
  ctx: CliContext,
  json: boolean,
): Promise<{ docId: string; version: number; chunks: number; contentHash: string; approved: boolean; anchorSeq: number | null }> {
  const path = resolve(file);
  if (!existsSync(path)) {
    throw new AppError(ErrorCodes.NOT_FOUND, `No such file to ingest: ${path}`, 404, { path });
  }
  const now = new Date();
  const memory = createFileMemoryStore(resolve(ctx.config.dataDir, 'memory-store.json'));
  const ledger = createFileLedger(resolve(ctx.config.dataDir, 'ledger.jsonl'));
  const docKey = String(opts['docKey'] ?? `doc-${String(Math.floor(now.getTime() / DAY_MS) % 10000).padStart(4, '0')}`);
  const result = await ingestDocument(
    memory,
    {
      docKey,
      title: String(opts['title'] ?? path.split('/').pop()),
      source: String(opts['source'] ?? path),
      owner: String(opts['owner']),
      text: readFileSync(path, 'utf8'),
      approvedBy: opts['approveBy'] === undefined ? undefined : String(opts['approveBy']),
    },
    { ledger, now: () => now },
  );
  if (json) process.stdout.write(`${JSON.stringify({
    doc_key: result.doc.docKey,
    id: result.doc.id,
    version: result.doc.version,
    chunks: result.chunks.length,
    content_hash: result.doc.contentHash,
    approved: result.doc.approved,
    anchor_seq: result.anchor?.seq ?? null,
  })}\n`);
  else {
    process.stdout.write(`ingested ${result.doc.id} — ${result.chunks.length} chunk(s), hash ${result.doc.contentHash.slice(0, 12)}…\n`);
    process.stdout.write(result.doc.approved ? 'owner approval: recorded at ingest\n' : 'owner approval: PENDING — retrieval will skip this document until its owner approves.\n');
    if (result.anchor) process.stdout.write(`ledger anchor: seq ${result.anchor.seq}\n`);
  }
  return {
    docId: result.doc.id,
    version: result.doc.version,
    chunks: result.chunks.length,
    contentHash: result.doc.contentHash,
    approved: result.doc.approved,
    anchorSeq: result.anchor?.seq ?? null,
  };
}

/** `lumen memory search <query>` — approved-only by default, with the exact cite token. */
export async function memorySearch(query: string, opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const memory = createFileMemoryStore(resolve(ctx.config.dataDir, 'memory-store.json'));
  const hits = await searchChunks(memory, {
    query,
    k: Number(opts['k'] ?? 5),
    approvedOnly: !opts['all'],
  });
  if (json) {
    process.stdout.write(`${JSON.stringify(hits.map((h) => ({
      chunk_id: h.chunk.id,
      doc_key: h.chunk.docKey,
      version: h.chunk.docVersion,
      chunk_no: h.chunk.chunkNo,
      score: h.score,
      citation: renderCite({ docKey: h.chunk.docKey, version: h.chunk.docVersion, chunkNo: h.chunk.chunkNo, contentHash: h.chunk.contentHash }),
      text_preview: h.chunk.text.slice(0, 120),
      approved: h.doc.approved,
    })))}\n`);
  } else if (hits.length === 0) {
    process.stdout.write(`no approved chunks match "${query}"${opts['all'] ? '' : ' (use --all to include unapproved)'}\n`);
  } else {
    for (const h of hits) {
      const cite = renderCite({ docKey: h.chunk.docKey, version: h.chunk.docVersion, chunkNo: h.chunk.chunkNo, contentHash: h.chunk.contentHash });
      process.stdout.write(`${h.score.toFixed(2).padStart(6)}  ${cite}  ${h.chunk.text.slice(0, 90)}\n`);
    }
  }
  return 0;
}

/** `lumen memory verify` — re-hash stored chunks, compare to anchors, quarantine drift. */
export async function memoryVerify(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const memory = createFileMemoryStore(resolve(ctx.config.dataDir, 'memory-store.json'));
  const ledger = createFileLedger(resolve(ctx.config.dataDir, 'ledger.jsonl'));
  const report = await verifyMemory(memory, { ledger, autoQuarantine: opts['noQuarantine'] !== true });
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else {
    process.stdout.write(`${report.summary}\n`);
    for (const bad of report.brokenDocs) {
      process.stdout.write(`  ${bad.docId}: ${bad.reasons.join('; ')}\n`);
    }
    if (report.quarantinedNow.length > 0) process.stdout.write(`  quarantined: ${report.quarantinedNow.join(', ')}\n`);
  }
  return report.ok ? 0 : 1;
}

// ---------------------------------------------------------------------------
// ledger verbs
// ---------------------------------------------------------------------------

/** `lumen ledger append` — the only sanctioned way to add a page by hand, no updates. */
export async function ledgerAppend(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const ledger = createFileLedgerFor(ctx, opts);
  let payload: JsonValue = {};
  if (opts['payload'] !== undefined) {
    try {
      payload = JSON.parse(String(opts['payload'])) as JsonValue;
    } catch (error) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, `--payload is not valid JSON: ${(error as Error).message}`, 400, {});
    }
  }
  const entry = await appendLedgerEntry(ledger, {
    actor: String(opts['actor'] ?? `cli:${process.pid}`),
    action: String(opts['action'] ?? 'note.append'),
    subjectType: String(opts['subjectType'] ?? 'note'),
    subjectId: String(opts['subjectId'] ?? `cli-${Date.now()}`),
    payload,
  });
  if (json) process.stdout.write(`${JSON.stringify(entry)}\n`);
  else process.stdout.write(`appended ${entry.id} (seq ${entry.seq}) — hash ${entry.entryHash.slice(0, 12)}… prev ${entry.prevHash.slice(0, 12)}…\n`);
  return 0;
}

function createFileLedgerFor(ctx: CliContext, opts: Record<string, unknown>): LedgerStore {
  const engine = String(opts['engine'] ?? 'file');
  if (engine === 'postgres') return createSqlLedger(ctx.getDb());
  if (engine === 'memory') return createInMemoryLedger();
  return createFileLedger(resolve(ctx.config.dataDir, 'ledger.jsonl'));
}

/** `lumen ledger verify` — walk the chain; exit 1 on break (policy), never a crash. */
export async function ledgerVerify(opts: Record<string, unknown>, ctx: CliContext, json: boolean): Promise<number> {
  const ledger = createFileLedgerFor(ctx, opts);
  const report = await verifyLedger(ledger);
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else process.stdout.write(`${formatLedgerVerify(report)}\n`);
  return report.ok ? 0 : 1;
}

/** `lumen ledger export [path]` — Vera's artefact (§13.5 GET /api/v1/audit/bundle twin). */
export async function ledgerExport(opts: Record<string, unknown>, ctx: CliContext, json: boolean, target?: string): Promise<number> {
  const ledger = createFileLedgerFor(ctx, opts);
  const bundle = await buildAuditBundle(ledger);
  const path = resolve(target ?? resolve(ctx.config.dataDir, 'audit-bundle.json'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, serializeAuditBundle(bundle), 'utf8');
  if (json) process.stdout.write(`${JSON.stringify({ path, entries: bundle.range.entries, chainOk: bundle.chain.ok })}\n`);
  else process.stdout.write(`audit bundle: ${path} (${bundle.range.entries} entries, chain ${bundle.chain.ok ? 'clean' : `BROKEN at seq ${bundle.chain.firstBrokenSeq}`})\n`);
  return bundle.chain.ok ? 0 : 1;
}

// ---------------------------------------------------------------------------
// registrars
// ---------------------------------------------------------------------------

/** Registrar for `lumen memory …` (Part 07; `commands/index.ts` appends it in Part 10). */
export function registerMemory(cli: Command, ctx: CliContext): void {
  const memory = cli.command('memory').description('ingest with hashes, search approved only, verify against the chain');

  memory
    .command('ingest')
    .argument('<file>', 'text/markdown document to cage')
    .requiredOption('--owner <name>', 'named human who can approve (a doc without an owner is folklore)')
    .option('--title <t>', 'document title')
    .option('--source <s>', 'origin label')
    .option('--doc-key <key>', 'stable id; version increments on re-ingest')
    .option('--approve-by <name>', 'record owner approval at ingest (must equal --owner)')
    .action(async (file: string, opts: Record<string, unknown>, cmd: Command) => {
      await memoryIngest(opts, file, ctx, Boolean(cmd.optsWithGlobals()['json']));
      ctx.setExitCode(0);
    });

  memory
    .command('search')
    .argument('<query>')
    .option('--k <n>', 'hits', '5')
    .option('--all', 'include unapproved documents (audit view)', false)
    .action(async (query: string, opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await memorySearch(query, opts, ctx, Boolean(cmd.optsWithGlobals()['json'])));
    });

  memory
    .command('verify')
    .option('--no-quarantine', 'report drift without flipping approvals off', false)
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await memoryVerify(opts, ctx, Boolean(cmd.optsWithGlobals()['json'])));
    });
}

/** Registrar for `lumen ledger …` — the Scribe's one verb set: write, walk, export. */
export function registerLedger(cli: Command, ctx: CliContext): void {
  const ledger = cli.command('ledger').description('append-only hash-chained book of record');

  ledger
    .command('append')
    .option('--actor <a>', 'who did it (role id or name)', `cli:${process.pid}`)
    .option('--action <a>', '<domain>.<verb>, e.g. note.append')
    .option('--subject-type <t>', 'row kind', 'note')
    .option('--subject-id <i>', 'row id')
    .option('--payload <json>', 'evidence body, one JSON object')
    .option('--engine <e>', 'file | postgres | memory (memory dies with the process)', 'file')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await ledgerAppend(opts, ctx, Boolean(cmd.optsWithGlobals()['json'])));
    });

  ledger
    .command('verify')
    .option('--engine <e>', 'file | postgres | memory', 'file')
    .action(async (opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await ledgerVerify(opts, ctx, Boolean(cmd.optsWithGlobals()['json'])));
    });

  ledger
    .command('export')
    .argument('[path]', 'output file', undefined)
    .option('--engine <e>', 'file | postgres | memory', 'file')
    .action(async (target: string | undefined, opts: Record<string, unknown>, cmd: Command) => {
      ctx.setExitCode(await ledgerExport(opts, ctx, Boolean(cmd.optsWithGlobals()['json']), target));
    });
}

/** Standalone smoke entry, same pattern as queue.ts. */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig({ ...loadDotEnvFile(), ...process.env });
  const ctx: CliContext = {
    config,
    log: childLogger('cli.memory'),
    getDb: () => createDb(config.databaseUrl),
    setExitCode: (code: 0 | 1 | 2) => {
      process.exitCode = code;
    },
  };
  const standalone = new Command('lumen');
  registerMemory(standalone, ctx);
  registerLedger(standalone, ctx);
  standalone
    .parseAsync(process.argv.slice(2), { from: 'user' })
    .catch((error: unknown) => {
      const e = error instanceof AppError ? error : null;
      process.stderr.write(`lumen ${e ? `${e.isPolicyBlock ? 'BLOCKED' : 'ERROR'} ${e.code}` : 'ERROR'}: ${(error as Error)?.message ?? String(error)}\n`);
      process.exitCode = e ? (e.isPolicyBlock ? 1 : 2) : 2;
    });
}
