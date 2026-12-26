// app/src/tools/grant.ts
// Least-privilege grants: short, named, reasoned, and dead by default when the paperwork is
// missing. The row shape mirrors spec §5 `tool_grant` exactly (id, role_id, tool_key,
// granted_by, granted_at, expires_at, reason) so the SQL table from Part 02 holds these
// objects unchanged, and so `lumen tool list` prints what an auditor will find in the database.
//
// The four rules this module will not bend:
//   1. DENY BY DEFAULT. There is no "everyone", no wildcard tool key, no inherited permission.
//      If no live grant row says this role may use this tool at this instant, it may not.
//   2. EVERY GRANT EXPIRES. `expires_at` is mandatory: default 7 days, ceiling 30, and 1 day
//      for `high` risk tools. A forgotten permission cannot outlive the incident that created it.
//   3. EVERY GRANT NAMES A HUMAN AND A REASON. `granted_by` must be a person and `reason` must
//      be long enough to read at 02:00 while something is on fire.
//   4. RED BUTTONS ARE NOT GRANTABLE. `assertGrantableTo` runs before anything is written, and
//      `refusal()` repeats the policy on the read path so a hand-edited row still fails.

import { ownerIsPersonShaped, ownerIsPlaceholder } from "../sentence/contract.js";
import { SENTENCE_CODES } from "../sentence/sentenceError.js";
import { DefaultToolEnv, getTool } from "./registry.js";
import { refuseRedButton } from "./adapters/red-button-denied.js";
import { assertGrantableTo, isRedButton, RED_BUTTON_CODE, type ActorRef } from "./redButton.js";

/** Default lifetime of a grant. A week covers a feature; longer is a policy change. */
export const DEFAULT_GRANT_DAYS = 7;
/** Nobody books a quarter of a year of side-effect capability "to save time". */
export const MAX_GRANT_DAYS = 30;
/** The shortest reason a reviewer will accept, in characters. */
export const MIN_REASON_CHARS = 12;

/** One `tool_grant` row. camelCase in memory, snake_case at the SQL boundary. */
export interface Grant {
  /** `grt-####` (spec §4.3). */
  id: string;
  roleId: string;
  toolKey: string;
  grantedBy: string;
  grantedAt: string;
  expiresAt: string;
  reason: string;
  /** The sentence that motivated it. Evidence for the audit trail, never a source of authority. */
  sentenceId?: string;
  revokedAt?: string;
  revokedBy?: string;
}

export interface GrantRequest {
  roleId: string;
  toolKey: string;
  grantedBy: string;
  reason: string;
  /** Days from `at`. Clamped to MAX_GRANT_DAYS; absent means DEFAULT_GRANT_DAYS. */
  days?: number;
  sentenceId?: string;
  at?: Date;
}

/**
 * Persistence port. `snapshot()` is deliberately synchronous and best-effort: the read path
 * (`isGranted` / `assertGranted`, spec §13.4) must answer from what is already loaded, so a
 * database stall can never turn into a silent "yes". Call `load()` before a batch of decisions.
 */
export interface GrantStore {
  add(grant: Grant): Promise<Grant>;
  find(id: string): Promise<Grant | undefined>;
  list(roleId?: string): Promise<Grant[]>;
  update(grant: Grant): Promise<Grant>;
  /** Rows currently held in memory, for the synchronous decision path. */
  snapshot(): readonly Grant[];
  /** Refresh the in-memory view from the durable source. */
  load(): Promise<readonly Grant[]>;
}

export class MemoryGrantStore implements GrantStore {
  private rows: Grant[] = [];

  constructor(seed: readonly Grant[] = []) {
    this.rows = seed.map((g) => ({ ...g }));
  }

  async add(grant: Grant): Promise<Grant> {
    this.rows.push(grant);
    return grant;
  }

  async find(id: string): Promise<Grant | undefined> {
    return this.rows.find((g) => g.id === id);
  }

  async list(roleId?: string): Promise<Grant[]> {
    return (roleId ? this.rows.filter((g) => g.roleId === roleId) : [...this.rows]).map((g) => ({ ...g }));
  }

  async update(grant: Grant): Promise<Grant> {
    this.rows = this.rows.map((g) => (g.id === grant.id ? { ...grant } : g));
    return grant;
  }

  snapshot(): readonly Grant[] {
    return this.rows.map((g) => ({ ...g }));
  }

  async load(): Promise<readonly Grant[]> {
    return this.snapshot();
  }
}

/** The environment a grant decision may consult: who exists, what tools exist, what is written. */
export interface ToolEnv {
  roles(): ActorRef[];
  store: GrantStore;
  label?: string;
  /**
   * Publish the live roster so `roleExists()` and `DefaultToolEnv` can never drift from the
   * bench's six seats. `agents/bench.ts` calls this at construction — that is why a bench can
   * grant in the same breath it is built.
   */
  refreshRoles?(roles: readonly ActorRef[]): void;
}

export class ToolEnvError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, status = 403, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ToolEnvError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * The refusal `assertGranted` throws. Code is the §4.1 one: TOOL_NOT_GRANTED for an ordinary
 * missing/expired grant, RED_BUTTON_HUMAN_ONLY for the three keys that are never grantable.
 * Both are policy blocks (403): the system refused on purpose, it did not crash.
 */
export class ToolNotGrantedError extends Error {
  readonly code: string;
  readonly status = 403;
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown> = {}, code = "TOOL_NOT_GRANTED") {
    super(message);
    this.name = "ToolNotGrantedError";
    this.code = code;
    this.details = details;
  }
}

/**
 * The least-privilege grant set the bench seeds per seat, in the canonical registry vocabulary
 * (spec §3's "May" column; keys as registered in `db/seed.sql` / `data/fixtures/tool-registry.json`).
 * Deliberately missing from every list: `tool:email:send`, `tool:db:delete`, `tool:stripe:charge`.
 * The red buttons are not grantable to anyone — not to rol-1 either, because a human pressing a
 * button is an action, not a row in `tool_grant` (`redButton.ts#assertGrantableTo`).
 */
export const REQUIRED_FOR_ROLE: Readonly<Record<string, readonly string[]>> = {
  "rol-1": [],
  "rol-2": ["tool:read:code", "tool:diff:write", "tool:tests:run"],
  "rol-3": ["tool:read:code", "tool:tests:run"],
  "rol-4": ["tool:read:code", "tool:tests:run"],
  "rol-5": ["tool:read:code", "tool:http:get"],
  "rol-6": ["tool:read:code"],
};

export function roleExists(env: ToolEnv, roleId: string): ActorRef | undefined {
  return env.roles().find((r) => r.id === roleId);
}

let grantSeq = 0;

/** Reset the id counter so `grt-####` stays deterministic in tests and tutorials. */
export function resetGrantSequence(n = 0): void {
  grantSeq = n;
}

export function nextGrantId(): string {
  grantSeq += 1;
  return `grt-${String(grantSeq).padStart(4, "0")}`;
}

/** Is this row in force at `at`? Pure, and used by every read path here. */
export function grantIsLive(g: Grant, at: Date = new Date()): boolean {
  const now = at.getTime();
  return !g.revokedAt && Date.parse(g.grantedAt) <= now && Date.parse(g.expiresAt) > now;
}

/**
 * Validate and append a grant row. Throws rather than returning false: a silent no-op is how a
 * half-configured permission ends up looking like a working one.
 */
export async function grantTool(input: GrantRequest, env: ToolEnv = sharedEnv()): Promise<Grant> {
  const at = input.at ?? new Date();
  const role = roleExists(env, input.roleId);
  if (!role) {
    throw new ToolEnvError(SENTENCE_CODES.INVALID, `no role ${input.roleId}: grants attach to a named seat, not to a wish`, 404, {
      role_id: input.roleId,
      known: env.roles().map((r) => r.id),
    });
  }
  const tool = getTool(input.toolKey);
  if (!tool) {
    throw new ToolEnvError(SENTENCE_CODES.INVALID, `tool ${input.toolKey} is not in the registry; register it, then decide about it`, 404, {
      tool_key: input.toolKey,
    });
  }
  // The loud line. Nothing below it runs for send / delete / pay.
  assertGrantableTo(role, tool.key, input.grantedBy);

  const grantedBy = input.grantedBy.trim();
  if (!ownerIsPersonShaped(grantedBy) || ownerIsPlaceholder(grantedBy)) {
    throw new ToolEnvError(SENTENCE_CODES.UNOWNED, `granted_by "${input.grantedBy}" is not a named human`, 403, {
      granted_by: input.grantedBy,
      reason: "unnamed_granter",
    });
  }
  const reason = input.reason.trim();
  if (reason.length < MIN_REASON_CHARS) {
    throw new ToolEnvError(
      SENTENCE_CODES.INVALID,
      `reason "${reason}" is ${String(reason.length)} chars; this gate needs at least ${String(MIN_REASON_CHARS)} of "what and why"`,
      400,
      { reason, min: MIN_REASON_CHARS },
    );
  }
  if (tool.risk === "red_button") {
    throw new ToolEnvError(RED_BUTTON_CODE, `${tool.key} has risk red_button and may never be granted`, 403, { tool_key: tool.key });
  }
  const days = input.days ?? DEFAULT_GRANT_DAYS;
  if (!Number.isFinite(days) || days <= 0) {
    throw new ToolEnvError(SENTENCE_CODES.INVALID, "a grant must expire; days must be a positive number", 400, { days: input.days ?? null });
  }
  const ceiling = tool.risk === "high" ? 1 : MAX_GRANT_DAYS;
  if (days > ceiling) {
    throw new ToolEnvError(
      SENTENCE_CODES.INVALID,
      `${tool.key} is risk ${tool.risk}: ${String(days)} days is above the ${String(ceiling)}-day ceiling for it`,
      400,
      { tool_key: tool.key, risk: tool.risk, days, max_days: ceiling },
    );
  }
  const grant: Grant = {
    id: nextGrantId(),
    roleId: role.id,
    toolKey: tool.key,
    grantedBy,
    grantedAt: at.toISOString(),
    expiresAt: new Date(at.getTime() + days * 86_400_000).toISOString(),
    reason,
    ...(input.sentenceId ? { sentenceId: input.sentenceId } : {}),
  };
  await env.store.add(grant);
  await env.store.load();
  return grant;
}

/** Revoke with a name attached. Revocation is never silent and never deletes history. */
export async function revokeGrant(id: string, by: string, env: ToolEnv = sharedEnv(), at: Date = new Date()): Promise<Grant> {
  const grant = await env.store.find(id);
  if (!grant) throw new ToolEnvError(SENTENCE_CODES.INVALID, `no grant ${id}`, 404, { grant_id: id });
  if (grant.revokedAt) return grant;
  if (!ownerIsPersonShaped(by) || ownerIsPlaceholder(by)) {
    throw new ToolEnvError(SENTENCE_CODES.UNOWNED, `revoking needs a named human, not "${by}"`, 403, { revoked_by: by });
  }
  const revoked: Grant = { ...grant, revokedAt: at.toISOString(), revokedBy: by };
  await env.store.update(revoked);
  await env.store.load();
  return revoked;
}

/**
 * The whole answer to "may this role use this tool right now?". `true` requires a live row.
 * Three extra guards make this deny-by-default even against a hand-edited table: an unknown
 * role is false, an unknown tool is false, and a red-button key is always false.
 */
export function isGranted(roleId: string, toolKey: string, at: Date = new Date(), env: ToolEnv = sharedEnv()): boolean {
  return liveGrant(env, roleId, toolKey, at) !== undefined;
}

/** The same lookup, returning the row so a caller can log *which* grant authorised it. */
export function liveGrant(env: ToolEnv, roleId: string, toolKey: string, at: Date = new Date()): Grant | undefined {
  if (isRedButton(toolKey)) return undefined;
  const role = roleExists(env, roleId);
  if (!role) return undefined;
  const tool = getTool(toolKey);
  if (!tool) return undefined;
  return env.store.snapshot().find((g) => g.roleId === roleId && g.toolKey === toolKey && grantIsLive(g, at));
}

/**
 * The door every tool adapter calls before it touches the outside world. Throws
 * TOOL_NOT_GRANTED (§4.1) stating the precise reason, and returns the grant when it allows.
 */
export function assertGranted(roleId: string, toolKey: string, env: ToolEnv = sharedEnv(), at: Date = new Date()): Grant {
  if (isRedButton(toolKey)) {
    // The authoritative refusal for every red-button request lives in `tools/adapters/red-button-denied.ts`.
    throw redButtonRefusal(roleId, toolKey);
  }
  const grant = liveGrant(env, roleId, toolKey, at);
  if (!grant) throw refusal(roleId, toolKey, env, at);
  return grant;
}

/**
 * The red-button guard: `ErrorCodes.RED_BUTTON_HUMAN_ONLY` (§4.1), not the generic
 * TOOL_NOT_GRANTED, so an auditor can tell "never grantable" from "grant lapsed".
 * This is the code path every red-button ask hits — raise it, do not hint at it.
 */
export function redButtonRefusal(roleId: string, toolKey: string): ToolNotGrantedError {
  const denial = refuseRedButton({ roleId, toolKey });
  return new ToolNotGrantedError(
    `${toolKey} is a red button: send / delete / pay stay human, in every role, forever (sent-0007)`,
    { role_id: roleId, tool_key: toolKey, reason: "red_button_human_only", code: RED_BUTTON_CODE, policy: "sent-0007", apr_key: denial.apr_key },
    "RED_BUTTON_HUMAN_ONLY",
  );
}

/** Build the precise refusal: unknown role, unknown tool, expired, revoked, or never granted. */
export function refusal(roleId: string, toolKey: string, env: ToolEnv = sharedEnv(), at: Date = new Date()): ToolNotGrantedError {
  const now = at.getTime();
  const role = roleExists(env, roleId);
  const tool = getTool(toolKey);
  const history = env.store.snapshot().filter((g) => g.roleId === roleId && g.toolKey === toolKey);
  let reason = "no_grant";
  if (!role) reason = "unknown_role";
  else if (!tool) reason = "unknown_tool";
  else if (history.some((g) => g.revokedAt && Date.parse(g.revokedAt) <= now)) reason = "revoked";
  else if (history.some((g) => Date.parse(g.expiresAt) <= now)) reason = "expired";
  return new ToolNotGrantedError(`${roleId} is not granted ${toolKey} at ${at.toISOString()} (${reason})`, {
    role_id: roleId,
    tool_key: toolKey,
    at: at.toISOString(),
    reason,
    known_role: role !== undefined,
    known_tool: tool !== undefined,
    historical_rows: history.length,
    policy: reason === "red_button_human_only" ? "sent-0007" : undefined,
  });
}

/** Every grant a role holds, live first. Powers `lumen tool list --role rol-2`. */
export async function listGrants(roleId?: string, at: Date = new Date(), env: ToolEnv = sharedEnv()): Promise<(Grant & { live: boolean })[]> {
  const rows = await env.store.list(roleId);
  return rows
    .map((g) => ({ ...g, live: grantIsLive(g, at) }))
    .sort((a, b) => a.roleId.localeCompare(b.roleId) || a.toolKey.localeCompare(b.toolKey));
}

/** Revoke every live grant for a role. Called by the rope engine when a rope level drops. */
export async function revokeGrantsFor(roleId: string, by: string, matcher: (g: Grant) => boolean, env: ToolEnv = sharedEnv(), at: Date = new Date()): Promise<Grant[]> {
  const rows = await env.store.list(roleId);
  const out: Grant[] = [];
  for (const g of rows) {
    if (!grantIsLive(g, at) || !matcher(g)) continue;
    out.push(await revokeGrant(g.id, by, env, at));
  }
  return out;
}

// ---------------------------- the default environment ----------------------------

let shared: ToolEnv | undefined;

/**
 * The process-wide environment used by every §13.4 helper when the caller does not pass one.
 * Lazily built over `MemoryGrantStore`, which means a process that never wired a database
 * starts with **zero** live grants — the deny-by-default state, not an accident.
 */
export function sharedEnv(): ToolEnv {
  if (!shared) shared = new DefaultToolEnv(new MemoryGrantStore());
  return shared;
}

/** Replace the default environment (routes and commands do this once, at startup). */
export function useSharedEnv(next: ToolEnv): ToolEnv {
  shared = next;
  return next;
}
