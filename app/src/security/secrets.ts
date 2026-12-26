// app/src/security/secrets.ts
// Two promises, both cheap to honour and expensive to break:
//
//   1. A secret's VALUE never enters a log line, an error `details` object, an audit bundle or a
//      test snapshot. We write the env var NAME and whether it is set — enough for an operator to
//      diagnose, useless to anyone who steals the log.
//   2. Before any text leaves the process (log shipper, `/api/v1/audit/bundle`, `lumen ledger
//      export`), it is checked. If we cannot prove the text does not contain a secret value, we
//      refuse and say which variable we are worried about — again by name, never by value.
//
// This is defence-in-depth, not a vault. The vault is the OS keychain or the platform secret
// store; this file is the seatbelt that keeps a `console.log({ config })` from becoming an
// incident. `LUMEN_PROVIDER_API_KEY` printed once in a debug line is a credential that has to be
// rotated at 2 a.m., which is exactly the kind of night spec §3 tells you to budget for.

/** Variable names whose values are secrets. Matched by exact name, not by fuzzy substring. */
export const SECRET_ENV_NAMES: readonly string[] = [
  "LUMEN_PROVIDER_API_KEY",
  "LUMEN_JWT_SECRET",
  "LUMEN_DATABASE_URL",
  "LUMEN_WEBHOOK_SIGNING_SECRET",
  "LUMEN_STRIPE_SECRET_KEY",
  "LUMEN_SMTP_PASSWORD",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "AWS_SECRET_ACCESS_KEY",
  "DATABASE_URL",
];

/** Names we will print at all, and what we print for them. */
export const CONFIG_ENV_NAMES: readonly string[] = [
  "LUMEN_PORT",
  "LUMEN_LOG_LEVEL",
  "LUMEN_MAX_SPEND_USD_PER_DAY",
  "LUMEN_MODEL",
  "LUMEN_PROVIDER_BASE_URL",
  "LUMEN_DATA_DIR",
  "LUMEN_APP_ENV",
];

const SECRET_NAME_SET = new Set(SECRET_ENV_NAMES);

/** A secret leaked into loggable text. `names` are variables, never values. */
export class SecretsLeakError extends Error {
  readonly code = "SECRET_IN_OUTPUT";
  readonly status = 500;
  readonly details: { names: string[]; kinds: string[]; where: string };
  constructor(names: string[], kinds: string[], where: string) {
    super(`refusing to log or export text that appears to contain secret material (${names.join(", ") || kinds.join(", ")})`);
    this.name = "SecretsLeakError";
    this.details = { names, kinds, where };
  }
}

export function isSecretEnvName(name: string): boolean {
  return SECRET_NAME_SET.has(name.toUpperCase());
}

/**
 * The loggable view of a config object: non-secret values as-is, secret values as `<set>` or
 * `<unset>` — never the value, never a truncated hint of it.
 */
export function redactEnvForLog(env: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of [...SECRET_ENV_NAMES, ...CONFIG_ENV_NAMES]) {
    const value = env[name];
    out[name] = isSecretEnvName(name)
      ? value && value.length > 0
        ? "<set>"
        : "<unset>"
      : value ?? "<unset>";
  }
  return out;
}

/** The kinds this module recognises by shape. Exported so a bundle can list what was checked. */
export const SECRET_PATTERN_KINDS: readonly string[] = [
  "bearer-header",
  "openai-style-key",
  "aws-style-key",
  "url-credentials",
  "private-key-block",
  "jwt",
  "assignment",
];

/** Shape strings that are secrets even when nobody remembers to name the variable. */
const SECRET_PATTERNS: readonly { kind: string; re: RegExp }[] = [
  { kind: "bearer-header", re: /\bAuthorization\s*[:=]\s*(?:Bearer|Basic)\s+\S+/giu },
  { kind: "openai-style-key", re: /\bsk-[A-Za-z0-9_-]{12,}\b/gu },
  { kind: "aws-style-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu },
  { kind: "url-credentials", re: /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:[^/\s@]*@[^/\s]+/giu },
  { kind: "private-key-block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu },
  { kind: "jwt", re: /\beb[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu },
  { kind: "assignment", re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|private[_-]?key)\b\s*[:=]\s*"[^"\n]{4,}"/giu },
];

/** Every pattern-shaped secret in a string, described by kind and offset only. */
export function findSecretPatterns(text: string): { kind: string; start: number; end: number }[] {
  const hits: { kind: string; start: number; end: number }[] = [];
  for (const { kind, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    let m = re.exec(text);
    while (m !== null) {
      hits.push({ kind, start: m.index, end: m.index + m[0].length });
      re.lastIndex = re.lastIndex === m.index ? re.lastIndex + 1 : re.lastIndex;
      m = re.exec(text);
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/**
 * Replace secret material with its variable name. `postgres://lumen:sup3rs3cr3t@localhost:5433/lumen`
 * becomes `env:LUMEN_DATABASE_URL`. Called by the log serializer and by the audit exporter.
 */
export function redactSecrets(
  text: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { text: string; replaced: string[] } {
  const replaced: string[] = [];
  let out = text;
  for (const name of SECRET_ENV_NAMES) {
    const value = env[name];
    if (!value || value.length < 4) continue; // a 3-char "secret" would redact half the log
    let found = false;
    while (out.includes(value)) {
      out = out.replace(value, `env:${name}`);
      found = true;
    }
    if (found && !replaced.includes(name)) replaced.push(name);
  }
  for (const hit of findSecretPatterns(out)) {
    const label = `env:${hit.kind.toUpperCase()}_REDACTED`;
    out = `${out.slice(0, hit.start)}${label}${out.slice(hit.end)}`;
    if (!replaced.includes(hit.kind)) replaced.push(hit.kind);
  }
  return { text: out, replaced };
}

/**
 * The gate before anything is written to a log sink or handed to an auditor. Throws
 * `SecretsLeakError` naming the variables at risk; never echoes the value that was found.
 */
export function assertNoSecretsInText(
  text: string,
  opts: { env?: Readonly<Record<string, string | undefined>>; where?: string } = {},
): void {
  const env = opts.env ?? process.env;
  const where = opts.where ?? "output";
  const names = SECRET_ENV_NAMES.filter((name) => {
    const value = env[name];
    return Boolean(value && value.length >= 4 && text.includes(value));
  });
  const kinds = findSecretPatterns(text).map((h) => h.kind);
  if (names.length > 0 || kinds.length > 0) throw new SecretsLeakError(names, [...new Set(kinds)], where);
}

/** Same check for a structured object, without ever stringifying a secret into the error. */
export function assertNoSecretsInValue(
  value: unknown,
  opts: { env?: Readonly<Record<string, string | undefined>>; where?: string } = {},
): void {
  let text: string;
  try {
    text = JSON.stringify(value) ?? "";
  } catch {
    text = "";
  }
  assertNoSecretsInText(text, opts);
}

/** The env-derived sentence a log line starts with, safe to paste into a ticket. */
export function configSummaryLine(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const parts = CONFIG_ENV_NAMES.map((name) => `${name}=${env[name] ?? "<unset>"}`);
  const secretBits = SECRET_ENV_NAMES.map((name) => `${name}:${env[name] ? "set" : "unset"}`).filter((s) => !s.endsWith("unset"));
  return `${parts.join(" ")} secretsSet=[${secretBits.map((s) => s.split(":")[0]).join(",")}]`;
}
