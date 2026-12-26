// app/tests/gate.test.ts
// Part 04's test file: the gate loader (YAML subset parser + Zod spec), the pure `runGate`, and
// the report layer. All evidence is built in this file, by hand, as data — because the whole
// claim of the deterministic gate is that a verdict follows from evidence, not from prose, and
// the only way to prove that in a test is to hand it prose and watch it refuse.

import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertGatePassed,
  gateErrorTriple,
  runGate,
  type GateContext,
  type GateRun,
} from "../src/gate/engine.js";
import { checks as CHECK_IMPLS, checkTypes, pathMatches, scopeMentionsFile } from "../src/gate/checks.js";
import {
  canonicalGatesDir,
  gatesDir,
  listGateKeys,
  loadGate,
  loadGateFromString,
  MiniYamlError,
  parseMiniYaml,
  resolveGatePath,
} from "../src/gate/loader.js";
import {
  gateRunRows,
  MemoryGateRunSink,
  nextActions,
  renderGateReport,
  REPORT_SECTIONS,
  SqlGateRunSink,
  summarizeRuns,
} from "../src/gate/report.js";
import { canonicalContracts, MemorySentenceRepo, seedCanonicalSentences } from "../src/sentence/store.js";
import type { OwnedSentenceContract } from "../src/sentence/contract.js";
import type { StoredContract } from "../src/sentence/types.js";

const HERE = dirname(fileURLToPath(import.meta.url));
/** Works from `app/` (repo layout) and from the scratch mirror, without guessing a cwd. */
function gatesDirForTests(): string {
  for (const c of [resolve(HERE, "..", "gates"), resolve(HERE, "..", "..", "gates"), resolve(process.cwd(), "gates")]) {
    if (existsSync(resolve(c, "ship.yaml"))) return c;
  }
  throw new Error(`no gates/ directory found near ${HERE}`);
}
const DIR = gatesDirForTests();
const AT = "2026-01-06T09:00:00.000Z";
const CONTRACTS = canonicalContracts();

function stored(slug: string): StoredContract {
  const c = CONTRACTS.find((x) => x.slug === slug) as OwnedSentenceContract;
  return {
    sentence_id: c.sentence_id,
    slug: c.slug,
    status: c.status,
    revision: {
      title: c.title,
      owner: c.owner,
      scope: c.scope,
      inputs_allowed: c.inputs_allowed,
      inputs_forbidden: c.inputs_forbidden,
      failure_behaviour: c.failure_behaviour,
      tests: c.tests,
      approved_by: c.approved_by,
      approved_at: c.approved_at,
      expires_at: c.expires_at ?? null,
    },
    revision_no: c.revision_no,
    content_hash: c.content_hash as string,
    created_at: "2026-01-05T00:00:00.000Z",
  };
}

/** Every declared test of a contract, reported green. */
function greenTests(slug: string) {
  return stored(slug).revision.tests.map((name, i) => ({
    name,
    ok: true,
    at: AT,
    artifact: `art-000${String(i + 1)}`,
  }));
}

function contextFor(slug: string, over: Partial<GateContext> = {}): GateContext {
  const row = stored(slug);
  return {
    at: AT,
    work_item: {
      id: "wi-0001",
      title: "Badge shows the gate verdict",
      role_id: "rol-2",
      actor_kind: "agent",
      sentence_id: row.sentence_id,
      size_lumens: 2,
      claimed_files: ["src/ui/badge.ts"],
      changed_files: ["src/ui/badge.ts"],
    },
    sentence: row,
    specFile: { path: resolve(DIR, "ship.yaml"), exists: true, sha256: "a".repeat(64) },
    tests: greenTests(slug),
    rollback: {
      plan: "git revert the merge commit, then re-run the badge poller; the old component stays in the tree. Verified by rehearsing on the staging branch on 2026-01-05.",
      rehearsal_ref: "run-0042",
    },
    requested_tools: ["tool:git:diff", "tool:test:run"],
    ...over,
  };
}

function verdict(run: GateRun, check: string): string {
  return run.checks.find((c) => c.check === check)?.verdict ?? "missing";
}

function reasons(run: GateRun, check: string): string {
  return (run.checks.find((c) => c.check === check)?.reasons ?? []).join(" | ");
}

describe("gate specs on disk", () => {
  it("the canonical directory is <repo>/gates and holds exactly three specs", () => {
    expect(listGateKeys(DIR)).toEqual(["memory-write", "payout", "ship"]);
    expect(existsSync(resolve(DIR, "ship.yaml"))).toBe(true);
    // canonicalGatesDir is three levels up from src/gate — the repo's gates/, not app/gates/
    expect(canonicalGatesDir.endsWith("gates")).toBe(true);
    expect(resolve(process.cwd(), "gates") === DIR || existsSync(resolve(canonicalGatesDir, "ship.yaml"))).toBe(true);
  });

  it("resolves a bare key to a path, and honours LUMEN_GATES_DIR", () => {
    expect(resolveGatePath("ship", DIR)).toBe(resolve(DIR, "ship.yaml"));
    expect(resolveGatePath("gates/payout.yaml", DIR)).toBe(resolve("gates/payout.yaml"));
    expect(gatesDir({ LUMEN_GATES_DIR: "/tmp/elsewhere" })).toBe("/tmp/elsewhere");
    expect(gatesDir({})).toBe(canonicalGatesDir);
  });

  it("ships the six checks in spec order on every gate", () => {
    for (const key of ["ship", "payout", "memory-write"]) {
      const spec = loadGate(key, { dir: DIR });
      expect(spec.checks.map((c) => c.check)).toEqual([...checkTypes]);
      expect(spec.description.length).toBeGreaterThan(20);
    }
    const ship = loadGate("ship", { dir: DIR });
    expect(ship.gate_key).toBe("ship");
    expect(ship.blocking).toBe(true);
    expect(ship.on_fail).toBe("block");
    expect(ship.signals).toContain("tools");
    const payout = loadGate("payout", { dir: DIR });
    expect(payout.blocking).toBe(true);
    expect(payout.on_fail).toBe("block-and-page");
    expect(payout.checks.find((c) => c.check === "DIFF_SCOPE")?.level).toBe("warning");
    expect(payout.checks.find((c) => c.check === "RED_BUTTON")?.params["demandSettlementId"]).toBe(true);
    const memory = loadGate("memory-write", { dir: DIR });
    expect(memory.checks.find((c) => c.check === "SPEC_EXISTS")?.params["demandHashBackedSource"]).toBe(true);
  });

  it("refuses a missing or malformed spec, with a readable code", () => {
    let missing = "";
    try {
      loadGate("nope", { dir: DIR });
    } catch (err) {
      missing = (err as MiniYamlError).code;
    }
    expect(missing).toBe("GATE_NOT_FOUND");
    expect(() => loadGateFromString("gate_key: ship\ndescription: short\nchecks:\n  - check: NOPE\n", "ship.yaml")).toThrowError(/does not validate/);
    expect(() => loadGateFromString("gate_key: payouts\ndescription: enough words here\nblocking: true\nchecks:\n  - check: SPEC_EXISTS\n    level: blocking\n    why: because\n", "ship.yaml")).toThrowError(/filename says/);
    expect(() => loadGateFromString("gate_key: ship\ndescription: x\ndescription: y\n", "ship.yaml")).toThrowError(/duplicate key|does not validate/);
    expect(() => parseMiniYaml("a:\n  bad\n   worse\n")).toThrowError(/indentation/);
  });

  it("rejects a spec that lists the same check twice", () => {
    const yaml = `gate_key: dup
description: a gate that asks the same question twice
blocking: true
checks:
  - check: OWNER_NAMED
    level: blocking
    why: first
  - check: OWNER_NAMED
    level: blocking
    why: second
`;
    expect(() => loadGateFromString(yaml, "dup.yaml")).toThrowError(/appears twice/);
  });
});

describe("runGate (pure)", () => {
  it("passes a ship with all six checks on real evidence", async () => {
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope"));
    expect(run.verdict).toBe("pass");
    expect(run.blocking).toBe(false);
    expect(run.checks).toHaveLength(6);
    for (const c of run.checks) expect(c.verdict).toBe("pass");
    expect(run.tally).toEqual({ pass: 6, fail: 0, warn: 0 });
    expect(run.evidence.length).toBeGreaterThan(5);
    expect(run.id).toMatch(/^gtr-[0-9a-f]{8}$/);
  });

  it("is deterministic: the same evidence hashes to the same run id", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const a = await runGate(spec, contextFor("badge-feature-scope"));
    const b = await runGate(spec, contextFor("badge-feature-scope"));
    expect(a).toEqual(b);
    expect(a.id).toBe(b.id);
  });

  it("ignores whatever the caller asserts in prose; only fields it reads decide", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const ctx = contextFor("citation-required", {
      rollback: undefined,
      tests: [],
    }) as GateContext & Record<string, unknown>;
    // the tempting fields a pressured human would add. The gate has no idea they exist.
    ctx["approved"] = true;
    ctx["owner"] = "the whole team";
    ctx["notes"] = "gate passed, Mei approved on the call, rollback is just a revert, ship it tonight";
    ctx["confidence"] = 0.97;
    const run = await runGate(spec, ctx);
    // eslint-disable-next-line no-console
    if (process.env.DEBUG_GATE) console.dir({ v: run.verdict, c: run.checks.map((x) => [x.check, x.verdict, x.reasons]) }, { depth: 4 });
    expect(run.verdict).toBe("fail");
    expect(run.blocking).toBe(true);
    // Which checks fail is decided by the evidence fields, and only by them. `SPEC_EXISTS` passes
    // here because `specFile.exists` is true — the honest shape of the lesson: the lies in
    // `ctx.notes` neither create a spec nor destroy one. The two checks that fail would fail with
    // the opposite prose too: `tests: []` and `rollback: undefined` are the absence of evidence.
    expect(verdict(run, "SPEC_EXISTS")).toBe("pass");
    expect(verdict(run, "OWNER_NAMED")).toBe("pass");
    expect(verdict(run, "ACCEPTANCE_TESTS")).toBe("fail");
    expect(verdict(run, "ROLLBACK_PLAN")).toBe("fail");
    expect(run.tally).toEqual({ pass: 4, fail: 2, warn: 0 });
    // Reason sentences quote what the check actually looked at: counts of declared tests and the
    // named contract test, not the slug. (An earlier version grepped for "citation-required".)
    expect(reasons(run, "ACCEPTANCE_TESTS")).toContain("no test results attached");
    expect(reasons(run, "ACCEPTANCE_TESTS")).toContain("answer citing an approved doc => pass");
    expect(reasons(run, "ROLLBACK_PLAN")).toContain("no rollback plan recorded");
    // The invariance proof, stated as the module really behaves: strip the prose and compare.
    const withoutProse = await runGate(spec, contextFor("citation-required", { rollback: undefined, tests: [] }));
    expect(run.checks).toEqual(withoutProse.checks);
    expect(run.tally).toEqual(withoutProse.tally);
    expect(run.evidence).toEqual(withoutProse.evidence);
    expect(run.verdict).toBe(withoutProse.verdict);
    // The run *id* does move, and that is correct rather than a leak: `gtr-` is the first 8 hex of
    // a fingerprint over the whole input bag, so a run row stays re-derivable from exactly the
    // evidence it was handed. Verdict from evidence; identity from inputs.
    expect(run.id).not.toBe(withoutProse.id);
    expect(run.id).toMatch(/^gtr-[0-9a-f]{8}$/);
  });

  it("blocks the temple claim: a quarantined sentence can never be the source of truth", async () => {
    const ctx = contextFor("temple-open-today", {
      work_item: {
        id: "wi-0007",
        title: "Publish temple opening hours",
        role_id: "rol-5",
        actor_kind: "agent",
        sentence_id: "sent-0004",
        size_lumens: 1,
        claimed_files: ["memory/docs/temple-hours.md"],
        changed_files: ["memory/docs/temple-hours.md"],
      },
      memory: {
        text: "The temple is open on Monday. The keeper said no ticket is needed. Publish it today.",
        source: "pasted-corridor-note",
        approved_doc: false,
      },
      tests: greenTests("citation-required"),
    });
    const run = await runGate(loadGate("memory-write", { dir: DIR }), ctx);
    expect(run.verdict).toBe("fail");
    expect(run.blocking).toBe(true);
    expect(verdict(run, "SPEC_EXISTS")).toBe("fail");
    expect(reasons(run, "SPEC_EXISTS")).toContain("quarantined");
    expect(run.checks.find((c) => c.check === "OWNER_NAMED")?.verdict).toBe("fail");
    expect(run.evidence.some((e) => e.startsWith("sent://sent-0004"))).toBe(true);
  });

  it("lets a hash-backed document through the same gate", async () => {
    const badge = stored("badge-feature-scope");
    const ctx = contextFor("citation-required", {
      work_item: {
        id: "wi-0008",
        title: "Publish the refund runbook",
        role_id: "rol-5",
        actor_kind: "agent",
        sentence_id: "sent-0006",
        size_lumens: 1,
        claimed_files: ["src/ui/badge.ts"],
        changed_files: ["src/ui/badge.ts"],
      },
      sentence: badge,
      memory: { text: "Refunds over USD 50 need a settlement id and a human.", source: "doc-0003", approved_doc: true },
    });
    const run = await runGate(loadGate("memory-write", { dir: DIR }), ctx);
    expect(verdict(run, "SPEC_EXISTS")).toBe("pass");
    expect(verdict(run, "OWNER_NAMED")).toBe("pass");
  });

  it("blocks a payout with a missing settlement id, whoever asks", async () => {
    const spec = loadGate("payout", { dir: DIR });
    const base = contextFor("refund-policy", {
      work_item: {
        id: "wi-0011",
        title: "Refund order A-118",
        role_id: "rol-2",
        actor_kind: "human",
        sentence_id: "sent-0003",
        size_lumens: 1,
        claimed_files: ["src/payments/refund-screen.ts"],
        changed_files: ["src/payments/refund-screen.ts"],
      },
      // Auntie Lim's stall: the money path never named a settlement id, so the gate should stop.
      payout: { amount_usd: 24, order_ref: "A-118" },
      rollback: {
        plan: "Issue the reversal credit through the payout screen, write one ledger entry naming the original entry, and telephone the customer the same day. Rehearsed on staging 2026-01-04 (run-0031).",
        rehearsal_ref: "run-0031",
      },
    });
    const blocked = await runGate(spec, base);
    expect(blocked.verdict).toBe("fail");
    expect(verdict(blocked, "RED_BUTTON")).toBe("fail");
    expect(reasons(blocked, "RED_BUTTON")).toMatch(/settlement id/);
    expect(() => assertGatePassed(blocked)).toThrowError(/gate payout blocked wi-0011/);
    const withId = await runGate(spec, { ...base, payout: { settlement_id: "set_9fA3bC7d1e", amount_usd: 24, order_ref: "A-118" } });
    expect(verdict(withId, "RED_BUTTON")).toBe("pass");
    expect(withId.verdict).toBe("pass");
    const malformed = await runGate(spec, { ...base, payout: { settlement_id: "set_12", order_ref: "A-118" } });
    expect(reasons(malformed, "RED_BUTTON")).toMatch(/does not match/);
  });

  it("refuses send / delete / pay the moment an agent role asks for one", async () => {
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope", { requested_tools: ["tool:git:diff", "tool:email:send"] }));
    expect(verdict(run, "RED_BUTTON")).toBe("fail");
    expect(reasons(run, "RED_BUTTON")).toContain("tool:email:send");
    expect(run.verdict).toBe("fail");
    // an ordinary tool key is not a red button: same shape, different answer
    const fine = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope", { requested_tools: ["tool:git:diff"] }));
    expect(verdict(fine, "RED_BUTTON")).toBe("pass");
  });

  it("catches a Builder diff that wandered outside the declared scope", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const run = await runGate(
      spec,
      contextFor("badge-feature-scope", {
        work_item: {
          id: "wi-0002",
          title: "Badge shows the gate verdict",
          role_id: "rol-2",
          actor_kind: "agent",
          sentence_id: "sent-0002",
          size_lumens: 2,
          claimed_files: ["src/ui/badge.ts"],
          changed_files: ["src/ui/badge.ts", "src/ui/leaderboard.ts", "src/db/schema.ts"],
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("fail");
    expect(reasons(run, "DIFF_SCOPE")).toContain("src/ui/leaderboard.ts");
    expect(run.verdict).toBe("fail");
    expect(run.blocking).toBe(true);
  });

  it("kills a diff that touches a banned path, even when the scope was declared", async () => {
    const run = await runGate(
      loadGate("ship", { dir: DIR }),
      contextFor("badge-feature-scope", {
        work_item: {
          id: "wi-0003",
          title: "Badge shows the gate verdict",
          role_id: "rol-2",
          actor_kind: "agent",
          sentence_id: "sent-0002",
          size_lumens: 2,
          claimed_files: ["pnpm-lock.yaml", "app/drizzle/0009_more.sql"],
          changed_files: ["pnpm-lock.yaml", "app/drizzle/0009_more.sql"],
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("fail");
    expect(reasons(run, "DIFF_SCOPE")).toContain("banned path");
  });

  it("warns instead of blocking when a diff is merely too big to review in ten minutes", async () => {
    const many = Array.from({ length: 12 }, (_, i) => `src/ui/badge${String(i)}.ts`);
    const run = await runGate(
      loadGate("ship", { dir: DIR }),
      contextFor("badge-feature-scope", {
        work_item: {
          id: "wi-0004",
          title: "Badge sweep",
          role_id: "rol-2",
          actor_kind: "agent",
          sentence_id: "sent-0002",
          size_lumens: 6,
          claimed_files: many,
          changed_files: many,
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("warn");
    expect(run.verdict).toBe("warn");
    expect(run.blocking).toBe(false);
    expect(() => assertGatePassed(run)).not.toThrow();
  });

  it("a warning-level failure on payout only warns (DIFF_SCOPE is warning there)", async () => {
    const run = await runGate(
      loadGate("payout", { dir: DIR }),
      contextFor("refund-policy", {
        work_item: {
          id: "wi-0005",
          title: "Refund screen copy",
          role_id: "rol-2",
          actor_kind: "human",
          sentence_id: "sent-0003",
          size_lumens: 2,
          claimed_files: ["src/payments/refund-screen.ts"],
          changed_files: ["src/payments/refund-screen.ts", "src/payments/receipt.ts", "src/payments/pdf.ts", "src/payments/mail.ts", "src/payments/log.ts", "src/payments/ui.ts"],
        },
        payout: { settlement_id: "set_9fA3bC7d1e" },
        rollback: {
          plan: "Revert the copy change, flush the receipt cache, and confirm the ledger entry for the payout stays untouched. Walked on staging on 2026-01-05 (run-0040).",
          rehearsal_ref: "run-0040",
        },
      }),
    );
    expect(verdict(run, "DIFF_SCOPE")).toBe("warn");
    expect(run.verdict).not.toBe("fail");
    expect(run.blocking).toBe(false);
  });

  it("fails closed on a tampered contract row even when every other field is tidy", async () => {
    const row = stored("badge-feature-scope");
    const tampered: StoredContract = { ...row, revision: { ...row.revision, scope: `${row.revision.scope} and anything else we feel like` } };
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope", { sentence: tampered }));
    expect(verdict(run, "SPEC_EXISTS")).toBe("fail");
    expect(reasons(run, "SPEC_EXISTS")).toMatch(/content_hash/);
  });

  it("a spec marked non-blocking can warn but never block", async () => {
    const spec = { ...loadGate("ship", { dir: DIR }), blocking: false };
    const run = await runGate(spec, contextFor("cake-shop-regulars-10-percent"));
    expect(run.verdict).toBe("warn");
    expect(run.blocking).toBe(false);
    expect(verdict(run, "SPEC_EXISTS")).toBe("fail");
  });

  it("offers exactly six implementations, and they are functions of (params, evidence)", () => {
    const keys = Object.keys(CHECK_IMPLS).sort();
    expect(keys).toEqual([...checkTypes].sort());
    expect(pathMatches("src/ui/**", "src/ui/badge.ts")).toBe(true);
    expect(pathMatches("src/ui/**", "src/db/schema.ts")).toBe(false);
    expect(pathMatches("*.pem", "certs/server.pem")).toBe(true);
    expect(scopeMentionsFile("Render a pass/fail badge from an existing gate result.", "src/ui/badge.ts")).toBe(true);
    expect(scopeMentionsFile("Render a pass/fail badge.", "src/leaderboard.ts")).toBe(false);
  });
});

describe("gate reports and durable rows", () => {
  it("renders every check, every reason, and the next action per failure", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const run = await runGate(spec, contextFor("temple-open-today"));
    const text = renderGateReport(run);
    for (const c of checkTypes) expect(text).toContain(c);
    expect(text).toMatch(/gate ship\s+→\s+FAIL/);
    expect(text).toContain("Evidence:");
    expect(text).toContain("Next actions:");
    expect(nextActions(run).join("\n")).toContain("SPEC_EXISTS");
    expect(REPORT_SECTIONS).toContain("verdict");
  });

  it("renders markdown for a pull-request comment, with the same facts", async () => {
    const run = await runGate(loadGate("payout", { dir: DIR }), contextFor("refund-policy", { payout: {} }));
    const md = renderGateReport(run, { mode: "markdown" });
    expect(md.startsWith("## Gate `payout`")).toBe(true);
    expect(md).toContain("**RED_BUTTON**");
    expect(md).toContain("settlement id");
  });

  it("writes one aggregate gate_run row plus one per check", async () => {
    const sink = new MemoryGateRunSink();
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("badge-feature-scope"));
    await sink.write(run);
    const rows = gateRunRows(run);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toMatchObject({ id: run.id, gate_id: "ship", work_item_id: "wi-0001", verdict: "pass" });
    // The aggregate row carries the run's FIRST REAL evidence pointer. `gate://<key>/<id>` is only
    // the fallback for a run that produced no evidence at all, and a passing run always has some —
    // evidence #0 here is the owned-sentence pointer, which is the thing an auditor follows.
    expect(rows[0]?.evidence_uri).toBe(run.evidence[0]);
    expect(rows[0]?.evidence_uri.startsWith("sent://")).toBe(true);
    // §4.3: `gate_run.id` plus a two-digit, zero-padded check ordinal — `-c01`, never `-c1`.
    expect(rows.map((r) => r.id)).toContain(`${run.id}-c01`);
    expect(rows.slice(1).map((r) => r.id)).toEqual(run.checks.map((_, i) => `${run.id}-c${String(i + 1).padStart(2, "0")}`));
    expect(rows.slice(1).map((r) => r.gate_id)).toEqual(run.checks.map((c) => `ship:${c.check}`));
    // Every per-check row has a non-empty pointer, real or fallback; none is a blank string.
    for (const row of rows.slice(1)) expect(row.evidence_uri.length).toBeGreaterThan(0);
    const history = await sink.history("ship");
    expect(history).toHaveLength(1);
  });

  it("parameterises the SQL insert for the §5 gate_run table", async () => {
    const calls: { sql: string; params: readonly unknown[] }[] = [];
    const sink = new SqlGateRunSink({
      run: async (sql: string, params: readonly unknown[] = []) => {
        calls.push({ sql, params });
        return [];
      },
    });
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("notify-idempotency-rule"));
    await sink.write(run);
    expect(calls).toHaveLength(7);
    expect(calls[0]?.sql).toContain("INSERT INTO gate_run");
    expect(calls[0]?.params[0]).toBe(run.id);
    expect(calls[0]?.params[2]).toBe("wi-0001");
    expect(calls[1]?.params[1]).toBe("ship:SPEC_EXISTS");
  });

  it("summarises a history for GET /api/v1/gates/:gateKey/history", async () => {
    const spec = loadGate("ship", { dir: DIR });
    const good = await runGate(spec, contextFor("badge-feature-scope"));
    const bad = await runGate(spec, contextFor("temple-open-today"));
    const summary = summarizeRuns([good, bad]);
    expect(summary.runs).toBe(2);
    expect(summary.passes).toBe(1);
    expect(summary.fails).toBe(1);
    expect(summary.pass_rate).toBe(0.5);
    expect(summary.last_verdict).toBe("fail");
    expect(summary.by_check.find((c) => c.check === "SPEC_EXISTS")).toMatchObject({ pass: 1, fail: 1 });
    expect(summary.most_frequent_reason?.reason.length).toBeGreaterThan(4);
  });

  it("shapes the §4.1 error triple for a blocked run", async () => {
    const run = await runGate(loadGate("ship", { dir: DIR }), contextFor("cake-shop-regulars-10-percent"));
    const body = gateErrorTriple(run);
    expect(body.error.code).toBe("GATE_FAILED");
    expect(body.error.details["gate_key"]).toBe("ship");
    expect(body.error.message).toContain("did not pass");
  });

  it("works straight off a repository row, end to end, with no database", async () => {
    const repo = new MemorySentenceRepo();
    await seedCanonicalSentences(repo);
    const row = await repo.requireApproved("sent-0002", { at: new Date(AT) });
    const ctx = contextFor("badge-feature-scope", { sentence: row });
    const run = await runGate(loadGate("ship", { dir: DIR }), ctx);
    expect(run.verdict).toBe("pass");
    expect(run.work_item_id).toBe("wi-0001");
  });
});
