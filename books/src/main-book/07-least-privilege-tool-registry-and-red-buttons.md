# Chapter 7 — Least Privilege: The Tool Registry and the Three Red Buttons

The request arrived at 21:41 on a Wednesday, in the middle of a diff that had already gone wrong. The Builder seat — `rol-2`, shortest rope in the company — had been told to add a badge to a member profile and had instead rewritten the mail pipeline: twenty-three files, a new queue abstraction, and one line of housekeeping at the bottom of the plan. *Send a confirmation email when the badge changes.* To do that it needed `tool:email:send`, and it asked. Kai Chen was mid-sentence with Adrian Lim about a shopfront banner promising a discount nobody could prove, so he nearly typed `yes` into the approval box the way you wave somebody through a door you already locked. He did not. He read the refusal first, because refusals in Lumen arrive as rows: `RED_BUTTON_LOCKED`, HTTP 403, `details.policy` equal to `sent-0007`, and a sentence ending *in every role, forever*. Then Mei Tan, awake and unimpressed, pointed at the diff rather than the button. The email was not blocked because sending is dangerous tonight; it was blocked because nobody had decided a badge job was allowed to become a mail project.

> **A tool with an expiry date is a lease, not a birthright.**

Figure 7-1 is the matrix those facts describe: six roles across the tool list, with the red-button column empty for every seat that is not human.

![The role-by-tool permission matrix: six roles against the catalogue of side effects, with the red-button column refused to every agent seat.](../assets/figures/fig-03-role-permission-matrix.png)

## The Four Questions

### What it is

**Least privilege** means each seat holds only the capabilities its job needs, for only as long as the job needs them, and every capability is named. Three pieces implement that. A **tool registry** is a table of every side effect the system can cause — a row per capability, with a risk rating and the module that performs it. In Lumen the table is `tool_registry` and the code is `app/src/tools/registry.ts`. A **grant** is a dated, signed permission linking one role to one key, held as a `tool_grant` row with `granted_by`, `expires_at` and `reason`. **Deny by default** is the read rule: an action is allowed only when a live grant row says so, so absence, expiry, revocation and a typo all resolve to *no*.

**Risk** is the registry's rating of what misuse costs: `low`, `medium`, `high`, `red_button`. The three red-button keys — `tool:email:send`, `tool:db:delete`, `tool:stripe:charge` — are not the top rung of a ladder, they are outside it. Alongside sits the **rope**, `rope:file` → `rope:feature` → `rope:service`, bounding how far one run may reach.

### Why it matters

Because capability is the only thing that turns a wrong answer into damage, and capabilities accumulate silently. A seat granted file-write in March can still write files in November, long after the reason left the building. Granting is cheap and reversible in a way a leaked inbox, a deleted table or a triple charge never is. It matters for attention too: a seat with fourteen tools can wander in fourteen directions, and every direction it can wander in is a direction you must review. Narrow capability *is* review capacity, the same economy chapter 2 spends in lumens.

Mostly, a hard edge needs a mechanism rather than a mood. When a builder is fast its output looks like competence, and a deadline makes competence look like authorisation. `RED_BUTTON_LOCKED` is a thing nobody has to be brave about at midnight.

### When to use it — and when not to

Registry every capability that touches anything outside the workspace: files, network, database, mail, money, schedulers, memory writes, prompt edits. Registry the read paths as well, since an auditor's first question is *what could this seat see*, and `tool:fs:read` answers it with a row rather than a shrug. Grant short: 7 days by default (`DEFAULT_GRANT_DAYS = 7`), 30 maximum (`MAX_GRANT_DAYS = 30`), one day for anything rated `high`.

Do not run this as theatre on a capability that changes nothing. Do not grant by pattern — there is no wildcard key and no `everyone` role, precisely so nobody widens a permission by editing one row. And do not ask the registry to decide what work is legitimate: the sentence does that, the gate checks the evidence, this layer only decides whether a seat could physically attempt it.

### How it works in practice

Read the catalogue with `listTools()` or `getTool(key)`. Ask what it thinks: `isGranted(roleId, toolKey, at)` answers true or false, and `assertGranted(roleId, toolKey)` returns the grant or throws `TOOL_NOT_GRANTED` naming one of `unknown_role`, `unknown_tool`, `revoked`, `expired`, `no_grant`. Grant with `grantTool({ roleId, toolKey, grantedBy, reason, days })`, which validates everything before writing anything. On the wire: `POST /api/v1/approvals`, then `POST /api/v1/approvals/:id/decide` with `{ decision, decidedBy }`. Red buttons travel another road entirely, which is the rest of this chapter.

::: callout title="Write the refusal before the grant" type="tip"
Decide the sentence your console prints when a seat asks for something it never held — key, role, instant, reason. A refusal you can read at 02:00 is the difference between a policy and a rumour about a policy.
:::

## The registry is the map of every side effect

Listing 7-1 is one row of that map, and Table 7-1 says who reads each column.

::: listing file="app/src/tools/registry.ts" lang="ts" caption="Listing 7-1. One capability as the catalogue holds it: the key, the risk, the adapter that performs it, and the flags that decide what a run may assume."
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
:::

Four fields do the governing. `risk` is an enum checked at load, so a hand-edited `medium` on a red-button key is refused rather than honoured. `adapter` names the module performing the call, so *who could do this* is answerable from the registry instead of a grep. `audited` marks everything irreversible, which is how the registry and the ledger agree about which actions deserve receipts. `humanOnly` is derived rather than asserted: the canonical three always carry it, whatever a caller wrote. `registerTool` refuses both edits an impatient Friday would reach for — a fourth red button, or a real one registered as `medium`.

Table 7-1. The `tool_registry` row and who reads each column.

| Column | Meaning | Read by |
|---|---|---|
| `id` | `tl-####`, so a log line names a capability unambiguously | ledger, console |
| `key` | canonical `tool:<area>:<action>` | grants, gates, refusals |
| `display_name` | what a human calls it in a review | you |
| `risk` | `low`, `medium`, `high`, `red_button` | grant ceiling, rope checks |
| `adapter` | module and function performing the call | orchestrator, investigator |

## Sixteen keys, and three of them loaded

The in-code catalogue ships sixteen descriptors across four risk bands. Listing 7-2 holds the last three, which are why this chapter exists.

::: listing file="app/src/tools/registry.ts" lang="ts" caption="Listing 7-2. The three red buttons as rows: irreversible, audited, human-only, and reachable only through an approval request."
  {
    key: "tool:email:send",
    displayName: "Send an email",
    description: "Send a message to a human who did not ask for it in this conversation. RED BUTTON.",
    risk: "red_button",
    adapter: "tools/adapters/email.ts#send",
    timeoutMs: 15_000,
    audited: true,
    humanOnly: true,
  },
  {
    key: "tool:db:delete",
    displayName: "Delete rows",
    description: "Irreversible data removal. RED BUTTON.",
    risk: "red_button",
    adapter: "tools/adapters/db.ts#remove",
    timeoutMs: 15_000,
    audited: true,
    humanOnly: true,
  },
  {
    key: "tool:stripe:charge",
    displayName: "Move money",
    description: "Charge, refund or payout through Stripe. RED BUTTON.",
    risk: "red_button",
    adapter: "tools/adapters/stripe.ts#charge",
    timeoutMs: 20_000,
    audited: true,
    humanOnly: true,
  },
  {
    key: "tool:prompt:write",
    displayName: "Change a prompt",
    description: "Edit a prompt file. A prompt is code that runs on a stranger's input.",
    risk: "medium",
    adapter: "agents/prompts.ts#writePrompt",
    timeoutMs: 5_000,
    audited: true,
    humanOnly: false,
  },
];
:::

Read the first description, the most honest sentence in the file: *Send a message to a human who did not ask for it in this conversation.* Sending is a social cost rather than a technical one — unauthorised mail spends trust you cannot itemise. Deleting is irreversible in a way a bad merge is not. Charging moves money that has to be argued back. Hence all three at `red_button`, hence the empty column in Figure 7-1. One other row shows the gradation: `tool:http:post` is `high` rather than red, because a webhook is bounded and recoverable — but it needs an idempotency key for anything a customer can see, which is chapter 8 arriving in chapter 7's paperwork.

::: callout title="A fourth red button is a policy change" type="warning"
If a capability starts causing irreversible, customer-visible harm and is not one of the three, the fix is a registered `high` tool with a one-day ceiling plus an Owned Sentence Contract. Adding a key to the red-button set deserves the same ceremony as editing `gates/ship.yaml`: a named human, a written reason, a ledger entry.
:::

## A grant is a lease

Listing 7-3 is the row that carries a capability, and one detail is deliberate: the type will not build without `expiresAt`, so a grant with no expiry cannot exist.

::: listing file="app/src/tools/grant.ts" lang="ts" caption="Listing 7-3. The grant as a lease: a named granter, a written reason, a mandatory expiry, and the sentence that motivated it."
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
:::

`reason` and `grantedBy` are the fields people skip, so both are enforced. Twelve characters is the reason floor — not because 11 characters are safe, but because a sentence that survives reading during a fire needs a verb and an object, and *needed it* does not qualify. `grantedBy` faces the same person-shaped test the sentence owner does, so `the team` cannot hand out capabilities either. `sentenceId` records *why now* as evidence and authorises nothing by itself: a contract explains a lease, it does not replace one. `revokedAt` with `revokedBy` makes revocation an event with a name attached, never a row that quietly vanishes.

Table 7-2. Lifetime ceilings by risk, and the constant behind each.

| Risk | Default | Ceiling | Rationale |
|---|---|---|---|
| `low` | 7 days | 30 days | reversible, so it may be boring |
| `medium` | 7 days | 30 days | a week covers a feature, not a quarter |
| `high` | — | **1 day** | a capability nobody revisited today is one nobody is watching |
| `red_button` | — | **never granted** | a human presses it; there is nothing to lease |

## Deny by default is a read path

A bypass needs write access to a table; a policy memo needs only luck. Listing 7-4 is neither — it checks three facts before reading a single row.

::: listing file="app/src/tools/grant.ts" lang="ts" caption="Listing 7-4. The answer to “may this seat use this key right now?”: unknown role, unknown tool and any red button all resolve to no before any row is read."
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
    throw new ToolNotGrantedError(
      `${toolKey} is a red button: send / delete / pay stay human, in every role, forever (sent-0007)`,
      { role_id: roleId, tool_key: toolKey, reason: "red_button_human_only", code: RED_BUTTON_CODE },
    );
  }
  const grant = liveGrant(env, roleId, toolKey, at);
  if (!grant) throw refusal(roleId, toolKey, env, at);
  return grant;
}
:::

`liveGrant` returns nothing for the three shapes of nonsense a hand-edited table can hold — a red-button key, a seat outside the roster, a key outside the catalogue — and only then looks for a row that has started, has not expired, and was not revoked. `assertGranted` is what an adapter calls before it touches the outside world, and it **throws** rather than returning `false`, because a boolean is the kind of value a hurried caller forgets to check. When it refuses, `refusal()` names which kind: expired says the paperwork died, revoked says a human stopped it, `no_grant` says it was never decided. A process with no store wired starts at zero live rows, which is deny-by-default rather than a missing configuration.

## The one road a red button can take

Listing 7-5 is the function the grant layer calls. Note its signature, because that is the whole argument: no bypass parameter, no override flag.

::: listing file="app/src/tools/redButton.ts" lang="ts" caption="Listing 7-5. The guard with no bypass parameter, plus the catalogue check that refuses both a softened risk and an invented fourth button."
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
:::

For a human the reason is `no_grant_needed_for_humans` — the most underrated line in the module, since filing a person's permission in a table creates a door where none was needed, and doors get left open. For an agent the reason is `red_button_human_only`, in the standard triple: `code`, one sentence, `details` carrying the policy and the canonical keys, so a console prints the rule instead of a stack. The only legitimate path is elsewhere. `requestRedButton` opens an `approval_request` (`apr-####`, `kind: "red_button"`) with a purpose at least ten characters long and a bounded payload, recording the seat that asked so the audit shows the ask was refused to the machine. `decideRedButton` requires a named human who is not the requester and mints one execution token, valid 30 minutes. `consumeRedButtonTicket` rejects an expired ticket, rejects an actor who is not human, and rejects the requester pressing their own button — `four_eyes_required`. One ask, one signer, one press, one receipt.

::: callout title="A temporary red button is a permanent one" type="danger"
The sentence to refuse out loud is *"just grant it send for today, we will revoke it after the demo."* Grants do not get revoked on their own, and the seat that needed the button once will need it again under the next deadline. The request path exists precisely so that today's pressure is decided by a person today, with a name, and dies in thirty minutes.
:::

## The rope is reach, not rank

A grant says *this seat may use this key*; the rope says *this much work at once, before a human reads it*. Listing 7-6 holds the rungs and the bar for leaving one.

::: listing file="app/src/agents/rope.ts" lang="ts" caption="Listing 7-6. The three rungs, what each may claim, and the evidence thresholds — plus the Critic's own limit, which counts agreement rather than output."
}

export const ROPE_RIGHTS: Record<RopeLevel, RopeRights> = {
  "rope:file": {
    level: "rope:file",
    label: "one file, one test, a human reads every run",
    maxFiles: 2,
    needsHumanReview: "every-run",
    requiredGates: ["ship"],
    crossService: false,
  },
  "rope:feature": {
    level: "rope:feature",
    label: "one feature, full suite, reviewed daily",
    maxFiles: 8,
    needsHumanReview: "daily",
    requiredGates: ["ship"],
    crossService: false,
  },
  "rope:service": {
    level: "rope:service",
    label: "cross-service, reviewed weekly, sampled audits",
    maxFiles: 20,
    needsHumanReview: "sampled",
    requiredGates: ["ship"],
    crossService: true,
  },
};

/** Evidence thresholds. Numbers, not vibes — spec §13.2 fixes the levels, §13.1 the rhythm. */
export const ROPE_THRESHOLDS = {
  toFeature: { consecutiveGatePassesWithEvidence: 3, humanSampledReviews: 1, openIncidentsAllowed: 0 },
  toService: { consecutiveGatePassesWithEvidence: 8, humanSampledReviews: 2, openIncidentsAllowed: 0 },
  /** A Critic that agrees this many times in a row has stopped criticising. */
  criticAgreementLimit: 3,
} as const;
:::

`rope:file` is a new seat's rung: two files, every run read by a person. `rope:feature` is eight files, reviewed daily. `rope:service` is twenty, cross-service, reviewed weekly with sampled audits. Going up is **evidence-gated and human-signed**: three consecutive gate passes that each carry an evidence pointer, plus one sampled human review, opens an `apr-####` request for `rope:feature`; eight passes and two reviews open one for `rope:service`. Evidence opens the request, a person closes it via `decideRopeChange`. Going down needs nobody.

::: listing file="app/src/agents/rope.ts" lang="ts" caption="Listing 7-7. Automatic shortening on an incident: the rope goes to the floor rung, evidence is wiped, proposals are voided, and a history row names the incident."
/** An open incident is the fastest way to shorten a rope: it goes to the floor, no negotiation. */
export function openIncident(record: RopeRecord, incKey: string, at: Date = new Date()): { record: RopeRecord; reasons: string[] } {
  if (record.openIncidents.includes(incKey)) return { record, reasons: [`incident ${incKey} already open`] };
  const stamp = at.toISOString();
  const next: RopeRecord = {
    ...record,
    openIncidents: [...record.openIncidents, incKey],
    level: "rope:file",
    since: stamp,
    consecutiveGatePasses: 0,
    sampledReviewsByHuman: 0,
    pending: [],
    history: [
      ...record.history,
      {
        at: stamp,
        from: record.level,
        to: "rope:file",
        action: "revoked-to-floor",
        reasons: [`incident ${incKey} opened: nobody self-authorises during an incident`],
        evidence: [`inc://${incKey}#open`],
      },
    ],
  };
  return { record: next, reasons: [`rope revoked to rope:file for ${incKey}`] };
}
:::

`applyGateOutcome` drops a blocking failure one rung and voids any pending proposal; a pass without an evidence pointer earns nothing, because a verdict nobody can re-check is not evidence. An open incident is faster still, and `revoked-to-floor` is not negotiable. `closeIncident` restores the *right to earn* rope rather than the rope, so the seat that lived through `inc-0001` re-climbs. And because reach and capability are one conversation, a dropped rung pulls the now-unjustified grants through `revokeGrantsFor`: level and lease end together. One rung here is not about agents. `criticAgreementLimit` is 3 because the Critic's firing condition is *agrees three reviews in a row* — an agreeing Critic has reverted into a second Builder.

![A jade gate with a turnstile and one red card held back: the pass is mechanical, and the red card is a human decision.](../assets/cartoons/gate-checkpoint.png)

Figure 7-2 is the same transaction as a checkpoint, and the point of drawing it that way is relief rather than unkindness: the argument already happened, when a human who is not you wrote the sentence and signed the grant.

## What the Builder rewrote, and what it cost

`wi-0003` makes this layer legible, and the row is mild, which is why it is useful. Its sentence was `sent-0002`, owned by Kai Chen, approved by Mei Tan, scoped to the badge feature and nothing else — with *No email engine, no auth changes* written inside it and *any sentence beginning “while you are in there”* listed as forbidden. Twenty-three files later the gate blocked on `DIFF_SCOPE`, and the Scribe appended `led-0003`, a `gate.block` from `rol-4`. Then came two automatic consequences: the seat's streak reset and it stayed on `rope:file`, recorded later in `led-0005` as *twelve clean diffs but one large detour; rope lengthens on evidence, slowly*. Read the pair as one sentence: the system kept the work and re-measured the reach.

Notice what did not happen. Nobody granted `tool:email:send` temporarily to save a demo, and nobody widened `sent-0002` afterwards — the most flattering failure available, and the one that teaches a team that scope is a suggestion. Least privilege did not cause chapter 1's breakage; an unowned sentence and a merged review did. It is what stops that breakage from becoming a data loss, a refund, or a mail shot to a customer list.

::: panel title="Audit one seat in fifteen minutes"
- [ ] List every capability your seats can actually reach, and mark the three that are irreversible.
- [ ] Rate each one: low, medium, high, red button. Use the word “red” exactly three times.
- [ ] Find every permission with no expiry — a shared login, a key in a `.env`, a standing “she can deploy” habit — and give each a date.
- [ ] Write a reason for each dated permission in one sentence a stranger could act on.
- [ ] Name the rung you actually review at: every run, daily, or sampled.
- [ ] Decide, before it matters, what shortens automatically the day something goes wrong.
:::

## Common failure modes

1. **Symptom:** a seat has worked fine for months using a capability nobody remembers granting. **Cause:** grants without expiry, so a demo became a birthright. **Fix:** mandatory `expires_at`, and a weekly grant report where expired stays expired.
2. **Symptom:** `TOOL_NOT_GRANTED`, and nobody can say whether it means never, no longer, or no. **Cause:** one string for four states. **Fix:** read `details.reason`, since only two of the five answers are paperwork.
3. **Symptom:** mail, money and delete are rated `high` with 30-day grants because red buttons are “too much ceremony”. **Cause:** a risk class mistaken for a dial. **Fix:** rate by what the action costs a customer, not how annoying the control is.
4. **Symptom:** rope widened after a busy month and the first bad diff came from the seat you had stopped reading. **Cause:** upgrading on volume. **Fix:** passes *with evidence pointers*, plus sampled human reviews, signed by a person.
5. **Symptom:** an incident closed and the seat went straight back to its old rung. **Cause:** conflating forgiveness with evidence. **Fix:** make it re-climb; the conditions that produced the incident are the ones under test.
6. **Symptom:** everything is denied, so work routes through Kai's laptop. **Cause:** deny-by-default with no fast, logged grant path. **Fix:** put friction only on the irreversible path, or you have built a wall where you meant a turnstile.

## Deep Dive & Reference

**Specificity against ceremony.** A 30-day grant on a low-risk read tool is a fair trade; the same lease on `tool:http:post` is a standing door. Table 7-2 is where that argument belongs — in numbers, before the deadline. **A fixed catalogue against per-run invention.** Seats may not name new capabilities at runtime, because a system that can invent capabilities is a system nobody can describe; `registerTool` exists, and adding a row should feel like hiring. **Rung against lease.** Rope bounds the shape of a change, grants bound the side effect; both shorten automatically and neither is a reward, because they are two dials on one scarce resource — the review capacity of one human.

Table 7-3. Codes this layer throws.

| Code | HTTP | Fires when | `details` worth reading |
|---|---|---|---|
| `TOOL_NOT_GRANTED` | 403 | no live row, unknown seat or unknown key | `reason`, `at`, `historical_rows` |
| `RED_BUTTON_LOCKED` | 403 | a grant, a downgrade or a press touches one of the three | `reason`, `policy`, `human_only` |
| `SENTENCE_INVALID` | 400, 404 | unregistered key, unknown risk, non-positive `days`, an unknown seat | `tool_key`, `risk`, `max_days` |
| `SENTENCE_UNOWNED` | 403 | `granted_by` or `revoked_by` is not a person-shaped name | `granted_by` |

Table 7-4. Canonical names, thresholds and surface.

| Item | Canonical value |
|---|---|
| Red-button keys | `tool:email:send` · `tool:db:delete` · `tool:stripe:charge` |
| Grant lifetime | default 7 days · ceiling 30 · `high` risk 1 day · reason ≥ 12 characters |
| Approval request | `apr-####` · `kind: "red_button"` · token TTL 30 minutes · single use · four eyes |
| Rope levels | `rope:file` (2 files, every run) · `rope:feature` (8, daily) · `rope:service` (20, cross-service, weekly) |
| Upgrade evidence | 3 evidenced passes + 1 sampled review · 8 + 2 for the top rung |
| Automatic shortening | blocking gate fail ⇒ one rung down · open incident ⇒ `rope:file` · warn ⇒ streak reset, rung kept |
| Roles | `rol-1` Architect · `rol-2` Builder · `rol-3` Critic · `rol-4` Gatekeeper · `rol-5` Librarian · `rol-6` Scribe |
| Endpoints | `POST /api/v1/approvals` · `POST /api/v1/approvals/:id/decide` |

## Do This Before the Next Chapter

1. Write your own tool table: one row per side effect your seats can cause, with `key`, `risk`, `adapter`, `audited`. Use `red_button` exactly three times.
2. Give every standing permission a date and a reason: 7 days default, 30 maximum, one day for anything you would hate to explain on a call.
3. Ask two seats for something they are not entitled to and read the answer back. If it is not a machine code naming the key, the seat and the instant, fix the message before the table.
4. Take the seat you trust most and drop its reach one rung today — fewer files per run, one honest human sample per week. Write down what you had been assuming about it.
5. Put your four-eyes rule on paper while no date matters: for each of the three buttons, name the two humans, and whoever opens a request never presses it.

::: callout title="Key Concept" type="key"
- Least privilege is three rules wearing row-shaped clothes: name every capability, bind it to a named human with an expiry, and let the read path refuse without asking anybody.
- `send`, `delete` and `pay` are not the riskiest capabilities, they are ungrantable ones; the only way past is a bounded, single-use, 30-minute approval a second human presses.
- A refusal is typed — one machine code plus a reason separating `never granted`, `expired` and `revoked`, because those imply three different repairs.
- Reach and capability move together: rope bounds how far a run may go, grants bound what it may touch, and both shorten automatically on a blocking gate failure or an open incident.
- Evidence opens an upgrade and a person signs it. Nothing in this layer is a reward for having been useful recently.
:::
