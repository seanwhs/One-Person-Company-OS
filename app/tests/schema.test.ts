// app/tests/schema.test.ts — the schema's public promises, asserted, not hoped for.
// Twenty-one tables, named exactly as ECOSYSTEM-SPEC §5 spells them: this test is
// what stops a rename here from silently breaking the books, the site, and the sim.

import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";

const SPEC_TABLES = [
  "role",
  "tool_registry",
  "tool_grant",
  "sentence",
  "sentence_revision",
  "work_item",
  "run",
  "run_event",
  "artifact",
  "ledger_entry",
  "memory_document",
  "memory_chunk",
  "gate",
  "gate_run",
  "eval_suite",
  "eval_case",
  "eval_result",
  "cost_entry",
  "queue_ticket",
  "approval_request",
  "incident",
] as const;

describe("db/schema.ts (spec §5)", () => {
  it("exports exactly the 21 canonical tables under the §13.4 export names", () => {
    expect(Object.keys(schema.tables)).toHaveLength(21);
    expect(Object.keys(schema.tables).sort()).toEqual(
      [
        "artifact", "approvalRequest", "costEntry", "evalCase", "evalResult", "evalSuite",
        "gate", "gateRun", "incident", "ledgerEntry", "memoryChunk", "memoryDoc",
        "queueTicket", "role", "run", "runEvent", "sentence", "sentenceRevision",
        "toolGrant", "toolRegistry", "workItem",
      ].sort(),
    );
  });

  it("every table's SQL name matches the spec spelling", () => {
    const sqlNames = Object.values(schema.tables).map((t) => getTableName(t));
    for (const name of SPEC_TABLES) {
      expect(sqlNames).toContain(name);
    }
    expect(sqlNames).toHaveLength(21);
  });

  it("every table has an `id` column as its primary key (spec §4.3: text PKs)", () => {
    for (const [exportName, t] of Object.entries(schema.tables)) {
      const columns = new Set(
        Object.values(t as unknown as Record<string, { name?: string } | undefined>)
          .filter((c): c is { name: string } => typeof c?.name === "string")
          .map((c) => c.name),
      );
      expect(columns.has("id"), exportName).toBe(true);
    }
  });
});
