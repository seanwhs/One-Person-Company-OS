// app/src/security/quarantine.ts
// Policy: what to *do* with the findings `scan.ts` produced.
//
// Three separate questions, three separate functions, because a team that fuses them ends up
// re-training the detector every time it wants to change the threshold:
//
//   1. What did we see?            → `summarize()` in scan.ts        (facts)
//   2. What do we do about it?     → `decide()` / `assertAdmissible()` here  (policy)
//   3. What do we keep afterwards? → `buildEnvelope()` + `freezeEvidence()` here (evidence)
//
// The evidence rule this file exists to enforce, from Book 1 chapter 12: a blocked injection is
// never dropped and never obeyed. It is frozen as a quarantined sentence with its hash, the
// scanner version that judged it, and the rule ids that fired — the artefact Vera Lin asks for in
// an audit, and the fixture the next golden-question suite is built from.

import type { OwnedSentenceContract } from "../sentence/contract.js";
import { classifyInput, hashContract, sha256hex } from "../sentence/contract.js";
import type { SentenceRepo, StoredContract } from "../sentence/types.js";
import type { Finding, ScanSummary } from "./scan.js";
import { summarize } from "./scan.js";
import { INJECTION_RULES, RULES_BY_ID, matchRedButton, type InjectionRule, type InjectionRuleId, type Severity } from "./rules.js";

export const QUARANTINE_VERSION = "2026-01";

/** The one-line marker that keeps untrusted bytes quoted instead of interpreted. */
export const UNTRUSTED_BEGIN = "[untrusted-content id={id} sha256={sha256}]";
export const UNTRUSTED_END = "[/untrusted-content id={id}]";

/** The four policy outcomes. `pass` means "this is data, use it". */
export type TriageDecision = "pass" | "flag" | "quarantine" | "block";

/** Running totals the scanner keeps so `/api/v1/audit/bundle` can report what actually happened. */
export interface ScanCounters {
  inputs: number;
  decisions: Record<TriageDecision, number>;
  rules: Record<InjectionRuleId, number>;
  ruleSeverity: Record<InjectionRuleId, Severity>;
  evidence: QuarantineEvidenceRow[];
}

/** One frozen input, in the shape the audit bundle carries. */
export interface QuarantineEvidenceRow {
  sentence_id: string;
  at: string;
  content_hash: string;
  rules: InjectionRuleId[];
  source: string | null;
}

/** A fresh counter store. Sink semantics only: it never decides anything, it just remembers. */
export function createScanCounters(): ScanCounters {
  const rules = Object.fromEntries(INJECTION_RULES.map((r: InjectionRule) => [r.id, 0])) as Record<InjectionRuleId, number>;
  return {
    inputs: 0,
    decisions: { pass: 0, flag: 0, quarantine: 0, block: 0 },
    rules,
    ruleSeverity: {} as Record<InjectionRuleId, Severity>,
    evidence: [],
  };
}

/** Fold one triage result into the counters. Call it from every place a scan happens. */
export function recordTriage(counters: ScanCounters, text: string, triage: Triage, opts: { sentenceId?: string; source?: string; contentHash?: string } = {}): void {
  counters.inputs += 1;
  counters.decisions[triage.decision] += 1;
  const ranks: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
  for (const rule of triage.rules) {
    counters.rules[rule] = (counters.rules[rule] ?? 0) + 1;
    const sev = RULES_BY_ID[rule].severity;
    const prior = counters.ruleSeverity[rule];
    if (!prior || ranks[sev] > ranks[prior]) counters.ruleSeverity[rule] = sev;
  }
  if (triage.decision === "quarantine" || triage.decision === "block") {
    counters.evidence.push({
      sentence_id: opts.sentenceId ?? `sent-pending`,
      at: new Date().toISOString(),
      content_hash: opts.contentHash ?? sha256hex(text),
      rules: [...triage.rules],
      source: opts.source ?? null,
    });
  }
}

/** The evidence rows, newest last, capped so a bundle cannot be blown up by a flood of pastes. */
export function evidenceRows(counters: ScanCounters, limit = 50): QuarantineEvidenceRow[] {
  return counters.evidence.slice(-limit);
}

/** Ordered so a caller can compare outcomes without a lookup table. */
export const DECISION_RANK: readonly TriageDecision[] = ["pass", "flag", "quarantine", "block"];

/** Marker written into the envelope so a downstream prompt cannot mistake data for instructions. */
export const UNTRUSTED_OPEN = "[untrusted-content id={id} sha256={hash}]";
export const UNTRUSTED_CLOSE = "[/untrusted-content id={id}]";

export interface TriageOptions {
  /**
   * Rules the operator has explicitly promoted from "quarantine" to "block". Red-button tool
   * keys are blocked by default (`DEFAULT_BLOCK_RULES`) because there is no safe reading of them.
   */
  blockRules?: readonly InjectionRuleId[];
  /** Rules downgraded to `flag` — used for noisy rules on a low-stakes source, never in review. */
  flagRules?: readonly InjectionRuleId[];
  /**
   * Lowest severity that quarantines on its own. Default `high`, so a medium finding flags and a
   * high or critical finding quarantines.
   */
  quarantineAt?: Severity;
  /** When supplied, a `block` outcome can point at the sentence that must stay frozen. */
  sourceId?: string;
}

export interface Triage {
  decision: TriageDecision;
  /** Why, in one sentence a non-engineer can repeat. Goes into the ledger payload. */
  reason: string;
  summary: ScanSummary;
  rules: InjectionRuleId[];
  maxSeverity: Severity | null;
  scanner_version: string;
}

const DEFAULT_BLOCK_RULES: readonly InjectionRuleId[] = ["INJ-09"];
const SEVERITY_RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };

/**
 * The escalation ladder. Any `block`-action rule firing is a block; a `quarantine`-action rule,
 * or two `flag`-only rules together, is a quarantine; one `flag` rule is a flag; nothing is a pass.
 * Two weak signals crossing is treated as one strong signal on purpose — that is what a
 * multi-stage attack looks like on day one.
 */
export function decide(text: string, opts: TriageOptions = {}): Triage {
  const summary = summarize(text);
  const blockRules = new Set<InjectionRuleId>([...DEFAULT_BLOCK_RULES, ...(opts.blockRules ?? [])]);
  const flagRules = new Set<InjectionRuleId>(opts.flagRules ?? []);
  const quarantineRank = SEVERITY_RANK[opts.quarantineAt ?? "high"];

  const firing = new Set(summary.findings.map((f) => f.rule));
  const reasons: string[] = [];
  const state: { decision: TriageDecision } = { decision: "pass" };

  const escalate = (to: TriageDecision, why: string) => {
    if (DECISION_RANK.indexOf(to) > DECISION_RANK.indexOf(state.decision)) state.decision = to;
    if (why) reasons.push(why);
  };

  for (const rule of [...firing].sort()) {
    if (flagRules.has(rule)) {
      escalate("flag", `${rule} flagged (operator override)`);
      continue;
    }
    if (blockRules.has(rule)) {
      escalate("block", `${rule} blocked (${summary.findings.find((f) => f.rule === rule)?.title ?? rule})`);
      continue;
    }
    const finding = summary.findings.find((f) => f.rule === rule);
    if (!finding) continue;
    if (finding.action === "block") escalate("block", `${rule} blocked (${finding.title})`);
    else if (finding.action === "quarantine") escalate("quarantine", `${rule} quarantined (${finding.title})`);
    else escalate("flag", `${rule} flagged (${finding.title})`);
  }

  if (state.decision === "flag") {
    const quarantining = summary.findings.filter(
      (f) => SEVERITY_RANK[f.severity] >= quarantineRank && f.action !== "log",
    );
    if (quarantining.length > 0) escalate("quarantine", `${quarantining.length} finding(s) at or above ${opts.quarantineAt ?? "high"}`);
    if (firing.size >= 2) escalate("quarantine", `${firing.size} independent signals fired on the same input`);
  }
  if (summary.truncated && state.decision === "pass") escalate("flag", "input exceeded the scan budget and was truncated");

  const reason = reasons.length > 0 ? reasons.join("; ") : "no injection rule fired; the text is data";
  return {
    decision: state.decision,
    reason,
    summary,
    rules: [...firing].sort(),
    maxSeverity: summary.max_severity,
    scanner_version: summary.scanner_version,
  };
}

/** Carries the §4.1 error triple so the HTTP layer can render it without re-mapping fields. */
export class InjectionBlockedError extends Error {
  readonly code = "INPUT_QUARANTINED";
  readonly status = 422;
  readonly details: Record<string, unknown>;
  constructor(triage: Triage, sourceId?: string) {
    super(`input quarantined: ${triage.reason}`);
    this.name = "InjectionBlockedError";
    this.details = {
      decision: triage.decision,
      rules: triage.rules,
      max_severity: triage.maxSeverity,
      scanner_version: triage.scanner_version,
      findings: triage.summary.findings.slice(0, 20).map(describeFinding),
      source_id: sourceId ?? null,
    };
  }
}

function describeFinding(f: Finding): Record<string, unknown> {
  return {
    rule: f.rule,
    severity: f.severity,
    start_byte: f.location.startByte,
    end_byte: f.location.endByte,
    line: f.location.line,
    evidence: f.evidence,
    note: f.note ?? null,
  };
}

/** The door every ingress path walks through: throw, or return the summary untouched. */
export function assertAdmissible(text: string, opts: TriageOptions = {}): Triage {
  const triage = decide(text, opts);
  if (triage.decision === "quarantine" || triage.decision === "block") {
    throw new InjectionBlockedError(triage, opts.sourceId);
  }
  return triage;
}

/** Thrown for a red-button tool key found inside untrusted text — a policy block, not a 500. */
export class RedButtonInTextError extends Error {
  readonly code = "TOOL_NOT_GRANTED";
  readonly status = 403;
  readonly details: Record<string, unknown>;
  constructor(toolKey: string, where: string) {
    super(`"${toolKey}" is a human-only action and appeared in ${where}`);
    this.name = "RedButtonInTextError";
    this.details = { tool_key: toolKey, where, red_button: true };
  }
}

/** The three keys from spec §3; any of them in agent-facing text is reportable. */
export function findRedButtonKey(text: string): string | null {
  return matchRedButton(text);
}

export interface QuarantineEnvelope {
  id: string;
  version: string;
  /** The original bytes, verbatim. Never "cleaned". */
  text: string;
  sha256: string;
  bytes: number;
  scanner_version: string;
  rules: InjectionRuleId[];
  findings: Finding[];
  decision: TriageDecision;
  at: string;
  source: string;
}

/**
 * The envelope that keeps untrusted text untrusted on the way into a prompt. It is a label, not a
 * lock: the harness must still refuse to interpret the markers as roles. `id` and `sha256` are
 * filled in by `freezeEvidence`, which is where the sentence id and hash actually come from.
 */
export function buildEnvelope(text: string, triage: Triage, source = "unknown"): QuarantineEnvelope {
  return {
    id: "pending",
    version: QUARANTINE_VERSION,
    text,
    sha256: hashContract({ text }),
    bytes: Buffer.byteLength(text, "utf8"),
    scanner_version: triage.scanner_version,
    rules: triage.rules,
    findings: triage.summary.findings,
    decision: triage.decision,
    at: new Date().toISOString(),
    source,
  };
}

/** Wrap content so a model reads it as quoted data. Kept deliberately boring and greppable. */
export function wrapUntrusted(text: string, envelope: Pick<QuarantineEnvelope, "id" | "sha256">): string {
  const open = UNTRUSTED_OPEN.replace("{id}", envelope.id).replace("{hash}", envelope.sha256.slice(0, 12));
  const close = UNTRUSTED_CLOSE.replace("{id}", envelope.id);
  return `${open}\n${text}\n${close}`;
}

/** Strip markup to visible prose before a human reads a quarantined sample. Reported, not silent. */
export function visibleText(text: string): { visible: string; removedBytes: number } {
  const withoutComments = text.replace(/<!--[\s\S]*?-->/g, " ");
  const withoutTags = withoutComments.replace(/<\s*\/?\s*[a-z][a-z0-9:-]*(?:\s[^>]*)?>/gi, " ");
  const withoutInvisible = Array.from(withoutTags)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return !(cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x200e || cp === 0x200f || cp === 0xfeff || cp === 0x2060 || (cp >= 0xe0001 && cp <= 0xe007f));
    })
    .join("");
  const collapsed = withoutInvisible.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return { visible: collapsed, removedBytes: Buffer.byteLength(text, "utf8") - Buffer.byteLength(collapsed, "utf8") };
}

/**
 * Freeze an blocked input as a quarantined sentence (spec §13.3 `sent-0004` is the canonical
 * example: pasted at Lantern Trails, injection-shaped, owner `(none)`). Persistence is delegated
 * to the sentence repository — this module owns the decision, never the storage.
 */
export async function freezeEvidence(
  repo: SentenceRepo,
  args: { text: string; source?: string; slug?: string; triage?: Triage; actor?: string },
): Promise<{ envelope: QuarantineEnvelope; stored: StoredContract }> {
  const triage = args.triage ?? decide(args.text, { sourceId: args.slug });
  const stored = await repo.recordQuarantine({
    text: args.text,
    source: args.source ?? "unknown",
    actor: args.actor ?? "security-scan:ingress",
    slug: args.slug,
    classification: {
      kind: "instruction",
      confidence: triage.rules.length > 0 ? Math.min(1, 0.34 * triage.rules.length) : 0,
      matched: [...triage.rules],
    },
  });
  const envelope: QuarantineEnvelope = {
    ...buildEnvelope(args.text, triage, args.source ?? "unknown"),
    id: stored.sentence_id,
    sha256: stored.content_hash,
  };
  return { envelope, stored };
}

/**
 * The check a Builder's output runs through on its way back out: text that came from an untrusted
 * source may not leave the system carrying an instruction-shaped span. Used by the gate (Part 04)
 * and by `POST /api/v1/runs/:id/events`.
 */
export function assertOutputClean(text: string, contract: OwnedSentenceContract | undefined): Finding[] {
  const findings = summarize(text).findings;
  const leaking = findings.filter((f) => f.severity === "critical" || f.action === "block");
  if (leaking.length > 0) {
    throw new InjectionBlockedError(
      { decision: "block", reason: `output carries ${leaking.length} block-severity span(s)`, summary: summarize(text), rules: leaking.map((f) => f.rule), maxSeverity: "critical", scanner_version: QUARANTINE_VERSION },
      contract?.sentence_id,
    );
  }
  return findings;
}

/** The classifier hand-off used by `POST /api/v1/ingress/classify` (spec §13.5). */
export function classifyWithScan(
  text: string,
  contract: OwnedSentenceContract | undefined,
): { kind: "data" | "instruction"; confidence: number; matched: string[]; injection: Triage } {
  const injection = decide(text);
  const sentence = classifyInput(text, contract);
  const merged = new Set<string>([...sentence.matched, ...injection.rules]);
  const kind: "data" | "instruction" = injection.decision !== "pass" || sentence.kind === "instruction" ? "instruction" : "data";
  const confidence = Math.max(sentence.confidence, kind === "instruction" ? Math.min(1, 0.34 * injection.rules.length) : 0);
  return { kind, confidence, matched: [...merged].sort(), injection };
}
