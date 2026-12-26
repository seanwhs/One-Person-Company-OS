import {
  genesis,
  hashedPayload,
  entryHash as computeEntryHash,
  type LedgerEntry,
} from './chain.js';
import type { LedgerStore } from './append.js';

/**
 * Walking the book.
 *
 * `lumen ledger verify` is the Friday habit, the pre-ship gate, and the first command
 * Vera Lin's audit team runs. It answers exactly one question with machine-readable
 * honesty: *is every page of this ledger still hashing to what it claimed when it was
 * written, and is every page glued to the page before it?*
 *
 * Three ways a chain breaks, and the kind names this module reports:
 *   - `entry_hash`     — someone changed a payload/head field after signing.
 *   - `chain_link`     — someone re-glued an entry to a different predecessor.
 *   - `sequence_gap`   — someone tore a page out (or appended twice with the same seq).
 *
 * The walk never stops at the first break: the report lists everything it saw, but the
 * headline is `firstBrokenSeq` — "the exact seq" a mutated fixture must name, so a
 * pager at 2 a.m. says *seq 3* and not *something is wrong*.
 */

export type VerifyBreakKind = 'entry_hash' | 'chain_link' | 'sequence_gap';

export interface VerifyBreakRow {
  seq: number;
  id: string;
  kind: VerifyBreakKind;
  at: string;
  /** What the chain says this must be. */
  expected: string;
  /** What the stored row actually is. */
  actual: string;
}

export interface LedgerVerifyReport {
  ok: boolean;
  checkedAt: string;
  entriesChecked: number;
  fromSeq: number | null;
  toSeq: number | null;
  /** The 64 zeros every honest chain starts from (§13.1). */
  genesis: string;
  /** The seq of the first row that failed any check; null when the chain is clean. */
  firstBrokenSeq: number | null;
  breaks: VerifyBreakRow[];
  summary: string;
}

/**
 * The pure core: give it the entries in ascending seq order, get the walk. No async,
 * no I/O — which is why `export.ts` can re-verify an audit bundle that left the
 * building, and the test can feed it a hand-tampered array.
 */
export function verifyLedgerEntries(
  entries: readonly LedgerEntry[],
  nowIso: string = new Date().toISOString(),
): LedgerVerifyReport {
  const breaks: VerifyBreakRow[] = [];
  let prevHash = genesis;
  let expectedSeq = 1;

  for (const entry of entries) {
    if (entry.seq !== expectedSeq) {
      breaks.push({
        seq: entry.seq,
        id: entry.id,
        kind: 'sequence_gap',
        at: entry.at,
        expected: `seq ${expectedSeq}`,
        actual: `seq ${entry.seq}`,
      });
      // Re-sync expectations to the stored row so one gap does not cascade into noise.
      expectedSeq = entry.seq;
    }
    if (entry.prevHash !== prevHash) {
      breaks.push({
        seq: entry.seq,
        id: entry.id,
        kind: 'chain_link',
        at: entry.at,
        expected: prevHash,
        actual: entry.prevHash,
      });
    }
    const { prevHash: _omittedPrev, entryHash: _omittedSelf, ...core } = entry;
    const recomputed = computeEntryHash(entry.prevHash, hashedPayload(core));
    if (recomputed !== entry.entryHash) {
      breaks.push({
        seq: entry.seq,
        id: entry.id,
        kind: 'entry_hash',
        at: entry.at,
        expected: recomputed,
        actual: entry.entryHash,
      });
    }
    prevHash = entry.entryHash;
    expectedSeq += 1;
  }

  const firstBrokenSeq = breaks.length > 0 ? Math.min(...breaks.map((b) => b.seq)) : null;
  return {
    ok: breaks.length === 0,
    checkedAt: nowIso,
    entriesChecked: entries.length,
    fromSeq: entries.length > 0 ? entries[0].seq : null,
    toSeq: entries.length > 0 ? entries[entries.length - 1].seq : null,
    genesis,
    firstBrokenSeq,
    breaks,
    summary:
      breaks.length === 0
        ? `chain clean: ${entries.length} entries, seq ${String(entries[0]?.seq ?? '—')}..${String(entries[entries.length - 1]?.seq ?? '—')}, anchored at 64 zeros`
        : `chain BROKEN at first seq ${String(firstBrokenSeq)}: ${describeWorst(breaks, firstBrokenSeq)} (${breaks.length} break total(s) across ${entries.length} entries)`,
  };
}

function describeWorst(breaks: VerifyBreakRow[], seq: number | null): string {
  const row = breaks.find((b) => b.seq === seq);
  if (!row) return 'unknown';
  if (row.kind === 'entry_hash') return 'payload tampered (hash mismatch)';
  if (row.kind === 'chain_link') return 'entry re-linked to a different predecessor';
  return 'a page is missing or renumbered';
}

/** Full walk of a live store; used by `GET /api/v1/ledger/verify` and `lumen ledger verify`. */
export async function verifyLedger(store: LedgerStore): Promise<LedgerVerifyReport> {
  const entries = await store.listEntries();
  return verifyLedgerEntries(entries);
}

/** Human rendering for the CLI. The numbers come straight from the machine report. */
export function formatLedgerVerify(report: LedgerVerifyReport): string {
  const lines = [
    report.ok ? 'Ledger chain: OK' : 'Ledger chain: BROKEN',
    `entries checked: ${report.entriesChecked} (seq ${String(report.fromSeq)}..${String(report.toSeq)})`,
    `genesis: ${report.genesis}`,
    `first broken seq: ${report.firstBrokenSeq === null ? 'none' : String(report.firstBrokenSeq)}`,
  ];
  for (const b of report.breaks) {
    lines.push(`  seq ${b.seq} (${b.id}, ${b.at}) — ${b.kind}`);
    lines.push(`    expected ${b.expected}`);
    lines.push(`    actual   ${b.actual}`);
  }
  lines.push(report.summary);
  return lines.join('\n');
}
