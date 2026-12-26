// app/src/config.ts
// The single door through which every environment variable enters Lumen.
//
// Why a door and not a free-for-all: `process.env.SOME_TYPO` silently returns
// undefined, and silent undefined in a one-person company becomes a silent
// default in production. Here, one Zod schema (Zod is the validation library
// that turns "unknown string from the outside world" into "typed value or a
// precise complaint") describes every variable, its default, and its limits. An
// invalid environment fails at boot with a list of problems — never at 2 a.m.
// mid-run.
//
// Contract (ECOSYSTEM-SPEC §13.4): exports `Config`, `loadConfig(env)`, `config`.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { AppError, ErrorCodes, type ErrorBody } from "./errors.js";

/** The log levels Lumen accepts, in order of chattiness. Matches Pino (our logger). */
export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** The typed, validated view of the world that Lumen runs inside. */
export interface Config {
  /** Canonical dev value: postgres://lumen:lumen@localhost:5433/lumen */
  databaseUrl: string;
  /** Any OpenAI-compatible endpoint; local Ollama's default is http://localhost:11434/v1 */
  providerBaseUrl: string;
  /** Empty for local providers (Ollama needs none); a real key for hosted ones. */
  providerApiKey: string;
  /** Model name sent to the provider. Sample catalogue: lumen-frontier, lumen-fast, lumen-local. */
  model: string;
  /** HTTP API port. The website dev server uses 3000; Lumen uses 3001 (spec §4.1). */
  port: number;
  logLevel: LogLevel;
  /** Hard ceiling on model spend per day, USD (spec §13.1 default: 40). */
  maxSpendUsdPerDay: number;
  /** Session-signing secret. Empty is only legal outside production (enforced below). */
  jwtSecret: string;
  /** Where shared read-only data lives: fixtures, samples. */
  dataDir: string;
}

/** Every variable Lumen reads. Anything not in this schema is ignored on purpose. */
export const CONFIG_KEYS = [
  "LUMEN_DATABASE_URL",
  "LUMEN_PROVIDER_BASE_URL",
  "LUMEN_PROVIDER_API_KEY",
  "LUMEN_MODEL",
  "LUMEN_PORT",
  "LUMEN_LOG_LEVEL",
  "LUMEN_MAX_SPEND_USD_PER_DAY",
  "LUMEN_JWT_SECRET",
  "LUMEN_DATA_DIR",
] as const;

const envSchema = z
  .object({
    LUMEN_DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must start with postgres:// or postgresql://")
      .default("postgres://lumen:lumen@localhost:5433/lumen"),
    LUMEN_PROVIDER_BASE_URL: z
      .string()
      .regex(/^https?:\/\//, "must start with http:// or https://")
      .default("http://localhost:11434/v1"),
    // Empty string is a legal value (local Ollama), so no .min(1).
    LUMEN_PROVIDER_API_KEY: z.string().default(""),
    LUMEN_MODEL: z.string().min(1).default("lumen-fast"),
    LUMEN_PORT: z.coerce
      .number()
      .int("port must be a whole number")
      .min(1)
      .max(65_535)
      .default(3001),
    LUMEN_LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
    LUMEN_MAX_SPEND_USD_PER_DAY: z.coerce.number().positive().default(40),
    LUMEN_JWT_SECRET: z.string().default(""),
    LUMEN_DATA_DIR: z.string().min(1).default("../data"),
  })
  .superRefine((env, ctx) => {
    // A JWT secret you did not set is fine on a laptop, fatal on a server.
    if (process.env.NODE_ENV === "production" && env.LUMEN_JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["LUMEN_JWT_SECRET"],
        message: "must be at least 32 characters when NODE_ENV=production",
      });
    }
  });

/** Turn Zod's issue list into the §4.1 error triple — readable, scriptable, stable. */
export function issuesToErrorBody(issues: z.ZodIssue[]): ErrorBody {
  return {
    code: ErrorCodes.CONFIG_INVALID,
    message: "environment validation failed",
    details: {
      issues: issues
        .map((i) => ({ path: i.path.join("."), message: i.message }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    },
  };
}

/**
 * Validate a raw environment record (usually `process.env`, sometimes a test
 * fixture) and return the typed Config. Throws AppError(CONFIG_INVALID, 400)
 * listing every problem at once, so you fix your .env in one pass.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // process.env carries symbol/index noise; feed Zod only plain string entries.
  const plain: Record<string, string> = {};
  for (const key of CONFIG_KEYS) {
    const value = env[key];
    if (value !== undefined) plain[key] = value;
  }
  const parsed = envSchema.safeParse(plain);
  if (!parsed.success) {
    const body = issuesToErrorBody(parsed.error.issues);
    throw new AppError(body.code, body.message, 400, body.details);
  }
  return Object.freeze({
    databaseUrl: parsed.data.LUMEN_DATABASE_URL,
    providerBaseUrl: parsed.data.LUMEN_PROVIDER_BASE_URL.replace(/\/+$/, ""),
    providerApiKey: parsed.data.LUMEN_PROVIDER_API_KEY,
    model: parsed.data.LUMEN_MODEL,
    port: parsed.data.LUMEN_PORT,
    logLevel: parsed.data.LUMEN_LOG_LEVEL,
    maxSpendUsdPerDay: parsed.data.LUMEN_MAX_SPEND_USD_PER_DAY,
    jwtSecret: parsed.data.LUMEN_JWT_SECRET,
    // Relative paths resolve against the current working directory; the series
    // runs every command from app/, so the default "../data" is the repo's data/.
    dataDir: resolve(parsed.data.LUMEN_DATA_DIR),
  }) as Config;
}

/**
 * Read `KEY=value` lines from a .env file into a record. Deliberately tiny:
 * no shell interpolation, no multiline values, `#` comments allowed, quotes
 * stripped. If the file does not exist, return nothing — absence is normal.
 * A real .env stays gitignored; the template is committed (.env.example).
 */
export function loadDotEnvFile(path = ".env"): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const rawLine of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/**
 * The convenience singleton: .env (if present) layered under the real
 * environment, then validated. Entries in the actual environment win over the
 * file, because `LUMEN_PORT=4000 node ...` should beat a stale .env line.
 * Import this when you want zero ceremony; call loadConfig() yourself in tests.
 */
export const config: Config = loadConfig({ ...loadDotEnvFile(), ...process.env });
