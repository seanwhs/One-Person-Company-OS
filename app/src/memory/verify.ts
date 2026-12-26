import { canonicalJson, sha256Hex, type LedgerEntry } from '../ledger/chain.js';
import { recordQuarantineEntry, type LedgerStore } from '../ledger/append.js';
import { chunkHash } from './chunks.js';
import type { MemoryStore } from './ingest.js';

/**
 * Hash on arrival, hash on retrieval.
 *
 * The cage in Book 1 ch. 9 has one bar that *time* can rust: a document is hashed when
 * it walks in, approved, anchored in the ledger — and then someone, someday, edits the
 * stored text. One attacker comma. One helpful intern fixing a typo in the refund policy.
 * Nothing about the approval should survive that edit, and nothing does, because this
 * file re-derives every chunk hash from the stored text and compares:
 *
 *   - the chunk's own sha256 must still equal its stored `content_hash`;
 *   - the re-derived document hash (same rule as `chunks.ts`: sha256 over the ordered
 *     list of chunk hashes, canonical JSON) must still equal the approved `content_hash`;
 *   - if a ledger is supplied, the anchored hash in the `memory_anchor` chain entry must
 *     still equal the re-derived hash — evidence someone can point Vera at.
 *
 * Every mismatch quarantines (when `autoQuarantine` is on) and lands in the ledger as a
 * `memory_quarantine` entry, because a refusal that isn't written down is a rumour.
 */

export interface ChunkAuditRow {
  chunkId: string;
  storedHash: string;
  recomputedHash: string;
  ok: boolean;
}

export interface DocAudit {
  docKey: string;
  version: number;
  docId: string;
  approvedBefore: boolean;
  approvedAfter: boolean;
  storedContentHash: string;
  recomputedContentHash: string;
  chunks: ChunkAuditRow[];
  ok: boolean;
  /** The matching `memory.anchor` ledger entry seq, when a ledger is supplied. */
  anchorSeq: number | null;
  /** True when an anchor exists and its payload hash equals the re-derived document hash. */
  anchorMatches: boolean;
  reasons: string[];
}

export interface MemoryVerificationReport {
  ok: boolean;
  checkedAt: string;
  docsChecked: number;
  chunksChecked: number;
  brokenDocs: DocAudit[];
  quarantinedNow: string[];
  summary: string;
}

export interface VerifyMemoryOptions {
  /** Flip approval off for any doc whose hash walk failed. Default true (cage semantics). */
  autoQuarantine?: boolean;
  /** Chain evidence to match approved hashes against. Optional but strongly advised. */
  ledger?: LedgerStore;
  now?: () => Date;
}

/**
 * Re-hash one stored document version against the chunks sitting in the store.
 * The §13.4 name is `verifyDocHash(db, docId)`: pass `memory_document.id` (`doc-0101-v3`)
 * or the bare `docKey` to mean its newest version.
 */
export async function verifyDocHash(db: MemoryStore, docId: string): Promise<DocAudit> {
  const docs = await db.listDocuments();
  const doc =
    docs.find((d) => d.id === docId) ??
    docs.filter((d) => d.docKey === docId).sort((a, b) => a.version - b.version).at(-1);
  if (!doc) {
    throw new Error(`verifyDocHash: no memory document ${docId}`);
  }
  const stored = await db.chunksOf(doc.id);
  const chunks = stored.sort((a, b) => a.chunkNo - b.chunkNo);

  const rows: ChunkAuditRow[] = chunks.map((c) => {
    const recomputed = chunkHash(c.text);
    return { chunkId: c.id, storedHash: c.contentHash, recomputedHash: recomputed, ok: recomputed === c.contentHash };
  });

  // Same rule as chunks.ts documentHash(), over RE-DERIVED values only — never stored fields.
  const recomputedContentHash = sha256Hex(canonicalJson(rows.map((r) => r.recomputedHash)));

  const brokenChunks = rows.filter((r) => !r.ok);
  const hashOk = recomputedContentHash === doc.contentHash;
  const reasons: string[] = [];
  if (brokenChunks.length > 0) {
    reasons.push(
      `${brokenChunks.length} chunk(s) no longer hash to their stored fingerprint: ${brokenChunks
        .map((r) => r.chunkId)
        .join(', ')}`,
    );
  }
  if (!hashOk && brokenChunks.length === 0) {
    // Chunks individually intact but the roll-up differs: the chunk list itself (order,
    // membership) was edited behind the API's back.
    reasons.push('document hash does not equal the re-derived hash over its chunks');
  }

  return {
    docKey: doc.docKey,
    version: doc.version,
    docId: doc.id,
    approvedBefore: doc.approved,
    approvedAfter: doc.approved,
    storedContentHash: doc.contentHash,
    recomputedContentHash,
    chunks: rows,
    ok: brokenChunks.length === 0 && hashOk,
    anchorSeq: null,
    anchorMatches: false,
    reasons,
  };
}

/** Find the newest `memory.anchor` ledger entry for a doc key + version. */
function findAnchor(entries: readonly LedgerEntry[], docKey: string, version: number): LedgerEntry | null {
  let found: LedgerEntry | null = null;
  for (const e of entries) {
    if (e.action !== 'memory.anchor' || e.subjectId !== docKey) continue;
    const body = e.payload as { doc_key?: string; version?: number; content_hash?: string };
    if (body.doc_key === docKey && body.version === version) found = e;
  }
  return found;
}

/**
 * Full sweep: every stored document version, re-hashed, ledger-checked, and (by default)
 * auto-quarantined on failure. The command the Friday rehearsal runs, and the first box
 * on Vera's checklist — `lumen memory verify` (see Part 10 for the route).
 */
export async function verifyMemory(
  db: MemoryStore,
  options: VerifyMemoryOptions = {},
): Promise<MemoryVerificationReport> {
  const autoQuarantine = options.autoQuarantine ?? true;
  const nowDate = (options.now ?? (() => new Date()))();
  const now = nowDate.toISOString();
  const docs = (await db.listDocuments()).sort(
    (a, b) => a.docKey.localeCompare(b.docKey) || a.version - b.version,
  );
  const entries = options.ledger ? await options.ledger.listEntries() : [];

  const brokenDocs: DocAudit[] = [];
  const quarantinedNow: string[] = [];
  let chunksChecked = 0;

  for (const doc of docs) {
    const audit = await verifyDocHash(db, doc.id);
    chunksChecked += audit.chunks.length;

    if (entries.length > 0) {
      const anchor = findAnchor(entries, doc.docKey, doc.version);
      if (anchor) {
        audit.anchorSeq = anchor.seq;
        const body = anchor.payload as { content_hash?: string };
        audit.anchorMatches = body.content_hash === audit.recomputedContentHash;
        if (!audit.anchorMatches) {
          audit.ok = false;
          audit.reasons.push(
            `ledger anchor (seq ${anchor.seq}) protects ${String(body.content_hash).slice(0, 12)}…, re-derived is ${audit.recomputedContentHash.slice(0, 12)}…`,
          );
        }
      }
      else if (doc.approved) {
        audit.ok = false;
        audit.reasons.push('approved document has no memory_anchor entry in the chain — unanchored approval');
      }
    }

    if (!audit.ok) {
      brokenDocs.push(audit);
      if (autoQuarantine && doc.approved) {
        await db.setApproved(doc.id, false);
        audit.approvedAfter = false;
        quarantinedNow.push(doc.id);
        if (options.ledger) {
          await recordQuarantineEntry(
            options.ledger,
            { docKey: doc.docKey, version: doc.version, reason: audit.reasons.join('; ') },
            'rol-6',
            { now: () => nowDate },
          );
        }
      }
    }
  }

  return {
    ok: brokenDocs.length === 0,
    checkedAt: now,
    docsChecked: docs.length,
    chunksChecked,
    brokenDocs,
    quarantinedNow,
    summary:
      brokenDocs.length === 0
        ? `memory clean: ${docs.length} doc version(s), ${chunksChecked} chunk hash(es) re-derived`
        : `memory BROKEN: ${brokenDocs.map((d) => `${d.docKey}@v${d.version}`).join(', ')}; quarantined now: ${quarantinedNow.length}`,
  };
}
