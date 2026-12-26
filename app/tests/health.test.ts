// app/tests/health.test.ts — Part 01's proof that the API answers honestly.
// No TCP port is bound: fastify.inject() sends a fake request through the real
// router in-process, so the test runs identically with or without Docker.

import { describe, expect, it } from "vitest";
import type { Db } from "../src/db/index.js";
import { loadConfig } from "../src/config.js";
import { buildApp } from "../src/server.js";

const testConfig = loadConfig({ NODE_ENV: "test", LUMEN_LOG_LEVEL: "fatal" });

/** A Db-shaped object whose database is, definitively, not there. */
function deadDb(): Db {
  return {
    sql: null as unknown as Db["sql"],
    client: null as unknown as Db["client"],
    unsafe: async () => {
      throw new Error("connection refused by the test suite");
    },
    query: async () => {
      throw new Error("connection refused by the test suite");
    },
    tx: async () => {
      throw new Error("connection refused by the test suite");
    },
    close: async () => undefined,
  };
}

describe("GET /api/v1/health", () => {
  it("reports ok with no db wired (unit mode)", async () => {
    const app = buildApp({ config: testConfig });
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", version: "0.1.0", db: "absent" });
    await app.close();
  });

  it("reports 503 degraded when the database is unreachable", async () => {
    const app = buildApp({ config: testConfig, db: deadDb() });
    const res = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: "degraded", db: "down" });
    await app.close();
  });
});

describe("the §4.1 error shape", () => {
  it("renders unknown routes as NOT_FOUND with the full triple", async () => {
    const app = buildApp({ config: testConfig });
    const res = await app.inject({ method: "GET", url: "/api/v1/no-such-thing" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "no route GET /api/v1/no-such-thing",
        details: { method: "GET", url: "/api/v1/no-such-thing" },
      },
    });
    await app.close();
  });
});
