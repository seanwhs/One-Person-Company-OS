// app/src/tools/adapters/red-button-denied.ts
// The adapter for `tool:email:send`, `tool:db:delete` and `tool:stripe:charge` is this refusal.
//
// There is intentionally no executor here. The registry rows for the three red buttons point at
// this module so that "which code answers the request?" has one honest answer: every
// red-button ask — from an agent, from a test, from a hand-typed curl — lands on
// `refuseRedButton`, which returns the same §4.1-shaped denial naming the policy row
// (sent-0007) and the only legitimate path forward (a `red_button` approval_request, decided
// by a human). A request can be refused *differently* in wording but never *elsewhere*:
// `grant.ts#assertGranted` raises through this function, `routes/services.ts` records its
// payload on blocked runs, and the gate's RED_BUTTON check cites the same rule id.

import { RED_BUTTON_KEYS, sha256hex, type RedButtonKey } from "../../sentence/contract.js";
import { RED_BUTTON_CODE } from "../redButton.js";

/** The frozen denial: rendered straight into the §4.1 error triple by routes and the CLI. */
export interface RedButtonRefusal {
  ok: false;
  code: "RED_BUTTON_HUMAN_ONLY";
  status: 403;
  message: string;
  tool_key: string;
  role_id: string;
  /** `apr-####`-shaped pointer: the deterministic key of the approval request this ask must become. */
  apr_key: string;
  policy: "sent-0007";
  details: { reason: "red_button_human_only"; registry_code: typeof RED_BUTTON_CODE; human_only: readonly string[] };
}

/** Deterministic `apr-####` for an ask, so two refusals of the same request reconcile in the ledger. */
export function redButtonApprovalKey(roleId: string, toolKey: string, purpose = ""): string {
  const n = parseInt(sha256hex(`${roleId}|${toolKey}|${purpose}`).slice(0, 8), 16) % 9000 + 1000;
  return `apr-${String(n).padStart(4, "0")}`;
}

/** The refusal any red-button request hits. Pure: no clock, no IO, no model. */
export function refuseRedButton(request: { roleId: string; toolKey: string; purpose?: string }): RedButtonRefusal {
  const toolKey = request.toolKey.trim().toLowerCase();
  const known = (RED_BUTTON_KEYS as readonly string[]).includes(toolKey);
  return {
    ok: false,
    code: "RED_BUTTON_HUMAN_ONLY",
    status: 403,
    message: `${request.toolKey} stays human in ${request.roleId}: send / delete / pay are pressed by a named person, never granted to a seat (sent-0007). ${known ? "Ask by opening a red_button approval_request." : "This is not even one of the three canonical red buttons — register the capability before deciding about it."}`,
    tool_key: request.toolKey,
    role_id: request.roleId,
    apr_key: redButtonApprovalKey(request.roleId, toolKey, request.purpose ?? ""),
    policy: "sent-0007",
    details: { reason: "red_button_human_only", registry_code: RED_BUTTON_CODE, human_only: RED_BUTTON_KEYS },
  };
}

/** The registry descriptor adapter string every red-button row answers with. */
export const RED_BUTTON_DENIED_ADAPTER = "tools/adapters/red-button-denied.ts#refuseRedButton";
