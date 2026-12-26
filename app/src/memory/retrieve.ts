import type { MemoryChunkRecord, MemoryDocRecord, MemoryStore } from './ingest.js';

/**
 * Getting context out of the cage — without a vector database.
 *
 * Jargon first, then the reason we refuse it. An *embedding* is a long list of numbers
 * a model computes from text so that "similar meanings" end up "close together"; a
 * *vector database* stores those lists for nearest-neighbour search. Both are real
 * technology and neither belongs here yet, for three reasons written slowly because they
 * are the point of this file:
 *
 *  1. **Reproducible tests.** A test of embedding search asserts "the right doc was in
 *     the top 5, probably". A test of the scoring below asserts *exact ranks and exact
 *     scores*, on any machine, forever. You cannot cage a memory with a retrieval layer
 *     that changes its mind when a model is updated.
 *  2. **No hidden model dependency.** Chapter 10's lesson — the four numbers after an
 *     unannounced provider change (attack model A4) — applies to retrieval too. If this
 *     file called an embedding API, a silent model swap would silently change what the
 *     agent can even *see*, and the golden-question suite is the only thing that would
 *     catch it. Retrieval must be the boring floor the cage stands on.
 *  3. **It is enough at hawker scale.** A one-person company's approved corpus is tens to
 *     thousands of hashed paragraphs. Deterministic term scoring over that pile answers
 *     policy questions correctly and explains itself; "what is our refund rule?" is found
 *     by the words *refund* and *rule*, not by vibes.
 *
 * When a day truly comes for embeddings, the seam already exists — see
 * `provider-seam.ts`: a two-method `EmbedClient` interface. Nothing in this file would
 * be trusted with more power than "rank candidates"; approval, hashing and citation stay
 * where they are.
 *
 * The scorer, in plain words: strip stopwords, count how often each query term appears
 * in the chunk (capped, so one shouted word can't win), reward covering *how many distinct*
 * query terms a chunk actually contains (the breadth of an answer), and pay a real bonus
 * when the whole cleaned query appears as one phrase. Ties break by doc key, version and
 * chunk number — small and stable.
 */

/** A chunk that survived the gate and its score for this query. */
export interface RetrievedChunk {
  chunk: MemoryChunkRecord;
  doc: MemoryDocRecord;
  score: number;
  /** Query terms actually present in this chunk, in query order. */
  matchedTerms: string[];
}

/**
 * The words we refuse to let decide anything: the glue of English (plus a handful of
 * Lumen-isms) carries no topic, so matching on them would rank every chunk equally.
 */
export const STOPWORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'cannot', 'did', 'do',
  'does', 'for', 'from', 'had', 'has', 'have', 'how', 'i', 'if', 'in', 'is', 'it', 'its', 'me',
  'must', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'out', 'over', 'please', 'so', 'than',
  'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'to', 'us', 'was',
  'we', 'were', 'what', 'when', 'where', 'which', 'who', 'will', 'with', 'would', 'you', 'your',
]);

/**
 * Turn text into matched terms, deterministically.
 *
 * Latin text: lower-case word runs (`[a-z0-9][a-z0-9_-]*`). CJK text has no spaces, so
 * each ideograph is a term *and* every adjacent pair (a *bigram*) is a term — "回锅肉"
 * yields 回, 锅, 肉, 回锅, 锅肉. Two characters of context usually carry the meaning;
 * the rule is boring, language-honest, and identical on every machine, which is the
 * entire standard we hold retrieval to. Callers may post-filter with STOPWORDS.
 */
export function tokenizeText(text: string): string[] {
  const lower = text.toLowerCase();
  const words = lower.match(/[a-z0-9][a-z0-9_-]*/g) ?? [];
  const cjkRuns = lower.match(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff]+/g) ?? [];
  const terms: string[] = [...words];
  for (const run of cjkRuns) {
    const chars = [...run];
    terms.push(...chars);
    for (let i = 0; i + 1 < chars.length; i += 1) terms.push(`${chars[i]}${chars[i + 1]}`);
  }
  return terms;
}

/** Query-side tokenising: tokens, stopwords dropped, order preserved, de-duplicated. */
export function tokenizeQuery(query: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokenizeText(query)) {
    if (STOPWORDS.has(token) && !/[\u3400-\u9fff]/.test(token)) continue;
    if (!seen.has(token)) {
      seen.add(token);
      out.push(token);
    }
  }
  return out;
}

export interface SearchOptions {
  query: string;
  /** How many hits to return. Default 5. */
  k?: number;
  /**
   * The retrieval half of the owner-approval gate. Default **true** — an unapproved or
   * quarantined document is invisible here, before any scoring happens, so it can be
   * neither cited nor leaked into a prompt. Pass false only for audits and admin views.
   */
  approvedOnly?: boolean;
  /** Ignore chunks of the given document versions (used by the drift board). */
  excludeDocs?: ReadonlySet<string>;
  /** Only chunks scoring at or above this. Default just above zero (0.01). */
  minScore?: number;
}

/** The exact scoring rule, exported pure so the tests pin its arithmetic. */
export function scoreChunk(queryTokens: readonly string[], chunkTextValue: string): { score: number; matched: string[] } {
  const counts = new Map<string, number>();
  for (const token of tokenizeText(chunkTextValue)) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  const distinctQueryTerms = [...new Set(queryTokens)];
  const matched: string[] = [];
  let termScore = 0;
  for (const term of distinctQueryTerms) {
    const occurrences = counts.get(term) ?? 0;
    if (occurrences > 0) {
      matched.push(term);
      termScore += 1 + Math.min(occurrences, 3) * 0.25;
    }
  }
  if (matched.length === 0) return { score: 0, matched };
  const breadth = matched.length / distinctQueryTerms.length;
  const phrase = phraseHit(distinctQueryTerms, chunkTextValue);
  return { score: termScore + breadth * 2 + (phrase ? 3 : 0), matched };
}

/** Whole-query phrase bonus, for Latin queries only (CJK terms are bigrams, not spans). */
function phraseHit(queryTokens: readonly string[], text: string): boolean {
  const words = queryTokens.filter((t) => /^[a-z0-9]/.test(t) && t.length > 1);
  if (words.length < 2) return false;
  const flat = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
  return flat.includes(` ${words.join(' ')} `);
}

/**
 * `searchChunks(db, { query, k, approvedOnly })` — the §13.4 contract. Pure read path:
 * filters (approval gate), scores, ranks, slices. It does not create a prompt and it
 * never lets the caller paste results around the citation rule.
 */
export async function searchChunks(db: MemoryStore, options: SearchOptions): Promise<RetrievedChunk[]> {
  const k = options.k ?? 5;
  if (!Number.isInteger(k) || k <= 0) {
    throw new RangeError(`searchChunks: k must be a positive integer, got ${k}`);
  }
  const approvedOnly = options.approvedOnly ?? true;
  const minScore = options.minScore ?? 0.01;
  const queryTokens = tokenizeQuery(options.query);
  if (queryTokens.length === 0 || queryTokens.every((t) => STOPWORDS.has(t))) {
    return [];
  }

  const docs = await db.listDocuments();
  const byId = new Map(docs.map((d) => [d.id, d]));
  const chosen = docs.filter((d) => !approvedOnly || d.approved);
  const chosenIds = new Set(chosen.map((d) => d.id));
  const all = await db.listAllChunks();

  const scored: RetrievedChunk[] = [];
  for (const chunk of all) {
    if (!chosenIds.has(chunk.docId)) continue;
    if (options.excludeDocs?.has(chunk.docKey)) continue;
    const doc = byId.get(chunk.docId);
    if (!doc) continue;
    const { score, matched } = scoreChunk(queryTokens, chunk.text);
    if (score < minScore) continue;
    scored.push({ chunk, doc, score: roundScore(score), matchedTerms: matched });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.chunk.docKey.localeCompare(b.chunk.docKey) ||
      b.chunk.docVersion - a.chunk.docVersion ||
      a.chunk.chunkNo - b.chunk.chunkNo,
  );
  return scored.slice(0, k);
}

function roundScore(score: number): number {
  return Math.round(score * 1e6) / 1e6;
}
