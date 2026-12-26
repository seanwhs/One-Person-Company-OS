// app/src/tools/adapters/spec-read.ts — the `tool:read:code` read side.
// Reads the owned sentence that authorises a work item (and the file list its scope declares).
// Read-only: it never creates, approves or amends a contract. The caller learns exactly what a
// grant entitles them to see, because `grantGate` fails first with TOOL_NOT_GRANTED when the
// seat was never granted — the read path and the grant path are the same path.

import type { StoredContract } from "../../sentence/types.js";
import { RED_BUTTON_KEYS } from "../../sentence/contract.js";
import { MemorySentenceRepo, canonicalContracts, seedCanonicalSentences } from "../../sentence/store.js";
import { grantGate, type AdapterCall, type ToolAdapter } from "./index.js";

/** The registry key this adapter implements (canonical vocabulary, seed `tool_registry`). */
export const SPEC_READ_KEY = "tool:read:code";

/** Where spec reads come from; defaults to the §13.3 canonical seeds for the offline demo. */
export interface SpecReadSource {
  getContract(sentenceId: string): Promise<StoredContract | undefined>;
  /** Files the contract's scope declares readable, when the caller maintains such a list. */
  filesFor?(sentenceId: string): Promise<string[]>;
}

export interface SpecReadAdapter extends ToolAdapter<{ sentenceId: string }, StoredContract | null> {
  setSource(source: SpecReadSource): void;
}

async function defaultSource(): Promise<SpecReadSource> {
  const repo = new MemorySentenceRepo();
  await seedCanonicalSentences(repo);
  const contracts = canonicalContracts();
  return {
    getContract: async (sentenceId) =>
      (await repo.get(sentenceId)) ??
      {
        sentence_id: sentenceId,
        slug: "",
        status: "draft",
        revision: {
          title: `unknown sentence ${sentenceId}`,
          owner: "(none)",
          scope: "None. This id resolves to no owned sentence, which is itself the finding (SENTENCE_UNOWNED).",
          inputs_allowed: [],
          inputs_forbidden: [],
          failure_behaviour: "Refuse the read as policy: an unowned sentence authorises nothing.",
          tests: [`readSpec(${sentenceId}) => null`],
        },
        revision_no: 0,
        content_hash: "0".repeat(64),
        created_at: new Date(0).toISOString(),
      } satisfies StoredContract,
    filesFor: async () => [],
  };
}

/** Build the spec reader. `source` overrides where contracts come from (SQL repo, fixtures, fake). */
export function createSpecReadAdapter(source?: SpecReadSource): SpecReadAdapter {
  let current: SpecReadSource | undefined = source;
  const resolved = async (): Promise<SpecReadSource> => {
    if (!current) current = await defaultSource();
    return current;
  };

  const adapter: ToolAdapter<{ sentenceId: string }, StoredContract | null> = {
    key: SPEC_READ_KEY,
    readOnly: true,
    refuses: RED_BUTTON_KEYS,
    invoke: async (call: AdapterCall<{ sentenceId: string }>) =>
      grantGate(adapter, call, async ({ sentenceId }) => {
        const src = await resolved();
        return (await src.getContract(sentenceId)) ?? null;
      }),
  };

  return Object.assign(adapter, {
    setSource(next: SpecReadSource) {
      current = next;
    },
  });
}
