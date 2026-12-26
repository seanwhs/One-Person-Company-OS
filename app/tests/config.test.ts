// app/tests/config.test.ts — Part 01's first tests: the environment door.
// If these fail, nothing else in the repo is trustworthy, because every module
// reads its address, port and ceiling through loadConfig().

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONFIG_KEYS, loadConfig, loadDotEnvFile } from "../src/config.js";
import { isAppError } from "../src/errors.js";

const EMPTY_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };

describe("loadConfig (the environment door)", () => {
  it("applies the canonical defaults from spec §4.1 when nothing is set", () => {
    const cfg = loadConfig(EMPTY_ENV);
    expect(cfg.databaseUrl).toBe("postgres://lumen:lumen@localhost:5433/lumen");
    expect(cfg.providerBaseUrl).toBe("http://localhost:11434/v1");
    expect(cfg.model).toBe("lumen-fast");
    expect(cfg.port).toBe(3001);
    expect(cfg.logLevel).toBe("info");
    expect(cfg.maxSpendUsdPerDay).toBe(40);
    expect(cfg.providerApiKey).toBe("");
  });

  it("trims trailing slashes off the provider base URL", () => {
    const cfg = loadConfig({ ...EMPTY_ENV, LUMEN_PROVIDER_BASE_URL: "http://ollama:11434/v1///" });
    expect(cfg.providerBaseUrl).toBe("http://ollama:11434/v1");
  });

  it("coerces numeric strings and rejects a port that is not a port", () => {
    expect(loadConfig({ ...EMPTY_ENV, LUMEN_PORT: "8080" }).port).toBe(8080);
    expect(() => loadConfig({ ...EMPTY_ENV, LUMEN_PORT: "not-a-door" })).toThrowError();
    try {
      loadConfig({ ...EMPTY_ENV, LUMEN_PORT: "99999" });
      expect.unreachable("port above 65535 must throw");
    } catch (err) {
      expect(isAppError(err)).toBe(true);
      if (isAppError(err)) {
        expect(err.code).toBe("CONFIG_INVALID");
        expect(err.status).toBe(400);
        const issues = err.details["issues"];
        expect(Array.isArray(issues)).toBe(true);
      }
    }
  });

  it("refuses a database URL that is not PostgreSQL", () => {
    expect(() =>
      loadConfig({ ...EMPTY_ENV, LUMEN_DATABASE_URL: "mysql://user:pw@localhost:3306/db" }),
    ).toThrowError();
  });

  it("returns a frozen object so nobody edits global truth at 2 a.m.", () => {
    const cfg = loadConfig(EMPTY_ENV);
    expect(Object.isFrozen(cfg)).toBe(true);
  });

  it("lists only LUMEN_-prefixed variables in the public key set", () => {
    expect(CONFIG_KEYS.every((k) => k.startsWith("LUMEN_"))).toBe(true);
    expect(CONFIG_KEYS).toContain("LUMEN_MAX_SPEND_USD_PER_DAY");
  });
});

describe("loadDotEnvFile (the 20-line .env reader)", () => {
  it("parses comments, blank lines, quotes, and an = inside a value", () => {
    const dir = mkdtempSync(join(tmpdir(), "lumen-env-"));
    const file = join(dir, ".env");
    try {
      writeFileSync(
        file,
        [
          "# a comment",
          "",
          "A=1",
          'B="two words"',
          "C='three'",
          "D=x=y",
          "  # indented comment",
          "no_equals_line",
        ].join("\n"),
        "utf8",
      );
      const parsed = loadDotEnvFile(file);
      expect(parsed).toEqual({ A: "1", B: "two words", C: "three", D: "x=y" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns an empty record when the file does not exist", () => {
    expect(loadDotEnvFile(join(tmpdir(), "definitely-not-here-4242", ".env"))).toEqual({});
  });
});
