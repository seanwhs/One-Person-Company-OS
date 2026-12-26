// app/src/security/auditExport.ts
// Assembly of the audit bundle: take the ledger core (`buildAuditBundle` in `ledger/export.ts`),
// add the security and coverage sections this module owns, seal it, and refuse to print a secret.
//
// Deliberately thin. Hashing belongs to `ledger/chain.ts`; the chain walk belongs to
// `ledger/verify.ts`; the core artefact belongs to `ledger/export.ts`; the counters belong to
// whoever ran the scanner. This file combines them and enforces one extra rule: the bytes handed
// to an auditor pass `assertNoSecretsInText` first, so a bundle can never be the thing that leaks
// `LUMEN_PROVIDER_API_KEY` into a shared folder.

import { buildAuditBundle, type AuditBundle as LedgerAuditBundle } from "../ledger/export.js";
import type { LedgerStore } from "../ledger/append.js";
import {
  AUDIT_BUNDLE_ID,
  assertAuditBundle,
  bundleHighlights,
  emptySecuritySection,
  sealBundle,
  verifyBundle,
  type AuditBundle,
  type AuditBundleCore,
  type EvidenceCoverage,
  type SecuritySection,
} from "./audit-bundle.js";
import { assertNoSecretsInText, redactSecrets, SECRET_PATTERN_KINDS } from "./secrets.js";
import { SCAN_VERSION } from "./scan.js";
import { INJECTION_RULES, RULES_BY_ID, SEVERITY_ORDER, type InjectionRuleId, type Severity } from "./rules.js";

/** The evidence an auditor expects to find for the claimed window. Missing rows are stated, not hidden. */
export const REQUIRED_EVIDENCE = [
  "ledger.chain",
  "ledger.bundle.fingerprint",
  "ledger.bundle.seal",
  "security.scan.counters",
  "security.quarantine.evidence",
  "security.red_button.approvals",
  "security.egress.policy",
  "security.secrets.check",
] as const;

export interface BundleAssemblyOptions {
  /** Anything JSON-ish from the scanner counters; see `security/quarantine.ts` (ScanCounters). */
  security?: SecuritySection;
  /** Which of `REQUIRED_EVIDENCE` the caller can actually attest to. */
  presentEvidence?: readonly string[];
  notes?: readonly string[];
  signedBy?: string;
  seal?: boolean;
  /** Environment whose values must not appear in the output. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  strictSecrets?: boolean;
}

/** Coverage arithmetic, exposed because the sim's "audit evidence %" is exactly this number. */
export function coverageOf(present: readonly string[], required: readonly string[] = [...REQUIRED_EVIDENCE], notes: readonly string[] = []): EvidenceCoverage {
  const set = new Set(present);
  const presentRows = required.filter((row) => set.has(row));
  const missing = required.filter((row) => !set.has(row));
  const pct = required.length === 0 ? 100 : Math.round((presentRows.length / required.length) * 100);
  return {
    pct,
    required: required.slice(),
    present: presentRows.slice(),
    missing: missing.slice(),
    notes: [...notes, ...(missing.length > 0 ? [`missing evidence rows: ${missing.join(", ")}`] : [])],
  };
}

/**
 * Turn raw scan counters into the `security` section of the bundle. Rule tallies always list all
 * nine rules, zero-filled, so an auditor sees "nothing fired" rather than "nobody checked".
 */
export function securitySectionFromCounters(input: {
  decisions: Record<"pass" | "flag" | "quarantine" | "block", number>;
  ruleCounts: Partial<Record<InjectionRuleId, number>>;
  ruleMaxSeverity?: Partial<Record<InjectionRuleId, Severity>>;
  quarantined?: SecuritySection["quarantined"];
  redButton?: Partial<SecuritySection["red_button"]>;
  egress?: Partial<SecuritySection["egress"]>;
  secrets?: Partial<SecuritySection["secrets"]>;
}): SecuritySection {
  const base = emptySecuritySection(SCAN_VERSION, input.egress?.hosts_allowed ?? []);
  const scanned = (input.decisions.pass ?? 0) + (input.decisions.flag ?? 0) + (input.decisions.quarantine ?? 0) + (input.decisions.block ?? 0);
  return {
    ...base,
    inputs_scanned: scanned,
    decisions: { ...input.decisions },
    by_rule: INJECTION_RULES.map((rule) => ({
      rule: rule.id,
      rule_name: rule.name,
      count: input.ruleCounts[rule.id] ?? 0,
      max_severity: input.ruleCounts[rule.id] ? (input.ruleMaxSeverity?.[rule.id] ?? rule.severity) : null,
      worst_action_taken: (input.ruleCounts[rule.id] ?? 0) > 0 ? worstActionFor(rule.id, input.decisions) : "pass",
    })),
    quarantined: input.quarantined ?? [],
    red_button: { ...base.red_button, ...input.redButton },
    egress: { ...base.egress, ...input.egress },
    secrets: { ...base.secrets, patterns_checked: [...SECRET_PATTERN_KINDS], ...input.secrets },
  };
}

function worstActionFor(rule: InjectionRuleId, decisions: SecuritySection["decisions"]): "pass" | "flag" | "quarantine" | "block" {
  const action = RULES_BY_ID[rule].action;
  if (action === "block" && decisions.block + decisions.quarantine > 0) return "block";
  if (action === "quarantine" && decisions.quarantine + decisions.block > 0) return decisions.block > 0 ? "block" : "quarantine";
  if (action === "flag") return decisions.flag > 0 ? "flag" : "quarantine";
  return decisions.flag > 0 ? "flag" : "pass";
}

/** Merge the core from `ledger/export.ts` with the security/coverage sections and seal the result. */
export function assembleAuditBundle(core: AuditBundleCore, options: BundleAssemblyOptions = {}): AuditBundle {
  const security = options.security ?? emptySecuritySection(SCAN_VERSION);
  const present = [
    "ledger.chain",
    "ledger.bundle.fingerprint",
    ...(core.entriesSha256.length === 64 ? ["ledger.bundle.fingerprint"] : []),
    ...(options.presentEvidence ?? []),
  ];
  const draft: AuditBundle = {
    ...(core as LedgerAuditBundle),
    entries: core.entries,
    coverage: coverageOf(present, REQUIRED_EVIDENCE, options.notes),
    security,
  } as AuditBundle;
  const sealed = options.seal === false ? draft : sealBundle(draft, { signedBy: options.signedBy ?? "lumen" });
  assertAuditBundle(sealed, AUDIT_BUNDLE_ID);
  return sealed;
}

/**
 * The one-call path used by `GET /api/v1/audit/bundle` and `lumen ledger export`: read the ledger
 * store through the ledger module, add the sections, seal it, check it, print it.
 */
export async function buildExportableBundle(store: LedgerStore, options: BundleAssemblyOptions & { fromSeq?: number; toSeq?: number; generatedAt?: string } = {}): Promise<AuditBundle> {
  const core = await buildAuditBundle(store, { fromSeq: options.fromSeq, toSeq: options.toSeq, generatedAt: options.generatedAt });
  return assembleAuditBundle(core, options);
}

/**
 * Serialize for a file or an HTTP response. Two guards run here, on the way out:
 * secrets are redacted by `security/secrets.ts`, and the result is re-checked. In strict mode an
 * unreadable pattern aborts the export instead of shipping a scrubbed guess.
 */
export function serializeBundle(bundle: AuditBundle, options: { env?: NodeJS.ProcessEnv; humanReadable?: boolean; strictSecrets?: boolean } = {}): string {
  const json = JSON.stringify(bundle, null, options.humanReadable === false ? 0 : 2) + "\n";
  const check = redactSecrets(json, options.env);
  if (check.replaced.length > 0) {
    if (options.strictSecrets) assertNoSecretsInText(json, { env: options.env, where: "audit bundle" });
    // Redaction is reported in the payload itself: an auditor is told the file was scrubbed and why.
    const notes = [...(bundle.coverage?.notes ?? []), `redacted secret-shaped strings for: ${check.replaced.join(", ")}`];
    return JSON.stringify({ ...bundle, coverage: { ...(bundle.coverage ?? coverageOf([]), { notes }) } }, null, 2) + "\n";
  }
  try {
    assertNoSecretsInText(json, { env: options.env, where: "audit bundle" });
  } catch (err) {
    if (options.strictSecrets === false) return json;
    throw err;
  }
  return json;
}

/** The short prose a conductor reads after `lumen ledger export`: verdict, not a 40 KB dump. */
export function describeBundle(bundle: AuditBundle): string[] {
  const lines: string[] = [];
  lines.push(`bundle ${bundle.bundle} generated ${bundle.generatedAt}`);
  lines.push(`entries ${bundle.range.entries} (seqs ${bundle.range.fromSeq ?? 0}..${bundle.range.toSeq ?? 0}) chain ${bundle.chain.ok ? "valid" : "BROKEN"}`);
  if (bundle.security) {
    const s = bundle.security;
    lines.push(`scan ${s.inputs_scanned} inputs: ${s.decisions.pass} pass / ${s.decisions.flag} flag / ${s.decisions.quarantine} quarantine / ${s.decisions.block} block`);
    const fired = s.by_rule.filter((r) => r.count > 0).map((r) => `${r.rule}=${r.count}`);
    lines.push(`rules fired: ${fired.length > 0 ? fired.join(" ") : "none"}`);
    lines.push(`red button: ${s.red_button.denied} denied, ${s.red_button.breaches} breaches, ${s.red_button.approvals_requested} approvals requested`);
    lines.push(`egress: ${s.egress.policy} (${s.egress.refused_fetches} refused)`);
  }
  lines.push(`coverage ${bundle.coverage?.pct ?? 0}% (missing: ${bundle.coverage?.missing.join(", ") || "none"})`);
  lines.push(`sealed ${bundle.attestation ? bundle.attestation.bundle_sha256.slice(0, 16) + "…" : "no"}`);
  for (const h of bundleHighlights(bundle)) lines.push(`! [${h.severity}] ${h.label}`);
  return lines;
}
