// app/src/db/index.ts
// The only file in Lumen that knows a database driver exists.
//
// `postgres` (postgres.js) is the driver: one connection pool, no build step,
// and — crucially for us — a raw `unsafe(sql, params)` entry point, because the
// queue, the ledger and the migrations run hand-written SQL that an ORM query
// builder would only obscure. Drizzle provides typed table definitions and a
// small query layer on top of that same client (see db/schema.ts and Part 02).
//
// Two design rules:
//   1. `createDb` never connects. Connections are lazy; constructing a Db with
//      a bad URL must not kill a CLI process that may not even query. Failing
//      lazily also means the health check, not the constructor, owns the
//      question "is the database up?".
//   2. `withTx(db, fp, fn)` takes a fingerprint string and holds a PostgreSQL
//      advisory lock on it for the transaction's life. Two workers calling
//      withTx with the same fingerprint serialise; different fingerprints run
//      in parallel. That single honest pattern — "one promise, one ticket at a
//      time in the kitchen" — is what Parts 06 and 07 reuse.
//
// Contract (ECOSYSTEM-SPEC §13.4): exports `Db`, `createDb(url)`, `withTx(db, fp, fn)`.

import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { childLogger } from "../logging.js";

/** The driver's connection-pool type, derived rather than imported: one truth, no version drift. */
type RawSql = ReturnType<typeof postgres>;
type Param = Parameters<RawSql["unsafe"]>[1];

/** Everything the rest of Lumen may ask of the database. One shape, tested or live. */
export interface Db {
  /** The raw driver client (postgres.js). Escape hatch for Parts 06/07. */
  readonly sql: RawSql;
  /** The Drizzle surface over the same client (schema-free by design; see wrap()). */
  readonly client: PostgresJsDatabase;
  /** Run one raw statement with positional $1, $2, … parameters. */
  unsafe(sql: string, params?: readonly unknown[]): Promise<unknown>;
  /** Same as unsafe; the name queue/* modules expect from a two-argument query port. */
  query(sql: string, params?: readonly unknown[]): Promise<unknown>;
  /** Run fn inside a transaction; commit on resolve, roll back on throw. */
  tx<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /** Close the pool. CLI processes must call it or Node will not exit. */
  close(): Promise<void>;
}

/** Pool sizing: 10 is honest for one person and their agents (spec §13: no Kafka-class infra). */
const POOL_MAX = 10;
const CONNECT_TIMEOUT_SECONDS = 10;

/** One cast, in one place: Lumen passes plain unknowns; postgres.js wants its own union. */
function bind(params?: readonly unknown[]): NonNullable<Param> | undefined {
  return params === undefined ? undefined : (params as unknown as NonNullable<Param>);
}

/**
 * Wrap a driver client in the Db interface. `parent` supplies the options object:
 * drizzle's postgres-js adapter reads `client.options.parsers` at construction,
 * and a transaction handle from `sql.begin` is a function WITHOUT that property.
 * We borrow the pool's options (the parser entries drizzle writes there are the
 * same transparent ones every wrapper installs, so sharing is a no-op) instead of
 * pretending the transaction owns its own type registry.
 */
function wrap(sql: RawSql, depth = 0, parent?: RawSql): Db {
  if (depth > 0 && parent) {
    const asObj = sql as unknown as { options?: RawSql["options"] };
    if (!asObj.options) asObj.options = parent.options;
  }
  const db: Db = {
    sql,
    // Deliberately no schema registry here: schema.ts belongs to the next layer
    // (Part 02), and every module in Lumen passes table objects directly to the
    // query builder or uses raw SQL. The connection seam stays schema-free.
    client: drizzle(sql),
    unsafe: (text, params) => sql.unsafe(text, bind(params)),
    query: (text, params) => sql.unsafe(text, bind(params)),
    tx: async <T>(fn: (tx: Db) => Promise<T>): Promise<T> => {
      // postgres.js reserves one connection for `sql.begin`; nesting is tracked so
      // the advisory-lock helper below never double-begins.
      if (depth > 0) throw new Error("withTx nesting is not supported; compose inside one tx instead");
      // One `as unknown as`, for one reason: begin()'s return type applies an
      // "unwrap arrays" heuristic meant for tagged-template calls, which a generic
      // callback defeats. The value crosses unchanged; this seam owns the cast.
      const begun = sql.begin((txSql) => fn(wrap(txSql as unknown as RawSql, depth + 1, sql)));
      return begun as unknown as Promise<T>;
    },
    close: async () => {
      // Only the pool owns connections. A transaction handle must not "close" the
      // pool under the process; ending it is the driver's job at commit/rollback.
      if (depth === 0) await sql.end({ timeout: 5 });
    },
  };
  return db;
}

/**
 * Create (do not yet open) a database handle for a URL such as
 * `postgres://lumen:lumen@localhost:5433/lumen`. Call `close()` when done.
 */
export function createDb(url: string): Db {
  const dbLog = childLogger("db");
  const sql = postgres(url, {
    max: POOL_MAX,
    connect_timeout: CONNECT_TIMEOUT_SECONDS,
    idle_timeout: 30,
    prepare: false, // hand-written dynamic SQL (migrations, seed) must not need a prepared statement per shape
    // Postgres speaks in NOTICEs ("relation already exists, skipping"). The
    // driver's default is console.log, which bypasses every log rule we have;
    // route them through the logger so notices are structured and level-filtered.
    onnotice: (notice) => dbLog.debug({ pgcode: (notice as { code?: string }).code }, (notice as { message?: string }).message ?? "postgres notice"),
  });
  return wrap(sql);
}

/**
 * Run `fn` inside one transaction that first takes an advisory lock keyed by the
 * fingerprint `fp`. Same fp ⇒ serialised; different fp ⇒ parallel. The lock is
 * held by the transaction and released automatically at commit/rollback —
 * there is no unlock path that a crash can forget, which is the whole point.
 */
export async function withTx<T>(db: Db, fp: string, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.tx(async (tx) => {
    await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [fp]);
    return fn(tx);
  });
}

/**
 * Is the database answering? True only if `SELECT 1` completes before
 * `timeoutMs`. Used by /api/v1/health; deliberately swallows the driver error
 * because "db: down" is the answer, and the driver's text goes to the log.
 */
export async function ping(db: Db, timeoutMs = 2000): Promise<boolean> {
  const attempt = db
    .unsafe("SELECT 1 AS ok")
    .then(() => true)
    .catch(() => false);
  const timer = new Promise<boolean>((res) => setTimeout(() => res(false), timeoutMs));
  return Promise.race([attempt, timer]);
}
