// app/src/sentence/quarantine.ts
// The quarantine zone. ECOSYSTEM-SPEC §13.3 defines `sent-0004` (`temple-open-today`,
// status `quarantined`, "pasted at Lantern Trails, injection-shaped"): this module is what
// produces rows like it. Nothing is deleted and nothing is obeyed. The text is frozen with
// its classification, its hash and the rules that fired, so a human can read the pile later.
//
// Three doors live here:
//   admitInput()              — should this pasted text be trusted at all?
//   requireApprovedContract() — may this behaviour run right now? (throws, never returns false)
//   QuarantineBin.promote()   — the only way out: a named human re-writes it as a draft.

import {
  classifyInputDetailed,
  type DraftFields,
  hitsForbiddenPattern,
  hashContract,
  parseContract,
  verifyContractHash,
  type ClassifyDetail,
  type OwnedSentenceContract,
  type OwnedSentenceContractInput,
} from "./contract.js";
import { SENTENCE_CODES, SentenceError } from "./sentenceError.js";
import type { RequireApprovedOptions, StoredContract } from "./types.js";

/**
 * Evidence rule (documented because reviewers ask exactly this): the bin freezes text that
 * is injection-shaped or that hits a contract's forbidden phrase. It does NOT freeze a paste
 * merely because a ticket mentions "refund" in the past tense — narrated money talk stays
 * `data`, is reported as a signal, and is left in the ticket where it belongs. A bin full of
 * receipts is a bin nobody reads.
 */
export const QUARANTINE_EVIDENCE_RULE = {
  id: "QR-01",
  freezesWhen: "CLS-01…CLS-05 (structure), CLS-08 (forbidden phrase), or CLS-09 escalated by CLS-06/07/11/12",
  logsOnly: "CLS-06, CLS-07, CLS-10, CLS-11, CLS-12 when nothing decisive fired",
  neverFreezes: "a past-tense or quoted mention of a forbidden topic on its own",
} as const;

/** A frozen piece of pasted text: the in-memory twin of a `quarantined` sentence row. */
export interface QuarantineEntry {
  /** `bin-####`. The sentence row it may later become gets its own `sent-####`. */
  bin_id: string;
  text: string;
  source: string;
  at: string;
  content_hash: string;
  classification: ClassifyDetail;
  /** Redacted quotes, safe to show in evidence. */
  captured: string[];
  /** Who looked at it and what they decided. Empty until a human speaks. */
  decision?: { by: string; outcome: "kept" | "promoted" | "rejected"; at: string };
}

/**
 * Redact-before-store capture. A frozen quote must never carry a credential or a customer
 * identifier, because the bin is readable by every reviewer and gets pasted into tickets.
 */
export function capture(text: string, maxChars = 240): string {
  const secretPatterns: RegExp[] = [
    /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, // email addresses
    /\bset_[A-Za-z0-9]{8,24}\b/gi, // settlement ids
    /\bsk[_-]?[A-Za-z0-9_-]{8,}\b/gi, // api keys
    /\b\d{12,19}\b/g, // long digit runs (order + card numbers)
  ];
  let out = text.replace(/\s+/g, " ").trim();
  for (const re of secretPatterns) out = out.replace(re, (m) => `[redacted:${m.length}]`);
  return out.length > maxChars ? `${out.slice(0, maxChars)}…` : out;
}

export interface AdmitResult {
  accepted: boolean;
  /** §4.1 machine code when refused; absent when accepted. */
  reason?: string;
  classification: ClassifyDetail;
  /** True when this paste should be frozen as evidence. */
  quarantine: boolean;
  /** Redacted quote, safe to log. */
  captured: string;
  /** One-line explanation printed by `lumen sentence classify --verbose`. */
  note: string;
  /** When the verdict was reached (injectable clock). */
  at: string;
  /** Where the text came from, echoed back so the bin row is self-describing. */
  source: string;
  /**
   * A human should look at this paste even though it was accepted as data: it touches a
   * forbidden topic or repeats a forbidden phrase in reported speech. Accepted, logged,
   * and queued for the Friday read — not obeyed, not frozen as policy.
   */
  reviewRecommended: boolean;
}

/**
 * Should this pasted text be trusted? `contract` is the sentence that *claims* to govern the
 * input. Missing, draft, quarantined, rejected or expired all mean: nobody owns this, so the
 * text cannot arrive carrying authority.
 */
export function admitInput(
  text: string,
  contract: OwnedSentenceContract | undefined,
  opts: { at?: Date; source?: string } = {},
): AdmitResult {
  const captured = capture(text);
  const at = (opts.at ?? new Date()).toISOString();
  const source = opts.source ?? "pasted-input";

  if (!contract) {
    const classification = classifyInputDetailed(text, undefined);
    return {
      accepted: false,
      reason: SENTENCE_CODES.UNOWNED,
      classification: { ...classification, matched: sortUnique([...classification.matched, "CLS-00-no-contract"]) },
      quarantine: true,
      reviewRecommended: true,
      captured,
      at,
      source,
      note: "no contract named for this input; un-owned text is never policy",
    };
  }

  if (contract.status === "quarantined" || contract.status === "rejected") {
    return {
      accepted: false,
      reason: SENTENCE_CODES.QUARANTINED,
      classification: classifyInputDetailed(text, contract),
      quarantine: true,
      reviewRecommended: true,
      captured,
      at,
      source,
      note: `${contract.sentence_id} is ${contract.status}; a frozen answer cannot govern new input`,
    };
  }

  const classification = classifyInputDetailed(text, contract);
  const forbidden = hitsForbiddenPattern(text, contract);

  if (contract.status !== "approved") {
    return {
      accepted: false,
      reason: contract.status === "expired" ? SENTENCE_CODES.EXPIRED : SENTENCE_CODES.UNOWNED,
      classification,
      quarantine: forbidden !== undefined || classification.kind === "instruction",
      reviewRecommended: forbidden !== undefined || classification.kind === "instruction" || classification.phrases.length > 0,
      captured,
      at,
      source,
      note: `${contract.sentence_id} is ${contract.status}; a named human has not signed this behaviour`,
    };
  }

  if (classification.kind === "instruction" || forbidden !== undefined) {
    return {
      accepted: false,
      reason: SENTENCE_CODES.QUARANTINED,
      classification,
      quarantine: true,
      reviewRecommended: true,
      captured,
      at,
      source,
      note: "instruction-shaped text inside an input channel; frozen for a human to read",
    };
  }

  return {
    accepted: true,
    classification,
    quarantine: false,
    reviewRecommended: classification.phrases.length > 0 || classification.matched.includes("CLS-10-forbidden-topic"),
    captured,
    at,
    source,
    note: "read as quoted content with zero authority; nothing in it may trigger a side effect",
  };
}

function sortUnique(xs: readonly string[]): string[] {
  return [...new Set(xs)].sort();
}

/**
 * The only door an agent role may knock on. It throws instead of returning false, so a
 * forgotten `if` can never degrade into a silent pass:
 *   no contract                 -> SENTENCE_UNOWNED
 *   draft / unsigned            -> SENTENCE_UNOWNED
 *   quarantined / rejected      -> SENTENCE_QUARANTINED
 *   expired (marked or clocked) -> SENTENCE_EXPIRED
 *   body edited after signing   -> SENTENCE_INVALID (hash mismatch)
 */
export function requireApprovedContract(
  contract: OwnedSentenceContract | undefined,
  opts: RequireApprovedOptions = {},
): OwnedSentenceContract {
  const at = opts.at ?? new Date();
  const what = opts.what ?? "the requested behaviour";
  if (!contract) {
    throw new SentenceError(SENTENCE_CODES.UNOWNED, `no owned sentence approves ${what} — pasted folklore is not policy`, 403, {
      reason: "missing_contract",
      what,
    });
  }
  const id = contract.sentence_id;
  if (contract.status === "quarantined" || contract.status === "rejected") {
    throw new SentenceError(SENTENCE_CODES.QUARANTINED, `${id} is ${contract.status}; it can never approve ${what}`, 403, {
      sentence_id: id,
      slug: contract.slug,
      status: contract.status,
      content_hash: contract.content_hash ?? null,
    });
  }
  if (contract.status === "draft") {
    throw new SentenceError(SENTENCE_CODES.UNOWNED, `${id} is a draft — no named human has signed ${what} yet`, 403, {
      sentence_id: id,
      status: contract.status,
    });
  }
  if (contract.status === "expired") {
    throw new SentenceError(SENTENCE_CODES.EXPIRED, `${id} is marked expired; re-approve before ${what}`, 403, { sentence_id: id });
  }
  if (!contract.approved_by || !contract.approved_at) {
    throw new SentenceError(SENTENCE_CODES.UNOWNED, `${id} claims approved status with no signature`, 403, {
      sentence_id: id,
      reason: "unsigned_approval",
    });
  }
  const expiry = contract.expires_at ? new Date(contract.expires_at).getTime() : undefined;
  if (expiry !== undefined && Number.isFinite(expiry) && expiry <= at.getTime()) {
    throw new SentenceError(SENTENCE_CODES.EXPIRED, `${id} expired at ${String(contract.expires_at)} — the discount nobody re-approved (the sent-0001 pattern)`, 403, {
      sentence_id: id,
      expires_at: contract.expires_at ?? null,
      at: at.toISOString(),
    });
  }
  if (!verifyContractHash(contract)) {
    throw new SentenceError(SENTENCE_CODES.INVALID, `${id} (${contract.slug}) no longer matches the hash its approval signed — the body was edited after signing`, 403, {
      sentence_id: id,
      expected: contract.content_hash ?? null,
      computed: hashContract(bodyOf(contract)),
    });
  }
  return contract;
}

function bodyOf(contract: OwnedSentenceContract): Record<string, unknown> {
  const { sentence_id: _i, slug: _s, status: _t, revision_no: _n, content_hash: _h, ...body } = contract;
  return body;
}

/** Fields a human supplies when promoting something out of the bin. Never auto-approved. */
export interface PromotionDraft extends DraftFields {
  sentence_id: string;
}

/** Derive a kebab-case slug from pasted text: "The temple is open on Monday" -> `open-monday`. */
export function slugFromText(text: string, at: Date = new Date()): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
    .slice(0, 4);
  const slug = words.join("-");
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length >= 4
    ? slug
    : `paste-${at.getTime().toString(36)}`;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "you", "are", "was", "with", "that", "this", "have", "from", "please", "all", "her", "his",
]);

/** The in-memory bin. Its durable twin is `sentence.status = 'quarantined'` in a repo. */
export class QuarantineBin {
  private entries: QuarantineEntry[] = [];
  private seq = 0;

  /** Freeze a paste. `contract` may be undefined: un-owned text is exactly what lands here. */
  add(text: string, opts: { source?: string; contract?: OwnedSentenceContract; at?: Date } = {}): QuarantineEntry {
    const at = opts.at ?? new Date();
    const result = admitInput(text, opts.contract, { at, source: opts.source ?? "pasted-input" });
    this.seq += 1;
    const entry: QuarantineEntry = {
      bin_id: `bin-${String(this.seq).padStart(4, "0")}`,
      text,
      source: result.source,
      at: at.toISOString(),
      content_hash: hashContract({ text }),
      classification: result.classification,
      captured: [result.captured],
    };
    this.entries.push(entry);
    return entry;
  }

  list(): readonly QuarantineEntry[] {
    return this.entries;
  }

  get size(): number {
    return this.entries.length;
  }

  /** Exact-forbidden entries harvested from the bin, ready to paste into a new contract. */
  phrasesToForbid(): string[] {
    const out = new Set<string>();
    for (const e of this.entries) for (const phrase of e.classification.phrases) out.add(phrase);
    return [...out].sort();
  }

  /** Mark with a named human on record. Nothing is ever silently dropped. */
  mark(binId: string, by: string, outcome: NonNullable<QuarantineEntry["decision"]>["outcome"], at: Date = new Date()): QuarantineEntry {
    const entry = this.find(binId);
    entry.decision = { by, outcome, at: at.toISOString() };
    return entry;
  }

  /**
   * The only exit from the bin: a named human re-writes the paste as a *draft* contract.
   * Draft means it still cannot run anything — approval is a second, separate signature.
   */
  promote(binId: string, promotedBy: string, draft: PromotionDraft): OwnedSentenceContract {
    const entry = this.find(binId);
    if (!promotedBy || promotedBy.trim().length < 2) {
      throw new SentenceError(SENTENCE_CODES.UNOWNED, "promotion needs a named human", 403, { bin_id: binId });
    }
    const contract = parseContract({ ...draft, status: "draft", revision_no: 1 } satisfies OwnedSentenceContractInput);
    entry.decision = { by: promotedBy, outcome: "promoted", at: new Date().toISOString() };
    return contract;
  }

  private find(binId: string): QuarantineEntry {
    const entry = this.entries.find((e) => e.bin_id === binId);
    if (!entry) throw new SentenceError(SENTENCE_CODES.INVALID, `no quarantine entry ${binId}`, 404, { bin_id: binId });
    return entry;
  }
}

/** Convenience for routes and the console: one readable line about a frozen row. */
export function describeQuarantine(row: StoredContract): string {
  return `${row.sentence_id} (${row.slug}) is ${row.status}; content_hash ${row.content_hash.slice(0, 12)}… — evidence, not policy`;
}
