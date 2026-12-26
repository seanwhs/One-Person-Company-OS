// app/src/commands/db.ts
// `lumen db migrate | db seed | db status` — the whole database lifecycle of the
// reference implementation, without any code-generation step in the loop.
//
// Why hand-rolled instead of `drizzle-kit push`: pushing a schema is a wish
// ("make reality look like this file"); a migration is a decision log ("apply
// this exact, reviewed change, once"). One-person companies live or die on the
// second kind — the same artifact that lets you rebuild a laptop also lets Vera
// audit you (Book 1 ch. 15). So:
//
//   * applied files are recorded in `lumen_migration` with a sha256 checksum;
//   * a file that changed after being applied is a loud failure, not a rerun;
//   * each file runs inside one transaction under an advisory lock keyed to its
//     name, so two terminals racing `db migrate` serialise instead of corrupt;
//   * statements come from splitSqlStatements(), which understands quotes and
//     comments — because `sql.split(";")` breaks the first time someone puts a
//     semicolon inside a string (try it; the error is excellent teaching).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import { AppError, ErrorCodes } from "../errors.js";
import { childLogger } from "../logging.js";
import { withTx, type Db } from "../db/index.js";
import type { CliContext } from "../cli.js";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Table that remembers what this database has already eaten. */
const BOOKKEEPING_DDL = `
CREATE TABLE IF NOT EXISTS lumen_migration (
  name       text PRIMARY KEY,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

export interface SqlFile {
  name: string;
  path: string;
  sql: string;
  /** sha256 of the file bytes, hex — the identity of a migration's content. */
  checksum: string;
}

/** Collect .sql files from a directory, sorted by name (deterministic order). */
export function listSqlFiles(dir: string): SqlFile[] {
  if (!existsSync(dir)) {
    throw new AppError(ErrorCodes.NOT_FOUND, `no such directory: ${dir}`, 404, { dir });
  }
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => {
      const path = resolve(dir, f);
      const sql = readFileSync(path, "utf8");
      return { name: f, path, sql, checksum: sha256Hex(sql) };
    });
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Split a SQL script into individual statements. Rules, in order of how they
 * fool a naive `split(";")`:
 *   - `-- ...` line comments and /* ... *\/ block comments are not code;
 *   - a semicolon inside 'a quoted string' does not end a statement;
 *   - a semicolon inside a dollar-quoted body ($$ ... $$ or $tag$ ... $tag$)
 *     does not end a statement (that is where trigger functions live).
 * Returns statements with trailing semicolons removed and blank fragments
 * dropped. Not a parser; an honest fence-sitter with the three cases that
 * matter for the SQL actually in this repository.
 */
export function splitSqlStatements(script: string): string[] {
  const statements: string[] = [];
  let current = "";
  let i = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let inString = false;
  let dollarTag: string | null = null;

  const startsWith = (tag: string): boolean => script.startsWith(tag, i);

  while (i < script.length) {
    const ch = script[i] as string;

    if (inLineComment) {
      current += ch;
      if (ch === "\n") inLineComment = false;
      i += 1;
      continue;
    }
    if (inBlockComment) {
      if (startsWith("*/")) {
        current += "*/";
        inBlockComment = false;
        i += 2;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }
    if (dollarTag !== null) {
      if (startsWith(dollarTag)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }
    if (inString) {
      current += ch;
      if (ch === "'" && script[i + 1] === "'") {
        current += "'"; // SQL escapes a quote by doubling it
        i += 2;
        continue;
      }
      if (ch === "'") inString = false;
      i += 1;
      continue;
    }

    if (startsWith("--")) {
      inLineComment = true;
      current += "--";
      i += 2;
      continue;
    }
    if (startsWith("/*")) {
      inBlockComment = true;
      current += "/*";
      i += 2;
      continue;
    }
    if (ch === "'") {
      inString = true;
      current += ch;
      i += 1;
      continue;
    }
    const dollarMatch = /^\$(\w*)\$/.exec(script.slice(i));
    if (dollarMatch) {
      dollarTag = dollarMatch[0];
      current += dollarTag;
      i += dollarTag.length;
      continue;
    }
    if (ch === ";") {
      const trimmed = current.trim();
      if (trimmed !== "") statements.push(trimmed);
      current = "";
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }

  const tail = current.trim();
  if (tail !== "") statements.push(tail);
  return statements;
}

/** Run each statement of a file in order, inside the caller's transaction. */
async function runSqlFile(db: Db, file: SqlFile): Promise<number> {
  const statements = splitSqlStatements(file.sql);
  for (const statement of statements) {
    try {
      await db.unsafe(statement);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new AppError(ErrorCodes.DB_UNAVAILABLE, `statement failed in ${file.name}: ${detail}`, 500, {
        file: file.name,
        statement: statement.slice(0, 200),
      });
    }
  }
  return statements.length;
}

interface AppliedRow {
  name: string;
  checksum: string;
  applied_at: Date;
}

async function appliedRows(db: Db): Promise<Map<string, string>> {
  const rows = (await db.query("SELECT name, checksum FROM lumen_migration ORDER BY name")) as
    | AppliedRow[]
    | { rows: AppliedRow[] };
  const list = Array.isArray(rows) ? rows : rows.rows;
  return new Map(list.map((r) => [r.name, r.checksum]));
}

async function ensureBookkeeping(db: Db): Promise<void> {
  await db.unsafe(BOOKKEEPING_DDL);
}

/**
 * Apply every not-yet-applied .sql file, each in its own advisory-locked
 * transaction. Throws if an applied file's content changed afterwards.
 */
export async function migrateFiles(db: Db, files: SqlFile[]): Promise<string[]> {
  const applied = await appliedRows(db);
  const newlyApplied: string[] = [];
  for (const file of files) {
    const seen = applied.get(file.name);
    if (seen !== undefined) {
      if (seen !== file.checksum) {
        throw new AppError(
          ErrorCodes.CONFLICT,
          `${file.name} changed after it was applied (checksum mismatch). Never edit a landed migration — add a new file.`,
          409,
          { file: file.name, expected: seen, actual: file.checksum },
        );
      }
      continue;
    }
    const count = await withTx(db, `lumen-migrate:${file.name}`, async (tx) => {
      const n = await runSqlFile(tx, file);
      await tx.query("INSERT INTO lumen_migration (name, checksum) VALUES ($1, $2)", [
        file.name,
        file.checksum,
      ]);
      return n;
    });
    newlyApplied.push(file.name);
    childLogger("db.migrate").info({ file: file.name, statements: count }, "applied");
  }
  return newlyApplied;
}

/** Migrate or re-apply one named file (used for db/seed.sql). */
export async function applySingleFile(db: Db, file: SqlFile, opts: { rerunOnChange: boolean }): Promise<"applied" | "reapplied" | "skipped"> {
  const applied = await appliedRows(db);
  const seen = applied.get(file.name);
  if (seen === file.checksum && !opts.rerunOnChange) return "skipped";
  if (seen !== undefined && seen !== file.checksum && !opts.rerunOnChange) {
    throw new AppError(ErrorCodes.CONFLICT, `${file.name} changed after it was applied`, 409, {
      file: file.name,
    });
  }
  await withTx(db, `lumen-migrate:${file.name}`, async (tx) => {
    await runSqlFile(tx, file);
    await tx.query(
      `INSERT INTO lumen_migration (name, checksum) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = now()`,
      [file.name, file.checksum],
    );
  });
  return seen === undefined ? "applied" : "reapplied";
}

export function registerDb(cli: Command, ctx: CliContext): void {
  const dbCmd = cli.command("db").description("schema migrations, seed data, and status");

  dbCmd
    .command("migrate")
    .description("apply app/drizzle/*.sql once each, in filename order")
    .option("--dir <path>", "migration directory", resolve(APP_ROOT, "drizzle"))
    .action(async (_opts: unknown, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      const dir = String(global["dir"]);
      const files = listSqlFiles(dir);
      const db = ctx.getDb();
      await ensureBookkeeping(db);
      const applied = await migrateFiles(db, files);
      if (global["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, newlyApplied: applied, total: files.length })}\n`);
      } else if (applied.length === 0) {
        process.stdout.write(`up to date (${files.length} migration file(s), nothing new)\n`);
      } else {
        for (const name of applied) process.stdout.write(`applied ${name}\n`);
        process.stdout.write(`${applied.length} new migration(s), ${files.length} total\n`);
      }
      ctx.setExitCode(0);
    });

  dbCmd
    .command("seed")
    .description("apply db/seed.sql (deterministic, idempotent sample data)")
    .option("--file <path>", "seed file", resolve(APP_ROOT, "db", "seed.sql"))
    .action(async (_opts: unknown, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      const path = String(global["file"]);
      if (!existsSync(path)) {
        throw new AppError(ErrorCodes.NOT_FOUND, `seed file not found: ${path}`, 404, { path });
      }
      const sql = readFileSync(path, "utf8");
      const file: SqlFile = { name: "db/seed.sql", path, sql, checksum: sha256Hex(sql) };
      const db = ctx.getDb();
      await ensureBookkeeping(db);
      // Seeds are ON CONFLICT DO NOTHING by construction, so re-running a
      // changed seed is safe and is what keeps fixtures fresh across chapters.
      const result = await applySingleFile(db, file, { rerunOnChange: true });
      if (global["json"]) {
        process.stdout.write(`${JSON.stringify({ ok: true, seed: result })}\n`);
      } else {
        process.stdout.write(`seed ${result} (db/seed.sql)\n`);
      }
      ctx.setExitCode(0);
    });

  dbCmd
    .command("status")
    .description("what has been applied, and how many rows the canonical tables hold")
    .action(async (_opts: unknown, cmd: Command) => {
      const global = cmd.optsWithGlobals();
      const db = ctx.getDb();
      await ensureBookkeeping(db);
      const applied = await appliedRows(db);
      const watched = [
        "role",
        "tool_registry",
        "tool_grant",
        "sentence",
        "sentence_revision",
        "work_item",
        "queue_ticket",
        "ledger_entry",
        "cost_entry",
        "gate",
      ];
      const counts: Record<string, number> = {};
      for (const table of watched) {
        const rows = (await db.query(`SELECT count(*)::int AS n FROM ${table}`)) as
          | { n: number }[]
          | { rows: { n: number }[] };
        const list = Array.isArray(rows) ? rows : rows.rows;
        counts[table] = (list[0]?.n ?? 0) as number;
      }
      const status = {
        migrations: [...applied.entries()].map(([name, checksum]) => ({
          name,
          checksum: checksum.slice(0, 12),
        })),
        counts,
      };
      if (global["json"]) {
        process.stdout.write(`${JSON.stringify(status)}\n`);
      } else {
        process.stdout.write(`applied (${status.migrations.length}):\n`);
        for (const m of status.migrations) process.stdout.write(`  ${m.name}  sha:${m.checksum}…\n`);
        process.stdout.write("rows:\n");
        for (const [table, n] of Object.entries(counts)) {
          process.stdout.write(`  ${table.padEnd(18)} ${String(n).padStart(4)}\n`);
        }
      }
      ctx.setExitCode(0);
    });
}
