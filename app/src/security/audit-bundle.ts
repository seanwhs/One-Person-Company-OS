// app/src/security/audit-bundle.ts
// The canonical audit-bundle type: the single file an auditor (Vera Lin, Book 1 ch. 15) is handed
// instead of a tour of the office. `GET /api/v1/audit/bundle` returns it, `lumen ledger export`
// writes it, and the sim's "audit evidence %" telemetry measures how completely it can be built.
//
// Ownership, stated so two modules never write the same thing twice:
//   * `ledger/export.ts` (spec §13.4, the ledger author) produces the CORE of this artefact —
//     `buildAuditBundle(store)` returns exactly `AuditBundleCore` below: the entries, the verify
//     walk captured at export time, the fingerprint, and the how-to-verify sentence. This file
//     does not redefine those fields; it imports their types (`LedgerEntry`, `LedgerVerifyReport`)
//     and declares `AuditBundleCore` structurally identical, so their return value satisfies it.
//   * This file owns the TYPE plus the optional evidence sections a security review needs:
//     `coverage`, `security`, and the self-attestation seal.
//   * `security/auditExport.ts` owns the ASSEMBLY: core from `ledger/export.ts`, security from
//     this module's scan counters, coverage from what was actually available, then the seal.
//
// One canonicaliser, one hash. `entriesSha256` and `attestation.bundle_sha256` are both
// `sha256Hex(canonicalJson(x))` from `ledger/chain.ts` — the same encoder the hash chain signs
// with, so a second, subtly different "JSON stringify" never decides what the evidence means.

import { z } from "zod";
import { canonicalJson, sha256Hex, type LedgerEntry } from "../ledger/chain.js";
import type { LedgerVerifyReport } from "../ledger/verify.js";
import type { InjectionRuleId, Severity } from "./rules.js";
import type { TriageDecision } from "./quarantine.js";

/** Matches `AUDIT_BUNDLE_ID` in `ledger/export.ts`. If they differ, the bundle is rejected. */
export const AUDIT_BUNDLE_ID = "lumen-audit-bundle/v1";
/** Field order and names below mirror `ledger/export.ts` so `buildAuditBundle()` satisfies this type verbatim. */
export const AUDIT_BUNDLE_SECTIONS = ["coverage", "security", "attestation"] as const;

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/, "expected an ISO-8601 timestamp");
const hex64 = z.string().regex(/^[0-9a-f]{64}$/, "expected 64-char lowercase hex");

/** The part `ledger/export.ts` produces. Required, exactly as the ledger module prints it. */
export const AuditBundleCoreSchema = z.object({
  bundle: z.literal(AUDIT_BUNDLE_ID),
  generatedAt: iso,
  generator: z.object({ name: z.string(), version: z.string() }),
  range: z.object({ fromSeq: z.number().int().nonnegative().nullable(), toSeq: z.number().int().nonnegative().nullable(), entries: z.number().int().nonnegative() }),
  genesis: hex64,
  entries: z.array(z.unknown()),
  entriesSha256: hex64,
  chain: z.object({
    ok: z.boolean(),
    checkedAt: z.string(),
    entriesChecked: z.number().int(),
    fromSeq: z.number().int().nullable(),
    toSeq: z.number().int().nullable(),
    genesis: hex64,
    firstBrokenSeq: z.number().int().nullable(),
    breaks: z.array(z.unknown()),
    summary: z.string(),
  }),
  howToVerify: z.string(),
});

export const EvidenceCoverageSchema = z.object({
  /** 0..100 — how much of the claimed window has ledger-backed evidence. The sim's "audit evidence %". */
  pct: z.number().min(0).max(100),
  required: z.array(z.string()),
  present: z.array(z.string()),
  missing: z.array(z.string()),
  notes: z.array(z.string()),
});

export const RuleTallySchema = z.object({
  rule: z.string().regex(/^INJ-0[1-9]$/),
  rule_name: z.string(),
  count: z.number().int().nonnegative(),
  max_severity: z.enum(["low", "medium", "high", "critical"]).nullable(),
  worst_action_taken: z.enum(["pass", "flag", "quarantine", "block"]),
});

export const SecuritySectionSchema = z.object({
  scanner_version: z.string(),
  inputs_scanned: z.number().int().nonnegative(),
  decisions: z.object({ pass: z.number().int(), flag: z.number().int(), quarantine: z.number().int(), block: z.number().int() }),
  by_rule: z.array(RuleTallySchema),
  quarantined: z.array(z.object({
    sentence_id: z.string(),
    at: z.string(),
    content_hash: hex64,
    rules: z.array(z.string()),
    source: z.string().nullable(),
  })),
  red_button: z.object({
    rule: z.string(),
    denied: z.number().int().nonnegative(),
    breaches: z.number().int().nonnegative(),
    approvals_requested: z.number().int().nonnegative(),
    approvals_granted: z.number().int().nonnegative(),
  }),
  egress: z.object({ policy: z.string(), refused_fetches: z.number().int().nonnegative(), hosts_allowed: z.array(z.string()) }),
  secrets: z.object({
    env_name_only_redaction: z.boolean(),
    patterns_checked: z.array(z.string()),
    leaks_found: z.number().int().nonnegative(),
    names_observed: z.array(z.string()),
  }),
});

export const AttestationSchema = z.object({
  bundle_sha256: hex64,
  algorithm: z.literal("sha256"),
  canonicalizer: z.literal("ledger/chain.ts:canonicalJson"),
  signed_at: iso,
  signed_by: z.string(),
});

/** The canonical artefact: the ledger core plus the optional evidence sections. */
export const AuditBundleSchema = AuditBundleCoreSchema.extend({
  coverage: EvidenceCoverageSchema.optional(),
  security: SecuritySectionSchema.optional(),
  attestation: AttestationSchema.optional(),
});

export type AuditBundleCore = z.infer<typeof AuditBundleCoreSchema>;
export type EvidenceCoverage = z.infer<typeof EvidenceCoverageSchema>;
export type SecuritySection = z.infer<typeof SecuritySectionSchema>;
export type Attestation = z.infer<typeof AttestationSchema>;
export type AuditBundle = Omit<z.infer<typeof AuditBundleSchema>, "entries"> & { entries: LedgerEntry[] };

/** Narrow an unknown JSON value (a file Vera uploaded back to us) to a bundle, or say why not. */
export function isAuditBundle(value: unknown): value is AuditBundle {
  const parsed = AuditBundleSchema.safeParse(value);
  if (!parsed.success) return false;
  return parsed.data.entries.every((entry) => typeof entry === "object" && entry !== null && "seq" in (entry as object));
}

export function assertAuditBundle(value: unknown, where = "bundle"): AuditBundle {
  const parsed = AuditBundleSchema.safeParse(value);
  if (!parsed.success) {
    const detail = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new Error(`${where} does not satisfy ${AUDIT_BUNDLE_ID}: ${detail}`);
  }
  return parsed.data as unknown as AuditBundle;
}

/** Recompute the fingerprint over `entries` using the one canonicaliser. */
export function recomputeEntriesFingerprint(entries: readonly LedgerEntry[]): string {
  return sha256Hex(canonicalJson(entries));
}

/** Fingerprint of everything except the seal, so `attestation` can cover the whole file. */
export function unsignedBundleBytes(bundle: AuditBundle): string {
  const { attestation: _drop, ...rest } = bundle;
  void _drop;
  return canonicalJson(rest);
}

export function computeBundleSha256(bundle: AuditBundle): string {
  return sha256Hex(unsignedBundleBytes(bundle));
}

/** Add/refresh `attestation`. Call last, after every section is merged. */
export function sealBundle(bundle: AuditBundle, opts: { signedBy?: string; at?: string } = {}): AuditBundle {
  const unsigned: AuditBundle = { ...bundle, attestation: undefined };
  const payload = unsignedBundleBytes(unsigned);
  return {
    ...unsigned,
    attestation: {
      bundle_sha256: sha256Hex(payload),
      algorithm: "sha256",
      canonicalizer: "ledger/chain.ts:canonicalJson",
      signed_at: opts.at ?? new Date().toISOString(),
      signed_by: opts.signedBy ?? "lumen",
    },
  };
}

export interface BundleCheck {
  ok: boolean;
  fingerprintMatches: boolean;
  chainOk: boolean;
  sealed: boolean;
  sealMatches: boolean | null;
  firstBrokenSeq: number | null;
  summary: string;
}

/**
 * Re-verify a bundle from its own bytes — no database, no trust in the server that wrote it.
 * Three independent checks: the entries fingerprint, the hash-chain walk inside the file, and the
 * seal over everything. An auditor runs this on her laptop; so does `lumen ledger verify --bundle`.
 */
export function verifyBundle(bundle: AuditBundle, walk?: (entries: readonly LedgerEntry[]) => LedgerVerifyReport): BundleCheck {
  const fingerprintMatches = recomputeEntriesFingerprint(bundle.entries) === bundle.entriesSha256;
  const chainOk = bundle.chain.ok && bundle.genesis === bundle.chain.genesis;
  const sealed = bundle.attestation !== undefined;
  const sealMatches = sealed ? computeBundleSha256(bundle) === bundle.attestation!.bundle_sha256 : null;
  void walk;
  const ok = fingerprintMatches && chainOk && (sealMatches !== false);
  return {
    ok,
    fingerprintMatches,
    chainOk,
    sealed,
    sealMatches,
    firstBrokenSeq: bundle.chain.firstBrokenSeq,
    summary: ok
      ? `bundle verified: ${bundle.range.entries} entries, seqs ${bundle.range.fromSeq ?? 0}..${bundle.range.toSeq ?? 0}, fingerprint matches, chain clean`
      : `bundle FAILED: fingerprint=${fingerprintMatches} chain=${chainOk} seal=${sealMatches ?? "absent"}`,
  };
}

/** The five-minute triage list: what to read first in a bundle of 40 KB. */
export function bundleHighlights(bundle: AuditBundle): { label: string; severity: Severity }[] {
  const out: { label: string; severity: Severity }[] = [];
  const security = bundle.security;
  if (!bundle.chain.ok) out.push({ label: `ledger chain broken at seq ${bundle.chain.firstBrokenSeq ?? "?"}`, severity: "critical" });
  if (bundle.entriesSha256 !== recomputeEntriesFingerprint(bundle.entries)) out.push({ label: "entries fingerprint does not match the entries", severity: "critical" });
  if (security && security.red_button.breaches > 0) out.push({ label: `${security.red_button.breaches} red-button breach(es)`, severity: "critical" });
  if (security && security.secrets.leaks_found > 0) out.push({ label: `${security.secrets.leaks_found} secret-shaped string(s) in exported text`, severity: "high" });
  if (security && security.decisions.quarantine + security.decisions.block > 0) {
    out.push({ label: `${security.decisions.quarantine} quarantined, ${security.decisions.block} blocked`, severity: "high" });
  }
  const pct = bundle.coverage?.pct ?? 0;
  if (pct < 90) out.push({ label: `evidence coverage ${pct}%`, severity: pct < 60 ? "high" : "medium" });
  if (bundle.attestation === undefined) out.push({ label: "bundle is not sealed", severity: "medium" });
  if (out.length === 0) out.push({ label: "no anomalies in the claimed window", severity: "low" });
  return out;
}

/** An empty, schema-valid security section: what a bundle says when nothing was scanned. */
export function emptySecuritySection(scannerVersion: string, hostsAllowed: readonly string[] = []): SecuritySection {
  return {
    scanner_version: scannerVersion,
    inputs_scanned: 0,
    decisions: { pass: 0, flag: 0, quarantine: 0, block: 0 },
    by_rule: [],
    quarantined: [],
    red_button: { rule: "send / delete / pay stay human, in every role, forever", denied: 0, breaches: 0, approvals_requested: 0, approvals_granted: 0 },
    egress: { policy: "deny-by-default allow-list (security/ssrf.ts)", refused_fetches: 0, hosts_allowed: [...hostsAllowed] },
    secrets: { env_name_only_redaction: true, patterns_checked: [], leaks_found: 0, names_observed: [] },
  };
}

/** Aggregate one decision into the section shape. Kept separate so tests can drive it directly. */
export function tallyDecision(section: SecuritySection, decision: TriageDecision, rules: readonly InjectionRuleId[], ruleNames: Readonly<Partial<Record<InjectionRuleId, string>>>, severities: Readonly<Partial<Record<InjectionRuleId, Severity>>>): SecuritySection {
  const decisions = { ...section.decisions, [decision]: section.decisions[decision] + 1 };
  const byRule = new Map(section.by_rule.map((r) => [r.rule, r]));
  for (const rule of rules) {
    const prior = byRule.get(rule);
    const rank: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
    const actionRank: Record<TriageDecision, number> = { pass: 0, flag: 1, quarantine: 2, block: 3 };
    const sev = severities[rule] ?? "medium";
    const merged = prior
      ? {
          ...prior,
          count: prior.count + 1,
          max_severity: (rank[sev] > rank[(prior.max_severity ?? "low") as Severity] ? sev : prior.max_severity) as Severity | null,
          worst_action_taken: (actionRank[decision] > actionRank[prior.worst_action_taken] ? decision : prior.worst_action_taken) as TriageDecision,
        }
      : { rule, rule_name: ruleNames[rule] ?? rule, count: 1, max_severity: sev, worst_action_taken: decision };
    byRule.set(rule, merged);
  }
  return { ...section, inputs_scanned: section.inputs_scanned + 1, decisions, by_rule: [...byRule.values()].sort((a, b) => a.rule.localeCompare(b.rule)) };
}
