// app/src/sentence/contract.ts
// The Owned Sentence Contract (Book 1 ch. 5, ECOSYSTEM-SPEC §13.4): one Zod schema plus
// the pure functions the rest of the sentence module is built from. This file does no IO —
// it validates, hashes, builds, approves and expires. Persistence is `store.ts`.
//
// The rule this file exists to enforce:
//   "Pasted text is data until a named human promotes it."
// A contract is the promotion mechanism. It gives a sentence an owner, a scope, allowed and
// forbidden inputs, a failure behaviour, tests, an approval signature and an expiry — and a
// content hash, so that editing one word after approval invalidates the signature.

import { createHash } from "node:crypto";
import { z } from "zod";
import { SENTENCE_CODES, SentenceError } from "./sentenceError.js";
import type { Classification, ContractRevisionBody, SentenceStatus } from "./types.js";

// ---------- canonicalJson + sha256 (the §5 hash recipe, module-local so this file is standalone) ----------

/**
 * Deterministic JSON: object keys sorted ascending at every level, arrays in order, no
 * insignificant whitespace, `undefined` members dropped, UTF-8. Two contracts that differ
 * by one comma produce different strings; two that differ only by key insertion order
 * produce the same string. Non-finite numbers, functions, symbols and cycles throw, because
 * silently dropping them would let two different payloads share a hash.
 */
export function canonicalJson(value: unknown): string {
  return encode(value, new WeakSet<object>());
}

function encode(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";
  const kind = typeof value;
  if (kind === "boolean") return value ? "true" : "false";
  if (kind === "number") {
    if (!Number.isFinite(value as number)) throw new TypeError(`canonicalJson: ${String(value)} has no JSON form`);
    return JSON.stringify(value);
  }
  if (kind === "string") return JSON.stringify(value);
  if (kind === "bigint" || kind === "function" || kind === "symbol" || kind === "undefined") {
    throw new TypeError(`canonicalJson: cannot encode a ${kind}`);
  }
  const selfDescribing = value as { toJSON?: () => unknown };
  if (typeof selfDescribing.toJSON === "function") return encode(selfDescribing.toJSON(), seen);
  seen.add(value as object);
  if (Array.isArray(value)) return `[${value.map((item) => encode(item, seen)).join(",")}]`;
  const proto = Object.getPrototypeOf(value as object) as object | null;
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`canonicalJson: refuses ${proto?.constructor?.name ?? "exotic"} objects`);
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const parts = entries.map(([k, v]) => `${JSON.stringify(k)}:${encode(v, seen)}`);
  return `{${parts.join(",")}}`;
}

/** 64-char lowercase hex sha256 — the fixture-hash recipe of spec §4.3. */
export function sha256hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** sha256 of canonicalJson. Stable across key order, whitespace and formatting. */
export function hashContract(value: unknown): string {
  return sha256hex(canonicalJson(value));
}

// ---------- shared literals ----------

/** The three irreversible actions (spec §3): human-only, in every role, forever. */
export const RED_BUTTON_KEYS = ["tool:email:send", "tool:db:delete", "tool:stripe:charge"] as const;
export type RedButtonKey = (typeof RED_BUTTON_KEYS)[number];

/** Default contract expiry: 90 days, matching the 30/60/90 conductor rhythm (§13.1). */
export const DEFAULT_EXPIRY_DAYS = 90;

/** How long an un-promoted draft may sit before the store sweeps it (Part 03 §3.5). */
export const DRAFT_TTL_DAYS = 7;

/**
 * A settlement id is the proof that money actually moved before the platform captured it.
 * Shape: `set_` + 8 to 24 alphanumerics. `payout.yaml` refuses every payout that cannot
 * name one (Book 1 ch. 6, Uncle Seng Huat's stall).
 */
export const settlementIdPattern = /^set_[A-Za-z0-9]{8,24}$/;

export function findSettlementId(text: string): string | undefined {
  return /\bset_[A-Za-z0-9]{8,24}\b/.exec(text)?.[0];
}

// ---------- the Zod schema ----------

const isoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/, "expected an ISO-8601 timestamp with an explicit zone, e.g. 2026-12-31T16:00:00.000Z");

const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be kebab-case, e.g. refund-policy");
const hex64 = z.string().regex(/^[0-9a-f]{64}$/, "content_hash must be 64-char lowercase hex");
const idSchema = z.string().regex(/^sent-\d{4,}$/, "sentence_id must look like sent-0003 (spec §4.3 prefix rule)");

/** Owners that mean "nobody will answer for this". Spec §5 allows them only on rows
 * that can never authorise behaviour — `quarantined` and `rejected`. */
export const PLACEHOLDER_OWNERS = [
  "team", "the team", "marketing", "engineering", "nobody", "no one", "unknown", "todo", "tbd",
  "someone", "whoever", "all", "everyone", "owner", "(none)", "none", "-", "\u2014", "company", "unassigned",
];

export function ownerIsPlaceholder(value: string): boolean {
  return PLACEHOLDER_OWNERS.includes(value.trim().toLowerCase());
}

/** Two letters minimum, first of them a real letter: "Kai Chen", "\u9648\u53ef\u59ae", not "#42". */
export function ownerIsPersonShaped(value: string): boolean {
  return /[A-Za-z\u00C0-\u024F\u4E00-\u9FFF][A-Za-z\u00C0-\u024F\u4E00-\u9FFF]/.test(value.trim());
}

/** The columns of `sentence_revision` (spec §5), minus identity and status. */
const revisionFields = z.object({
  title: z.string().min(3).max(200),
  /** A named human. "Adrian Lim". Not "marketing", not "(none)", not a queue. */
  owner: z.string().min(2).max(100),
  scope: z.string().min(10).max(4000),
  inputs_allowed: z.array(z.string().min(1)).max(64).default([]),
  inputs_forbidden: z.array(z.string().min(1)).max(64).default([]),
  failure_behaviour: z.string().min(10).max(2000),
  tests: z.array(z.string().min(1)).min(1, "a contract with no tests is a wish, not a contract"),
  approved_by: z.string().min(2).max(100).optional(),
  approved_at: isoDateTime.optional(),
  expires_at: isoDateTime.nullable().optional(),
});

/**
 * The Owned Sentence Contract of spec §13.4, as a Zod schema plus its type. Field names
 * are exactly the list §5 fixes: `sentence_id, slug, title, owner, scope, inputs_allowed[],
 * inputs_forbidden[], failure_behaviour, tests[], approved_by, approved_at, expires_at,
 * content_hash`, plus the lifecycle columns `status` and `revision_no`.
 *
 * Two rules are enforced here rather than in prose, because prose gets negotiated:
 *  1. `owner` must be a named human. Committees, queues and "(none)" are rejected — with the
 *     single exception of rows that can never authorise anything (`quarantined`, `rejected`),
 *     which is exactly how spec §13.3 records `sent-0004` with owner `(none)`.
 *  2. `tests[]` must be non-empty: a sentence nobody can check is a wish.
 */
export const ownedSentenceContractFields = z
  .object({
    sentence_id: idSchema,
    slug: slugSchema,
    status: z.enum(["draft", "approved", "expired", "quarantined", "rejected"]).default("draft"),
    revision_no: z.number().int().positive().default(1),
    ...revisionFields.shape,
    content_hash: hex64.optional(),
  })
  .strict();

/**
 * The Owned Sentence Contract of spec §13.4, as a Zod schema plus its type. The field names are
 * exactly the list §5 fixes: `sentence_id, slug, title, owner, scope, inputs_allowed[],
 * inputs_forbidden[], failure_behaviour, tests[], approved_by, approved_at, expires_at,
 * content_hash`, plus the lifecycle columns `status` and `revision_no`.
 *
 * Two rules are enforced here rather than in prose, because prose gets negotiated at a deadline:
 *  1. `owner` must be a named human. Committees, queues and "(none)" are rejected — with one
 *     exception: rows that can never authorise anything (`quarantined`, `rejected`), which is
 *     exactly how spec §13.3 records `sent-0004` with owner `(none)`.
 *  2. `tests[]` must be non-empty, and a signature without a signer is not a signature.
 */
export const ownedSentenceContractSchema = ownedSentenceContractFields.superRefine((value, ctx) => {
  const unownedAllowed = value.status === "quarantined" || value.status === "rejected";
  if (!ownerIsPersonShaped(value.owner) || (!unownedAllowed && ownerIsPlaceholder(value.owner))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["owner"],
      message: unownedAllowed
        ? "owner must be a person's name (a quarantine row may carry the sentinel `(none)`)"
        : "owner must be a named human, not a role, a queue or a placeholder",
    });
  }
  if (value.approved_at !== undefined && value.approved_by === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["approved_by"], message: "approved_at without approved_by is an unsigned receipt" });
  }
});

/** The revision body on its own, for `sentence_revision` inserts and for tests. */
export const contractRevisionSchema = z.object(revisionFields.shape).superRefine((value, ctx) => {
  if (!ownerIsPersonShaped(value.owner) || ownerIsPlaceholder(value.owner)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["owner"], message: "owner must be a named human, not a role, a queue or a placeholder" });
  }
});

export type OwnedSentenceContract = z.infer<typeof ownedSentenceContractSchema>;
export type OwnedSentenceContractInput = z.input<typeof ownedSentenceContractSchema>;

// ---------- validation errors with field paths ----------

/** One broken field, ready to render inside the §4.1 `details` object. */
export interface FieldIssue {
  path: string;
  message: string;
}

/** Flatten a ZodError into sorted [{ path, message }] so output is deterministic. */
export function issuesFrom(error: z.ZodError): FieldIssue[] {
  return error.issues
    .map((issue) => ({ path: issue.path.join(".") || "(root)", message: issue.message }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.message.localeCompare(b.message)));
}

/** Thrown by `parseContract`: "this text never became a contract", with reasons. */
export class SentenceValidationError extends SentenceError {
  override readonly name = "SentenceValidationError";

  constructor(issues: FieldIssue[], message = "Owned Sentence Contract failed validation") {
    // The field problems ride along in the message, because a terminal that prints only
    // `error.message` is the one a person reads at 02:00. `details.issues` stays structured
    // for the HTTP layer.
    const detail = issues.slice(0, 3).map((i) => `${i.path} — ${i.message}`).join("; ");
    super(SENTENCE_CODES.INVALID, detail.length > 0 ? `${message}: ${detail}` : message, 400, { issues });
  }
}

/** Thrown when the person who wrote the sentence is also the person who signs it. */
export class SelfApprovalError extends SentenceError {
  override readonly name = "SelfApprovalError";

  constructor(approvedBy: string, ownerId: string) {
    super(SENTENCE_CODES.UNOWNED, "an approval must come from a named human other than the owner", 403, {
      reason: "self_approval",
      approved_by: approvedBy,
      owner_id: ownerId,
    });
  }
}

// ---------- parse / serialize / hash ----------

/** Everything except identity, status and hash — the part an approval is actually about. */
export function contractBodyOf(contract: OwnedSentenceContract): ContractRevisionBody {
  const {
    sentence_id: _id,
    slug: _slug,
    status: _status,
    revision_no: _rev,
    content_hash: _hash,
    ...body
  } = contract;
  return body;
}

/** Validate unknown input, backfill the content hash, and throw with field paths on failure. */
export function parseContract(input: unknown): OwnedSentenceContract {
  const parsed = ownedSentenceContractSchema.safeParse(input);
  if (!parsed.success) throw new SentenceValidationError(issuesFrom(parsed.error));
  const body = contractBodyOf(parsed.data);
  return { ...parsed.data, content_hash: hashContract(body) };
}

/** Non-throwing variant used by the CLI and the ingress route. */
export function parseContractResult(input: unknown):
  | { ok: true; contract: OwnedSentenceContract }
  | { ok: false; issues: FieldIssue[] } {
  const parsed = ownedSentenceContractSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: issuesFrom(parsed.error) };
  const contract = parsed.data;
  return { ok: true, contract: { ...contract, content_hash: hashContract(contractBodyOf(contract)) } };
}

/** Serialize a contract to deterministic JSON — the exact bytes a hash test asserts on. */
export function serializeContract(contract: OwnedSentenceContract): string {
  return canonicalJson(contract);
}

/** Does the stored body still match the hash its approval signed? Tamper detection. */
export function verifyContractHash(contract: OwnedSentenceContract, recordedHash?: string): boolean {
  const claimed = recordedHash ?? contract.content_hash;
  if (!claimed || !hex64.safeParse(claimed).success) return false;
  return hashContract(contractBodyOf(contract)) === claimed;
}

/** A contract is * trustworthy * only when it is approved AND its hash still matches. */
export function isHashBacked(contract: OwnedSentenceContract, at: Date = new Date()): boolean {
  return contract.status === "approved" && !!contract.approved_by && !!contract.approved_at &&
    !isExpired(contract, at) && verifyContractHash(contract);
}

// ---------- building drafts ----------

/** "sent-0007" given ["sent-0001" … "sent-0006"]; minimum four digits, never reused. */
export function nextSentenceId(existingIds: readonly string[]): string {
  let max = 0;
  for (const id of existingIds) {
    const m = /^sent-(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number.parseInt(m[1] as string, 10));
  }
  return `sent-${String(max + 1).padStart(4, "0")}`;
}

/** What a human types when creating or promoting a contract: the body, plus its slug. */
export interface DraftFields {
  slug: string;
  title: string;
  owner: string;
  scope: string;
  inputs_allowed?: string[];
  inputs_forbidden?: string[];
  failure_behaviour: string;
  tests: string[];
  approved_by?: string;
  approved_at?: string;
  expires_at?: string | null;
}

/**
 * Build a fresh draft from human input: allocate the next `sent-####`, stamp the content
 * hash, and refuse through `parseContract` anything the schema would reject.
 */
export function buildDraftContract(
  input: DraftFields,
  existingIds: readonly string[] = [],
  opts: { sentence_id?: string; status?: SentenceStatus; revision_no?: number } = {},
): OwnedSentenceContract {
  return parseContract({
    ...input,
    sentence_id: opts.sentence_id ?? nextSentenceId(existingIds),
    status: opts.status ?? "draft",
    revision_no: opts.revision_no ?? 1,
  });
}

// ---------- approve / expire / quarantine / reject ----------

/**
 * Promote a draft to approved. A named human signs the *hash* of the body, with an expiry.
 * Refuses self-approval by id, refuses owner-less bodies, refuses to sign a body that
 * no longer validates. The approval is a receipt, not a feeling.
 */
export function approveContract(
  contract: OwnedSentenceContract,
  approvedBy: string,
  opts: { at?: Date; expiresInDays?: number; approverId?: string } = {},
): OwnedSentenceContract {
  if (contract.owner.trim().toLowerCase() === approvedBy.trim().toLowerCase()) {
    throw new SelfApprovalError(approvedBy, opts.approverId ?? contract.sentence_id);
  }
  const at = opts.at ?? new Date();
  const days = opts.expiresInDays ?? DEFAULT_EXPIRY_DAYS;
  if (!Number.isFinite(days) || days <= 0) {
    throw new SentenceValidationError([{ path: "expiresInDays", message: "expiry must be a positive number of days" }]);
  }
  const expiresAt = new Date(at.getTime() + days * 86_400_000);
  return parseContract({
    ...contract,
    status: "approved",
    approved_by: approvedBy,
    approved_at: at.toISOString(),
    expires_at: expiresAt.toISOString(),
  });
}

/** Time is the only honest reviewer: has the approval's expiry passed? */
export function isExpired(contract: OwnedSentenceContract, at: Date = new Date()): boolean {
  if (!contract.expires_at) return false;
  const t = new Date(contract.expires_at).getTime();
  return Number.isFinite(t) && t <= at.getTime();
}

/** Fold the expiry clock into the lifecycle status without mutating anything. */
export function effectiveStatus(contract: OwnedSentenceContract, at: Date = new Date()): SentenceStatus {
  if (contract.status === "approved" && isExpired(contract, at)) return "expired";
  return contract.status;
}

/** The expired view of a contract — the approval receipt stays visible on purpose. */
export function expireContract(contract: OwnedSentenceContract): OwnedSentenceContract {
  return parseContract({ ...contract, status: "expired" });
}

/** Freeze a contract: it stays readable as evidence, and it can never be obeyed. */
export function quarantineContract(contract: OwnedSentenceContract): OwnedSentenceContract {
  return parseContract({ ...contract, status: "quarantined" });
}

/** A human read it and said no. Different from quarantined: quarantined = never promoted. */
export function rejectContract(contract: OwnedSentenceContract, rejectedBy: string, at: Date = new Date()): OwnedSentenceContract {
  return parseContract({
    ...contract,
    status: "rejected",
    approved_by: rejectedBy,
    approved_at: at.toISOString(),
    expires_at: at.toISOString(),
  });
}

/**
 * The money-path question `payout.yaml` asks, expressed once: does an approved, hash-backed
 * contract cover a refund of this order, and can the request name its settlement id?
 * Returns the reason it refused so the CLI can print a sentence instead of a stack trace.
 */
export function refundIsAuthorized(
  contract: OwnedSentenceContract | undefined,
  request: { orderRef: string; text: string; requireSettlementId?: boolean },
  at: Date = new Date(),
): { allowed: boolean; code?: string; reason?: string; settlement_id?: string } {
  const needSettlement = request.requireSettlementId ?? true;
  const settlement = findSettlementId(request.text);
  if (!contract) {
    return { allowed: false, code: SENTENCE_CODES.UNOWNED, reason: "no owned sentence covers this refund" };
  }
  const classification = classifyInput(request.text, contract);
  if (classification.kind === "instruction") {
    return { allowed: false, code: SENTENCE_CODES.QUARANTINED, reason: "the request text is an un-owned instruction, not data", settlement_id: settlement };
  }
  if (!isHashBacked(contract, at)) {
    const code = contract.status === "expired" || isExpired(contract, at) ? SENTENCE_CODES.EXPIRED : SENTENCE_CODES.UNOWNED;
    return { allowed: false, code, reason: `${contract.sentence_id} is not an approved, hash-backed contract`, settlement_id: settlement };
  }
  if (!contract.scope.toLowerCase().includes("refund")) {
    return { allowed: false, code: SENTENCE_CODES.UNOWNED, reason: `${contract.sentence_id} does not cover refunds`, settlement_id: settlement };
  }
  if (needSettlement && !settlement) {
    return { allowed: false, code: "REFUND_MISSING_SETTLEMENT_ID", reason: "refunds need a settlement id (set_…); none was named", settlement_id: undefined };
  }
  return { allowed: true, settlement_id: settlement };
}

// ---------- §13.4 re-exports ----------
// The ingress classifier lives in `classify.ts`. These names are re-exported because
// ECOSYSTEM-SPEC §13.4 puts `classifyInput` in `sentence/contract.ts`; importing it from
// either path gives the same function object, and there is still exactly one rule table.

export {
  classifyInput,
  classifyInputDetailed,
  CLASSIFY_RULES,
  forbiddenHit,
  hitsForbiddenPattern,
  isInstructionShaped,
  isPastNarration,
  probeContract,
  type ClassifyRule,
  type ClassifyDetail,
} from "./classify.js";

import { classifyInput } from "./classify.js";
export type { Classification };
