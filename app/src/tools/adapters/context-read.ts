// app/src/tools/adapters/context-read.ts — the read side of `tool:http:get`.
// The only external fetch the canonical registry grants is fetching an *approved* URL (seed:
// "Fetch an approved URL", risk medium). This adapter is that grant expressed as code: it
// returns a chunk together with the doc key and content hash it came from, and it refuses —
// in the same breath, with MEMORY_UNCITED — anything it cannot cite. Uncited context is not a
// missing feature here; it is the boundary Practice 4 exists to draw.

import { RED_BUTTON_KEYS } from "../../sentence/contract.js";
import { AppError, ErrorCodes } from "../../errors.js";
import { grantGate, type AdapterCall, type ToolAdapter } from "./index.js";

/** The registry key this adapter implements (canonical vocabulary, seed `tool_registry`). */
export const CONTEXT_READ_KEY = "tool:http:get";

/** One retrievable piece of context. `docKey` + `contentHash` are what make it citable. */
export interface ContextChunk {
  doc_key: string;
  chunk_no: number;
  text: string;
  content_hash: string;
  approved: boolean;
}

/** Where context comes from. The implementation never fetches; the source answers. */
export interface ContextReadSource {
  chunks(query: string): Promise<ContextChunk[]>;
}

export interface ContextReadAdapter extends ToolAdapter<{ query: string }, ContextChunk[]> {
  setSource(source: ContextReadSource): void;
}

/** Build the cited-context reader. Uncited chunks are dropped; zero cited chunks is a refusal. */
export function createContextReadAdapter(source: ContextReadSource): ContextReadAdapter {
  let current: ContextReadSource = source;
  const adapter: ToolAdapter<{ query: string }, ContextChunk[]> = {
    key: CONTEXT_READ_KEY,
    readOnly: true,
    refuses: RED_BUTTON_KEYS,
    invoke: async (call: AdapterCall<{ query: string }>) =>
      grantGate(adapter, call, async ({ query }) => {
        const cited = (await current.chunks(query)).filter((c) => c.approved && /^[0-9a-f]{64}$/.test(c.content_hash));
        if (cited.length === 0) {
          throw new AppError(ErrorCodes.MEMORY_UNCITED, `no approved, hash-backed context answers "${query.slice(0, 60)}"; refuse, do not guess`, 403, { query });
        }
        return cited;
      }),
  };
  return Object.assign(adapter, {
    setSource(next: ContextReadSource) {
      current = next;
    },
  });
}
