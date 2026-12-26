// app/src/console/client.ts — the typed console client over the §13.5 HTTP surface (spec §6 names this file).
//
// One dependency-free module: `createLumenClient({ baseUrl, fetchImpl? })` with one method per
// endpoint, the §4.1 error triple decoded into AppError-shaped rejections, and `mockServer()` so the
// portal and the tests can drive it with no process at all. `index.ts` re-exports everything here.
//
// `createLumenClient({ baseUrl, fetch })` gives the conductor console (Part 10, and the portal's
// live-data cards one day) one typed method per canonical endpoint. It speaks plain HTTP through
// an injected `fetch`, so the same client runs in a browser, in Node 22, and in tests against
// `mockServer()` without ever binding a port. Nothing else in the tree hand-rolls a URL: if
// ECOSYSTEM-SPEC §13.5 changes, this file changes, one row per row.
//
// The error contract (§4.1) is the load-bearing part: every non-2xx answer carries
// `{ error: { code, message, details } }` with a SCREAMING_SNAKE code. The client parses that
// triple faithfully and rethrows it as `AppError` with the server's status, so callers branch
// on `err.code === "NOT_FOUND"` or `err.isPolicyBlock` instead of string-matching prose. A
// non-2xx answer that arrives WITHOUT the triple — a proxy, a crash page — is still surfaced as
// an AppError, never swallowed.
//
// `mockServer()` is the same promise in the other direction: a real Fastify app (the §13.5 read
// surface mounted through `routes/console.ts`, the write verbs over the same `LumenServices`
// port, the instrument endpoints, and the honest 404) driven via `app.inject` — no TCP listener.
// Tests and the offline demo exercise the production router, not a hand-doodle of it.

import type { FastifyInstance, InjectOptions } from "fastify";
import { AppError, toAppError } from "../errors.js";
import { buildApp } from "../server.js";
import { loadConfig } from "../config.js";
import { createInMemoryServices, type LumenServices } from "../routes/services.js";
import type { WorkItemStatus, ApprovalJson, ClassifyResultJson, CostDayJson, CostOutcomeJson, EvalRunJson, GateRunJson, LedgerEntryJson, ListQuery, MemoryDocJson, MemoryHitJson, QueueMetricsJson, RopeJson, RunEventJson, RunJson, SentenceJson, TicketJson, WorkItemJson, IncidentJson } from "../routes/services.js";
import type { OwnedSentenceContractInput } from "../sentence/contract.js";

export const API_PREFIX = "/api/v1";

/** The minimal `fetch` surface the client needs; the global fetch satisfies it structurally. */
export interface FetchResponseLike {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface FetchInitLike {
  method?: string;
  body?: string;
  headers?: Record<string, string>;
}

export type FetchLike = (url: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

export interface LumenClientOptions {
  baseUrl: string;
  fetch: FetchLike;
  /** Optional bearer for deployments that turn auth on; sent verbatim as `authorization`. */
  token?: string;
}

/** The §13.5 list envelope every console read answers with. */
export interface ListEnvelope<T> {
  items: T[];
  next_cursor: string | null;
  limit?: number;
  actor?: string;
}

export interface HealthJson {
  status: string;
  version: string;
  db: string;
  queueDepth: number | null;
}

export interface LedgerVerifyJson {
  seq: number;
  head_hash: string;
  valid: boolean;
  first_divergence: { seq: number; expected: string; actual: string } | null;
  entries: number;
}

/** Query-string builder: skips undefined, so callers pass the same shape as `ListQuery`. */
function qs(params: Record<string, unknown>): string {
  const usp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    usp.set(key, String(value));
  }
  const q = usp.toString();
  return q.length > 0 ? `?${q}` : "";
}

type Method = "GET" | "POST" | "PATCH";

/** One method per §13.5 endpoint. Names track the port (`routes/services.ts`), not the tables. */
export interface LumenClient {
  health(): Promise<HealthJson>;
  version(): Promise<{ name: string; version: string; node: string; api_prefix: string; services: string | null }>;
  createSentence(input: OwnedSentenceContractInput): Promise<SentenceJson>;
  listSentences(query?: ListQuery): Promise<ListEnvelope<SentenceJson>>;
  getSentence(id: string): Promise<SentenceJson>;
  approveSentence(id: string, body: { approvedBy: string; expiresInDays: number }): Promise<SentenceJson>;
  expireSentence(id: string): Promise<SentenceJson>;
  classify(body: { text: string; source: string }): Promise<ClassifyResultJson>;
  createWorkItem(input: { title: string; sentenceId: string; roleId: string; sizeLumens: number }): Promise<WorkItemJson>;
  listWorkItems(query?: ListQuery): Promise<ListEnvelope<WorkItemJson>>;
  claimWorkItem(id: string, body: { roleId: string }): Promise<WorkItemJson>;
  patchWorkItem(id: string, body: { status: WorkItemStatus; reason?: string }): Promise<WorkItemJson>;
  createRun(body: { workItemId: string; roleId: string }): Promise<{ run: RunJson; blocked_tool: string | null }>;
  getRun(id: string): Promise<{ run: RunJson; events: RunEventJson[] }>;
  appendRunEvent(runId: string, body: { kind: RunEventJson["kind"]; payload: Record<string, unknown> }): Promise<RunEventJson>;
  runGate(gateKey: string, body: { workItemId: string; verdict?: "pass" | "fail" | "warn"; reason?: string; evidenceUri?: string }): Promise<GateRunJson>;
  gateHistory(gateKey: string, query?: ListQuery): Promise<ListEnvelope<GateRunJson>>;
  appendLedger(body: { actor: string; action: string; subjectType: string; subjectId: string; payload: Record<string, unknown> }): Promise<LedgerEntryJson>;
  listLedger(query?: ListQuery): Promise<ListEnvelope<LedgerEntryJson>>;
  verifyLedger(): Promise<LedgerVerifyJson>;
  ingestMemory(body: { doc_key?: string; title: string; text: string; source?: string; owner?: string; approved?: boolean }): Promise<MemoryDocJson>;
  searchMemory(query: { q: string; k?: number; approvedOnly?: boolean }): Promise<ListEnvelope<MemoryHitJson>>;
  runEval(suiteKey: string): Promise<EvalRunJson>;
  evalResults(suiteKey: string): Promise<EvalRunJson>;
  costDaily(query?: { from?: string; to?: string }): Promise<ListEnvelope<CostDayJson>>;
  costOutcomes(query?: { windowDays?: number }): Promise<CostOutcomeJson>;
  createTicket(body: { kind: string; payload: Record<string, unknown>; idempotencyKey?: string }): Promise<TicketJson>;
  queueMetrics(): Promise<QueueMetricsJson>;
  replayTicket(id: string, body?: Record<string, unknown>): Promise<TicketJson>;
  createApproval(body: { kind: ApprovalJson["kind"]; requestedBy: string; roleId?: string; payload: Record<string, unknown> }): Promise<ApprovalJson>;
  decideApproval(id: string, body: { decision: "approve" | "reject"; decidedBy: string }): Promise<ApprovalJson>;
  listApprovals(query?: ListQuery): Promise<ListEnvelope<ApprovalJson>>;
  ropeList(): Promise<ListEnvelope<RopeJson>>;
  incidents(query?: ListQuery): Promise<ListEnvelope<IncidentJson>>;
  auditBundle(): Promise<unknown>;
}

/** Parse the §4.1 triple (or synthesise an honest one) and throw it as AppError. */
async function fail(res: FetchResponseLike, method: Method, path: string): Promise<never> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    try {
      body = { raw: (await res.text()).slice(0, 200) };
    } catch {
      body = null;
    }
  }
  const triple = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  if (triple && typeof triple.code === "string" && typeof triple.message === "string") {
    throw new AppError(triple.code, triple.message, res.status, (triple.details ?? {}) as Record<string, unknown>);
  }
  throw new AppError("BAD_GATEWAY", `${method} ${path} answered ${String(res.status)} without the §4.1 error triple`, res.status >= 500 ? 502 : res.status, { body });
}

/** Create one client for one base URL. One method per §13.5 endpoint; errors arrive as AppError. */
export function createLumenClient(options: LumenClientOptions): LumenClient {
  const base = options.baseUrl.replace(/\/+$/, "");

  async function request<T>(method: Method, path: string, body?: unknown, query?: Record<string, unknown>): Promise<T> {
    const url = `${base}${API_PREFIX}${path}${qs(query ?? {})}`;
    const init: FetchInitLike = {
      method,
      headers: {
        accept: "application/json",
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(options.token !== undefined ? { authorization: `Bearer ${options.token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };
    const res = await options.fetch(url, init);
    if (!res.ok) await fail(res, method, path);
    return (await res.json()) as T;
  }

  return {
    health: () => request("GET", "/health"),
    version: () => request("GET", "/version"),

    createSentence: (input) => request("POST", "/sentences", input),
    listSentences: (query) => request("GET", "/sentences", undefined, { limit: query?.limit, cursor: query?.cursor, status: query?.status, owner: query?.owner }),
    getSentence: (id) => request("GET", `/sentences/${encodeURIComponent(id)}`),
    approveSentence: (id, body) => request("POST", `/sentences/${encodeURIComponent(id)}/approve`, body),
    expireSentence: (id) => request("POST", `/sentences/${encodeURIComponent(id)}/expire`),
    classify: (body) => request("POST", "/ingress/classify", body),

    createWorkItem: (input) =>
      request("POST", "/work-items", {
        title: input.title,
        sentence_id: input.sentenceId,
        role_id: input.roleId,
        size_lumens: input.sizeLumens,
      }),
    listWorkItems: (query) => request("GET", "/work-items", undefined, { limit: query?.limit, cursor: query?.cursor, status: query?.status }),
    claimWorkItem: (id, body) => request("POST", `/work-items/${encodeURIComponent(id)}/claim`, body),
    patchWorkItem: (id, body) => request("PATCH", `/work-items/${encodeURIComponent(id)}`, body),

    createRun: (body) => request("POST", "/runs", body),
    getRun: (id) => request("GET", `/runs/${encodeURIComponent(id)}`),
    appendRunEvent: (runId, body) => request("POST", `/runs/${encodeURIComponent(runId)}/events`, body),

    runGate: (gateKey, body) => request("POST", `/gates/${encodeURIComponent(gateKey)}/run`, body),
    gateHistory: (gateKey, query) => request("GET", `/gates/${encodeURIComponent(gateKey)}/history`, undefined, { limit: query?.limit, cursor: query?.cursor }),

    appendLedger: (body) => request("POST", "/ledger", body),
    listLedger: (query) => request("GET", "/ledger", undefined, { limit: query?.limit, cursor: query?.cursor, subjectId: query?.subjectId }),
    verifyLedger: () => request("GET", "/ledger/verify"),

    ingestMemory: (body) => request("POST", "/memory/documents", body),
    searchMemory: (query) => request("GET", "/memory/search", undefined, { q: query.q, k: query.k, approvedOnly: query.approvedOnly }),

    runEval: (suiteKey) => request("POST", `/evals/${encodeURIComponent(suiteKey)}/run`),
    evalResults: (suiteKey) => request("GET", `/evals/${encodeURIComponent(suiteKey)}/results`),

    costDaily: (query) => request("GET", "/cost/daily", undefined, { from: query?.from, to: query?.to }),
    costOutcomes: (query) => request("GET", "/cost/outcomes", undefined, { windowDays: query?.windowDays }),

    createTicket: (body) => request("POST", "/queue/tickets", body),
    queueMetrics: () => request("GET", "/queue/metrics"),
    replayTicket: (id, body) => request("POST", `/queue/tickets/${encodeURIComponent(id)}/replay`, body ?? {}),

    createApproval: (body) => request("POST", "/approvals", body),
    decideApproval: (id, body) => request("POST", `/approvals/${encodeURIComponent(id)}/decide`, body),
    listApprovals: (query) => request("GET", "/approvals", undefined, { limit: query?.limit, cursor: query?.cursor, status: query?.status }),
    ropeList: () => request("GET", "/ropes"),
    incidents: (query) => request("GET", "/incidents", undefined, { limit: query?.limit, cursor: query?.cursor }),
    auditBundle: () => request("GET", "/audit/bundle"),
  };
}

// ---------------------------------------------------------------------------
// The mock server
// ---------------------------------------------------------------------------

export interface MockServer {
  /** Pass straight to `createLumenClient`. */
  baseUrl: string;
  fetch: FetchLike;
  /** The underlying app, if a caller wants to inject requests itself or inspect routes. */
  app: FastifyInstance;
  close(): Promise<void>;
}

/**
 * Build the §13.5 surface over the in-memory services via `app.inject` — no port, no network.
 * Reads go through the very `registerConsoleRoutes` the server mounts; the write verbs bind to
 * the same `LumenServices` methods, so the mock cannot drift from the port it claims to serve.
 */
export async function mockServer(options: { services?: LumenServices } = {}): Promise<MockServer> {
  const services = options.services ?? createInMemoryServices();
  const config = loadConfig({ NODE_ENV: "test", LUMEN_LOG_LEVEL: "fatal" });
  // buildApp mounts instruments, the §4.1 error contract, the honest 404 and the console reads
  // (`consoleWrites` leaves the non-GET guard off so the write half mounted below is reachable).
  const app = buildApp({ config, db: null, services, consoleWrites: true });
  mountWriteSurface(app, services);
  const baseUrl = "mock://lumen";
  const fetch: FetchLike = async (url, init) => {
    const path = url.startsWith(baseUrl) ? url.slice(baseUrl.length) : new URL(url).pathname + new URL(url).search;
    const method = (init?.method ?? "GET").toUpperCase();
    const injectOptions: InjectOptions = {
      method: method === "PATCH" ? "PATCH" : method === "POST" ? "POST" : "GET",
      url: path,
    };
    if (init?.body !== undefined) injectOptions.payload = JSON.parse(init.body) as object;
    const res = await app.inject(injectOptions);
    return {
      status: res.statusCode,
      ok: res.statusCode >= 200 && res.statusCode < 300,
      json: async () => JSON.parse(res.body) as unknown,
      text: async () => res.body,
    };
  };
  return {
    baseUrl,
    fetch,
    app,
    close: async () => {
      await app.close();
    },
  };
}

/** The write verbs of §13.5, mounted over the same port the read console uses. */
function mountWriteSurface(app: FastifyInstance, services: LumenServices): void {
  const bodyOf = (body: unknown): Record<string, unknown> => {
    if (body === undefined || body === null) return {};
    if (typeof body !== "object" || Array.isArray(body)) {
      throw toAppError(new AppError("VALIDATION_FAILED", "request body must be a JSON object", 400, {}));
    }
    return body as Record<string, unknown>;
  };
  const str = (body: Record<string, unknown>, field: string): string => {
    const value = body[field];
    if (typeof value !== "string" || value.length === 0) {
      throw toAppError(new AppError("VALIDATION_FAILED", `${field} is required as a non-empty string`, 400, { received: typeof value }));
    }
    return value;
  };
  const obj = (body: Record<string, unknown>, field: string): Record<string, unknown> => {
    const value = body[field];
    return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  };

  app.post(`${API_PREFIX}/sentences`, async (req) => services.createSentence(bodyOf(req.body) as OwnedSentenceContractInput));
  app.post<{ Params: { id: string } }>(`${API_PREFIX}/sentences/:id/approve`, async (req) => {
    const body = bodyOf(req.body);
    return services.approveSentence(req.params.id, {
      approvedBy: str(body, "approvedBy"),
      expiresInDays: typeof body.expiresInDays === "number" ? body.expiresInDays : 90,
    });
  });
  app.post<{ Params: { id: string } }>(`${API_PREFIX}/sentences/:id/expire`, (req) => services.expireSentence(req.params.id));
  app.post(`${API_PREFIX}/ingress/classify`, async (req) => {
    const body = bodyOf(req.body);
    return services.classify(str(body, "text"), typeof body.source === "string" ? body.source : "api");
  });
  app.post(`${API_PREFIX}/work-items`, async (req) => {
    const body = bodyOf(req.body);
    const sentenceId = String(body["sentenceId"] ?? body["sentence_id"] ?? "");
    const roleId = String(body["roleId"] ?? body["role_id"] ?? "");
    if (sentenceId.length === 0) throw toAppError(new AppError("VALIDATION_FAILED", "sentenceId is required", 400, {}));
    return services.createWorkItem({ title: str(body, "title"), sentence_id: sentenceId, role_id: roleId, size_lumens: Number(body["sizeLumens"] ?? body["size_lumens"]) });
  });
  app.post<{ Params: { id: string } }>(`${API_PREFIX}/work-items/:id/claim`, (req) => services.claimWorkItem(req.params.id, { roleId: String(bodyOf(req.body).roleId ?? "") }));
  app.patch<{ Params: { id: string } }>(`${API_PREFIX}/work-items/:id`, (req) => {
    const body = bodyOf(req.body);
    return services.patchWorkItem(req.params.id, { status: str(body, "status") as WorkItemStatus, reason: typeof body.reason === "string" ? body.reason : undefined });
  });
  app.post(`${API_PREFIX}/runs`, async (req) => services.createRun({ workItemId: str(bodyOf(req.body), "workItemId"), roleId: str(bodyOf(req.body), "roleId") }));
  app.post<{ Params: { id: string } }>(`${API_PREFIX}/runs/:id/events`, (req) => {
    const body = bodyOf(req.body);
    return services.appendRunEvent(req.params.id, { kind: str(body, "kind") as RunEventJson["kind"], payload: obj(body, "payload") });
  });
  app.post<{ Params: { gateKey: string } }>(`${API_PREFIX}/gates/:gateKey/run`, (req) => {
    const body = bodyOf(req.body);
    const verdict = body.verdict === "pass" || body.verdict === "fail" || body.verdict === "warn" ? body.verdict : "warn";
    return services.recordGateRun({
      workItemId: typeof body.workItemId === "string" ? body.workItemId : "",
      gateKey: req.params.gateKey,
      verdict,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      evidenceUri: typeof body.evidenceUri === "string" ? body.evidenceUri : undefined,
    });
  });
  app.post(`${API_PREFIX}/ledger`, async (req) => {
    const body = bodyOf(req.body);
    if (typeof body["seq"] === "number" || body["entry_hash"] !== undefined || body["prev_hash"] !== undefined) {
      // Append-only means exactly that: the server walks the chain, the caller may not bring hashes.
      throw toAppError(new AppError("CONFLICT", "the ledger is append-only; seq and hashing are server-owned", 409, {}));
    }
    return services.appendLedger({
      actor: str(body, "actor"),
      action: str(body, "action"),
      subjectType: str(body, "subjectType"),
      subjectId: str(body, "subjectId"),
      payload: obj(body, "payload"),
    });
  });
  app.post(`${API_PREFIX}/memory/documents`, async (req) => {
    const body = bodyOf(req.body);
    return services.ingestMemory({
      doc_key: typeof body.doc_key === "string" ? body.doc_key : "",
      title: str(body, "title"),
      text: str(body, "text"),
      source: typeof body.source === "string" ? body.source : undefined,
      owner: typeof body.owner === "string" ? body.owner : undefined,
      approved: body.approved === true,
    });
  });
  app.post<{ Params: { suiteKey: string } }>(`${API_PREFIX}/evals/:suiteKey/run`, (req) => services.runEvalSuite(req.params.suiteKey));
  app.post(`${API_PREFIX}/queue/tickets`, async (req) => {
    const body = bodyOf(req.body);
    return services.enqueue({
      kind: str(body, "kind"),
      payload: obj(body, "payload"),
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
    });
  });
  app.post<{ Params: { id: string } }>(`${API_PREFIX}/queue/tickets/:id/replay`, (req) => services.replayTicket(req.params.id, bodyOf(req.body)));
  app.post(`${API_PREFIX}/approvals`, async (req) => {
    const body = bodyOf(req.body);
    const kind = str(body, "kind");
    if (kind !== "red_button" && kind !== "rope_change" && kind !== "policy_change") {
      throw toAppError(new AppError("VALIDATION_FAILED", `kind must be red_button | rope_change | policy_change, got "${kind}"`, 400, {}));
    }
    return services.createApproval({
      kind,
      requestedBy: str(body, "requestedBy"),
      roleId: typeof body.roleId === "string" ? body.roleId : undefined,
      payload: obj(body, "payload"),
    });
  });
  app.post<{ Params: { id: string } }>(`${API_PREFIX}/approvals/:id/decide`, (req) => {
    const body = bodyOf(req.body);
    const decision = str(body, "decision");
    if (decision !== "approve" && decision !== "reject") {
      throw toAppError(new AppError("VALIDATION_FAILED", "decision must be approve or reject", 400, {}));
    }
    return services.decideApproval(req.params.id, { decision, decidedBy: str(body, "decidedBy") });
  });
}
