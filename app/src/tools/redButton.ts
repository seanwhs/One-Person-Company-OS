// app/src/tools/redButton.ts
// The three keys that end the world quietly: send, delete, pay.
//
// ECOSYSTEM-SPEC §3 states the rule as a single sentence — "send, delete, pay are human-only,
// in every role, forever" — and §13.2 fixes the identifiers. This file makes that sentence
// un-negotiable in code, in the one place a grant can be created.
//
// Why a *guard module* instead of a flag on each tool row: a row can be edited. Someone will
// eventually "temporarily" flip risk from red_button to medium so a demo can ship (that is
// exactly attacker model A3 in §13.1 — deadline pressure from inside, Damian Koh's pitch).
// The answer here is not a boolean; it is a set of three literal strings checked on the path
// that creates grants, and an error loud enough to page somebody.
//
//   agent role ──grant──► ✗ RED_BUTTON_LOCKED   (cannot be granted, cannot be defaulted,
//                                                 cannot be re-scoped, ever)
//   human      ──press──► ✓ approval_request    (one purpose, one money amount, one use,
//                                                 expires in 30 minutes, ledgered)

import { hashContract, RED_BUTTON_KEYS, sha256hex, type RedButtonKey } from "../sentence/contract.js";

export { RED_BUTTON_KEYS };
export type { RedButtonKey };

/** The loud code. Nothing in the tree returns a quieter one for this condition. */
export const RED_BUTTON_CODE = "RED_BUTTON_LOCKED" as const;

/** How long a human's leave-to-press is valid. One screen, one decision, no standing door. */
export const RED_BUTTON_TICKET_TTL_MINUTES = 30;

export type ActorKind = "human" | "agent";

/** Anything that can hold a grant: a person or one of the six digital roles. */
export interface ActorRef {
  id: string;
  name: string;
  kind: ActorKind;
}

/** Thrown by every red-button refusal. `status` 403 renders into the §4.1 error triple. */
export class RedButtonLockedError extends Error {
  readonly code = RED_BUTTON_CODE;
  readonly status = 403;
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown>) {
    super(message);
    this.name = "RedButtonLockedError";
    this.details = { policy: "sent-0007", human_only: RED_BUTTON_KEYS, ...details };
  }
}

/** Is this key one of the three? Case-insensitive, because YAML drifts. */
export function isRedButton(toolKey: string): toolKey is RedButtonKey {
  const k = toolKey.trim().toLowerCase();
  return (RED_BUTTON_KEYS as readonly string[]).includes(k);
}

/** The one entry point the grant layer calls. It has no bypass parameter, by design. */
export function assertGrantableTo(actor: ActorRef, toolKey: string, grantedBy: string): void {
  if (!isRedButton(toolKey)) return;
  if (actor.kind === "human") {
    // A human does not need a grant to press a button; granting one would only create a door.
    throw new RedButtonLockedError(
      `"${toolKey}" is a red button: a human presses it in the console, it is never written into a grant table`,
      { actor_id: actor.id, tool_key: toolKey, granted_by: grantedBy, reason: "no_grant_needed_for_humans" },
    );
  }
  throw new RedButtonLockedError(
    `"${toolKey}" cannot be granted to agent role ${actor.name} (${actor.id}). send / delete / pay stay human, in every role, forever (sent-0007).`,
    { actor_id: actor.id, actor_kind: actor.kind, tool_key: toolKey, granted_by: grantedBy, reason: "red_button_human_only" },
  );
}

/** Catalogue guard: a tool may not be registered under a red-button key with a softer risk. */
export function assertToolRisk(toolKey: string, risk: string): void {
  if (isRedButton(toolKey) && risk !== "red_button") {
    throw new RedButtonLockedError(
      `tool ${toolKey} must be registered with risk "red_button", not "${risk}"`,
      { tool_key: toolKey, attempted_risk: risk, reason: "risk_downgrade_refused" },
    );
  }
  if (!isRedButton(toolKey) && risk === "red_button") {
    throw new RedButtonLockedError(
      `tool ${toolKey} is not one of the canonical red buttons; do not invent a fourth one here`,
      { tool_key: toolKey, reason: "unknown_red_button", canonical: RED_BUTTON_KEYS },
    );
  }
}

/** Mirrors spec §5 `approval_request` (kind `red_button`, status `pending|approved|rejected`). */
export interface RedButtonTicket {
  /** `apr-####` (spec §4.3). */
  apr_key: string;
  kind: "red_button";
  tool_key: RedButtonKey;
  requested_by: string;
  /** The agent role that wanted this, recorded so the audit shows the ask was denied to it. */
  role_id: string;
  purpose: string;
  /** Bounds: what exactly may happen if a human signs. */
  payload: Record<string, unknown>;
  status: "pending" | "approved" | "rejected";
  requested_at: string;
  decided_by?: string;
  decided_at?: string;
  /** Single-use capability a human may spend. `undefined` until approved. */
  execution_token?: string;
  expires_at?: string;
}

let ticketSeq = 0;

/**
 * A request is the only legitimate path for an agent to cause a red-button action: it asks a
 * named human, it is bounded, it expires, it is spent once, and it never becomes a grant.
 */
export function requestRedButton(
  input: { toolKey: string; requestedBy: string; roleId: string; purpose: string; payload?: Record<string, unknown> },
  opts: { at?: Date; seq?: number } = {},
): RedButtonTicket {
  const at = opts.at ?? new Date();
  if (!isRedButton(input.toolKey)) {
    throw new RedButtonLockedError(
      `"${input.toolKey}" is not a red button; ask for an ordinary grant instead`,
      { tool_key: input.toolKey, canonical: RED_BUTTON_KEYS, reason: "not_a_red_button" },
    );
  }
  if (input.purpose.trim().length < 10) {
    throw new RedButtonLockedError("a red-button request needs a purpose a stranger could read", {
      tool_key: input.toolKey,
      reason: "purpose_too_short",
    });
  }
  ticketSeq = opts.seq !== undefined ? opts.seq : ticketSeq + 1;
  return {
    apr_key: `apr-${String(ticketSeq).padStart(4, "0")}`,
    kind: "red_button",
    tool_key: input.toolKey,
    requested_by: input.requestedBy,
    role_id: input.roleId,
    purpose: input.purpose.trim(),
    payload: input.payload ?? {},
    status: "pending",
    requested_at: at.toISOString(),
  };
}

/** A human decision. Approval issues a single-use token; rejection records the refusal. */
export function decideRedButton(
  ticket: RedButtonTicket,
  decision: "approve" | "reject",
  decidedBy: string,
  opts: { at?: Date } = {},
): RedButtonTicket {
  const at = opts.at ?? new Date();
  if (ticket.status !== "pending") {
    throw new RedButtonLockedError(`${ticket.apr_key} was already ${ticket.status}`, { apr_key: ticket.apr_key, reason: "already_decided" });
  }
  if (decidedBy.trim().length < 2) {
    throw new RedButtonLockedError("a red-button decision needs a named human", { apr_key: ticket.apr_key, reason: "unsigned_decision" });
  }
  if (decidedBy.trim().toLowerCase() === ticket.requested_by.trim().toLowerCase()) {
    throw new RedButtonLockedError("the requester cannot approve their own red button", { apr_key: ticket.apr_key, reason: "self_approval" });
  }
  if (decision === "reject") {
    return { ...ticket, status: "rejected", decided_by: decidedBy, decided_at: at.toISOString() };
  }
  const expiresAt = new Date(at.getTime() + RED_BUTTON_TICKET_TTL_MINUTES * 60_000);
  return {
    ...ticket,
    status: "approved",
    decided_by: decidedBy,
    decided_at: at.toISOString(),
    expires_at: expiresAt.toISOString(),
    execution_token: `rbx-${sha256hex(hashContract({ apr: ticket.apr_key, by: decidedBy, at: at.toISOString() })).slice(0, 24)}`,
  };
}

/** Spend the token. One use, inside the TTL, and never by the requester. */
export function consumeRedButtonTicket(
  ticket: RedButtonTicket,
  spentBy: ActorRef,
  opts: { at?: Date } = {},
): { ok: true; execution: { tool_key: RedButtonKey; apr_key: string; by: string; at: string } } {
  const at = opts.at ?? new Date();
  if (ticket.status !== "approved" || !ticket.execution_token) {
    throw new RedButtonLockedError(`${ticket.apr_key} is not an approved red-button ticket`, {
      apr_key: ticket.apr_key,
      status: ticket.status,
      reason: "not_approved",
    });
  }
  if (at.getTime() > Date.parse(String(ticket.expires_at))) {
    throw new RedButtonLockedError(`${ticket.apr_key} expired at ${String(ticket.expires_at)}; open a new request`, {
      apr_key: ticket.apr_key,
      reason: "ticket_expired",
    });
  }
  if (spentBy.kind !== "human") {
    throw new RedButtonLockedError(`an agent (${spentBy.name}) cannot spend a red-button ticket; a human must press it`, {
      apr_key: ticket.apr_key,
      actor_id: spentBy.id,
      reason: "agent_may_not_press",
    });
  }
  if (spentBy.name.trim().toLowerCase() === ticket.requested_by.trim().toLowerCase()) {
    throw new RedButtonLockedError(`${ticket.apr_key} was requested by ${ticket.requested_by}: a different human must press it`, {
      apr_key: ticket.apr_key,
      reason: "four_eyes_required",
    });
  }
  // The token is deliberately not returned: spending consumes it.
  return { ok: true, execution: { tool_key: ticket.tool_key, apr_key: ticket.apr_key, by: spentBy.name, at: at.toISOString() } };
}

/** The three human names from the cast, so a console can offer "page the founder" quickly. */
export const RED_BUTTON_ESCALATION = ["Kai Chen", "Mei Tan", "Vera Lin"] as const;
