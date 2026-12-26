import { AppError, ErrorCodes } from '../errors.js';

/**
 * “No evidence, no answer.” (Vera Lin's sentence, and sent-0006's rule: *no answer
 * without a hash-backed cite*, owner Kai Chen.)
 *
 * A **citation token** is the receipt an answer hands the reader:
 *
 *     [doc-0101@3#c0002:1f3a9c22]
 *      └ doc key ┘ │ └ chunk ┘ └ hash prefix (first 8 hex of the chunk's sha256)
 *                  └ version
 *
 * `requireCitation(answer, chunks)` checks every *assertive* sentence of an answer against
 * the set of chunks the retriever actually handed it. Four ways an answer dies here, all
 * under one machine code — `MEMORY_UNCITED` (§4 error contract) — with a different
 * `details.reason` so the console can tell them apart:
 *
 *   - `no_cite`               — an assertion with no receipt at all ("our refund cap is
 *                               SGD 500" — who says? folklore, that's who).
 *   - `cite_not_in_evidence`  — a receipt for a chunk that was never retrieved: the
 *                               model is inventing a page (Book 1 ch. 12, the invented
 *                               citation; the Librarian role is *fired* for this).
 *   - `cite_hash_mismatch`    — right address, wrong fingerprint: the hash prefix doesn't
 *                               start the chunk's real hash, so the citation was written
 *                               by someone who never held the document.
 *   - `cite_unapproved_doc`   — a valid receipt for a document the owner has not approved
 *                               (or has quarantined). The cage holds even for true facts.
 *
 * What is *not* an assertion: refusals ("I do not know from approved evidence."),
 * questions, source-list lines, labels and headings. A refusal needs no citation — it
 * is the sound the cage makes when it works. Making a refusal buy itself a fake receipt
 * would be the worst possible incentive.
 */

/** The chunk facts a cite must match. `searchChunks` results map onto this cleanly. */
export interface CitableChunk {
  docKey: string;
  version: number;
  chunkNo: number;
  /** Full 64-hex sha256; the cite carries a prefix of it. */
  contentHash: string;
  /** Owner-approval state at retrieval time. */
  approved: boolean;
}

/** One parsed receipt. */
export interface CiteToken {
  /** The literal matched text, e.g. `[doc-0101@3#c0002:1f3a9c22]`. */
  raw: string;
  docKey: string;
  version: number;
  chunkNo: number;
  /** 8 lowercase hex characters. */
  hashPrefix: string;
}

/** Why a `MEMORY_UNCITED` fired (first offender wins — one fixable sentence at a time). */
export type UncitedReason =
  | 'no_cite'
  | 'cite_not_in_evidence'
  | 'cite_hash_mismatch'
  | 'cite_unapproved_doc'
  | 'empty_answer';

/** The canonical cite syntax, in one regular expression, in one place. */
const CITE_SYNTAX = /\[([a-z][a-z0-9-]*-\d{4})@(\d+)#c(\d{4}):([0-9a-f]{8})(?![0-9a-f])\]/g;

/** Sentences that are the cage working, not the cage claiming. */
const REFUSAL_PATTERNS: readonly RegExp[] = [
  /\bi (do not|don't|cannot|can't) know\b/i,
  /\bno approved evidence\b/i,
  /\bi refuse\b/i,
  /\bnot answering\b/i,
  /^\s*(answer|source|sources|citation|citations|note|refund)?\s*(rule|policy)?\s*:\s/i,
];

/** Split on sentence-final punctuation, keeping the punctuation with its sentence. */
export function splitSentences(answer: string): string[] {
  return answer
    .split(/(?<=[.!?。！？])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Parse every well-formed cite token in a text, deduplicated by `raw`, in order. */
export function parseCitations(text: string): CiteToken[] {
  const pattern = new RegExp(CITE_SYNTAX.source, 'g');
  const seen = new Set<string>();
  const out: CiteToken[] = [];
  for (const match of text.matchAll(pattern)) {
    const raw = match[0] as string;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push({
      raw,
      docKey: match[1] as string,
      version: Number(match[2]),
      chunkNo: Number(match[3]),
      hashPrefix: match[4] as string,
    });
  }
  return out;
}

/** The one honest way to build a cite: hand it the chunk, never type a hash. */
export function renderCite(chunk: Pick<CitableChunk, 'docKey' | 'version' | 'chunkNo' | 'contentHash'>): string {
  return `[${chunk.docKey}@${chunk.version}#c${String(chunk.chunkNo).padStart(4, '0')}:${chunk.contentHash.slice(0, 8)}]`;
}

/**
 * Would this sentence, if unanswered, be an assertion? Rule of thumb encoded here:
 * five or more words, not a question, not a refusal, not a label or heading, not a bare
 * cite line. Short, punchy and auditable — the same test Auntie Lim applies to a receipt.
 */
export function isAssertive(sentence: string): boolean {
  const words = sentence.split(/\s+/).filter((w) => /[a-z0-9\u3400-\u9fff]/i.test(w));
  if (words.length < 5) return false;
  const t = sentence.trim();
  if (t.endsWith('?') || t.endsWith('？')) return false;
  if (REFUSAL_PATTERNS.some((p) => p.test(t))) return false;
  const withoutCites = t.replace(new RegExp(CITE_SYNTAX.source, 'g'), '');
  const leftoverWords = withoutCites.split(/\s+/).filter((w) => /[a-z0-9\u3400-\u9fff]/i.test(w));
  if (leftoverWords.length < 2) return false;
  return true;
}

/**
 * The gate. Returns the validated cite tokens on success; throws `MEMORY_UNCITED`
 * (`AppError`, HTTP 422) on the first sentence that fails. The error's `details` always
 * carry `reason` and the offending `sentence` excerpt so the console can show *which*
 * sentence broke the rule, not merely that one did.
 */
export function requireCitation(answer: string, chunks: readonly CitableChunk[]): CiteToken[] {
  if (answer.trim().length === 0) {
    throw uncited('empty_answer', '(empty answer)', null);
  }
  const evidence = new Map<string, CitableChunk>();
  for (const c of chunks) evidence.set(`${c.docKey}@${c.version}#c${c.chunkNo}`, c);

  const validated: CiteToken[] = [];
  for (const sentence of splitSentences(answer)) {
    if (!isAssertive(sentence)) continue;
    const cites = parseCitations(sentence);
    if (cites.length === 0) {
      throw uncited('no_cite', sentence, null);
    }
    for (const cite of cites) {
      const key = `${cite.docKey}@${cite.version}#c${cite.chunkNo}`;
      const evidenceChunk = evidence.get(key);
      if (!evidenceChunk) {
        throw uncited('cite_not_in_evidence', sentence, cite);
      }
      if (!evidenceChunk.contentHash.startsWith(cite.hashPrefix)) {
        throw uncited('cite_hash_mismatch', sentence, cite);
      }
      if (!evidenceChunk.approved) {
        throw uncited('cite_unapproved_doc', sentence, cite);
      }
      validated.push(cite);
    }
  }
  return validated;
}

function uncited(reason: UncitedReason, sentence: string, cite: CiteToken | null): AppError {
  return new AppError(
    ErrorCodes.MEMORY_UNCITED,
    `No evidence, no answer: ${reason.replaceAll('_', ' ')} — "${excerpt(sentence)}".`,
    422,
    {
      reason,
      sentence: excerpt(sentence),
      cite: cite === null ? null : cite.raw,
      rule: 'every assertion needs [doc_key@version#cNNNN:hash8] from retrieved, approved chunks',
    },
  );
}

function excerpt(sentence: string): string {
  return sentence.length > 120 ? `${sentence.slice(0, 117)}...` : sentence;
}

/** Helpers so routes and commands can branch on the reason without string-matching prose. */
export function isMemoryUncited(error: unknown): boolean {
  return error instanceof AppError && error.code === ErrorCodes.MEMORY_UNCITED;
}

export function uncitedReasonOf(error: unknown): UncitedReason | null {
  if (!(error instanceof AppError) || error.code !== ErrorCodes.MEMORY_UNCITED) return null;
  const reason = (error.details as { reason?: unknown } | undefined)?.reason;
  return typeof reason === 'string' ? (reason as UncitedReason) : null;
}

/** The "invent a citation" tripwire the role table promises the Librarian. */
export function isFabricatedCitation(error: unknown): boolean {
  const reason = uncitedReasonOf(error);
  return reason === 'cite_not_in_evidence' || reason === 'cite_hash_mismatch';
}
