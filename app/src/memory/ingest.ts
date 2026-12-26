import { AppError, ErrorCodes } from '../errors.js';

/** Part-07 addition to the machine-code registry in `src/errors.ts` (§4.1 wire shape). */
export const MEMORY_UNAPPROVED = 'MEMORY_UNAPPROVED';
import { anchorDocumentEntry, type LedgerStore } from '../ledger/append.js';
import { type JsonValue } from '../ledger/chain.js';
import { chunkIdFor, chunkText, documentHash, normalizeText, type Chunk } from './chunks.js';

/**
 * The gate the memory walks through on its way in.
 *
 * Book 1 ch. 9, the cage, bar by bar: hash on arrival, approve by name, retrieve only
 * what was approved, refuse without a cite. This file owns the second bar — the
 * **owner approval gate** — and the hashing that makes the later tamper-check possible.
 *
 * The rule in one sentence, from Kai's whiteboard: *a document is not knowledge, it is
 * a candidate; only the named owner can make it retrievable, and their approval dies
 * the moment the content changes.* Ingest without approval is allowed and useful (the
 * pile grows), but an unapproved version is invisible to `searchChunks` and uncitable
 * by `requireCitation`. Re-ingesting changed text under the same doc key bumps the
 * version and **resets approval to false** — a superseded paragraph must be re-blessed
 * by a human, not grandfathered by an update.
 */

/** One row of `memory_document` (§5), camelCased. `id` equals `docKey` (stable) plus version suffix for history. */
export interface MemoryDocRecord {
  /** `doc-0101-v3` style: doc key + version, so both history and current reads are cheap. */
  id: string;
  /** `doc-0101` — stable identity across versions (§4.3 prefix). */
  docKey: string;
  title: string;
  /** Where it came from: `policy-portal`, `email`, `lumen upload`, ... */
  source: string;
  /** Named human. Only this person's approval counts. */
  owner: string;
  /** The owner-approval gate. False until `approveDocument` says otherwise. */
  approved: boolean;
  /** `documentHash(chunks)` — the fingerprint the ledger anchors. */
  contentHash: string;
  version: number;
  ingestedAt: string;
}

/** One row of `memory_chunk`, camelCased, with the citable triple inside it. */
export interface MemoryChunkRecord {
  /** `chk-doc-0101-v3-c0002` — deterministic (`chunkIdFor`), so cites survive re-indexes. */
  id: string;
  docId: string;
  docKey: string;
  docVersion: number;
  chunkNo: number;
  text: string;
  tokenCount: number;
  /** sha256 of exactly `text`; `verify.ts` recomputes and compares. */
  contentHash: string;
}

/** What the store needs to answer; kept tiny so Postgres and the fake both comply. */
export interface MemoryStore {
  now(): Date;
  /** Insert one document version with its chunks. Must reject duplicate ids. */
  putDocument(doc: MemoryDocRecord, chunks: MemoryChunkRecord[]): Promise<void>;
  /** Latest version of a doc key, or a specific version when asked. */
  getDocument(docKey: string, version?: number): Promise<MemoryDocRecord | null>;
  listDocuments(): Promise<MemoryDocRecord[]>;
  chunksOf(docId: string): Promise<MemoryChunkRecord[]>;
  listAllChunks(): Promise<MemoryChunkRecord[]>;
  /** Flip the owner-approval gate. The only other mutation the port offers: there is no delete. */
  setApproved(docId: string, approved: boolean): Promise<void>;
}

/** What a caller hands the Librarian to cage. */
export interface IngestInput {
  /** Stable key across versions, e.g. `doc-0101`. */
  docKey: string;
  title: string;
  source: string;
  /** Named human who can approve this document. Required — a document with no owner is folklore. */
  owner: string;
  text: string;
  /**
   * Approval at ingest time, by name. It counts *only* when it equals `owner`;
   * anyone else's name here raises `MEMORY_UNAPPROVED` rather than silently lying.
   */
  approvedBy?: string;
}

export interface IngestResult {
  doc: MemoryDocRecord;
  chunks: Chunk[];
  /** The ledger anchor entry, when a ledger store was supplied. */
  anchor: { seq: number; entryHash: string } | null;
  /** True when this doc key existed before and the content hash differs (re-approved needed). */
  supersededPrevious: boolean;
}

/** Options for the ledger anchor step (§10 cage: memory + ledger are one habit). */
export interface IngestOptions {
  ledger?: LedgerStore;
  now?: () => Date;
}

function assertIdentifiers(input: IngestInput): void {
  const problems: string[] = [];
  if (!/^doc-[a-z0-9-]{2,40}$/.test(input.docKey)) problems.push('docKey must match doc-[a-z0-9-]{2,40}');
  if (!input.title.trim()) problems.push('title is required');
  if (!input.source.trim()) problems.push('source is required');
  if (!input.owner.trim()) problems.push('a document without a named owner cannot be approved by anyone');
  if (problems.length > 0) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `Memory ingest refused: ${problems.join('; ')}.`, 400, {
      doc_key: input.docKey,
    });
  }
}

/**
 * Cage a document: normalize → chunk → hash every piece → store, **unapproved unless the
 * owner approved at the door**. The doc key keeps counting versions; the content hash is
 * what the ledger anchors and what later re-hashing checks against.
 */
export async function ingestDocument(
  db: MemoryStore,
  input: IngestInput,
  options: IngestOptions = {},
): Promise<IngestResult> {
  assertIdentifiers(input);
  const normalized = normalizeText(input.text);
  if (normalized.length === 0) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, 'Memory ingest refused: the document is empty after normalization.', 400, {
      doc_key: input.docKey,
    });
  }

  const now = (options.now ?? (() => db.now()))();
  const previous = await db.getDocument(input.docKey);
  const chunks = chunkText(normalized);
  const contentHash = documentHash(chunks);

  let approved = false;
  if (input.approvedBy !== undefined) {
    if (input.approvedBy !== input.owner) {
      throw new AppError(
        MEMORY_UNAPPROVED,
        `Only the named owner (${input.owner}) can approve ${input.docKey}; "${input.approvedBy}" is not the owner. Nothing was stored: fix the owner field or ingest unapproved.`,
        403,
        { doc_key: input.docKey, owner: input.owner, attempted_by: input.approvedBy },
      );
    }
    approved = true;
  }

  const version = previous ? previous.version + 1 : 1;
  const doc: MemoryDocRecord = {
    id: `${input.docKey}-v${version}`,
    docKey: input.docKey,
    title: input.title.trim(),
    source: input.source.trim(),
    owner: input.owner.trim(),
    approved,
    contentHash,
    version,
    ingestedAt: now.toISOString(),
  };

  const records: MemoryChunkRecord[] = chunks.map((c) => ({
    id: chunkIdFor(doc.docKey, version, c.chunkNo),
    docId: doc.id,
    docKey: doc.docKey,
    docVersion: version,
    chunkNo: c.chunkNo,
    text: c.text,
    tokenCount: c.tokenCount,
    contentHash: c.contentHash,
  }));

  await db.putDocument(doc, records);

  const supersededPrevious =
    previous !== null && previous.contentHash !== contentHash && chunks.length > 0;

  let anchor: { seq: number; entryHash: string } | null = null;
  if (options.ledger) {
    const sealed = await anchorDocumentEntry(
      options.ledger,
      { docKey: doc.docKey, version, contentHash, title: doc.title },
      { now: () => now },
    );
    anchor = { seq: sealed.seq, entryHash: sealed.entryHash };
  }

  return { doc, chunks, anchor, supersededPrevious };
}

/**
 * The owner says "yes, this is the policy I own." Retrieval opens for this version
 * — and only this version, because the gate is per (doc key, version): the approval
 * that ages out is exactly the approval nobody re-checked.
 */
export async function approveDocument(
  db: MemoryStore,
  docKey: string,
  approvedBy: string,
  options: IngestOptions = {},
): Promise<MemoryDocRecord> {
  const doc = await db.getDocument(docKey);
  if (!doc) {
    throw new AppError(ErrorCodes.VALIDATION_FAILED, `No document ${docKey} exists to approve.`, 404, { doc_key: docKey });
  }
  if (approvedBy !== doc.owner) {
    throw new AppError(
      MEMORY_UNAPPROVED,
      `Approval refused: only ${doc.owner} owns ${docKey}; "${approvedBy}" cannot approve it.`,
      403,
      { doc_key: docKey, owner: doc.owner, attempted_by: approvedBy },
    );
  }
  await db.setApproved(doc.id, true);
  const approvedDoc: MemoryDocRecord = { ...doc, approved: true };
  if (options.ledger) {
    await anchorDocumentEntry(options.ledger, {
      docKey: doc.docKey,
      version: doc.version,
      contentHash: doc.contentHash,
      title: `${doc.title} (approved)`,
    });
  }
  return approvedDoc;
}

/**
 * Close the cage on one document: an attacker text, a drifted hash, a retired policy.
 * Quarantine ≠ delete — the paper ticket stays in the tray, but retrieval refuses it.
 */
export async function quarantineDocument(
  db: MemoryStore,
  docKey: string,
  reason: string,
): Promise<MemoryDocRecord | null> {
  const doc = await db.getDocument(docKey);
  if (!doc) return null;
  await db.setApproved(doc.id, false);
  void reason; // kept for the caller's ledger entry; stores persist it themselves if they wish
  return { ...doc, approved: false };
}

/** Payload helper so callers can log what was refused, in the §4 error shape. */
export function refusalEvidence(doc: MemoryDocRecord, why: 'unapproved' | 'version_superseded' | 'hash_drift'): JsonValue {
  return {
    doc_key: doc.docKey,
    version: doc.version,
    owner: doc.owner,
    content_hash: doc.contentHash,
    reason: why,
  };
}

/**
 * The dev/test memory store: maps, no Postgres. Same port, same rules. The `docs` /
 * `chunks` arrays are exposed so §10 tamper tests can edit a stored chunk *behind the
 * API's back* — which is precisely what the verify walk has to notice.
 */
export function createInMemoryMemoryStore(clock?: () => Date): MemoryStore & {
  docs: MemoryDocRecord[];
  chunks: MemoryChunkRecord[];
} {
  const docs: MemoryDocRecord[] = [];
  const chunks: MemoryChunkRecord[] = [];
  return {
    docs,
    chunks,
    now: clock ?? (() => new Date()),
    async putDocument(doc, docChunks): Promise<void> {
      if (docs.some((d) => d.id === doc.id)) {
        throw new RangeError(`memory store: document ${doc.id} already exists (ingest a new version instead)`);
      }
      docs.push({ ...doc });
      for (const c of docChunks) {
        if (chunks.some((existing) => existing.id === c.id)) {
          throw new RangeError(`memory store: chunk ${c.id} already exists`);
        }
        chunks.push({ ...c });
      }
    },
    async getDocument(docKey, version?): Promise<MemoryDocRecord | null> {
      const matching = docs.filter((d) => d.docKey === docKey).sort((a, b) => a.version - b.version);
      const pick = version === undefined ? matching[matching.length - 1] : matching.find((d) => d.version === version);
      return pick ? { ...pick } : null;
    },
    async listDocuments(): Promise<MemoryDocRecord[]> {
      return docs.map((d) => ({ ...d }));
    },
    async chunksOf(docId): Promise<MemoryChunkRecord[]> {
      return chunks.filter((c) => c.docId === docId).sort((a, b) => a.chunkNo - b.chunkNo).map((c) => ({ ...c }));
    },
    async listAllChunks(): Promise<MemoryChunkRecord[]> {
      return chunks.map((c) => ({ ...c }));
    },
    async setApproved(docId, approved): Promise<void> {
      const doc = docs.find((d) => d.id === docId);
      if (!doc) throw new RangeError(`memory store: no document ${docId}`);
      doc.approved = approved;
    },
  };
}
