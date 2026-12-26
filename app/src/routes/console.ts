// app/src/routes/console.ts
// Part 10 — the read-only half of ECOSYSTEM-SPEC §13.5, mounted on Fastify over the `LumenServices`
// port in `routes/services.ts`. The console (and, in the portal's case, a reader with the URL open)
// asks questions; nothing on this surface can change an answer.
//
// Four rules this file owns, and why each one is here rather than in the services layer:
//   1. READ-ONLY TRANSPORT. The port has write methods (`createSentence`, `approveSentence`,
//      `enqueue`, …) because the CLI and the orchestrator need them. They are deliberately *not*
//      mounted: a body-bearing request under `/api/v1` gets 405 plus the §4.1 error triple, so an
//      unauthenticated browser tab cannot mistake this console for the control plane.
//   2. ONE ENVELOPE. Every list answers `{ items, next_cursor, limit, actor }`. `next_cursor` is a
//      row id, per §13.5 ("all list endpoints support ?limit=, ?cursor="). `listSlice()` inside the
//      port returns rows only, so this layer asks for `limit + 1` rows and can state honestly whether
//      another page exists instead of guessing from a full page.
//   3. ONE ACTOR PER REQUEST. `?actor=` names the single human or seat making the read, and it matches
//      `ACTOR_PATTERN`. Not a session, not a role bag: `ledger_entry.actor` (§5) holds one name, so a
//      read that cannot name one caller cannot be attributed in the evidence it later cites.
//   4. EVIDENCE IS NEVER CACHED. Anything under `/api/v1/audit/*`, `/api/v1/ledger/*` and
//      `/api/v1/queue/metrics` answers `no-store`; record reads answer `private, max-age=10`. A proxy
//      that serves yesterday's chain walk as today's is a broken audit, not a fast one.
//
// CORS stays closed: the Lumen Learning Portal never calls this API (it fetches static markdown from
// `website/public/content/`), so the default allow-list is empty. Set `LUMEN_CONSOLE_ORIGINS` to a
// comma-separated list of exact origins to open specific ones. An origin list is not authentication —
// it only tells a browser which pages may read a response it already received.

import type { FastifyInstance, FastifyReply } from "fastify";
import { AppError, ErrorCodes } from "../errors.js";
import type { LedgerStore } from "../ledger/append.js";
import { buildAuditBundle } from "../ledger/export.js";
import {
  assembleAuditBundle,
  REQUIRED_EVIDENCE,
  securitySectionFromCounters,
  serializeBundle,
} from "../security/auditExport.js";
import type { InjectionRuleId, Severity } from "../security/rules.js";
import type { TriageDecision } from "../security/quarantine.js";
import { CANONICAL_GATE_KEYS, type LumenServices, type ListQuery } from "./services.js";

export const API_PREFIX = "/api/v1";
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_LIMIT = 200;
export const ACTOR_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:._ -]{0,63}$/;
export const CACHE_NO_STORE = "no-store, max-age=0, must-revalidate";
export const CACHE_RECORD_READ = "private, max-age=10, must-revalidate";

/** Every row the console answers, in the one envelope §13.5 implies. */
export interface ReadEnvelope<T> {
  items: T[];
  next_cursor: string | null;
  limit: number;
  actor: string;
}

/** Read-only ledger adapter: `appendEntry` refuses, so `buildAuditBundle` cannot write through it. */
export function readOnlyLedgerStore(services: LumenServices): LedgerStore {
  return {
    listEntries: () => services.ledgerEntries(),
    appendEntry: async () => {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, "the console ledger store is read-only", 405, {
        surface: "routes/console.ts",
      });
    },
  };
}

function queryString(query: Record<string, unknown>, field: string): string | undefined {
  const raw = query[field];
  if (raw === undefined || raw === null) return undefined;
  if (Array.isArray(raw)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `?${field}= may appear only once`, 400, {
      received: raw.length,
    });
  }
  return String(raw);
}

/** §13.5 paging, plus the filters each family's port method actually honours. */
export function buildListQuery(query: Record<string, unknown>): ListQuery {
  const out: ListQuery = { limit: DEFAULT_LIST_LIMIT };
  const limit = queryString(query, "limit");
  if (limit !== undefined) {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIST_LIMIT) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, `limit must be an integer between 1 and ${MAX_LIST_LIMIT}`, 400, { received: limit });
    }
    out.limit = n;
  }
  const cursor = queryString(query, "cursor");
  if (cursor !== undefined) out.cursor = cursor;
  for (const field of ["status", "owner", "subjectId", "q", "from", "to"] as const) {
    const value = queryString(query, field);
    if (value !== undefined) out[field] = value;
  }
  const k = queryString(query, "k");
  if (k !== undefined) out.k = Number(k);
  const windowDays = queryString(query, "windowDays");
  if (windowDays !== undefined) out.windowDays = Number(windowDays);
  const approvedOnly = queryString(query, "approvedOnly");
  if (approvedOnly !== undefined) out.approvedOnly = approvedOnly === "true" || approvedOnly === "1";
  return out;
}

/** The single-actor convention: one name, validated before any service method runs. */
export function readActor(query: Record<string, unknown>): string {
  const raw = queryString(query, "actor") ?? "console:anonymous";
  if (!ACTOR_PATTERN.test(raw)) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, "actor must be one name matching ^[A-Za-z0-9][A-Za-z0-9:._ -]{0,63}$ — one actor per read, never a list", 400, {
      received: raw,
    });
  }
  return raw;
}

/** Ask for one row more than the page, so `next_cursor` is a fact rather than a guess. */
export async function paged<T>(
  rows: (query: ListQuery) => Promise<T[]>,
  key: (row: T) => string,
  base: ListQuery,
  actor: string,
): Promise<ReadEnvelope<T>> {
  const limit = base.limit ?? DEFAULT_LIST_LIMIT;
  const fetched = await rows({ ...base, limit: Math.min(MAX_LIST_LIMIT, limit + 1) });
  const items = fetched.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    next_cursor: fetched.length > limit && last !== undefined ? key(last) : null,
    limit,
    actor,
  };
}

/** Exact-match CORS: `null` means "say nothing", which is what a closed surface does. */
export function corsAllowedOrigin(origin: string, allowed: readonly string[]): string | null {
  return allowed.includes(origin) ? origin : null;
}

/** Origins come from the environment, not `Config`: adding a key to §13.4's `CONFIG_KEYS` is a
 *  spec-visible change that belongs in a decision record, so this plugin reads it locally. */
export function consoleOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.LUMEN_CONSOLE_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

/** One list response, with the two headers that make it re-readable: cache and actor. */
function sendList<T>(reply: FastifyReply, url: string, body: ReadEnvelope<T>): ReadEnvelope<T> {
  reply.header("cache-control", cacheDirective(url));
  reply.header("x-lumen-actor", body.actor);
  return body;
}

/** Which cache header this URL must carry. */
export function cacheDirective(url: string): string {
  const path = url.split("?")[0] ?? url;
  const evidence = path.startsWith(`${API_PREFIX}/audit/`) || path.startsWith(`${API_PREFIX}/ledger`) || path === `${API_PREFIX}/queue/metrics`;
  return evidence ? CACHE_NO_STORE : CACHE_RECORD_READ;
}

export interface ConsoleOptions {
  services: LumenServices;
  /** Overridable for tests; `startServer()` uses the real environment. */
  origins?: readonly string[];
  /**
   * When true, the read-only 405 guard stays off for non-GET verbs because the caller has
   * mounted the §13.5 write verbs itself (the console client's `mockServer()` does exactly
   * this). Production keeps the default false: an unauthenticated body request stays refused.
   */
  writesMounted?: boolean;
}

/** Mount the read surface. Called from `server.ts` when a services implementation exists. */
export function registerConsoleRoutes(app: FastifyInstance, options: ConsoleOptions): void {
  const { services } = options;
  const origins = options.origins ?? consoleOrigins();

  app.addHook("onRequest", (req, reply, done) => {
    const origin = req.headers.origin;
    const allowed = typeof origin === "string" ? corsAllowedOrigin(origin, origins) : null;
    if (allowed) {
      reply.header("access-control-allow-origin", allowed);
      reply.header("vary", "Origin");
      reply.header("access-control-allow-methods", "GET, HEAD, OPTIONS");
      reply.header("access-control-max-age", "600");
    }
    if (req.method === "OPTIONS") {
      void reply.status(allowed ? 204 : 405).send();
      return;
    }
    if (!options.writesMounted && req.method !== "GET" && req.method !== "HEAD") {
      void reply.status(405).send({
        error: {
          code: ErrorCodes.VALIDATION_FAILED,
          message: "this surface is read-only: /api/v1 mounts the §13.5 reads, and the matching write verb is not mounted yet",
          details: { method: req.method, url: req.url, surface: "routes/console.ts" },
        },
      });
      return;
    }
    done();
  });

  app.get(`${API_PREFIX}/sentences`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.listSentences({ ...q, status: q.status, owner: q.owner, q: q.q }), (s) => s.id, query, actor));
  });

  app.get<{ Params: { id: string } }>(`${API_PREFIX}/sentences/:id`, async (req, reply) => {
    const actor = readActor(req.query as Record<string, unknown>);
    const row = await services.getSentence(req.params.id);
    if (!row) {
      throw new AppError(ErrorCodes.NOT_FOUND, `no sentence ${req.params.id}`, 404, { id: req.params.id, actor });
    }
    reply.header("cache-control", cacheDirective(req.url));
    return { ...row, actor };
  });

  app.get(`${API_PREFIX}/work-items`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.listWorkItems(q), (w) => w.id, query, actor));
  });

  app.get<{ Params: { id: string } }>(`${API_PREFIX}/runs/:id`, async (req) => {
    const run = await services.getRun(req.params.id);
    if (!run) throw new AppError(ErrorCodes.NOT_FOUND, `no run ${req.params.id}`, 404, { id: req.params.id });
    return run;
  });

  app.get<{ Params: { gateKey: string } }>(`${API_PREFIX}/gates/:gateKey/history`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    // `gateKeys()` answers from `gates/*.yaml` on disk (`ship`, `payout`, `memory-write`), while the
    // seeded `gate_run` rows carry the six canonical keys from §13.3. A history route that validated
    // against one list alone 404s on every row the store actually has, so it accepts the union and an
    // empty page is then a true statement rather than a routing accident.
    const known = [...new Set([...(await services.gateKeys()), ...CANONICAL_GATE_KEYS])].sort();
    if (!known.includes(req.params.gateKey)) {
      throw new AppError(ErrorCodes.GATE_NOT_FOUND, `no gate key ${req.params.gateKey}`, 404, { known, actor });
    }
    return sendList(reply, req.url, await paged((q) => services.gateRuns(req.params.gateKey, q), (g) => g.id, query, actor));
  });

  app.get(`${API_PREFIX}/ledger`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.listLedger(q), (e) => e.id, query, actor));
  });

  app.get(`${API_PREFIX}/ledger/verify`, async (req, reply) => {
    const actor = readActor(req.query as Record<string, unknown>);
    reply.header("cache-control", CACHE_NO_STORE);
    return { ...(await services.verifyLedger()), actor };
  });

  app.get(`${API_PREFIX}/memory/documents`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.memoryDocs(q), (d) => d.id, query, actor));
  });

  app.get(`${API_PREFIX}/memory/search`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    const hits = await services.searchMemory({ q: query.q ?? "", k: query.k ?? 5, approvedOnly: query.approvedOnly !== false });
    reply.header("cache-control", cacheDirective(req.url));
    return { items: hits, next_cursor: null, limit: hits.length, actor };
  });

  app.get<{ Params: { suiteKey: string } }>(`${API_PREFIX}/evals/:suiteKey/results`, async (req, reply) => {
    const actor = readActor(req.query as Record<string, unknown>);
    const run = await services.evalResults(req.params.suiteKey);
    if (!run) throw new AppError(ErrorCodes.NOT_FOUND, `no eval run for suite ${req.params.suiteKey}`, 404, { suite_key: req.params.suiteKey, actor });
    reply.header("cache-control", cacheDirective(req.url));
    return { ...run, actor };
  });

  app.get(`${API_PREFIX}/cost/daily`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.costDaily(q), (d) => d.day, query, actor));
  });

  app.get(`${API_PREFIX}/cost/outcomes`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    const windowDays = Number.isFinite(query.windowDays) ? (query.windowDays as number) : 7;
    reply.header("cache-control", cacheDirective(req.url));
    return { ...(await services.costOutcomes(windowDays)), actor };
  });

  app.get(`${API_PREFIX}/queue/metrics`, async (req, reply) => {
    const actor = readActor(req.query as Record<string, unknown>);
    reply.header("cache-control", CACHE_NO_STORE);
    return { ...(await services.queueMetrics()), actor };
  });

  app.get(`${API_PREFIX}/approvals`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.listApprovals(q), (a) => a.id, query, actor));
  });

  // Two families §13.5 omits but the console needs on first boot: the rope board and the incident list.
  app.get(`${API_PREFIX}/ropes`, async (req, reply) => {
    const actor = readActor(req.query as Record<string, unknown>);
    const items = await services.ropeSnapshot();
    reply.header("cache-control", cacheDirective(req.url));
    return { items, next_cursor: null, limit: items.length, actor };
  });

  app.get(`${API_PREFIX}/incidents`, async (req, reply) => {
    const query = buildListQuery(req.query as Record<string, unknown>);
    const actor = readActor(req.query as Record<string, unknown>);
    return sendList(reply, req.url, await paged((q) => services.incidents(q), (i) => i.id, query, actor));
  });

  app.get<{ Querystring: { from?: string; to?: string } }>(`${API_PREFIX}/audit/bundle`, async (req, reply) => {
    const actor = readActor(req.query as Record<string, unknown>);
    const store = readOnlyLedgerStore(services);
    const obs = services.auditObservability();
    const totals = obs.totals();
    const hits = obs.ruleHits();
    const ruleCounts: Partial<Record<InjectionRuleId, number>> = {};
    const ruleSeverity: Partial<Record<InjectionRuleId, Severity>> = {};
    for (const hit of hits) {
      ruleCounts[hit.rule] = hit.count;
      if (hit.max_severity) ruleSeverity[hit.rule] = hit.max_severity;
    }
    const quarantined = await obs.quarantined(50);
    // `ledger.bundle.seal` is attested because this route always lets assembleAuditBundle() seal the
    // core (options.seal is not set to false), and the reader can check that claim in the same body:
    // attestation.bundle_sha256 is 64 hex characters over the rest of the document. The security rows
    // are attested only when this process actually has the counters to back them.
    const core = await buildAuditBundle(store, {
      fromSeq: req.query.from ? Number(req.query.from) : undefined,
      toSeq: req.query.to ? Number(req.query.to) : undefined,
    });
    const attested = ["ledger.bundle.seal"];
    if (totals.inputs_scanned > 0) attested.push("security.scan.counters");
    if (quarantined.length > 0) attested.push("security.quarantine.evidence");
    if (obs.redButton().approvals_requested > 0) attested.push("security.red_button.approvals");
    if (obs.secrets().patterns_checked.length > 0) attested.push("security.secrets.check");
    if (obs.egress().hosts_allowed.length > 0) attested.push("security.egress.policy");
    const bundle = assembleAuditBundle(core, {
      presentEvidence: attested,
      signedBy: actor,
      security: securitySectionFromCounters({
        decisions: totals.decisions as Record<TriageDecision, number>,
        ruleCounts,
        ruleMaxSeverity: ruleSeverity,
        quarantined,
        redButton: obs.redButton(),
        egress: obs.egress(),
        secrets: obs.secrets(),
      }),
    });
    reply.header("cache-control", CACHE_NO_STORE);
    reply.header("content-disposition", `attachment; filename="lumen-audit-bundle-${core.range.entries}-entries.json"`);
    return reply.type("application/json; charset=utf-8").send(serializeBundle(bundle));
  });

  app.get(`${API_PREFIX}/audit/bundle/summary`, async (req) => {
    const actor = readActor(req.query as Record<string, unknown>);
    const core = await buildAuditBundle(readOnlyLedgerStore(services));
    return { bundle: core.bundle, entries: core.range.entries, chain_ok: core.chain.ok, fingerprint: core.entriesSha256, required_evidence: REQUIRED_EVIDENCE.length, actor };
  });
}
