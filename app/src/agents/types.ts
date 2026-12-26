// app/src/agents/types.ts
// The vocabulary of the agent bench: the six seats, a run, a run event, the rope a seat is
// standing on, and the two ports the orchestrator needs (a provider, and somewhere to write runs).
//
// Why a local `ProviderClient` port instead of importing `src/providers/client.ts`: the bench must
// run in a tutorial that has no network, no API key and no Ollama. A port of four fields lets the
// real HTTP client, the local client and `FakeProvider` all satisfy it by shape, and lets
// `tests/agents.test.ts` drive the whole loop with an array of canned strings.

import type { RopeLevel } from "./rope.js";

/** Canonical role keys (spec §3, §13.2). `rol-1` … `rol-6` are the ids, these are the names. */
export type RoleKey = "architect" | "builder" | "critic" | "gatekeeper" | "librarian" | "scribe";

export type ActorKind = "human" | "agent";

/** One of the six digital roles, as stored in spec §5 `role`. */
export interface RoleRecord {
  /** `rol-1` … `rol-6` (spec §13.2). */
  id: string;
  key: RoleKey;
  name: string;
  kind: ActorKind;
  job: string;
  /** What it may do without asking. Enforced by the tool registry, not by this string. */
  may: string[];
  /** What it may never do. Enforced by `redButton.ts` and `DIFF_SCOPE`. */
  mayNever: string[];
  autonomyRope: RopeLevel;
  /** The condition that removes the seat. `null` means "this one is a human; you cannot fire yourself". */
  firedCondition: string | null;
}

/** Outcome of one agent execution, mirroring spec §5 `run`. */
export type RunStatus = "running" | "passed" | "blocked" | "failed";

export interface RunRow {
  /** `run-####` (spec §4.3). */
  id: string;
  /** `wi-####` */
  work_item_id: string;
  /** `rol-#` */
  role_id: string;
  provider: string;
  model: string;
  started_at: string;
  finished_at: string | null;
  status: RunStatus;
  cost_usd: number;
  tokens_in: number;
  tokens_out: number;
  /** `3 files changed, 41 insertions(+), 12 deletions(-)` */
  diff_stat: string | null;
  /** `sent-####` the run was executed under. */
  sentence_id: string | null;
}

/** Mirrors spec §5 `run_event`. `kind` values are exactly the enum in the schema. */
export interface RunEventRow {
  /** `evt-####` */
  id: string;
  run_id: string;
  seq: number;
  at: string;
  kind: "prompt" | "tool_call" | "tool_result" | "gate" | "error" | "note";
  payload: Record<string, unknown>;
}

/** Somewhere to write runs. Two implementations: memory (tests/CLI) and SQL (spec §5 tables). */
export interface AgentRunRepo {
  startRun(input: {
    workItemId: string;
    roleId: string;
    provider: string;
    model: string;
    sentenceId?: string;
    at?: Date;
  }): Promise<RunRow>;
  appendEvent(runId: string, kind: RunEventRow["kind"], payload: Record<string, unknown>, at?: Date): Promise<RunEventRow>;
  finishRun(
    runId: string,
    patch: { status: RunStatus; costUsd?: number; tokensIn?: number; tokensOut?: number; diffStat?: string; at?: Date },
  ): Promise<RunRow>;
  getRun(runId: string): Promise<RunRow | undefined>;
  listRuns(opts?: { roleId?: string; workItemId?: string; limit?: number }): Promise<RunRow[]>;
  events(runId: string): Promise<RunEventRow[]>;
}

export class MemoryAgentRunRepo implements AgentRunRepo {
  readonly runs: RunRow[] = [];
  /** Every event ever appended, in insertion order. `events(runId)` filters this. */
  readonly eventLog: RunEventRow[] = [];
  private runSeq = 0;
  private eventSeq = 0;

  async startRun(input: { workItemId: string; roleId: string; provider: string; model: string; sentenceId?: string; at?: Date }): Promise<RunRow> {
    this.runSeq += 1;
    const at = (input.at ?? new Date()).toISOString();
    const row: RunRow = {
      id: `run-${String(this.runSeq).padStart(4, "0")}`,
      work_item_id: input.workItemId,
      role_id: input.roleId,
      provider: input.provider,
      model: input.model,
      started_at: at,
      finished_at: null,
      status: "running",
      cost_usd: 0,
      tokens_in: 0,
      tokens_out: 0,
      diff_stat: null,
      sentence_id: input.sentenceId ?? null,
    };
    this.runs.push(row);
    return row;
  }

  async appendEvent(runId: string, kind: RunEventRow["kind"], payload: Record<string, unknown>, at?: Date): Promise<RunEventRow> {
    this.eventSeq += 1;
    const run = this.runs.find((r) => r.id === runId);
    const row: RunEventRow = {
      id: `evt-${String(this.eventSeq).padStart(4, "0")}`,
      run_id: runId,
      seq: this.eventLog.filter((e) => e.run_id === runId).length + 1,
      at: (at ?? new Date()).toISOString(),
      kind,
      payload,
    };
    this.eventLog.push(row);
    if (run) run.finished_at = run.finished_at ?? null;
    return row;
  }

  async finishRun(
    runId: string,
    patch: { status: RunStatus; costUsd?: number; tokensIn?: number; tokensOut?: number; diffStat?: string; at?: Date },
  ): Promise<RunRow> {
    const run = this.runs.find((r) => r.id === runId);
    if (!run) throw new Error(`no run ${runId}`);
    run.status = patch.status;
    run.cost_usd = patch.costUsd ?? run.cost_usd;
    run.tokens_in = patch.tokensIn ?? run.tokens_in;
    run.tokens_out = patch.tokensOut ?? run.tokens_out;
    run.diff_stat = patch.diffStat ?? run.diff_stat;
    run.finished_at = (patch.at ?? new Date()).toISOString();
    return run;
  }

  async getRun(runId: string): Promise<RunRow | undefined> {
    return this.runs.find((r) => r.id === runId);
  }

  async listRuns(opts: { roleId?: string; workItemId?: string; limit?: number } = {}): Promise<RunRow[]> {
    const rows = this.runs.filter(
      (r) => (!opts.roleId || r.role_id === opts.roleId) && (!opts.workItemId || r.work_item_id === opts.workItemId),
    );
    return opts.limit ? rows.slice(-opts.limit) : rows;
  }

  async events(runId: string): Promise<RunEventRow[]> {
    return this.eventLog.filter((e) => e.run_id === runId);
  }
}

// ---------------------------- the provider port ----------------------------

export interface AgentProviderMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface AgentCompleteRequest {
  model: string;
  messages: AgentProviderMessage[];
  temperature?: number;
  maxTokens?: number;
}

export interface AgentUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface AgentCompletion {
  text: string;
  model: string;
  usage: AgentUsage;
}

/**
 * The port the bench depends on. `providers/client.ts` (HTTP), `providers/local.ts` (Ollama) and
 * `providers/fake.ts` (tests) each already satisfy more than this; the bench asks for four fields
 * so a tutorial can pass `{ id, defaultModel, baseUrl, complete }` as a literal.
 */
export interface AgentProviderClient {
  readonly id: string;
  readonly defaultModel: string;
  readonly baseUrl: string;
  complete(req: AgentCompleteRequest): Promise<AgentCompletion>;
}

/** How much a completion cost, using the sample prices in spec §13.1. */
export interface ModelPrice {
  model: string;
  usdPerMillionIn: number;
  usdPerMillionOut: number;
}

/** Values are illustrative sample prices from ECOSYSTEM-SPEC §13.1, not a vendor quote. */
export const MODEL_PRICES: readonly ModelPrice[] = [
  { model: "lumen-frontier", usdPerMillionIn: 2.5, usdPerMillionOut: 10.0 },
  { model: "lumen-fast", usdPerMillionIn: 0.3, usdPerMillionOut: 1.2 },
  { model: "lumen-local", usdPerMillionIn: 0.0, usdPerMillionOut: 0.0 },
];

export function priceOf(model: string): ModelPrice {
  return MODEL_PRICES.find((p) => p.model === model) ?? { model, usdPerMillionIn: 0, usdPerMillionOut: 0 };
}

/** Cost in USD, rounded to 4 dp so a run row prints the same on every machine. */
export function costUsd(model: string, tokensIn: number, tokensOut: number): number {
  const p = priceOf(model);
  return Math.round(((tokensIn / 1_000_000) * p.usdPerMillionIn + (tokensOut / 1_000_000) * p.usdPerMillionOut) * 10_000) / 10_000;
}

/** Rough token count used when a provider reports none (≈4 chars/token, clamped up). */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}
