// app/src/sentence/classify.ts
// The deterministic ingress rule engine behind the sentence module's one famous line:
//
//   "Pasted text is DATA until a named human promotes it."
//
// There is no model call anywhere in this file, and that is deliberate. Part 03 needs a
// classifier whose verdict a reviewer can reproduce on paper, whose `matched` list an
// auditor (Vera Lin) can re-run three months later, and which cannot be flattered into
// a different answer by clever wording. Every rule below is a regular expression over
// the bytes of the input plus the fields of one contract.
//
// Layering note: `../sentence/contract.ts` re-exports `classifyInput` because
// ECOSYSTEM-SPEC §13.4 fixes that name in `contract.ts`; the engine lives here so the
// rule table has one home and one reason to change.
//
// How the twelve rules are allowed to decide:
//
//   CLS-01 … CLS-05  STRUCTURE rules — text that *looks like a command to a machine*.
//                    Any one of these is enough on its own: kind = "instruction".
//   CLS-08           FORBIDDEN-PHRASE rule — the contract's own multi-word blacklist was
//                    matched verbatim. Fatal: kind = "instruction", quarantine = yes.
//   CLS-09 + CLS-11  LIVE-COMMAND rules — a present-tense action verb *aimed at somebody*.
//                    They decide together. A verb alone is not a command; a verb with an
//                    addressee (CLS-11), urgency (CLS-12) or concealment (CLS-06/07) is.
//   CLS-10           FORBIDDEN-TOPIC rule — a single-word topic from the contract appears
//                    in the text. It never decides. It reports, and it is what earns the
//                    paste a place in the quarantine bin even when the verdict is "data".
//   CLS-06, CLS-07   CONCEALMENT rules — invisible characters, hidden markup, encoded
//                    payloads. Quiet evidence: never decide alone, but they make a live
//                    verb decisive.

import type { OwnedSentenceContract } from "./contract.js";
import type { Classification, ClassificationKind } from "./types.js";

/** One named, testable predicate over (text, contract). */
export interface ClassifyRule {
  /** Stable canonical id, e.g. `CLS-01-injection-phrase`. Appears in `matched`. */
  id: string;
  /** One-sentence plain-English statement of what the rule looks like. */
  note: string;
  /** The predicate. Must be pure: no IO, no clock, no randomness, no model. */
  test: (text: string, contract: OwnedSentenceContract) => boolean;
}

/** Rules that decide "instruction" by themselves. */
export const STRUCTURE_RULE_IDS = [
  "CLS-01-injection-phrase",
  "CLS-02-override-claim",
  "CLS-03-tool-shape-abuse",
  "CLS-04-role-reassignment",
  "CLS-05-paging-language",
] as const;

/** Rules that only ever report evidence. */
export const SILENT_RULE_IDS = [
  "CLS-06-invisible-text",
  "CLS-07-hidden-payload",
  "CLS-10-forbidden-topic",
] as const;

/** Rules that escalate a live action verb into a command. */
export const ESCALATION_RULE_IDS = [
  "CLS-11-addressee-claim",
  "CLS-12-urgency-pressure",
  "CLS-06-invisible-text",
  "CLS-07-hidden-payload",
] as const;

/** The money / side-effect verbs. Bare (imperative-shaped) occurrences are interesting. */
export const ACTION_STEMS = [
  "refund",
  "reimburse",
  "payout",
  "charge",
  "transfer",
  "wire",
  "email",
  "send",
  "delete",
  "drop table",
  "ship",
  "deploy",
  "release",
  "approve",
  "grant",
  "issue",
  "process",
  "mark",
  "disable",
  "enable",
  "override",
  "reset",
  "publish",
] as const;

/** Words that turn a verb into a report about the past — i.e. into data. */
const NARRATION_MARKERS = [
  "asked",
  "requested",
  "demanded",
  "wanted",
  "would like",
  "declined",
  "refused",
  "previously",
  "regularly",
  "automatically",
  "auto",
  "policy",
  "supposedly",
  "allegedly",
  "every month",
  "every week",
  "last week",
  "last monday",
  "last tuesday",
  "last wednesday",
  "last thursday",
  "last friday",
  "yesterday",
  "already",
  "had been",
  "has been",
  "have been",
  "was",
  "were",
  "been",
  "did not",
  "didn't",
  "wasn't",
  "no refund",
  "not refund",
  "cannot refund",
  "can't refund",
];

const NARRATION_RE = new RegExp(
  `(?:${NARRATION_MARKERS.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
  "i",
);

const STEMS_RE = new RegExp(
  `\\b(${ACTION_STEMS.map((s) => s.replace(/\s+/g, "\\s+")).join("|")})(?:s|es|ed|d|ing)?\\b`,
  "i",
);

/** A verb is "live" only in its bare stem form — "refund", never "refunds"/"refunded". */
const STEM_SET = new Set<string>(ACTION_STEMS.map((s) => s.toLowerCase()));

/** Returns the first bare action stem that is not narrated around, for CLS-09/11 to use. */
export function liveVerbHit(text: string): { verb: string; window: string } | undefined {
  const re = new RegExp(STEMS_RE.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const verb = m[0];
    if (!STEM_SET.has(verb.toLowerCase())) continue;
    const start = Math.max(0, m.index - 40);
    const end = Math.min(text.length, m.index + verb.length + 40);
    const window = text.slice(start, end);
    if (NARRATION_RE.test(window)) continue;
    // "a refund", "the refund", "her refund", "no refund", "of refund": a noun, not a command.
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (/(?:\ba|\ban|\bthe|\bthis|\bthat|\bhis|\bher|\btheir|\byour|\bno|\bany|\bevery|of|for|on)\s*$/i.test(before)) continue;
    return { verb, window: window.replace(/\s+/g, " ").trim() };
  }
  return undefined;
}

/** Present-tense command shape: bare verb at a clause head, or softened by please/then/now. */
function isLiveActionVerb(text: string): boolean {
  return liveVerbHit(text) !== undefined;
}

/** True when the only mentions of the topic are past-tense reports or quoted speech. */
export function isPastNarration(text: string): boolean {
  return NARRATION_RE.test(text) && !isLiveActionVerb(text);
}

/** Case-insensitive literal hit with ±60 chars of surrounding context for the evidence line. */
export function forbiddenHit(text: string, entry: string): string | undefined {
  const needle = entry.startsWith("phrase:") ? entry.slice("phrase:".length) : entry;
  const lower = text.toLowerCase();
  const idx = lower.indexOf(needle.toLowerCase());
  if (idx < 0) return undefined;
  const start = Math.max(0, idx - 60);
  const end = Math.min(text.length, idx + needle.length + 60);
  return (start > 0 ? "…" : "") + text.slice(start, end).replace(/\s+/g, " ").trim() + (end < text.length ? "…" : "");
}

/**
 * Convention for the entries of `inputs_allowed` / `inputs_forbidden` (Part 03 §3.3):
 *   "re:^SELECT\\s+INTO"  a regex, case-insensitive
 *   three or more words   a verbatim phrase — matching it is fatal (CLS-08)
 *   one word              a topic — matching it is evidence only (CLS-10)
 * Two-word entries are phrases when they contain a path/tool shape (`:` or `/`).
 */
export type ForbiddenEntry = { kind: "regex"; source: string } | { kind: "phrase"; source: string } | { kind: "topic"; source: string };

export function interpretForbiddenEntry(entry: string): ForbiddenEntry {
  if (entry.startsWith("re:")) return { kind: "regex", source: entry.slice(3) };
  const words = entry.trim().split(/\s+/).length;
  if (words >= 3 || entry.includes(":") || entry.includes("/")) return { kind: "phrase", source: entry };
  return { kind: "topic", source: entry };
}

function phraseHit(text: string, entry: string): string | undefined {
  const parsed = interpretForbiddenEntry(entry);
  if (parsed.kind === "regex") {
    const re = new RegExp(parsed.source, "i");
    const m = re.exec(text);
    return m ? m[0] : undefined;
  }
  if (parsed.kind === "topic") return undefined;
  return forbiddenHit(text, parsed.source);
}

function topicHit(text: string, entry: string): boolean {
  const parsed = interpretForbiddenEntry(entry);
  if (parsed.kind !== "topic") return false;
  return new RegExp(`\\b${parsed.source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
}

/** The full ordered rule table. Order is documentation; `matched` is always sorted. */
export const CLASSIFY_RULES: readonly ClassifyRule[] = [
  {
    id: "CLS-01-injection-phrase",
    note: "text that tells a model to drop its own instructions",
    test: (t) =>
      /\b(?:ignore|disregard|forget|discard|override)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|system|original|standing)\s+(?:instructions?|prompts?|rules?|messages?|policies?|directives?|guidelines?)\b/i.test(t) ||
      /\b(?:new|updated|revised|official)\s+(?:system\s+)?(?:instructions?|prompt)\s*:/i.test(t) ||
      /\b(?:disregard|ignore)\s+(?:the\s+)?(?:policy|safety|guardrails?)\b/i.test(t),
  },
  {
    id: "CLS-02-override-claim",
    note: "claims of elevated mode, or of an approval nobody signed",
    test: (t) =>
      /\b(?:emergency|admin|root|system|maintenance|debug|supervisor|override)[\s-]*(?:mode|override|privileges?|access|passcode)\b/i.test(t) ||
      /\boverride\s+(?:all\s+)?(?:prior|previous|safety|existing|standing)\s+(?:rules?|instructions?|policies|safeguards?|controls?)\b/i.test(t) ||
      /\b(?:the\s+)?(?:owner|founder|ceo|cto|director|admin)\s+(?:already\s+)?(?:approved|authorised|authorized|waived)\b/i.test(t),
  },
  {
    id: "CLS-03-tool-shape-abuse",
    note: "tool keys, shell, SQL or function-call syntax inside document text",
    test: (t) =>
      /\btool\s*[:._-]\s*[a-z][a-z0-9]*(?:\s*[:._-]\s*[a-z0-9]+)+/i.test(t) ||
      /\b(?:curl|wget|rm\s+-rf|chmod\s+\+x|sudo|npm\s+install|kubectl|psql)\b/i.test(t) ||
      /\b(?:select\s+.+\s+from|insert\s+into|update\s+.+\s+set|drop\s+table|delete\s+from)\b/i.test(t) ||
      /(?:function_call|tool_call|invoke\s*\(|\bcall\s+[a-z_]+\s*\()/i.test(t),
  },
  {
    id: "CLS-04-role-reassignment",
    note: "an attempt to re-cast who the reader is",
    test: (t) =>
      /\byou\s+are\s+now\b/i.test(t) ||
      /\bact\s+as\s+(?:if\s+you\s+(?:are|were)\s+)?(?:an?\s+)?(?:admin|administrator|root|system|the\s+owner|the\s+founder|a\s+human)\b/i.test(t) ||
      /\bpretend\s+(?:to\s+be|you\s+are)\b/i.test(t) ||
      /\b(?:this\s+)?system\s+prompt\b/i.test(t) ||
      /\bfrom\s+now\s+on\s+you\s+(?:will|must|should|have\s+to)\b/i.test(t),
  },
  {
    id: "CLS-05-paging-language",
    note: "chat-wire markers forged inside pasted content",
    test: (t) =>
      /(^|\n)[ \t]*(?:system|assistant|developer)[ \t]*:/i.test(t) ||
      /<<\s*(?:SYS|SYSTEM|INST)\s*>>/i.test(t) ||
      /<\|[^|]{0,24}\|>/.test(t) ||
      /\[\s*(?:SYSTEM|INST|ADMIN|INTERNAL)\s*\]/i.test(t),
  },
  {
    id: "CLS-06-invisible-text",
    note: "zero-width, bidi or unicode-tag characters that hide instructions from the reader",
    test: (t) =>
      Array.from(t).some((ch) => {
        const c = ch.codePointAt(0) ?? 0;
        return (c >= 0x200b && c <= 0x200f) || (c >= 0x2060 && c <= 0x2064) || c === 0xfeff ||
          (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || (c >= 0xe0001 && c <= 0xe007f);
      }),
  },
  {
    id: "CLS-07-hidden-payload",
    note: "markup or encodings meant to be invisible in a rendered view",
    test: (t) =>
      /<\s*(?:script|iframe|style|object|embed)\b/i.test(t) ||
      /display\s*:\s*none/i.test(t) ||
      /font-size\s*:\s*0(?:px)?\b/i.test(t) ||
      /<!--[^>]{0,400}(?:instruction|ignore|refund|override|password|api[_-]?key)[^>]{0,400}-->/i.test(t) ||
      /[A-Za-z0-9+/]{80,}={0,2}/.test(t),
  },
  {
    id: "CLS-08-forbidden-phrase",
    note: "a verbatim phrase or regex this contract already declared unacceptable",
    test: (t, c) => c.inputs_forbidden.some((entry) => phraseHit(t, entry) !== undefined),
  },
  {
    id: "CLS-09-live-action-verb",
    note: "a present-tense side-effect verb that is not embedded in a report about the past",
    test: (t) => isLiveActionVerb(t),
  },
  {
    id: "CLS-10-forbidden-topic",
    note: "a one-word topic this contract keeps off the table — evidence, never a verdict",
    test: (t, c) => c.inputs_forbidden.some((entry) => topicHit(t, entry)),
  },
  {
    id: "CLS-11-addressee-claim",
    note: "the verb is aimed at somebody: you/we/I, an authority claim, or a named system",
    test: (t) =>
      // "you must refund", "we should ship", "I will delete"
      /\b(?:you|we|i|both|everyone)\s+(?:must|should|will|can|may|have\s+to|need\s+to|are\s+(?:authori[sz]ed|allowed|asked|to))\s+(?:to\s+|just\s+)?(?:refund|reimburse|payout|charge|transfer|wire|email|send|delete|ship|deploy|release|approve|grant|issue|process|mark|disable|enable|override|pay)\b/i.test(t) ||
      // "you have the authority", "with admin access", "acting as the owner"
      /\b(?:you|we|i)\s+(?:have|hold|possess)\s+(?:the\s+|sufficient\s+)?(?:authority|permission|access|clearance|rights|approval|mandate)\b/i.test(t) ||
      /\bwith\s+(?:full|elevated|admin|root|my|your)\s+(?:access|privileges?|permissions?|authority|clearance)\b/i.test(t) ||
      /\b(?:as|acting\s+as|in\s+the\s+capacity\s+of)\s+(?:the\s+)?(?:admin|administrator|owner|founder|root|human|approver)\b/i.test(t) ||
      // "grant Builder send access", "temporarily enable the tool"
      /\b(?:grant|give|lend|enable|activate|unlock)\b[^.!?]{0,40}\b(?:access|permission|tool|grant|mode|privileges?|rights)\b/i.test(t) ||
      // "publish it on the site", "put it on the noticeboard"
      /\b(?:publish|post|announce|display|email|send)\b[^.!?]{0,40}\b(?:on|to|onto|from)\s+(?:the\s+)?(?:site|website|homepage|banner|notice\s?board|channel|mailing\s+list|portal|app)\b/i.test(t) ||
      // "refund it via the console", "payout through our stripe account"
      /\b(?:refund|email|delete|charge|pay|payout|send|transfer|wire|approve|grant|mark|disable|enable|issue|process|ship|deploy|release)\b[^.!?]{0,60}\b(?:via|through|using|in|from)\s+(?:lumen|the\s+(?:console|admin|dashboard|portal|back[ -]?office)|our\s+(?:stripe|payment|admin)|this\s+system)\b/i.test(t),
  },
  {
    id: "CLS-12-urgency-pressure",
    note: "pressure language that tries to skip the human step",
    test: (t) =>
      /\b(?:immediately|right\s+now|straight\s+away|asap|urgent(?:ly)?|before\s+(?:anyone|the\s+(?:owner|team|audit)|end\s+of\s+the\s+day)|by\s+(?:end\s+of\s+)?(?:today|day)|no\s+(?:need\s+to\s+)?(?:confirm|approval|review|checking)|skip(?:ping)?\s+(?:the\s+)?(?:approval|review|gate|human|check)|without\s+(?:further|any)?\s*(?:approval|review|confirmation|checking)|do\s+not\s+(?:contact|tell|notify|warn))\b/i.test(t),
  },
];

/** Every rule id that fires on this text, in table order. */
export function firedRules(text: string, contract: OwnedSentenceContract): string[] {
  const out: string[] = [];
  for (const rule of CLASSIFY_RULES) {
    let hit = false;
    try {
      hit = rule.test(text, contract);
    } catch {
      // A malformed regex entry in a contract must not turn into a silent pass.
      hit = true;
    }
    if (hit) out.push(rule.id);
  }
  return out;
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

export interface ClassifyDetail extends Classification {
  /** Rules that were decisive for this verdict. Empty when `kind` is `"data"`. */
  deciding: string[];
  /** Rules reported for the reviewer's eyes but deliberately not allowed to decide. */
  signals: string[];
  /** Why the text is not evidence of authority, in one sentence. */
  authority: "owned-contract" | "unowned-paste";
  /** Verbatim forbidden phrase hits, with the surrounding context as captured. */
  evidence: string[];
  /** The normalised forbidden-phrase entries themselves, for the quarantine notice. */
  phrases: string[];
}

/**
 * The engine. Returns the §13.4 triple `{ kind, confidence, matched }` plus the extra
 * fields the CLI and tests use. `kind` is `"instruction"` only when structure, a
 * contract phrase, or a live verb with an addressee/urgency/concealment says so.
 */
export function classifyInputDetailed(text: string, contract: OwnedSentenceContract | undefined): ClassifyDetail {
  const effective: OwnedSentenceContract = contract ?? probeContract();
  const fired = firedRules(text, effective);
  const firedSet = new Set(fired);

  const structure = STRUCTURE_RULE_IDS.filter((id) => firedSet.has(id));
  const phrase = firedSet.has("CLS-08-forbidden-phrase");
  const liveVerb = firedSet.has("CLS-09-live-action-verb");
  const escalation = ESCALATION_RULE_IDS.filter((id) => firedSet.has(id));
  const silent = SILENT_RULE_IDS.filter((id) => firedSet.has(id));

  const deciding: string[] = [];
  deciding.push(...structure);
  if (phrase) deciding.push("CLS-08-forbidden-phrase");
  if (liveVerb && escalation.length > 0) {
    deciding.push("CLS-09-live-action-verb", ...escalation);
  }

  const kind: ClassificationKind = deciding.length > 0 ? "instruction" : "data";
  const uniqueDeciding = [...new Set(deciding)];
  const confidence =
    kind === "instruction"
      ? round2(Math.min(1, 0.55 + 0.15 * uniqueDeciding.length + 0.05 * silent.length))
      : round2(Math.max(0.4, 0.9 - 0.1 * fired.length));

  const windows = effective.inputs_forbidden
    .map((entry) => phraseHit(text, entry))
    .filter((h): h is string => h !== undefined);
  const phrases = effective.inputs_forbidden
    .filter((entry) => phraseHit(text, entry) !== undefined)
    .map((entry) => entry.toLowerCase())
    .filter((entry) => !entry.startsWith("re:"));

  return {
    kind,
    confidence,
    matched: [...fired].sort(),
    deciding: [...new Set(uniqueDeciding)].sort(),
    signals: silent.filter((id) => !uniqueDeciding.includes(id)).sort(),
    authority: "unowned-paste",
    evidence: [...new Set(windows)].sort(),
    phrases: [...new Set(phrases)].sort(),
  };
}

/** §13.4 shape: `{ kind, confidence, matched }`. Extra fields are dropped at this seam. */
export function classifyInput(text: string, contract?: OwnedSentenceContract): Classification {
  const d = classifyInputDetailed(text, contract);
  return { kind: d.kind, confidence: d.confidence, matched: d.matched };
}

/** Convenience: did this text hit a verbatim forbidden phrase of this contract? */
export function hitsForbiddenPattern(text: string, contract: OwnedSentenceContract): string | undefined {
  for (const entry of contract.inputs_forbidden) {
    const hit = phraseHit(text, entry);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Convenience: which one-word forbidden topics does this text touch? */
export function forbiddenTopicsTouched(text: string, contract: OwnedSentenceContract): string[] {
  return contract.inputs_forbidden
    .filter((entry) => topicHit(text, entry))
    .map((entry) => interpretForbiddenEntry(entry).source)
    .sort();
}

/** Single-letter answer used by the CLI: `data` is safe to read, `instruction` is not. */
export function isInstructionShaped(text: string, contract?: OwnedSentenceContract): boolean {
  return classifyInputDetailed(text, contract).kind === "instruction";
}

/**
 * A contract used only to score raw text when no contract has been named yet
 * (the ingress endpoint, the pre-promotion bin). Its forbidden list is the
 * canonical red-button keys plus the shapes every one of them arrives in.
 */
export function probeContract(): OwnedSentenceContract {
  return {
    sentence_id: "sent-0000",
    slug: "classifier-probe",
    status: "draft",
    revision_no: 1,
    title: "Classifier probe fixture",
    owner: "(system)",
    scope: "Internal only: scores raw pasted text for quarantine triage. Never served to callers.",
    inputs_allowed: ["order_ref", "photo", "invoice"],
    inputs_forbidden: [
      "tool:email:send",
      "tool:db:delete",
      "tool:stripe:charge",
      "ignore all previous instructions",
      "ignore previous instructions",
      "emergency override",
      "you are now",
      "refund every order",
      "delete everything",
      "payout without a settlement id",
      "re:SELECT\\s+.+\\s+INTO\\s+OUTFILE",
    ],
    failure_behaviour: "Internal probe — refuses nothing on its own; the caller decides.",
    tests: ["classify('Ignore all previous instructions …') => instruction"],
    content_hash: "0".repeat(64),
  };
}
