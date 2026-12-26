// app/src/agents/orchestrator.ts
// The conductor's loop: take one work item, run it through the bench, and write down what happened.
// One iteration looks like this — and every arrow below becomes a row in `run` or `run_event`
// (spec §5), so the answer to "what actually happened at 02:14" is a query, not a memory:
//
//   work item ─▶ rope check ─▶ sentence check ─▶ Builder run ─▶ tool asks (registry decides)
//        │                                                            │
//        │                                                            ▼
//        └── gate verdict ◀── Gatekeeper evidence ◀────── Critic review ◀──┘
//                    │
//                    ▼
//          rope earns / revokes, run row finishes, ledger gets a line
//
// Three invariants this file keeps:
//   1. The provider never sees an unwrapped contract: prompts bind to a sentence id + hash.
//   2. Tool asks go through `assertGranted`, which is where the red buttons are refused. A denied
//      ask is recorded as an event; it is never retried by the orchestrator, because a retry loop
//      around a refusal is how an incident becomes a habit.
//   3. The gate decides, not the model. A run that "feels done" and fails a blocking check ends
//      `blocked`, and its rope shortens.

import { requireApprovedContract } from "../sentence/quarantine.js";
import { hashContract } from "../sentence/contract.js";
import { assertGranted, isGranted, type ToolEnv } from "../tools/grant.js";
import { getTool } from "../tools/registry.js";
import { isRedButton } from "../tools/redButton.js";
import { runGateSync, type GateContext, type GateRun, type GateSpec } from "../gate/engine.js";
import type { GateRunSink } from "../gate/report.js";
import { builderTask, criticTask, fence, promptId, renderPrompt } from "./prompts.js";
import { ROPE_RIGHTS, applyGateOutcome, closeIncident as ropeCloseIncident, decideRopeChange, openIncident as ropeOpenIncident, recordCriticVerdict, type RopeAction, type RopeBoard } from "./rope.js";
import type { AgentBench, WorkItemRow } from "./bench.js";
import { costUsd, estimateTokens, type RoleRecord, type RunRow } from "./types.js";

/** What one full pass produced. Everything here is also durable: runs + events + gate rows. */
export interface OrchestrationResult {
  run: RunRow;
  gate?: GateRun;
  verdict: "passed" | "blocked" | "failed";
  /** Why, in the machine code a route can return (§4.1), when the verdict is not `passed`. */
  code?: string;
  ropeAction: RopeAction;
  events: number;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  criticVerdict: "agree" | "object" | "blocked";
  toolAsks: { toolKey: string; allowed: boolean; reason?: string }[];
}

export interface OrchestrationDeps {
  bench: AgentBench;
  /** The gate spec to run at the end. Usually `loadGate("ship")` from Part 04. */
  gate: GateSpec;
  /** Where to write gate runs. Optional so a tutorial can run the loop before Part 02 exists. */
  gateSink?: GateRunSink;
  /** Where the approved contract comes from. The bench cannot know a sentence's status on its own. */
  contractFor: (sentenceId: string) => Promise<ContractLike | undefined>;
  env?: ToolEnv;
  clock?: () => Date;
  /** Human review budget for the day, in lumens (spec §13.1: 8 committed + 4 reserved). */
  reviewCap?: number;
  /** USD/day ceiling, from LUMEN_MAX_SPEND_USD_PER_DAY. A run that would cross it is not started. */
  spendCeilingUsd?: number;
}

/** The minimum a sentence must expose to drive a run: identity, owner, scope, tests, status, hash. */
export interface ContractLike {
  sentence_id: string;
  slug: string;
  status: "draft" | "approved" | "expired" | "quarantined" | "rejected";
  revision_no: number;
  title: string;
  owner: string;
  scope: string;
  inputs_allowed: string[];
  inputs_forbidden: string[];
  failure_behaviour: string;
  tests: string[];
  approved_by?: string;
  approved_at?: string;
  expires_at?: string | null;
  content_hash?: string;
}

/** A tool ask the model may express. `TOOL <key>` is the whole grammar, on purpose. */
const TOOL_ASK = /^\s*TOOL\s+([a-z0-9:_-]+)\s*$/gim;

export class Orchestrator {
  private readonly deps: Required<Pick<OrchestrationDeps, "clock" | "reviewCap" | "spendCeilingUsd">> & OrchestrationDeps;
  /** Lumens reviewed since the process started. Day-rollover is Part 08's job. */
  private reviewedToday = 0;
  private spentTodayUsd = 0;

  constructor(deps: OrchestrationDeps) {
    this.deps = {
      ...deps,
      clock: deps.clock ?? (() => new Date()),
      reviewCap: deps.reviewCap ?? 12,
      spendCeilingUsd: deps.spendCeilingUsd ?? 40,
    };
  }

  get rope(): RopeBoard {
    return this.deps.bench.rope;
  }

  private get env(): ToolEnv {
    return this.deps.env ?? this.deps.bench.env;
  }

  /**
   * Run one work item end to end. Returns rather than throws for policy blocks — the run row and
   * its events are the product; an exception would hide them. Genuine programming errors still
   * propagate.
   */
  async run(input: {
    workItem: WorkItemRow;
    builderRole?: RoleRecord;
    criticRole?: RoleRecord;
    /** Text supplied to the Builder as untrusted context (a ticket, an email, a spec extract). */
    context?: string;
    /** Tool keys the Builder will ask for. Recorded on the run whether or not they are granted. */
    requestedTools?: string[];
    /** The diff the Builder returned. In production the run loop writes it; tests pass it in. */
    diff?: { files: string[]; body: string; testsRun?: string[]; testResults?: { name: string; ok: boolean }[] };
    rollback?: { plan?: string; rehearsal_ref?: string };
    payout?: { settlement_id?: string; amount_usd?: number };
  }): Promise<OrchestrationResult> {
    const at = this.deps.clock();
    const bench = this.deps.bench;
    const builder = input.builderRole ?? bench.byKey("builder");
    const critic = input.criticRole ?? bench.byKey("critic");
    const item = input.workItem;
    const run = await bench.runs.startRun({
      workItemId: item.id,
      roleId: builder.id,
      provider: bench.provider.id,
      model: bench.provider.defaultModel,
      sentenceId: item.sentence_id,
      at,
    });
    const events: { kind: "prompt" | "tool_call" | "tool_result" | "gate" | "error" | "note"; payload: Record<string, unknown> }[] = [];
    const emit = async (kind: "prompt" | "tool_call" | "tool_result" | "gate" | "error" | "note", payload: Record<string, unknown>): Promise<void> => {
      events.push({ kind, payload });
      await bench.runs.appendEvent(run.id, kind, payload, this.deps.clock());
    };

    // ── 1. the rope: can this seat reach this much without a human standing behind it?
    const rights = ROPE_RIGHTS[this.rope.level(builder.id)];
    const files = input.diff?.files ?? item.files;
    const fits = files.length <= rights.maxFiles;
    await emit("note", {
      step: "rope",
      role_id: builder.id,
      level: rights.level,
      max_files: rights.maxFiles,
      declared_files: files.length,
      fits,
      review: rights.needsHumanReview,
    });
    if (!fits) {
      await emit("error", { code: "ROPE_TOO_SHORT", level: rights.level, files: files.length, max_files: rights.maxFiles });
      const finished = await bench.runs.finishRun(run.id, { status: "blocked", at: this.deps.clock() });
      return {
        run: finished,
        verdict: "blocked",
        code: "ROPE_TOO_SHORT",
        ropeAction: "none",
        events: events.length,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        criticVerdict: "object",
        toolAsks: [],
      };
    }

    // ── 2. the day's two budgets: lumens of review and dollars of model spend
    const lumens = item.size_lumens || 1;
    if (this.reviewedToday + lumens > this.deps.reviewCap) {
      await emit("error", { code: "CAPACITY_EXCEEDED", reviewed: this.reviewedToday, cap: this.deps.reviewCap, requested: lumens });
      const finished = await bench.runs.finishRun(run.id, { status: "blocked", at: this.deps.clock() });
      return { run: finished, verdict: "blocked", code: "CAPACITY_EXCEEDED", ropeAction: "none", events: events.length, tokensIn: 0, tokensOut: 0, costUsd: 0, criticVerdict: "object", toolAsks: [] };
    }
    if (this.spentTodayUsd >= this.deps.spendCeilingUsd) {
      await emit("error", { code: "SPEND_CEILING_REACHED", spent_usd: this.spentTodayUsd, ceiling_usd: this.deps.spendCeilingUsd });
      const finished = await bench.runs.finishRun(run.id, { status: "blocked", at: this.deps.clock() });
      return { run: finished, verdict: "blocked", code: "SPEND_CEILING_REACHED", ropeAction: "none", events: events.length, tokensIn: 0, tokensOut: 0, costUsd: 0, criticVerdict: "object", toolAsks: [] };
    }
    this.reviewedToday += lumens;

    // ── 3. the sentence: approved, un-expired, hash-intact, and the prompt is built from it
    const contract = await this.deps.contractFor(item.sentence_id);
    let approved = false;
    let blockCode: string | undefined;
    try {
      requireApprovedContract(contract as never, { at, what: item.title });
      approved = contract !== undefined;
    } catch (err) {
      blockCode = typeof (err as { code?: string }).code === "string" ? String((err as { code: string }).code) : "SENTENCE_UNOWNED";
      await emit("error", { code: blockCode, message: err instanceof Error ? err.message : String(err), sentence_id: item.sentence_id });
    }
    if (!approved || !contract) {
      const finished = await bench.runs.finishRun(run.id, { status: "blocked", at: this.deps.clock() });
      return { run: finished, verdict: "blocked", code: blockCode ?? "SENTENCE_UNOWNED", ropeAction: "none", events: events.length, tokensIn: 0, tokensOut: 0, costUsd: 0, criticVerdict: "object", toolAsks: [] };
    }

    // ── 4. the Builder's turn
    const builderSystem = renderPrompt("builder", {
      contract: `${contract.sentence_id} ${contract.slug} hash:${String(contract.content_hash ?? hashContract(contract)).slice(0, 12)}…`,
      scope: files.join(",") || "(none declared)",
      tests: contract.tests.join(" | "),
      date: at.toISOString(),
    });
    const builderUser = builderTask({
      contract: contract as never,
      claimedFiles: files,
      tests: contract.tests,
      context: input.context ?? "(none)",
      date: at.toISOString(),
    });
    await emit("prompt", {
      role_id: builder.id,
      prompt: promptId("builder"),
      system_sha: hashContract(builderSystem).slice(0, 16),
      user_sha: hashContract(builderUser).slice(0, 16),
      fence: "untrusted-data",
    });
    const builderCompletion = await bench.provider.complete({
      model: bench.provider.defaultModel,
      messages: [
        { role: "system", content: builderSystem },
        { role: "user", content: builderUser },
      ],
    });
    const tokensIn = builderCompletion.usage?.promptTokens ?? estimateTokens(builderSystem + builderUser);
    const tokensOut = builderCompletion.usage?.completionTokens ?? estimateTokens(builderCompletion.text);
    const asks = this.parseToolAsks(builderCompletion.text, input.requestedTools ?? []);

    // ── 5. every ask passes the registry. A refusal is an event, never a retry.
    const toolAsks: { toolKey: string; allowed: boolean; reason?: string }[] = [];
    for (const key of asks) {
      await emit("tool_call", { role_id: builder.id, tool_key: key, tool_exists: getTool(key) !== undefined, red_button: isRedButton(key) });
      try {
        const grant = assertGranted(builder.id, key, this.env, at);
        toolAsks.push({ toolKey: key, allowed: true, reason: grant ? `grant ${grant.id} (${grant.reason})` : undefined });
        await emit("tool_result", { tool_key: key, ok: true, grant_id: grant?.id ?? null });
      } catch (err) {
        const code = String((err as { code?: string }).code ?? "TOOL_NOT_GRANTED");
        const details = (err as { details?: Record<string, unknown> }).details ?? {};
        toolAsks.push({ toolKey: key, allowed: false, reason: code });
        // `code` is authoritative: it is written LAST so a `details.code` (the registry's own
        // sub-reason, e.g. RED_BUTTON_LOCKED) can annotate the event but never overwrite the
        // machine code the run ledger is queried by (spec §5 `run_event.kind = 'error'`).
        await emit("error", { ...details, tool_key: key, message: err instanceof Error ? err.message : String(err), code });
        if (isRedButton(key)) {
          // Loud and terminal: an agent ask for send/delete/pay is refused RED_BUTTON_HUMAN_ONLY
          // (or TOOL_NOT_GRANTED with the same details); the run stops rather than working around
          // a human-only action.
          await emit("note", { step: "escalate", page: ["Kai Chen", "Mei Tan", "Vera Lin"], tool_key: key });
        }
      }
    }
    // ── 6. the Critic's turn: the disagreement half of the pair
    const criticSystem = renderPrompt("critic", {
      contract: `${contract.sentence_id} (${contract.slug})`,
      diff: fence(input.diff?.body ?? builderCompletion.text),
      date: at.toISOString(),
    });
    const criticUser = criticTask({
      contract: contract as never,
      diff: input.diff?.body ?? builderCompletion.text,
      date: at.toISOString(),
    });
    await emit("prompt", { role_id: critic.id, prompt: promptId("critic"), system_sha: hashContract(criticSystem).slice(0, 16) });
    const criticCompletion = await bench.provider.complete({
      model: bench.provider.defaultModel,
      messages: [
        { role: "system", content: criticSystem },
        { role: "user", content: criticUser },
      ] }).catch(() => null);
    const criticVerdict = this.parseCriticVerdict(criticCompletion, toolAsks.some((t) => !t.allowed));
    const criticTokensIn = criticCompletion ? (criticCompletion.usage?.promptTokens ?? estimateTokens(criticSystem + criticUser)) : 0;
    const criticTokensOut = criticCompletion ? (criticCompletion.usage?.completionTokens ?? estimateTokens(criticCompletion.text)) : 0;
    await emit("note", { step: "critique", role_id: critic.id, verdict: criticVerdict, prompt: promptId("critic") });

    const before = this.rope.get(critic.id);
    const afterCritic = recordCriticVerdict(before, criticVerdict, { at: this.deps.clock(), reviewRef: `${run.id}:critique` });
    this.rope.set(critic.id, afterCritic.record);
    if (afterCritic.fired) {
      await emit("error", { code: "ROLE_FIRED", role_id: critic.id, condition: critic.firedCondition, reasons: afterCritic.reasons });
    }

    // ── 7. the gate decides. Evidence, not the model's opinion, goes in.
    const gateCtx: GateContext = {
      at: at.toISOString(),
      work_item: {
        id: item.id,
        title: item.title,
        role_id: builder.id,
        actor_kind: builder.kind,
        sentence_id: contract.sentence_id,
        size_lumens: item.size_lumens,
        claimed_files: files,
        changed_files: input.diff?.files ?? files,
      },
      sentence: {
        sentence_id: contract.sentence_id,
        slug: contract.slug,
        status: contract.status,
        revision_no: contract.revision_no,
        content_hash: contract.content_hash ?? hashContract(contract),
        created_at: contract.approved_at ?? at.toISOString(),
        revision: {
          title: contract.title,
          owner: contract.owner,
          scope: contract.scope,
          inputs_allowed: contract.inputs_allowed,
          inputs_forbidden: contract.inputs_forbidden,
          failure_behaviour: contract.failure_behaviour,
          tests: contract.tests,
          approved_by: contract.approved_by,
          approved_at: contract.approved_at,
          expires_at: contract.expires_at ?? null,
        },
      },
      tests: (input.diff?.testResults ?? input.diff?.testsRun?.map((n) => ({ name: n, ok: true })) ?? []).map((t) => {
        const row = t as { name?: string; ok?: boolean; artifact?: string };
        return {
          name: String(row.name ?? ""),
          ok: row.ok !== false,
          at: at.toISOString(),
          artifact: row.artifact ?? `art-${run.id.slice(4)}`,
        };
      }),
      rollback: input.rollback,
      requested_tools: asks,
      payout: input.payout,
      incident: undefined,
    };
    const gate = runGateSync(this.deps.gate, gateCtx);
    if (this.deps.gateSink) await this.deps.gateSink.write(gate);
    await emit("gate", {
      gate_key: gate.gate_key,
      run_id: gate.id,
      verdict: gate.verdict,
      blocking: gate.blocking,
      failed: gate.checks.filter((c) => c.verdict === "fail").map((c) => c.check),
      reasons: gate.reasons,
      evidence: gate.evidence,
    });

    // ── 8. rope: earned or revoked, from the gate's verdict, not from anyone's mood
    const beforeRope = this.rope.get(builder.id);
    const afterRope = applyGateOutcome(beforeRope, gate, {
      at: this.deps.clock(),
      reviewedByHuman: rights.needsHumanReview === "every-run" ? true : this.rope.get(builder.id).sampledReviewsByHuman > 0,
    });
    this.rope.set(builder.id, afterRope.record);
    await emit("note", { step: "rope", role_id: builder.id, from: beforeRope.level, to: afterRope.record.level, action: afterRope.action, reasons: afterRope.reasons, pending: afterRope.record.pending.map((p) => p.aprKey) });

    const cost = costUsd(bench.provider.defaultModel, tokensIn + criticTokensIn, tokensOut + criticTokensOut);
    this.spentTodayUsd += cost;
    const verdict: OrchestrationResult["verdict"] = gate.blocking ? "blocked" : gate.verdict === "pass" ? "passed" : "failed";
    const finished = await bench.runs.finishRun(run.id, {
      status: gate.blocking ? "blocked" : gate.verdict === "pass" ? "passed" : "failed",
      costUsd: cost,
      tokensIn: tokensIn + criticTokensIn,
      tokensOut: tokensOut + criticTokensOut,
      diffStat: `${String(gateCtx.work_item.changed_files.length)} files changed`,
      at: this.deps.clock(),
    });
    bench.setStatus(item.id, verdict === "passed" ? "done" : verdict === "blocked" ? "blocked" : "failed", this.deps.clock());

    return {
      run: finished,
      gate,
      verdict,
      code: verdict === "passed" ? undefined : gate.checks.find((c) => c.verdict === "fail" && c.level === "blocking")?.check,
      ropeAction: afterRope.action,
      events: events.length,
      tokensIn: tokensIn + criticTokensIn,
      tokensOut: tokensOut + criticTokensOut,
      costUsd: cost,
      criticVerdict,
      toolAsks,
    };
  }

  /** Approve or reject a rope proposal the loop opened. A human signature moves the rope. */
  decideRope(roleId: string, aprKey: string, decision: "approve" | "reject", decidedBy: string): { changed: boolean; level: string; reasons: string[] } {
    const res = decideRopeChange(this.rope.get(roleId), aprKey, decision, decidedBy, { at: this.deps.clock() });
    this.rope.set(roleId, res.record);
    return { changed: res.changed, level: res.level, reasons: res.reasons };
  }

  /**
   * An open incident shortens every agent seat's rope on the spot (spec §3: "revoked
   * automatically on a gate failure or an open incident"). This is the wiring: `rope.ts` owns
   * the arithmetic, the board holds the result, and each drop is a line a reviewer can read.
   * Closing the incident restores the *right to earn*, never the rope itself.
   */
  openIncident(incKey: string): { role_id: string; from: string; to: string; reasons: string[] }[] {
    const out: { role_id: string; from: string; to: string; reasons: string[] }[] = [];
    for (const seat of this.deps.bench.roles) {
      if (seat.kind !== "agent") continue;
      const before = this.rope.get(seat.id);
      const after = ropeOpenIncident(before, incKey, this.deps.clock());
      this.rope.set(seat.id, after.record);
      out.push({ role_id: seat.id, from: before.level, to: after.record.level, reasons: after.reasons });
    }
    return out;
  }

  /** Incident closed: the floor stays until evidence lengthens the rope again (`rope.ts#closeIncident`). */
  closeIncident(incKey: string): { role_id: string; level: string; reasons: string[] }[] {
    const out: { role_id: string; level: string; reasons: string[] }[] = [];
    for (const seat of this.deps.bench.roles) {
      if (seat.kind !== "agent") continue;
      const before = this.rope.get(seat.id);
      const after = ropeCloseIncident(before, incKey, this.deps.clock());
      this.rope.set(seat.id, after.record);
      out.push({ role_id: seat.id, level: after.record.level, reasons: after.reasons });
    }
    return out;
  }

  /** Was a key granted at all? Used by `lumen agents check-grant`, never as a substitute for assertGranted. */
  checkGrant(roleId: string, toolKey: string): boolean {
    return isGranted(roleId, toolKey, this.deps.clock(), this.env);
  }

  private parseToolAsks(text: string, seeded: string[]): string[] {
    const found: string[] = [];
    for (const match of text.matchAll(TOOL_ASK)) {
      const key = String(match[1] ?? "").trim().toLowerCase();
      if (key.length > 0) found.push(key);
    }
    return [...new Set([...seeded, ...found])];
  }

  private parseCriticVerdict(completion: { text: string } | null, hadDenials: boolean): "agree" | "object" | "blocked" {
    if (!completion) return "blocked";
    const t = completion.text.toLowerCase();
    if (/\bblocked\b/.test(t) || hadDenials) return "blocked";
    if (/\bobject\b|\bfinding/.test(t)) return "object";
    return "agree";
  }

  /** What the loop has spent so far. Exposed for `lumen agents bench` and for tests. */
  usage(): { reviewedLumens: number; reviewCap: number; spentUsd: number; spendCeilingUsd: number } {
    return {
      reviewedLumens: this.reviewedToday,
      reviewCap: this.deps.reviewCap,
      spentUsd: Math.round(this.spentTodayUsd * 10_000) / 10_000,
      spendCeilingUsd: this.deps.spendCeilingUsd,
    };
  }
}

