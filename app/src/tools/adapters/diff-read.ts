// app/src/tools/adapters/diff-read.ts — the read side of `tool:diff:write`.
// The Builder's diff is produced inside a run; what the registry grants, and what the gate
// consumes, is the *reading* of it: which files changed, how big, and the body the Critic
// reviews. This adapter never applies anything — a reference implementation that could not
// mutate the tree still has to show the reviewer what mutation was proposed.

import { RED_BUTTON_KEYS } from "../../sentence/contract.js";
import { grantGate, type AdapterCall, type ToolAdapter } from "./index.js";

/** The registry key whose read side this implements (canonical vocabulary, seed `tool_registry`). */
export const DIFF_READ_KEY = "tool:diff:write";

/** One proposed diff, in the shape `DIFF_SCOPE` and the Critic both consume. */
export interface DiffEvidence {
  work_item_id: string;
  files: string[];
  body: string;
  additions: number;
  deletions: number;
}

/** Where diffs come from: a run artifact store, the seeded services, or a test fake. */
export interface DiffReadSource {
  getDiff(workItemId: string): Promise<DiffEvidence | undefined>;
}

export interface DiffReadAdapter extends ToolAdapter<{ workItemId: string }, DiffEvidence | null> {
  setSource(source: DiffReadSource): void;
}

/** Build the diff reader for a source. Unknown work items answer `null`, never a fabricated diff. */
export function createDiffReadAdapter(source: DiffReadSource): DiffReadAdapter {
  let current: DiffReadSource = source;
  const adapter: ToolAdapter<{ workItemId: string }, DiffEvidence | null> = {
    key: DIFF_READ_KEY,
    readOnly: true,
    refuses: RED_BUTTON_KEYS,
    invoke: async (call: AdapterCall<{ workItemId: string }>) =>
      grantGate(adapter, call, async ({ workItemId }) => (await current.getDiff(workItemId)) ?? null),
  };
  return Object.assign(adapter, {
    setSource(next: DiffReadSource) {
      current = next;
    },
  });
}
