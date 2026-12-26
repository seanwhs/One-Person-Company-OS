// app/vitest.config.ts — test runner configuration.
// Tests live in app/tests/, run on plain Node (no browser), and none of them are
// allowed to touch the network or a live database: Lumen's tests run against the
// FakeProvider (src/providers/fake.ts) and an in-memory fake for the DB port.
// Anything slower than 10 seconds is treated as hung, because a unit test that
// needs minutes is an integration test wearing a trench coat.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globals: false,
    testTimeout: 10_000,
    hookTimeout: 10_000,
    // One worker, deterministic order: the hash chain and the ledger fixtures
    // are sequenced, and a parallel runner reordering them would produce
    // flakes that look like bugs in the chain.
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
  },
});
