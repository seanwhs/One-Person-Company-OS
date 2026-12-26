// app/src/tools/registry.ts
// The tool registry: every side effect the system can cause, named once, rated once, and
// discoverable. Spec §5 calls the table `tool_registry` (id, key, display_name, risk, adapter)
// and §3 fixes the three red-button keys.
//
// Why a registry instead of a `switch (tool)` in each adapter: an unlisted capability is an
// ungoverned one. If `tool:email:send` is not a row, there is nothing to grant, nothing to
// audit, and nothing for a gate to point at — which is how an agent ends up with a mailbox.
// The registry is also the only place allowed to declare a red button; a tool that reports
// `risk: "red_button"` without being one of the canonical three is rejected by
// `assertToolRisk` so nobody quietly adds a fourth one on a Friday.

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { hashContract, RED_BUTTON_KEYS } from "../sentence/contract.js";
import { SENTENCE_CODES } from "../sentence/sentenceError.js";
import { assertToolRisk, isRedButton, type ActorRef } from "./redButton.js";
import type { ToolEnv, GrantStore } from "./grant.js";

export { RED_BUTTON_KEYS, isRedButton };
export { grantTool, revokeGrant, isGranted, assertGranted, listGrants, refusal, liveGrant, grantIsLive } from "./grant.js";
export { assertToolRisk, assertGrantableTo, RedButtonLockedError, RED_BUTTON_CODE, requestRedButton, decideRedButton, consumeRedButtonTicket } from "./redButton.js";
export type { Grant, GrantRequest, ToolEnv, GrantStore } from "./grant.js";
export { ToolNotGrantedError } from "./grant.js";
export type { ActorRef, RedButtonTicket, RedButtonKey, ActorKind } from "./redButton.js";

export type ToolRisk = "low" | "medium" | "high" | "red_button";

/** One capability the system can be pointed at. */
export interface ToolDescriptor {
  /** Canonical key, `tool:<area>:<action>`. */
  key: string;
  displayName: string;
  description: string;
  risk: ToolRisk;
  /** Module that implements the call, e.g. `tools/adapters/email.ts#sendEmail`. */
  adapter: string;
  /** Seconds the adapter is allowed to take before the run is marked failed. */
  timeoutMs: number;
  /** Whether calling this tool writes to the ledger. Everything irreversible says yes. */
  audited: boolean;
  /** The red buttons are additionally human-only at the type level. */
  humanOnly: boolean;
}

const RISKS: readonly ToolRisk[] = ["low", "medium", "high", "red_button"];

/**
 * The canonical catalogue — exactly the `tool_registry` rows of `db/seed.sql` and
 * `data/fixtures/tool-registry.json` (spec §3, §13.4). One vocabulary everywhere: keys,
 * display names and risk come from the seed, and `tests/canonical-agreement.test.ts` fails the
 * tree if the three sources ever disagree. Values are sample data for the reference
 * implementation. `adapter` points at the module that answers the call: the read side lives in
 * `tools/adapters/` (spec-read, diff-read, context-read); the three red buttons are answered by
 * the refusal guard `red-button-denied.ts#refuseRedButton` — there is no executor to reach.
 */
export const DEFAULT_TOOLS: readonly ToolDescriptor[] = [
  {
    key: "tool:read:code",
    displayName: "Read repository files",
    description: "Read the owned sentence and the files inside its declared scope, read-only.",
    risk: "low",
    adapter: "tools/adapters/spec-read.ts#readSpec",
    timeoutMs: 5_000,
    audited: false,
    humanOnly: false,
  },
  {
    key: "tool:diff:write",
    displayName: "Write a proposed diff",
    description: "Propose a diff for the gated work item. The reference implementation exposes the read side only — a proposed diff is evidence, never an applied change.",
    risk: "low",
    adapter: "tools/adapters/diff-read.ts#readDiff",
    timeoutMs: 10_000,
    audited: false,
    humanOnly: false,
  },
  {
    key: "tool:tests:run",
    displayName: "Run the test suite",
    description: "Execute the project test command and capture the report as an artifact. Seed pointer `tools/tests.ts`: the executor is the run loop itself (vitest), not this package.",
    risk: "low",
    adapter: "tools/tests.ts",
    timeoutMs: 120_000,
    audited: false,
    humanOnly: false,
  },
  {
    key: "tool:http:get",
    displayName: "Fetch an approved URL",
    description: "Read approved, hash-backed context. Uncited context is refused (MEMORY_UNCITED), not summarised.",
    risk: "medium",
    adapter: "tools/adapters/context-read.ts#readApprovedContext",
    timeoutMs: 15_000,
    audited: true,
    humanOnly: false,
  },
  {
    key: "tool:email:send",
    displayName: "Send an email to a customer",
    description: "Send a message to a human who did not ask for it in this conversation. RED BUTTON.",
    risk: "red_button",
    adapter: "tools/adapters/red-button-denied.ts#refuseRedButton",
    timeoutMs: 15_000,
    audited: true,
    humanOnly: true,
  },
  {
    key: "tool:db:delete",
    displayName: "Delete rows from production data",
    description: "Irreversible data removal. RED BUTTON.",
    risk: "red_button",
    adapter: "tools/adapters/red-button-denied.ts#refuseRedButton",
    timeoutMs: 15_000,
    audited: true,
    humanOnly: true,
  },
  {
    key: "tool:stripe:charge",
    displayName: "Charge a card",
    description: "Move money. RED BUTTON.",
    risk: "red_button",
    adapter: "tools/adapters/red-button-denied.ts#refuseRedButton",
    timeoutMs: 20_000,
    audited: true,
    humanOnly: true,
  },
];

/** In-memory catalogue with the same read/write discipline as the SQL one. */
export class ToolCatalog {
  private byKey = new Map<string, ToolDescriptor>();

  constructor(seed: readonly ToolDescriptor[] = DEFAULT_TOOLS) {
    for (const t of seed) this.register(t);
  }

  /** Register or replace a descriptor. Rejects red-button key games and unknown risks. */
  register(tool: ToolDescriptor): ToolDescriptor {
    if (!RISKS.includes(tool.risk)) {
      throw new RegistryError(SENTENCE_CODES.INVALID, `tool ${tool.key} has unknown risk "${tool.risk}"`, 400, { risk: tool.risk });
    }
    assertToolRisk(tool.key, tool.risk);
    if (!/^tool:[a-z0-9-]+:[a-z0-9-]+$/.test(tool.key)) {
      throw new RegistryError(SENTENCE_CODES.INVALID, `tool key "${tool.key}" must look like tool:area:action`, 400, { key: tool.key });
    }
    const canonical = isRedButton(tool.key);
    const descriptor: ToolDescriptor = { ...tool, humanOnly: canonical || tool.humanOnly, risk: canonical ? "red_button" : tool.risk };
    this.byKey.set(descriptor.key, descriptor);
    return descriptor;
  }

  get(key: string): ToolDescriptor | undefined {
    return this.byKey.get(key.trim().toLowerCase());
  }

  list(): ToolDescriptor[] {
    return [...this.byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  }

  /** Fingerprint of the catalogue, recorded with every gate run so "which registry?" is answerable. */
  hash(): string {
    return hashContract(this.list().map((t) => ({ key: t.key, risk: t.risk, humanOnly: t.humanOnly })));
  }
}

export class RegistryError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "RegistryError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** The live catalogue. `setCatalog` exists so tests can start from a clean room. */
let catalog = new ToolCatalog();

export function setCatalog(next: ToolCatalog): ToolCatalog {
  catalog = next;
  return catalog;
}

export function getCatalog(): ToolCatalog {
  return catalog;
}

/** §13.4: `listTools()` — every capability, sorted by key. */
export function listTools(): ToolDescriptor[] {
  return catalog.list();
}

/** §13.4: `getTool(key)` — the descriptor, or undefined for "that capability does not exist". */
export function getTool(key: string): ToolDescriptor | undefined {
  return catalog.get(key);
}

/** §13.4: `registerTool` — add or replace a capability. Red buttons are the one thing it cannot do. */
export async function registerTool(tool: ToolDescriptor, opts: { persist?: (t: ToolDescriptor) => Promise<void> } = {}): Promise<ToolDescriptor> {
  const registered = catalog.register(tool);
  if (opts.persist) await opts.persist(registered);
  return registered;
}

/** Load `data/fixtures/tool-registry.json` if present, else use the built-in catalogue. */
export function loadCatalogFromFile(path: string): ToolDescriptor[] {
  const file = resolve(path);
  if (!existsSync(file)) {
    throw new RegistryError("TOOL_REGISTRY_NOT_FOUND", `no tool registry file at ${file}`, 404, { path: file });
  }
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  const rows: Record<string, unknown>[] = Array.isArray(raw)
    ? (raw as Record<string, unknown>[])
    : (((raw as { tools?: Record<string, unknown>[] }).tools) ?? []);
  return rows.map((r) => {
    const key = String(r.key ?? "");
    const riskRaw = String(r.risk ?? "medium");
    const risk = ((RISKS as readonly string[]).includes(riskRaw) ? riskRaw : "medium") as ToolRisk;
    return catalog.register({
      key,
      displayName: String(r.display_name ?? r.displayName ?? key),
      description: String(r.description ?? ""),
      risk: isRedButton(key) ? "red_button" : risk,
      adapter: String(r.adapter ?? "unimplemented"),
      timeoutMs: Number(r.timeout_ms ?? r.timeoutMs ?? 15_000),
      audited: Boolean(r.audited ?? false),
      humanOnly: isRedButton(key) || Boolean(r.human_only ?? r.humanOnly ?? false),
    });
  });
}

// ---------------------------- the default environment ----------------------------

/**
 * The process-wide environment commands and routes use when the caller does not build its own.
 * `agents/bench.ts` fills `roles()` with the six canonical seats and calls `refreshRoles`.
 */
/** The environment used by every §13.4 helper when the caller does not pass one. */
export class DefaultToolEnv implements ToolEnv {
  label = "default";
  private roleList: ActorRef[] = [];

  constructor(readonly store: GrantStore) {}

  roles(): ActorRef[] {
    return this.roleList;
  }

  refreshRoles(roles: readonly ActorRef[]): void {
    this.roleList = roles.map((r) => ({ ...r }));
  }
}

let installedEnv: ToolEnv | undefined;

/** Install (or replace) the process-wide environment. `src/tools/grant.ts` lazily builds one
 * over `MemoryGrantStore` if nobody installs anything, so a fresh process answers
 * `isGranted(…)` with "no" before a database exists — which is the correct answer. */
export function setDefaultEnv(e: ToolEnv): ToolEnv {
  installedEnv = e;
  return e;
}

/** The installed environment, or a clear error telling the caller to install one. */
export function getConfiguredEnv(): ToolEnv {
  if (!installedEnv) {
    throw new RegistryError(
      SENTENCE_CODES.INVALID,
      "no tool environment installed: call setDefaultEnv(env) at startup (grant.ts's sharedEnv() builds one over MemoryGrantStore)",
      500,
      { reason: "no_tool_env" },
    );
  }
  return installedEnv;
}

/** The three keys, for anything that wants the list rather than the predicate. */
export function redButtonKeys(): readonly string[] {
  return RED_BUTTON_KEYS;
}
