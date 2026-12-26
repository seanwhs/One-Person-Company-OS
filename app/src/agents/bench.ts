// app/src/agents/bench.ts
// The bench: the six digital roles of spec §3 and §13.2, wired into one object with a rope board,
// a tool environment and a run ledger. Book 1 calls the Architect the "first hire who is not
// human"; this file is that hire's desk, plus the five seats around it.
//
// The design fact worth reading twice: the Builder and the Critic are a *disagreement pair*. They
// get different prompts, different grants, and different fired conditions, and a work item only
// closes when the two of them have produced different documents. A bench where one seat can
// approve its own work is a bench with one seat.

import { MemoryGrantStore, REQUIRED_FOR_ROLE, sharedEnv, type ToolEnv } from "../tools/grant.js";
import { DefaultToolEnv, setDefaultEnv, listTools } from "../tools/registry.js";
import { isRedButton } from "../tools/redButton.js";
import { RopeBoard, ROPE_RIGHTS, type RopeLevel } from "./rope.js";
import {
  MemoryAgentRunRepo,
  estimateTokens,
  type AgentProviderClient,
  type RoleKey,
  type RoleRecord,
  type RunRow,
  type RunEventRow,
} from "./types.js";

/** `wi-####` rows, mirroring spec §5 `work_item`. */
export interface WorkItemRow {
  id: string;
  /** `lumen` key: the human-readable handle, e.g. `badge-ui`. */
  lumen_key: string;
  title: string;
  sentence_id: string;
  role_id: string;
  size_lumens: number;
  status: "queued" | "claimed" | "running" | "gated" | "blocked" | "done" | "failed";
  files: string[];
  created_at: string;
  claimed_at: string | null;
  finished_at: string | null;
}

/**
 * The canonical six, with the columns spec §5 gives `role`: id, name, kind, job, autonomy_rope,
 * fired_condition. Values are sample data for the reference implementation. The rope column is
 * spec §13.2's seed rope and must never drift from `db/seed.sql`, `data/fixtures/roles.json` or
 * `routes/services.ts#CANONICAL_ROPES` — `tests/canonical-agreement.test.ts` fails the tree if it does.
 */
export const SIX_ROLES: readonly RoleRecord[] = [
  {
    id: "rol-1",
    key: "architect",
    name: "Architect",
    kind: "human",
    job: "Owns outcomes. Writes the spec and the owned sentences.",
    may: ["approve a contract into the bench", "reject", "assign work", "choose the day's lumens"],
    mayNever: ["ship without a gate pass", "sign their own contract"],
    autonomyRope: "rope:service",
    firedCondition: null,
  },
  {
    id: "rol-2",
    key: "builder",
    name: "Builder",
    kind: "agent",
    job: "The smallest change that could pass. Stops when the named tests pass.",
    may: ["read code", "write a diff", "run tests"],
    mayNever: ["send", "delete", "pay", "add a dependency", "widen a contract"],
    autonomyRope: "rope:file",
    firedCondition: "invents a package or component to solve a problem the contract did not name",
  },
  {
    id: "rol-3",
    key: "critic",
    name: "Critic",
    kind: "agent",
    job: "Breaks it on purpose and finds the lie.",
    may: ["read the diff", "run attacks", "demand evidence", "block a merge"],
    mayNever: ["approve its own work", "edit the diff", "press a red button"],
    autonomyRope: "rope:feature",
    firedCondition: "agrees three reviews in a row",
  },
  {
    id: "rol-4",
    key: "gatekeeper",
    name: "Gatekeeper",
    kind: "agent",
    job: "Runs the deterministic gate and reads out the verdict.",
    may: ["read evidence", "run gates", "block merges"],
    mayNever: ["bend the gate for a deadline", "grant a tool", "merge"],
    autonomyRope: "rope:feature",
    firedCondition: "bypassed once by a human (the seat quits before the gate does)",
  },
  {
    id: "rol-5",
    key: "librarian",
    name: "Librarian",
    kind: "agent",
    job: "Keeps memory; cites evidence.",
    may: ["retrieve hashed documents", "cite", "refuse"],
    mayNever: ["answer without a citation", "ingest un-approved text", "delete memory"],
    autonomyRope: "rope:file",
    firedCondition: "invents a citation",
  },
  {
    id: "rol-6",
    key: "scribe",
    name: "Scribe",
    kind: "agent",
    job: "Writes the ledger.",
    may: ["append", "verify the chain", "export evidence"],
    mayNever: ["edit history", "delete an entry", "restate a past entry as a new fact"],
    autonomyRope: "rope:feature",
    firedCondition: "rewrites a closed ledger entry",
  },
];

/** The read-and-verify tools the bench may hold by default, in canonical registry keys. */
export const BENCH_SAFE_TOOLS = ["tool:read:code", "tool:diff:write", "tool:tests:run"] as const;

export interface BenchDeps {
  provider: AgentProviderClient;
  /** Defaults to a fresh in-memory repo; the server passes the SQL-backed one. */
  runs?: {
    startRun(input: { workItemId: string; roleId: string; provider: string; model: string; sentenceId?: string; at?: Date }): Promise<RunRow>;
    appendEvent(runId: string, kind: RunEventRow["kind"], payload: Record<string, unknown>, at?: Date): Promise<RunEventRow>;
    finishRun(
      runId: string,
      patch: { status: RunRow["status"]; costUsd?: number; tokensIn?: number; tokensOut?: number; diffStat?: string; at?: Date },
    ): Promise<RunRow>;
    events(runId: string): Promise<RunEventRow[]>;
  };
  env?: ToolEnv;
  rope?: RopeBoard;
  /** Grants the low-risk tools to the agent seats at construction. Default true. */
  seedGrants?: boolean;
}

export class AgentBench {
  readonly roles: RoleRecord[] = SIX_ROLES.map((r) => ({ ...r }));
  readonly rope: RopeBoard;
  readonly env: ToolEnv;
  private workItems: WorkItemRow[] = [];
  private seq = 0;
  /** The provider the orchestrator will call. Held here so `lumen agents bench` can print it. */
  readonly provider: AgentProviderClient;

  constructor(deps: BenchDeps) {
    this.provider = deps.provider;
    this.runs = deps.runs ?? new MemoryAgentRunRepo();
    this.rope = deps.rope ?? new RopeBoard(this.roles.filter((r) => r.kind === "agent"));
    this.env = deps.env ?? sharedEnv();
    // Publish the roster into the environment first: `roleExists`, `grantTool` and every
    // `refusal()` reason then speak about the same six seats this bench was built with.
    // Roster drift is impossible precisely because nothing else has to remember to do this.
    this.env.refreshRoles?.(this.roles.map((r) => ({ id: r.id, name: r.name, kind: r.kind })));
    if (deps.seedGrants !== false) this.seedGrants();
  }

  /** The run ledger: whatever the caller injected, else a fresh in-memory one. */
  readonly runs: NonNullable<BenchDeps["runs"]>;

  role(id: string): RoleRecord {
    const found = this.roles.find((r) => r.id === id);
    if (!found) throw new Error(`no role ${id} on the bench (known: ${this.roles.map((r) => r.id).join(", ")})`);
    return found;
  }

  byKey(key: RoleKey): RoleRecord {
    const found = this.roles.find((r) => r.key === key);
    if (!found) throw new Error(`no ${key} seat on the bench`);
    return found;
  }

  /** The pair that must not agree too easily: the Builder writes, the Critic attacks. */
  disagreementPair(): { builder: RoleRecord; critic: RoleRecord } {
    return { builder: this.byKey("builder"), critic: this.byKey("critic") };
  }

  ropeOf(roleId: string): RopeLevel {
    return this.rope.level(roleId);
  }

  rightsOf(roleId: string) {
    return ROPE_RIGHTS[this.ropeOf(roleId)];
  }

  /** Queue a ticket for the conductor's day. `sizeLumens` is what a human must be able to review. */
  addWorkItem(input: { lumenKey: string; title: string; sentenceId: string; roleId: string; sizeLumens: number; files: string[]; at?: Date }): WorkItemRow {
    this.seq += 1;
    const row: WorkItemRow = {
      id: `wi-${String(this.seq).padStart(4, "0")}`,
      lumen_key: input.lumenKey,
      title: input.title,
      sentence_id: input.sentenceId,
      role_id: input.roleId,
      size_lumens: input.sizeLumens,
      status: "queued",
      files: input.files,
      created_at: (input.at ?? new Date()).toISOString(),
      claimed_at: null,
      finished_at: null,
    };
    this.workItems.push(row);
    return row;
  }

  listWorkItems(status?: WorkItemRow["status"]): WorkItemRow[] {
    return status ? this.workItems.filter((w) => w.status === status) : [...this.workItems];
  }

  claim(workItemId: string, at: Date = new Date()): WorkItemRow {
    const item = this.workItems.find((w) => w.id === workItemId);
    if (!item) throw new Error(`no work item ${workItemId}`);
    item.status = "claimed";
    item.claimed_at = at.toISOString();
    return item;
  }

  setStatus(workItemId: string, status: WorkItemRow["status"], at: Date = new Date()): WorkItemRow {
    const item = this.workItems.find((w) => w.id === workItemId);
    if (!item) throw new Error(`no work item ${workItemId}`);
    item.status = status;
    if (status === "done" || status === "failed") item.finished_at = at.toISOString();
    return item;
  }

  /**
   * Least-privilege defaults for the bench: the canonical `REQUIRED_FOR_ROLE` set (grant.ts —
   * the same vocabulary as `db/seed.sql` and `data/fixtures/tool-registry.json`), restricted to
   * keys the registry actually knows. Explicitly *not* granting write/merge/deploy is a
   * decision, not an omission.
   */
  private seedGrants(): void {
    const now = new Date("2026-01-05T00:00:00.000Z");
    const rows = this.env.store.snapshot();
    let seq = 100;
    for (const role of this.roles) {
      if (role.kind !== "agent") continue;
      const wanted = (REQUIRED_FOR_ROLE[role.id] ?? BENCH_SAFE_TOOLS.slice()).filter(
        (k) => !isRedButton(k) && listTools().some((t) => t.key === k),
      );
      for (const key of wanted) {
        if (rows.some((g) => g.roleId === role.id && g.toolKey === key)) continue;
        seq += 1;
        void this.env.store.add({
          id: `grt-${String(seq).padStart(4, "0")}`,
          roleId: role.id,
          toolKey: key,
          grantedBy: "Kai Chen",
          grantedAt: now.toISOString(),
          // 90 days: the read-and-verify set, the same rhythm as the 90-day plan.
          expiresAt: new Date(now.getTime() + 90 * 86_400_000).toISOString(),
          reason: "bench default: least-privilege reads, tests, diff (Part 05 REQUIRED_FOR_ROLE)",
        });
      }
      // The Architect is a human seat: it holds no grants at all, because it presses buttons.
      // RED_BUTTON_KEYS are never in any list here, and grantTool() refuses them anyway.
    }
  }

  /** The one-line bench report `lumen agents bench` prints. */
  snapshot(at: Date = new Date()): {
    roles: { id: string; key: RoleKey; kind: string; rope: RopeLevel; fired: boolean; grants: number }[];
    workItems: WorkItemRow[];
    reviewUsed: number;
    reviewCap: number;
  } {
    const summary = this.rope.summary(at);
    const grants = this.env.store.snapshot();
    return {
      roles: this.roles.map((r) => ({
        id: r.id,
        key: r.key,
        kind: r.kind,
        rope: this.rope.level(r.id),
        fired: summary.find((s) => s.roleId === r.id)?.fired ?? false,
        grants: grants.filter((g) => g.roleId === r.id && !g.revokedAt && Date.parse(g.expiresAt) > at.getTime()).length,
      })),
      workItems: this.listWorkItems(),
      // spec §13.1: a day is 12 lumens, 8 committed and 4 reserved for incidents.
      reviewUsed: this.workItems.filter((w) => w.status === "done" || w.status === "gated").reduce((a, w) => a + w.size_lumens, 0),
      reviewCap: 12,
    };
  }
}

/** Build a bench. Exported as a function so tests can build several without sharing state. */
export function createBench(deps: BenchDeps): AgentBench {
  const environment = deps.env ?? new DefaultToolEnv(new MemoryGrantStore());
  // The orchestrator and every §13.4 helper consult the installed default environment, so a
  // bench that was handed its own must publish it. Passing one in explicitly is how tests
  // keep their fakes out of each other's way.
  if (deps.env === undefined) setDefaultEnv(environment);
  return new AgentBench({ ...deps, env: environment });
}

/**
 * Rough lumens a run consumed, so the conductor's day can be added up before it overflows.
 * One lumen = ten minutes of focused human review (spec §13.1), and a diff with more files costs
 * more than the ticket's nominal size promised.
 */
export function lumensFor(diffFiles: number, testsRun: number): number {
  return Math.max(1, Math.ceil((diffFiles * 1.6 + testsRun * 0.4) / 1));
}

/** token estimate for a prompt set, used when a provider does not report usage */
export function tokensFor(messages: readonly string[]): { in: number; out: number } {
  const all = messages.join("\n");
  return { in: estimateTokens(all), out: estimateTokens(all) };
}
