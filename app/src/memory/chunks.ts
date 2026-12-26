import { canonicalJson, sha256Hex } from '../ledger/chain.js';

/**
 * Cutting a document into citable pieces.
 *
 * A chunk is the smallest unit the Librarian is allowed to cite: one paragraph-ish piece
 * of an approved document, numbered, token-estimated, and hashed *on its own*. Why hash
 * each piece? So `verify.ts` can later re-read the stored text, re-run the one-line
 * transform below, and know — to the comma — whether that paragraph is still the paragraph
 * the owner approved. A whole-document hash tells you *something* changed; per-chunk hashes
 * tell you *where*, which is the difference between an incident and an afternoon.
 *
 * The chunker is intentionally boring: no models, no randomness, no time. Given the same
 * text, any machine at any hour produces the same chunks, the same numbers, the same
 * hashes. Boring is what makes a retrieval test assert exact content instead of "roughly
 * right" — the same reason `retrieve.ts` scores with arithmetic instead of vibes.
 */

/** One citable piece. Maps directly onto the `memory_chunk` table (§5). */
export interface Chunk {
  /** 1-based, stable for a given (document version, text). */
  chunkNo: number;
  text: string;
  tokenCount: number;
  /** sha256 of exactly this `text`, lowercase hex. */
  contentHash: string;
}

export interface ChunkOptions {
  /** Close a chunk when it would exceed this estimate. Default 64. */
  targetTokens?: number;
  /** A single sentence longer than this is hard-split at this size. Default 96. */
  maxTokens?: number;
}

/** Default packing target — roughly a readable paragraph. */
export const CHUNK_TARGET_TOKENS = 64;

/** Default hard-split ceiling for oversized sentences. */
export const CHUNK_MAX_TOKENS = 96;

/**
 * Normalize text before anything is hashed, so the hash records the *document*, not the
 * accident that an editor left Windows line endings in. Deterministic, lossy in one
 * direction only (whitespace), and applied identically in ingest and verify.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const CJK_PATTERN = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/;
const CJK_ALL = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]/g;

/**
 * Token *estimate*, not a vendor tokeniser.
 *
 * Rule, stated so a reader can reimplement it in any language: every CJK character counts
 * as one token; every four (or part of four) remaining characters count as one token.
 * Real models will disagree at the edges — nobody claims otherwise — but the number is
 * stable, cheap, honest about being an estimate, and good enough for chunk sizing.
 * Jargon: when a paper says "tokens", it means the small word-pieces a model reads;
 * ~4 Latin characters ≈ 1 token is the usual rule of thumb this function encodes.
 */
export function estimateTokens(text: string): number {
  const cjk = (text.match(CJK_ALL) ?? []).length;
  const remaining = text.length - cjk;
  return cjk + Math.ceil(remaining / 4);
}

/** Split one normalized block into sentences at ASCII or CJK full stops. */
export function splitSentences(block: string): string[] {
  const sentences: string[] = [];
  const chars = [...block];
  let current = '';
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] as string;
    current += ch;
    if ('.!?。！？'.includes(ch)) {
      const next = chars[i + 1];
      // A terminator only closes a sentence when whitespace (or the block end) follows.
      // "e.g. keep going" stays inside its sentence because the next char is a letter.
      if (next === undefined || /\s/.test(next)) {
        sentences.push(current.trim());
        current = '';
      }
    }
  }
  if (current.trim().length > 0) sentences.push(current.trim());
  return sentences.filter((s) => s.length > 0);
}

/** Hard-split an oversized run into pieces of at most `maxTokens` estimated tokens. */
function hardSplit(text: string, maxTokens: number): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/)) {
    if (word.length === 0) continue;
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (estimateTokens(candidate) > maxTokens && current.length > 0) {
      pieces.push(current);
      current = word;
    } else {
      current = candidate;
    }
    if (estimateTokens(current) > maxTokens) {
      // A single "word" longer than the ceiling: cut it by raw length.
      while (estimateTokens(current) > maxTokens) {
        const cut = maxTokens * 4;
        pieces.push(current.slice(0, cut));
        current = current.slice(cut);
      }
    }
  }
  if (current.length > 0) pieces.push(current);
  return pieces;
}

/**
 * The deterministic chunker: normalize → blocks (paragraphs) → sentences → pack until the
 * token target, in reading order. `chunkNo` counts from 1. The result is a pure function
 * of the input text and options — which is what "hash on arrival, hash on retrieval, same
 * answer" quietly depends on.
 */
export function chunkText(text: string, options: ChunkOptions = {}): Chunk[] {
  const target = options.targetTokens ?? CHUNK_TARGET_TOKENS;
  const max = Math.max(options.maxTokens ?? CHUNK_MAX_TOKENS, target);
  const normalized = normalizeText(text);
  if (normalized.length === 0) return [];

  const units: string[] = [];
  for (const block of normalized.split(/\n{2,}/)) {
    const flat = block.replace(/\n/g, ' ').trim();
    if (flat.length === 0) continue;
    for (const sentence of splitSentences(flat)) {
      if (estimateTokens(sentence) > max) units.push(...hardSplit(sentence, max));
      else units.push(sentence);
    }
  }

  const chunks: Chunk[] = [];
  let current: string[] = [];
  let currentTokens = 0;
  const flush = (): void => {
    if (current.length === 0) return;
    const chunkTextJoined = current.join(' ');
    chunks.push({
      chunkNo: chunks.length + 1,
      text: chunkTextJoined,
      tokenCount: estimateTokens(chunkTextJoined),
      contentHash: chunkHash(chunkTextJoined),
    });
    current = [];
    currentTokens = 0;
  };
  for (const unit of units) {
    const est = estimateTokens(unit);
    if (currentTokens + est > target && current.length > 0) flush();
    current.push(unit);
    currentTokens += est;
  }
  flush();
  return chunks;
}

/** The one-line hash transform. Ingest uses it; `verify.ts` re-derives with it. */
export function chunkHash(text: string): string {
  return sha256Hex(text);
}

/**
 * Document content hash: sha256 over the *ordered list* of chunk hashes, canonical JSON.
 * Reordering paragraphs, editing a comma, or swapping one chunk all change it; whitespace
 * accidents (already normalized) do not. This is the fingerprint the ledger anchors.
 */
export function documentHash(chunks: readonly Chunk[]): string {
  return sha256Hex(canonicalJson(chunks.map((c) => c.contentHash)));
}

/**
 * The `chk-####` id convention used from Postgres through the CLI to the sim HUD:
 * `chk-<doc key>-v<version>-c<chunk no>`, e.g. `chk-doc-0101-v3-c0002`. Deterministic
 * (no counters), so two ingests of one document version produce identical ids — which
 * is how the tamper tests can say "chunk chk-doc-0101-v3-c0002 changed" and be sure.
 */
export function chunkIdFor(docKey: string, version: number, chunkNo: number): string {
  return `chk-${docKey}-v${version}-c${String(chunkNo).padStart(4, '0')}`;
}
