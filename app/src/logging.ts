// app/src/logging.ts
// One logger for the whole system, wrapping Pino — a fast JSON logger whose
// entries are machine-readable lines. Two rules, enforced here once:
//
//   1. Structure beats prose. Every log line is JSON with at least `level`,
//      `time`, `msg`, and a `component` saying which module spoke. A human can
//      read it; a script can grep it; an auditor can reconstruct a timeline
//      from it. "It works on my machine" is not evidence — the log is.
//   2. Secrets never enter the log. Pino's `redact` option blanks fields by
//      JSON path, so an accidentally-logged request object cannot leak an API
//      key or an Authorization header. Redaction is a property of the logger,
//      not a promise from every future contributor.
//
// Contract (ECOSYSTEM-SPEC §13.4): exports `log` and `childLogger(component)`.

import { pino, type LoggerOptions } from "pino";
import { config } from "./config.js";

/** Field paths Pino blanks out before anything is written. Add to this list, never remove. */
const REDACT_PATHS = [
  "LUMEN_PROVIDER_API_KEY",
  "providerApiKey",
  "provider_api_key",
  "apiKey",
  "api_key",
  "LUMEN_JWT_SECRET",
  "jwtSecret",
  "req.headers.authorization",
  "req.headers.cookie",
  "password",
];

function buildOptions(): LoggerOptions {
  const opts: LoggerOptions = {
    level: process.env.LUMEN_LOG_LEVEL ?? config.logLevel,
    // ISO-8601 UTC timestamps — the only timestamp format that survives
    // being read by someone in another timezone (spec §4.3).
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    base: { pid: process.pid },
  };
  // Human-pretty output only when explicitly asked for, and never in
  // production: JSON lines remain the default so machines stay first-class.
  if (process.env.LUMEN_PRETTY === "1" && process.env.NODE_ENV !== "production") {
    opts.transport = {
      target: "pino-pretty",
      options: { colorize: true, translateTime: "SYS:HH:MM:ss", ignore: "pid,hostname" },
    };
  }
  return opts;
}

/** The root logger. Import this rather than constructing your own pino instance. */
export const log = pino(buildOptions());

/**
 * A child logger tagged with the speaking module, e.g. childLogger("db.migrate")
 * stamps every line with {"component":"db.migrate"} — which is how a reader of
 * the ledger-era logs can follow one module's thread through the noise.
 */
export function childLogger(component: string): typeof log {
  return log.child({ component });
}
