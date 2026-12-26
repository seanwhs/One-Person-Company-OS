// app/src/server.ts
// Entry point of the Lumen HTTP API (Fastify). In Part 01 it is deliberately
// tiny: build the app, answer two honest questions — "are you alive?" and
// "which version?" — and render every failure in the §4.1 shape. Part 10 added
// the third piece: `routes/console.ts`, the read-only mounting of spec §13.5's
// GET verbs over the `LumenServices` port, mounted on this same app.
//
// Health design, stated plainly: `db: "up"` means a `SELECT 1` completed within
// 2 seconds; if it does not, the endpoint returns 503 with `db: "down"`. A
// health check that always says ok is a decoration, not an instrument.
//
// Bind address: the server listens on 127.0.0.1 unless LUMEN_HOST says
// otherwise (the Dockerfile sets 0.0.0.0 inside the container, where only the
// container's network sees it). Do not expose 3001 publicly before Part 09's
// security work.

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { config as bootConfig, type Config } from "./config.js";
import { AppError, ErrorCodes, renderErrorBody, toAppError } from "./errors.js";
import { childLogger } from "./logging.js";
import { createDb, ping, type Db } from "./db/index.js";
import { registerConsoleRoutes } from "./routes/console.js";
import { createInMemoryServices, type LumenServices } from "./routes/services.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { name: string; version: string };

/** The one version string: from package.json, visible to CLI, API, tests, /health. */
export const APP_VERSION: string = pkg.version;

const log = childLogger("server");

export interface BuildAppOptions {
  config: Config;
  /** Pass a Db for real services; pass nothing (or null) in unit tests. */
  db?: Db | null;
  /**
   * Part 10: the service port the read-only console answers from (`routes/console.ts`).
   * Absent means `/api/v1` stays exactly the two instrument endpoints plus the honest 404.
   */
  services?: LumenServices | null;
  /**
   * Set when the caller mounts the §13.5 write verbs beside the console reads (the console
   * client's `mockServer()`); production leaves it off and the read-only 405 guard stays on.
   */
  consoleWrites?: boolean;
}

/** Construct the Fastify instance without listening. Tests call `app.inject(...)`. */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { config, db = null, services = null, consoleWrites = false } = options;
  // Our logger module owns all output; Fastify's built-in banner stays off so
  // there is exactly one logging path (redaction included).
  const app = Fastify({ logger: false, bodyLimit: 1_048_576 });

  app.setErrorHandler((err, req, reply) => {
    const e = toAppError(err);
    const status = e.status >= 400 && e.status <= 599 ? e.status : 500;
    const sink = childLogger(`http.${req.method} ${req.url}`);
    if (e.isPolicyBlock) sink.warn({ code: e.code, url: req.url }, e.message);
    else sink.error({ code: e.code, url: req.url, cause: e.details }, e.message);
    void reply.status(status).send(renderErrorBody(e));
  });

  app.setNotFoundHandler((req, reply) => {
    void reply
      .status(404)
      .send({
        error: {
          code: ErrorCodes.NOT_FOUND,
          message: `no route ${req.method} ${req.url}`,
          details: { method: req.method, url: req.url },
        },
      });
  });

  app.get("/api/v1/health", async (_req, reply) => {
    const dbStatus = db ? ((await ping(db, 2000)) ? "up" : "down") : ("absent" as const);
    const healthy = dbStatus !== "down";
    // §13.5's health envelope is { status, version, db, queueDepth }. queueDepth comes from the
    // service port, so it is `null` on an app built without one — a missing number, printed as
    // missing, rather than a zero that would read as "the queue is empty".
    const queueDepth = services ? (await services.queueMetrics()).depth : null;
    return reply
      .status(healthy ? 200 : 503)
      .send({
        status: healthy ? "ok" : "degraded",
        version: APP_VERSION,
        db: dbStatus,
        queueDepth,
      });
  });

  app.get("/api/v1/version", async () => ({
    name: pkg.name,
    version: APP_VERSION,
    node: process.version,
    api_prefix: "/api/v1",
    // Which implementation answers the reads. `null` = this app has only the two instrument endpoints.
    services: services ? services.engine : null,
  }));

  // The read surface (§13.5's GET verbs) is mounted over whatever implementation the caller
  // supplies. `routes/services.ts` holds the port; this file decides nothing about storage.
  if (services) registerConsoleRoutes(app, { services, writesMounted: consoleWrites });
  app.addHook("onClose", async () => {
    if (db) await db.close();
  });

  return app;
}

/** Build, listen, and wire shutdown. Used only when this file is the entry point. */
/**
 * `node dist/server.js [--port 3199] [--host 0.0.0.0]` is the documented direct start in
 * docs/RUNBOOK.md and tutorials/part-10, so the two flags are honoured here as well as via
 * LUMEN_PORT / LUMEN_HOST. Precedence: argv over environment, because an operator typing a flag
 * at the console means it.
 */
function serverOverrides(): { port?: number; host?: string } {
  const argv = process.argv.slice(2);
  const out: { port?: number; host?: string } = {};
  const take = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    if (i >= 0 && argv[i + 1] !== undefined) return argv[i + 1];
    const inline = argv.find((a) => a.startsWith(`${flag}=`));
    return inline ? inline.slice(flag.length + 1) : undefined;
  };
  const port = take('--port');
  if (port !== undefined) {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, `--port must be an integer between 1 and 65535, got ${port}`, 400, {});
    }
    out.port = n;
  }
  const host = take('--host');
  if (host !== undefined) out.host = host;
  return out;
}

export async function startServer(): Promise<FastifyInstance> {
  const overrides = serverOverrides();
  const config = overrides.port === undefined ? bootConfig : { ...bootConfig, port: overrides.port };
  const db = createDb(config.databaseUrl);
  // The only implementation of the port written so far is the seeded in-memory one
  // (`createInMemoryServices`), which is what makes `curl http://127.0.0.1:3001/api/v1/sentences`
  // work with no database running. A Postgres implementation would be passed here instead; every
  // route below would be unchanged, which is the point of the port.
  const services = createInMemoryServices();
  const app = buildApp({ config, db, services });
  const host = overrides.host ?? process.env.LUMEN_HOST ?? "127.0.0.1";
  await app.listen({ port: config.port, host });
  log.info({ port: config.port, host, version: APP_VERSION }, "lumen api listening");

  const stop = (signal: string) => {
    log.info({ signal }, "shutting down");
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  return app;
}

// Run when invoked directly (`tsx src/server.ts`, `node dist/server.js`), stay
// importable when tests import buildApp().
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((err) => {
    const e = toAppError(err);
    log.error({ code: e.code, cause: e.details }, e.message);
    process.exit(2);
  });
}
