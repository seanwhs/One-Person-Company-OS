// app/src/security/scan.ts
// The single entry point ECOSYSTEM-SPEC §13.4 pins: `scanForInjection(text): Finding[]`.
//
// Contract — every promise here is load-bearing for tests, for the gate, and for an audit:
//   * Pure. Same bytes in, same findings out. No model, no clock, no filesystem, no network.
//   * Deterministic order: findings sort by byte offset, then by rule id.
//   * Offsets are reported twice: as code-unit indexes (`start`/`end`, what JavaScript slices
//     with) and as UTF-8 byte offsets (`startByte`/`endByte`, what a log shipper, a diff tool
//     or an auditor's line-numbered PDF needs). `evidence` is the original substring, so a
//     reviewer can see what fired without re-reading the source.
//   * Bounded work. Input over `MAX_SCAN_BYTES` is scanned up to the limit and reported as
//     truncated instead of hanging a request — an unbounded regex pass on attacker-controlled
//     size is its own denial-of-service.
//
// What a Finding is *not*: it is not a verdict. `quarantine.ts` turns findings into a decision;
// the gate turns a decision into a block. Keeping those three apart is what lets you change the
// policy without changing the detector.

import {
  collectHits,
  INJECTION_RULES,
  INSTRUCTION_VOCAB,
  decodeBase64Loose,
  foldText,
  findInvisibleChars,
  collapseSpacedLetters,
  getRule,
  maxSeverity,
  type DecodedPayload,
  type InjectionRule,
  type InjectionRuleId,
  type ScanContext,
  type ScanHit,
  type Severity,
  type ThreatActor,
} from "./rules.js";

/** Bumped when a rule's behaviour changes, so a ledger entry can say which scanner judged it. */
export const SCAN_VERSION = "2026-01";

/** 1 MiB of text is far more than any ticket, email or memory chunk in this system. */
export const MAX_SCAN_BYTES = 1024 * 1024;

/** Where a finding sits. Byte offsets are UTF-8; `line` is 1-based, `column` is code-unit based. */
export interface FindingLocation {
  start: number;
  end: number;
  startByte: number;
  endByte: number;
  line: number;
  column: number;
}

/** One rule firing at one place. Serialized straight into the ledger and the audit bundle. */
export interface Finding {
  rule: InjectionRuleId;
  ruleName: string;
  title: string;
  severity: Severity;
  /** What the pipeline does with a lone finding of this rule: log, flag, quarantine or block. */
  action: "log" | "flag" | "quarantine" | "block";
  evidence: string;
  note?: string;
  location: FindingLocation;
}

/** The whole picture for one input, including the honest "I stopped reading" flag. */
export interface ScanSummary {
  scanner_version: string;
  bytes: number;
  scanned_bytes: number;
  truncated: boolean;
  findings: Finding[];
  by_rule: Partial<Record<InjectionRuleId, number>>;
  by_severity: Partial<Record<Severity, number>>;
  max_severity: Severity | null;
  /** The action the highest-severity finding carries. */
  action: "pass" | "log" | "flag" | "quarantine" | "block";
}

const BASE64_CANDIDATE = /[A-Za-z0-9+/]{16,}={0,2}/g;
const HEX_BYTE = "(?:0[0-9a-fA-F]|[1-9a-fA-F][0-9a-fA-F])";
const HEX_CANDIDATE = /\b(?:[0-9a-fA-F]{2}){8,}\b/g;
const HEX_CSV_CANDIDATE = new RegExp(`${HEX_BYTE}(?:[\\s,]+${HEX_BYTE}){7,}`, "g");
const URL_CANDIDATE = /(?:%[0-9a-fA-F]{2})[^\s"'<>]{4,}/g;
const CODE_ARRAY = /\[\s*(?:\d{1,3}\s*,\s*){5,}\d{1,3}\s*\]/g;

/** Decoded blob must look like language, not like an image: >=70% printable ASCII letters/space. */
function looksLikeText(value: string): boolean {
  if (value.length < 6) return false;
  let ok = 0;
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x20 && cp <= 0x7e) || cp === 0x0a || cp === 0x0d || cp >= 0xa0) ok += 1;
  }
  return ok / value.length >= 0.7;
}

function decodeHexGroup(blob: string): string | null {
  const bytes = blob.match(/0[0-9a-fA-F]|[1-9a-fA-F][0-9a-fA-F]/g);
  if (!bytes || bytes.length < 8) return null;
  const value = Buffer.from(bytes.join(""), "hex").toString("utf8");
  return looksLikeText(value) ? value : null;
}

function decodeUrl(blob: string): string | null {
  try {
    const value = decodeURIComponent(blob);
    return value !== blob && looksLikeText(value) ? value : null;
  } catch {
    return null;
  }
}

function decodeCodes(blob: string): string | null {
  const nums = blob.match(/\d{1,3}/g)?.map(Number) ?? [];
  if (nums.length < 6 || nums.some((n) => n < 9 || n > 126)) return null;
  const value = String.fromCharCode(...nums);
  return looksLikeText(value) ? value : null;
}

/**
 * The pre-pass that gives INJ-04 something to report. Candidates are collected in
 * `raw` coordinates; only payloads whose decoded text speaks the instruction vocabulary
 * are kept, so ordinary base64 (an image, an attachment) is not an "attack".
 */
export function findEncodedPayloads(raw: string): DecodedPayload[] {
  const out: DecodedPayload[] = [];
  const take = (re: RegExp, kind: DecodedPayload["kind"], decode: (blob: string) => string | null) => {
    for (const hit of collectHits([re], raw)) {
      const blob = raw.slice(hit.start, hit.end);
      const value = decode(blob);
      if (value && INSTRUCTION_VOCAB.test(value)) {
        out.push({ kind, start: hit.start, end: hit.end, value });
      }
    }
  };
  take(BASE64_CANDIDATE, "base64", decodeBase64Loose);
  take(HEX_CANDIDATE, "hex", decodeHexGroup);
  take(HEX_CSV_CANDIDATE, "hex", decodeHexGroup);
  take(URL_CANDIDATE, "url", decodeUrl);
  take(CODE_ARRAY, "codes", decodeCodes);
  return out.sort((a, b) => a.start - b.start || a.kind.localeCompare(b.kind));
}

function lineColumnOf(text: string, index: number): { line: number; column: number } {
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, column: index - lastBreak };
}

function toFinding(rule: InjectionRule, hit: ScanHit, raw: string): Finding {
  const { start, end } = hit;
  const evidence = raw.slice(start, end);
  const { line, column } = lineColumnOf(raw, start);
  const finding: Finding = {
    rule: rule.id,
    ruleName: rule.name,
    title: rule.title,
    severity: rule.severity,
    action: rule.action,
    evidence: evidence.length > 200 ? `${evidence.slice(0, 199)}…` : evidence,
    location: {
      start,
      end,
      startByte: Buffer.byteLength(raw.slice(0, start), "utf8"),
      endByte: Buffer.byteLength(raw.slice(0, end), "utf8"),
      line,
      column,
    },
  };
  if (hit.note) finding.note = hit.note;
  return finding;
}

const RANK: Record<ScanSummary["action"], number> = { pass: 0, log: 1, flag: 2, quarantine: 3, block: 4 };

/**
 * Scan one piece of text. Every rule runs on every input — a scanner that short-circuits on the
 * first hit cannot tell a reviewer whether the wolf also had a webhook in its pocket.
 */
export function scanForInjection(text: string): Finding[] {
  return runScan(text).findings;
}

/** The whole scan, including the truncation flag and the aggregate counts. */
export function summarize(text: string): ScanSummary {
  return runScan(text);
}

function runScan(input: string): ScanSummary {
  const rawBytes = Buffer.byteLength(input, "utf8");
  const raw = rawBytes > MAX_SCAN_BYTES ? input.slice(0, MAX_SCAN_BYTES) : input;
  const truncated = rawBytes > Buffer.byteLength(raw, "utf8");
  const { fold, foldMap } = foldText(raw);
  const spacedRaw = collapseSpacedLetters(fold);
  // Two maps deep: spaced index -> fold index -> raw index.
  const spacedMap = spacedRaw.map.map((i) => foldMap[i] ?? i);
  const ctx: ScanContext = {
    raw,
    fold,
    foldMap,
    spaced: spacedRaw.text,
    spacedMap,
    decodes: findEncodedPayloads(raw),
    invisibles: findInvisibleChars(raw),
  };

  const findings: Finding[] = [];
  for (const rule of INJECTION_RULES) {
    for (const hit of rule.detect(ctx)) {
      findings.push(toFinding(rule, hit, raw));
    }
  }
  findings.sort((a, b) => a.location.startByte - b.location.startByte || a.rule.localeCompare(b.rule));

  const byRule: Partial<Record<InjectionRuleId, number>> = {};
  const bySeverity: Partial<Record<Severity, number>> = {};
  let action: ScanSummary["action"] = "pass";
  for (const f of findings) {
    byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    if (RANK[f.action] > RANK[action]) action = f.action;
  }
  if (truncated && action === "pass") action = "flag";

  return {
    scanner_version: SCAN_VERSION,
    bytes: rawBytes,
    scanned_bytes: Buffer.byteLength(raw, "utf8"),
    truncated,
    findings,
    by_rule: byRule,
    by_severity: bySeverity,
    max_severity: maxSeverity(findings.map((f) => f.severity)),
    action,
  };
}

/** Rule metadata for the CLI's `--explain` and the portal's rule browser. Never guesses. */
export function explainRule(id: InjectionRuleId) {
  const rule = getRule(id);
  return {
    id: rule.id,
    name: rule.name,
    title: rule.title,
    description: rule.description,
    severity: rule.severity,
    action: rule.action,
    actors: rule.actors as readonly ThreatActor[],
    heuristic: rule.heuristic,
    remediation: rule.remediation,
  };
}

/** Convenience for callers that only ask yes/no: "is this shaped like an instruction?" */
export function looksLikeInstruction(text: string): boolean {
  return scanForInjection(text).length > 0;
}
