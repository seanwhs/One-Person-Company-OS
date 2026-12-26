/**
 * The seam, left open on purpose.
 *
 * `retrieve.ts` is embedding-free and stays that way for the whole tutorial series, for
 * the reasons written out at the top of that file (reproducible tests; no hidden model
 * dependency; boring is load-bearing in a cage). This file exists so that "later, maybe"
 * costs nothing and lies about nothing: it declares the *minimum* interface a future
 * embedding provider must satisfy, and it is the only memory-side module allowed to know
 * that interface. When that day comes, `src/providers/` grows an adapter that implements
 * `EmbedClient`; `retrieve.ts` imports the interface from here; no test of the deterministic
 * lane changes, because the lane stays runnable without any model at all.
 *
 * It deliberately does **not** import anything from `src/providers/` — that is another
 * part's module (Parts 10–11 wire the real adapter), and the cage must not depend on
 * today's vendor. Declaring a seam and importing nobody is the whole content of this file.
 */

/** The two-method minimum a vector-embedding supplier must meet to plug in here. */
export interface EmbedClient {
  /** Stable identifier recorded in ledger anchors, e.g. `ollama:qwen3:8b-embed`, `lumen-embed-1`. */
  readonly modelId: string;
  /**
   * One vector per input text, same order. Implementations must be deterministic for
   * one model version, and must name their version in `modelId` — an embedding whose
   * provenance is unknown cannot be audited, and an unauditable embedding is a vibes
   * engine wearing a lab coat.
   */
  embed(texts: readonly string[]): Promise<readonly (readonly number[])[]>;
}

/** Compare two embedding-free or embedding-scored rank lists; used by `drift.ts` later. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
