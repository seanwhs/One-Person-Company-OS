import { canonicalJson, sha256Hex, type LedgerEntry } from './chain.js';
import type { LedgerStore } from './append.js';
import { verifyLedger, verifyLedgerEntries, type LedgerVerifyReport } from './verify.js';

/**
 * The artefact Vera asks for.
 *
 * At the end of Book 1 chapter 9, the auditor does not watch a demo. She asks for the
 * ledger, the hashes, the golden questions and their last run. An **audit bundle** is
 * those words turned into one file: the entries, the verification walk at the moment of
 * export, and a fingerprint over the whole set — so Vera can re-verify the bundle on her
 * own laptop without trusting our server, our database, or us.
 *
 * `GET /api/v1/audit/bundle` (§13.5) returns exactly this JSON; `lumen ledger export`
 * writes it to `data/audit-bundle.json` (or `$LUMEN_DATA_DIR/audit-bundle.json`).
 *
 * This module has no write access to the ledger either: it reads, walks, and prints.
 */

export const AUDIT_BUNDLE_ID = 'lumen-audit-bundle/v1';
export const AUDIT_BUNDLE_VERSION = '1.0.0';

export interface AuditBundle {
  bundle: typeof AUDIT_BUNDLE_ID;
  generatedAt: string;
  generator: { name: 'lumen'; version: typeof AUDIT_BUNDLE_VERSION };
  range: { fromSeq: number | null; toSeq: number | null; entries: number };
  /** The 64 zeros the chain started from; carried so a reader never guesses. */
  genesis: string;
  entries: LedgerEntry[];
  /** `sha256(canonicalJson(entries))` — the bundle's own fingerprint. */
  entriesSha256: string;
  /** The `lumen ledger verify` walk, captured at export time. */
  chain: LedgerVerifyReport;
  howToVerify: string;
}

/** One-shot digest of the chain as it stands. Optionally bounded to a seq range. */
export async function buildAuditBundle(
  store: LedgerStore,
  options: { fromSeq?: number; toSeq?: number; generatedAt?: string } = {},
): Promise<AuditBundle> {
  const all = await store.listEntries();
  const from = options.fromSeq ?? 1;
  const to = options.toSeq ?? Number.MAX_SAFE_INTEGER;
  const entries = all.filter((e) => e.seq >= from && e.seq <= to);
  const chain = await verifyLedger(store);
  return {
    bundle: AUDIT_BUNDLE_ID,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    generator: { name: 'lumen', version: AUDIT_BUNDLE_VERSION },
    range: {
      fromSeq: entries.length > 0 ? entries[0].seq : null,
      toSeq: entries.length > 0 ? entries[entries.length - 1].seq : null,
      entries: entries.length,
    },
    genesis: chain.genesis,
    entries,
    entriesSha256: sha256Hex(canonicalJson(entries)),
    chain,
    howToVerify:
      'Recompute entriesSha256 as sha256(canonicalJson(entries)); re-run the walk with ' +
      '`lumen ledger verify --bundle <this file>` or verifyAuditBundle() from src/ledger/export.ts.',
  };
}

/**
 * Offline re-verification of a bundle: the fingerprint over the entries is recomputed,
 * and the hash-chain walk runs over the entries *inside the file*. Vera does not need
 * our Postgres up and running — she needs this, and a copy of the same 20 lines of code.
 */
export function verifyAuditBundle(
  bundle: AuditBundle,
): { ok: boolean; fingerprintMatches: boolean; chainOk: boolean; firstBrokenSeq: number | null } {
  const fingerprint = sha256Hex(canonicalJson(bundle.entries));
  const walk = verifyLedgerEntries(bundle.entries, bundle.generatedAt);
  return {
    ok: fingerprint === bundle.entriesSha256 && walk.ok,
    fingerprintMatches: fingerprint === bundle.entriesSha256,
    chainOk: walk.ok,
    firstBrokenSeq: walk.firstBrokenSeq,
  };
}

/** Pretty-print the bundle for a file. Stable ordering: array order already is seq order. */
export function serializeAuditBundle(bundle: AuditBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}
