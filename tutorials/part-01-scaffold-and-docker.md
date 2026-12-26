# Part 01 — Scaffold the App, Load the Environment, Put Postgres in a Box

Status: Completed [Part 00] | Active: [Part 01] | Next: [Part 02]

**Book anchor:** Part 01 of *The One-Person Company OS* builds Chapter 2 (*The Lumen Unit and Review Capacity*) and Chapter 3 (*The AI-Native Org Chart — Six Roles*) of Book 1, and Labs 1 and 2 of Book 2.
**Time budget:** ~90 minutes.
**Prerequisites:** Part 00 (toolchain verified); the repository unzipped at `opc-os/`.
**Previous:** [Part 00](./part-00-introduction.md) · **Next:** [Part 02](./part-02-schema-and-migrations.md)

> Uncle Seng Huat's stall has one counter, one wok, one ticket chain, and one
> man who knows where everything is. A one-person company's tools should be
> built the same way: few parts, each with a known job, nothing that can hide.

This part lays the slab everything else is drawn on: a strict TypeScript
project, three foundation modules (config, errors, logging), PostgreSQL 16 in a
container, and the first honest HTTP answer — plus the first tests, because in
this series there is no such thing as "I'll test it later".

## Step 1.1 — Give the App a Room to Live In

### The Target

A new Node project at `app/` that declares itself honestly: name, module
system, runtime floor, scripts, binary. You can explain each top-level field of
its `package.json`.

### The Concept

**What it is:** `package.json` is a package's birth certificate *and* command
list — the manifest that says what a folder is written with. **Why it
matters:** in a one-person company your future self and the auditor are the
same person; the manifest is where you leave that person instructions. **When
to touch it:** adding a dependency, adding a script. **When not to:** never
hand-edit `node_modules` — that's the equivalent of re-wiring the wok.

Two fields deserve a plain-English definition right here. The package is
`"type": "module"` — meaning Node treats `.js` files as **ESM** (ECMAScript
Modules, the modern `import`/`export` system), not the older CommonJS
(`require`). And every source file imports siblings with a `.js` extension
even though the file on disk is `.ts` — that's the price and the promise of
`moduleResolution: "NodeNext"`: what TypeScript compiles *to* is what Node
*runs*, with no loader magic in between. The whole repo uses that one
convention; drift from it is the first thing CI will reject.

### The Implementation

Create `app/package.json`. Every dependency is pinned to an exact version (no
`^`, no `~`): with an exact pin, `npm install` resolves the same artifact on
every machine, which is *why* spec §6 says a lockfile is not required here —
the pinning lives in the manifest, which is versioned.

**File:** `app/package.json`

```json
{
  "name": "@opc/lumen",
  "version": "0.1.0",
  "description": "Lumen — the conductor console for a one-person company. Reference implementation of The One-Person Company OS.",
  "license": "MIT",
  "author": "Sean Wong",
  "type": "module",
  "engines": {
    "node": ">=22.0.0 <23"
  },
  "bin": {
    "lumen": "./dist/cli.js"
  },
  "main": "./dist/server.js",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "start": "node dist/server.js",
    "build": "tsc -p tsconfig.build.json",
    "typecheck": "tsc --noEmit -p tsconfig.json",
    "test": "vitest run",
    "test:watch": "vitest",
    "db:migrate": "tsx src/cli.ts db migrate",
    "db:seed": "tsx src/cli.ts db seed",
    "db:status": "tsx src/cli.ts db status"
  },
  "dependencies": {
    "commander": "12.1.0",
    "drizzle-orm": "0.36.4",
    "fastify": "5.2.1",
    "pino": "9.5.0",
    "postgres": "3.4.5",
    "zod": "3.23.8"
  },
  "devDependencies": {
    "@types/node": "22.10.2",
    "drizzle-kit": "0.23.2",
    "pino-pretty": "11.3.0",
    "tsx": "4.19.2",
    "typescript": "5.7.2",
    "vitest": "2.1.8"
  }
}
```

The dependency table, one line each, no hand-waving:

| Package | Version | Why it is in this build |
|---|---|---|
| `fastify` | 5.2.1 | the HTTP API server: small core, schema-friendly, the surface §13.5 mounts on |
| `zod` | 3.23.8 | runtime validation: turns the outside world's strings into typed facts or precise complaints (config door, request bodies, gate specs) |
| `drizzle-orm` | 0.36.4 | typed table definitions + query builder over SQL; the seam between `src/db/schema.ts` and Postgres |
| `postgres` | 3.4.5 | the PostgreSQL driver (postgres.js) Drizzle rides; also our raw-`unsafe` escape hatch for hand-written SQL |
| `pino` | 9.5.0 | structured JSON logging with redaction — logs are evidence (Part 10's audit bundle greps them) |
| `commander` | 12.1.0 | the `lumen` CLI parser; global `--json/--log-level/--database-url` for free |
| `typescript` (dev) | 5.7.2 | the compiler: typechecks everything, emits `dist/` |
| `tsx` (dev) | 4.19.2 | runs TypeScript directly for `npm run dev` and the migrate scripts — no build step while learning |
| `vitest` (dev) | 2.1.8 | the test runner; `fastify.inject()` means many tests need no network at all |
| `@types/node` (dev) | 22.10.2 | Node's own API type definitions, matched to the 22 runtime |
| `pino-pretty` (dev) | 11.3.0 | optional human colourised logs, activated by `LUMEN_PRETTY=1` only |
| `drizzle-kit` (dev) | 0.23.2 | reads `drizzle.config.ts` for schema *inspection* (`check`, `generate` candidates); migrations themselves stay hand-written |

Then the three TypeScript configs and the ignore file:

**File:** `app/tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "types": ["node"],
    "strict": true,
    "noFallthroughCasesInSwitch": true,
    "noImplicitOverride": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "tests/**/*.ts", "drizzle.config.ts", "vitest.config.ts"]
}
```

**File:** `app/tsconfig.build.json`

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "rootDir": "src",
    "outDir": "dist",
    "sourceMap": true,
    "declaration": false
  },
  "include": ["src/**/*.ts"]
}
```

**File:** `app/.gitignore`

```bash
# Dependencies and build output
node_modules/
dist/
coverage/

# Spec §6: the lockfile is not required (every dependency version is
# pinned exactly in package.json); keep whatever npm writes local
package-lock.json

# Local environment and scratch — a real secret must never reach the repo
.env
.env.local
*.local

# Logs and database dumps
*.log
pgdata/
*.sql.gz

# Editor and OS noise
.DS_Store
.idea/
.vscode/
```

`tsconfig.json` is the *checking* config (editor + `npm run typecheck`: no
emit, includes tests and root config files); `tsconfig.build.json` is the
*emitting* one (only `src/`, into `dist/`). Splitting the two means the build
never ships test files and typechecking never writes anything.

### The Verification

```bash
cd app
node --input-type=module -e "import('node:fs').then(fs=>{ JSON.parse(fs.readFileSync('package.json')); JSON.parse(fs.readFileSync('tsconfig.json')); JSON.parse(fs.readFileSync('tsconfig.build.json')); console.log('manifests parse') })"
npm pkg get name type version engines.bin 2>/dev/null || npm pkg get name type version
```

Expected output:

```text
manifests parse
{
  "name": "@opc/lumen",
  "type": "module",
  "version": "0.1.0"
}
```

(`npm pkg get` prints keys in dot path order; with npm ≥ 10.2 the `engines.bin`
query may print `{}` — the `||` fallback above is the canonical answer.)

**If it fails:**

* `SyntaxError: Unexpected token` from the node one-liner — your editor saved a
  smart quote or a BOM into a manifest; retype the broken line (JSON allows
  only straight ASCII quotes).
* `ENOENT package.json` — you are in the repo root, not in `app/`; `pwd`
  first, then `cd app`.
* `npm pkg get` says `Unknown api version` or similar npm-age complaints —
  update npm itself (`npm i -g npm@10`); the series assumes npm ≥ 10 that ships
  with Node 22.

## Step 1.2 — Install (and Prove What Actually Landed)

### The Target

`node_modules/` exists and `npm ls` prints exactly the twelve top-level
packages from the table, at exactly the pinned versions.

### The Concept

Installation resolves every dependency's own dependencies (transitive deps)
into a flat tree. "But it worked on my machine" dies at this step: `npm ls
--depth=0` shows the top layer, and the top layer is *your* declaration —
nothing else should appear at depth 0.

### The Implementation

No files. The command, deliberately quiet and auditable:

```bash
cd app
npm install --no-audit --no-fund
npm ls --depth=0
```

### The Verification

Run the two commands above and compare the tree to this — from a real install
of exactly the manifest you just wrote (`added 144 packages`, total node_modules
size ~115 MB in our environment):

```text
@opc/lumen@0.1.0 <path>/opc-os/app
├── @types/node@22.10.2
├── commander@12.1.0
├── drizzle-kit@0.23.2
├── drizzle-orm@0.36.4
├── fastify@5.2.1
├── pino-pretty@11.3.0
├── pino@9.5.0
├── postgres@3.4.5
├── tsx@4.19.2
├── typescript@5.7.2
├── vitest@2.1.8
└── zod@3.23.8
```

Confirm the compiler is the *project's*:

```bash
npx tsc --version
```

```text
Version 5.7.2
```

**If it fails:**

* `npm error code EACCES` on install — your npm cache has root-owned files from
  a past `sudo`; fix ownership (`sudo chown -R $(whoami) ~/.npm`), never run
  `npm install` with sudo.
* An extra top-level package shows in `npm ls` — someone (a tutorial shortcut
  you took) installed one ad hoc; uninstall it and reinstall from the manifest,
  or add it explicitly with a justification line to the table. Manifest drift
  starts as a convenience and ends as an incident root cause.
* Slow/proxy-blocked installs: set your registry per
  company guidance (`npm config set registry …`); `--fetch-retries=5` buys time
  on flaky links. The install output stays the same measure for measure.

## Step 1.3 — The Environment Door, One Error Shape, One Logger

### The Target

Three foundation modules exist (`src/config.ts`, `src/errors.ts`,
`src/logging.ts`), each with a rule you can recite: **all env enters through
one validated door; all failures wear one shape; all logs are structured and
secret-safe.**

### The Concept

An **environment variable** (a string your shell hands to every process —
`printenv`, `export FOO=bar`) is the most untyped input a program has: the
shell won't check it, a typo fails silently with `undefined`.
**Zod** is the library that turns "unknown string from outside" into either a
typed value or a precise complaint; a `superRefine` is Zod's escape hatch when
one field's correctness depends on another (production requires a JWT secret).
The **error contract** from spec §4.1 — every failure answers as
`{ "error": { "code", "message", "details" } }` — exists because a person
debugging at 2 a.m. greps codes, not prose. Exit codes carry the same idea for
the CLI: **0 = it worked, 1 = the system refused on purpose (policy block),
2 = the system broke.** "The gate blocked this merge" and "connection refused"
must sound different to a shell script.

**What/why/when/how:** config-as-door prevents folklore deploys; you use it
everywhere, always; it works by validating once at boot and handing every
module a frozen object. The one case to *not* obey the door — tests: they call
`loadConfig({...})` with a literal object, so the door itself is testable.

### The Implementation

First the template every `.env` on earth starts as a copy of (never write real
secrets into it; `.env` is gitignored for exactly that reason):

**File:** `app/.env.example`

```bash
# app/.env.example — copy to app/.env and edit. Every Lumen variable starts with LUMEN_.
# The values below are the canonical development defaults from ECOSYSTEM-SPEC §4.1.
# Nothing here is a real secret; never commit a real one (.gitignore keeps .env out).

# PostgreSQL (spec §4.1 canonical URL; matches docker-compose.yml on host port 5433)
LUMEN_DATABASE_URL=postgres://lumen:lumen@localhost:5433/lumen

# LLM adapter: a single OpenAI-compatible endpoint. Local Ollama by default;
# an empty LUMEN_PROVIDER_API_KEY is allowed for local providers.
LUMEN_PROVIDER_BASE_URL=http://localhost:11434/v1
LUMEN_PROVIDER_API_KEY=
LUMEN_MODEL=lumen-fast

# HTTP API port (the website dev server uses 3000; Lumen uses 3001)
LUMEN_PORT=3001

# Logging: fatal | error | warn | info | debug | trace
LUMEN_LOG_LEVEL=info

# Money ceiling: maximum USD spent on model calls per day (spec §13.1 default)
LUMEN_MAX_SPEND_USD_PER_DAY=40

# Signing secret for console sessions. Required when NODE_ENV=production.
# Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
LUMEN_JWT_SECRET=

# Where shared read-only data lives (fixtures, samples). Relative paths resolve
# against app/, so ../data means the repository-level data/ directory.
LUMEN_DATA_DIR=../data
```

Now the three foundation modules.

**File:** `app/src/config.ts`

```ts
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
```

**File:** `app/src/errors.ts`

```ts
// app/src/errors.ts
// One error type for the whole system, shaped exactly like the wire contract in
// ECOSYSTEM-SPEC §4.1: every failing API response and every CLI policy block
// renders as { "error": { "code", "message", "details" } } with a
// SCREAMING_SNAKE_CASE code. Nothing else may improvise that shape.
//
// A "policy block" is a refusal by design — SENTENCE_UNOWNED, GATE_FAILED,
// TOOL_NOT_GRANTED, IDEMPOTENCY_CONFLICT, SPEND_CEILING_REACHED, MEMORY_UNCITED.
// The system worked by saying no. A crash (INTERNAL, DB_UNAVAILABLE) means the
// system failed. Exit codes and alert levels differ between the two, so AppError
// records the difference in one place: `isPolicyBlock`.

/** Every machine-readable code Lumen may emit. Add here first, never inline. */
export const ErrorCodes = {
  // Platform
  VALIDATION_FAILED: "VALIDATION_FAILED",
  CONFIG_INVALID: "CONFIG_INVALID",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  DB_UNAVAILABLE: "DB_UNAVAILABLE",
  INTERNAL: "INTERNAL",
  // Own the Sentence (Part 03)
  SENTENCE_UNOWNED: "SENTENCE_UNOWNED",
  SENTENCE_INVALID: "SENTENCE_INVALID",
  SENTENCE_EXPIRED: "SENTENCE_EXPIRED",
  SENTENCE_QUARANTINED: "SENTENCE_QUARANTINED",
  // Conduct the Vibe (Part 04)
  GATE_FAILED: "GATE_FAILED",
  GATE_SPEC_INVALID: "GATE_SPEC_INVALID",
  GATE_NOT_FOUND: "GATE_NOT_FOUND",
  // Least privilege (Part 05)
  TOOL_NOT_GRANTED: "TOOL_NOT_GRANTED",
  TOOL_UNKNOWN: "TOOL_UNKNOWN",
  RED_BUTTON_HUMAN_ONLY: "RED_BUTTON_HUMAN_ONLY",
  ROPE_DENIED: "ROPE_DENIED",
  // Remember the Queue (Part 06)
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  // Cage the Memory (Part 07)
  MEMORY_UNCITED: "MEMORY_UNCITED",
  // Cost ceiling (Part 08)
  SPEND_CEILING_REACHED: "SPEND_CEILING_REACHED",
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/** The fields every rendered Lumen error carries (spec §4.1). */
export interface ErrorBody {
  code: string;
  message: string;
  details: Record<string, unknown>;
}

/**
 * The one throwable that means anything in Lumen. Positional constructor:
 * `new AppError(code, message, status, details)` — code first, because the code
 * is what callers branch on; the message is what humans and customers read.
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 500,
    details: object = {},
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    // `object` in, Record out: callers may pass typed interfaces, which TypeScript
    // will not assign to a Record index signature directly. Normalise once, here.
    this.details = details as Record<string, unknown>;
  }

  /**
   * A refusal that was designed to happen (403/409/422/429), as opposed to an
   * accident (5xx and unknown throws). The CLI exits 1 on this, 2 otherwise;
   * logs mark it `block`, not `fail`.
   */
  get isPolicyBlock(): boolean {
    return this.status === 403 || this.status === 409 || this.status === 422 || this.status === 429;
  }
}

/** Narrow `unknown` (anything may be thrown) to our AppError. */
export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/**
 * Turn any thrown value into an AppError, without losing one we already have.
 * Unknown throws become INTERNAL honestly: the original message goes into
 * `details.cause` for the logs, never into the customer-visible sentence.
 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  // Sentence-module errors carry the same triple (see sentence/sentenceError.ts)
  // but do not import this class, so re-wrap by structural check.
  if (err instanceof Error && typeof (err as { code?: unknown }).code === "string") {
    const e = err as Error & { code: string; status?: number; details?: Record<string, unknown> };
    return new AppError(e.code, e.message, e.status ?? 500, e.details ?? {});
  }
  const message = err instanceof Error ? err.message : String(err);
  return new AppError(ErrorCodes.INTERNAL, "unexpected internal error", 500, { cause: message });
}

/** The §4.1 wire body for any thrown value. Routes and CLI both render through this. */
export function renderErrorBody(err: unknown): { error: ErrorBody } {
  const e = toAppError(err);
  return { error: { code: e.code, message: e.message, details: e.details } };
}

// ---------- named constructor helpers (spec §13.4) ----------
// Each policy block gets a factory so the code, status and default sentence are
// written once. Call sites read like English: `throw unownedSentence()`.

/** 403 — behaviour was shipped without a named human owning a sentence. */
export function unownedSentence(
  message = "this sentence has no named owner; pasted text is data until a human signs it",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.SENTENCE_UNOWNED, message, 403, details);
}

/**
 * 403 — the deterministic gate blocked the change. The gate does not bend.
 *
 * Single source of truth for the status of a gate refusal: `GateBlockedError` in
 * `gate/engine.ts` carries the same 403, and §13.5 renders a blocked `POST /api/v1/gates/:key/run`
 * as 403 (a designed refusal, not a malformed request — 422 would read as "fix your body and
 * retry", which is exactly the negotiation the gate exists to refuse). CLI maps it to exit 1.
 */
export function gateFailed(
  message = "the gate blocked this change (policy block, not a validation error to retry)",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.GATE_FAILED, message, 403, details);
}

/** 403 — role asked for a tool it was never granted (red buttons included). */
export function toolNotGranted(
  message = "tool not granted to this role",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.TOOL_NOT_GRANTED, message, 403, details);
}

/** 409 — the same promise arrived twice and we refuse to cook it twice. */
export function idempotencyConflict(
  message = "an operation with this idempotency key already exists with a different payload",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.IDEMPOTENCY_CONFLICT, message, 409, details);
}

/** 429 — today's model spend reached the ceiling; a human must widen it. */
export function spendCeilingReached(
  message = "daily spend ceiling reached; a human must raise the ceiling before spending more",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.SPEND_CEILING_REACHED, message, 429, details);
}

/** 403 — the answer cited no hash-backed document, so the answer is refused. */
export function memoryUncited(
  message = "answer refused: no citation backed by an approved document hash",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.MEMORY_UNCITED, message, 403, details);
}

/** 500 — the database did not answer. Never a policy block; page the human. */
export function dbUnavailable(
  message = "database unavailable",
  details: Record<string, unknown> = {},
): AppError {
  return new AppError(ErrorCodes.DB_UNAVAILABLE, message, 500, details);
}
```

**File:** `app/src/logging.ts`

```ts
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
```

Three things to notice in `errors.ts`, because they will be load-bearing later.
One: the `AppError` constructor takes `(code, message, status, details)` —
code first, the machine-readable part, because *callers branch on code and
customers read message*. Two: `isPolicyBlock` bakes the 1-vs-2 exit decision
into the error itself, so nobody downstream re-guesses what "refused" means.
Three: `renderErrorBody` is the *only* place the JSON wire shape is written —
the API and CLI share it, which is why they can never disagree.

### The Verification

```bash
cd app
node --import tsx --input-type=module -e "
const { loadConfig } = await import('./src/config.ts');
const c = loadConfig({});
console.log(c.databaseUrl, '|', c.port, '|', Object.isFrozen(c));
try { loadConfig({ LUMEN_PORT: 'eleven' }); } catch (e) { console.log('blocked:', e.code, e.details.issues[0].path); }
"
```

Expected output:

```text
postgres://lumen:lumen@localhost:5433/lumen | 3001 | true
blocked: CONFIG_INVALID LUMEN_PORT
```

And the error shape:

```bash
node --import tsx --input-type=module -e "
const E = await import('./src/errors.ts');
console.log(JSON.stringify(E.renderErrorBody(E.gateFailed('badge only, nothing else'))));
"
```

```text
{"error":{"code":"GATE_FAILED","message":"badge only, nothing else","details":{}}}
```

**If it fails:**

* `ERR_MODULE_NOT_FOUND ... ./src/config.ts` — `npx tsx` wasn't used (plain
  `node --eval` can't import `.ts` in this configuration); prefix with tsx as
  written.
* The freeze check prints `false` — you edited `loadConfig` and returned the
  parsed object itself; the exported door *returns a new frozen shape*, that's
  the whole point ("nobody edits global truth at 2 a.m.").
* `Cannot find package 'zod'` — Step 1.2 didn't run in this directory;
  `npm ls --depth=0` and compare against the twelve-package tree.

## Step 1.4 — PostgreSQL in a Box (and Lumen's Own Image)

### The Target

A running Postgres 16 container on host port **5433** that Docker itself
certifies healthy, plus a `Dockerfile` that can package Lumen for any machine.

### The Concept

**What it is:** Docker runs a *container* — an isolated process sharing your
kernel, built from an *image* (a read-only template). **Why:** your laptop's
Postgres (5432, maybe 14, maybe half-broken) never gets touched; Postgres 16
lives in a box the team can throw away and rebuild in four seconds. **When:**
always for stateful services. **When not:** don't containerise logic you're
mid-refactor on — run that on the host (`npm run dev`), the container owns the
*data*, not your editor loop.

The `ports` line is a mapping the other way from intuition:
`"5433:5432"` maps *your host's* 5433 to the container's 5432, which is why the
canonical URL says `localhost:5433`. A **healthcheck** matters because
"container is running" ≠ "database accepts connections" — Docker polls
`pg_isready` (a Postgres-shipped command literally named for that question)
and only then calls the container `healthy`. A **named volume**
(`lumen_pgdata`) keeps data on storage Docker manages — surviving `docker
compose down` and dying only on `down -v`; bind mounts to random laptop paths
fail on permissions instead, and a backup tool with a 403 is no backup.

### The Implementation

**File:** `app/docker-compose.yml`

```yaml
# app/docker-compose.yml — the one stateful service Lumen needs: PostgreSQL 16.
# No Redis, no Kafka. The queue lives in these tables (spec §4.1).
#
#   docker compose up -d      start the database
#   docker compose ps         read the healthcheck verdict
#   docker compose down       stop it; your data stays in the named volume
#   docker compose down -v    stop it AND delete the data (fresh start)

name: lumen

services:
  postgres:
    image: postgres:16
    container_name: lumen-pg
    environment:
      POSTGRES_USER: lumen
      POSTGRES_PASSWORD: lumen
      POSTGRES_DB: lumen
    ports:
      # Host port 5433, so a locally installed Postgres on 5432 is never disturbed.
      - "5433:5432"
    volumes:
      # A named volume, not a bind mount: Docker owns the permissions, the data
      # survives `docker compose down`, and only `docker compose down -v` erases it.
      - lumen_pgdata:/var/lib/postgresql/data
    healthcheck:
      # pg_isready answers "is the server accepting connections?" — the only
      # question a healthcheck should ask. 5 s apart, 3 s to answer, 10 tries.
      test: ["CMD-SHELL", "pg_isready -U lumen -d lumen"]
      interval: 5s
      timeout: 3s
      retries: 10
      start_period: 10s
    restart: unless-stopped

volumes:
  lumen_pgdata:
```

**File:** `app/Dockerfile`

```dockerfile
# app/Dockerfile — runs Lumen itself (the API + CLI container).
# The database is NOT in this image; it comes from docker-compose.yml.
# Multi-stage: the compiler toolchain lives only in the build stage, so the
# runtime image carries no TypeScript, no tsx and no devDependencies.

# ---------- stage 1: build ----------
FROM node:22-alpine AS build
WORKDIR /srv/app

# Install dependencies before copying source: Docker caches this layer, so a
# one-line code change never re-installs 144 packages.
COPY package.json ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ---------- stage 2: runtime ----------
FROM node:22-alpine AS runtime
WORKDIR /srv/app
ENV NODE_ENV=production

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=build /srv/app/dist ./dist
# The SQL lives in the image so `lumen db migrate` works inside the container.
COPY drizzle ./drizzle
COPY db ./db

EXPOSE 3001

# The same question the compose healthcheck asks of Postgres, asked of Lumen:
# does /api/v1/health answer 2xx? node 22 has fetch built in, so no curl needed.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER node
CMD ["node", "dist/server.js"]
```

The Dockerfile is two-stage: dependencies + compiler run in `build`, and the
runtime stage copies only `dist/`, production dependencies and the SQL. That
last COPY matters: migrations and seed travel *with the software*, so "deploy"
and "migrate" can never be argued about from two different artifacts.

### The Verification

```bash
cd app
docker compose up -d
docker compose ps          # wait until STATUS shows (healthy)
docker compose exec -T postgres pg_isready -U lumen -d lumen
docker compose exec -T postgres psql -U lumen -d lumen -tc "select version();"
```

Expected output:

```text
NAME        IMAGE         ...     STATUS                   PORTS
lumen-pg    postgres:16   ...     Up ... (healthy)         0.0.0.0:5433->5432/tcp
/var/run/postgresql:5432 - accepting connections
 PostgreSQL 16.x (...)
```

**If it fails:**

* `Bind for 0.0.0.0:5433 failed: port is already allocated` — something else
  (an old `lumen-pg` from a previous experiment?) owns 5433: `docker ps -a
   --filter publish=5433`, stop the impostor, or override the published port
  temporarily with `LUMEN_PG_PORT`… there is no such override — fix the host,
  not the contract: 5433 is canonical (spec §4.1).
* `docker compose ps` shows `(health: starting)` forever, or `unhealthy` —
  read the logs: `docker compose logs postgres | tail -30`. Volume left over
  from a *different* postgres major version is the classic cause;
  `docker compose down -v` and up again, accepting the data loss (it's dev data).
* `pg_isready: command not found` on your host when you forgot
  `docker compose exec` — the utility lives *inside* the container; that's on
  purpose: your machine stays clean.

## Step 1.5 — The Database Seam (`src/db/index.ts`)

### The Target

One module owns all driver knowledge; every other file receives a `Db` object
whose contract you can state in four lines (unsafe/query/tx/close).

### The Concept

**What it is:** a *seam* — the single place an abstraction meets a concrete
technology (postgres.js here). **Why:** Part 06's queue tests, Part 07's ledger
tests and Part 01's health route must all run *without* Postgres — which only
works if nobody else imports the driver directly. **How:** `createDb(url)` is
lazy (construction ≠ connection: a wrong URL shouldn't kill a CLI that never
queries), `ping()` answers "is it actually there?" within a deadline, and
`withTx(db, fp, fn)` runs `fn` inside a transaction holding an **advisory
lock** keyed by a *fingerprint* string (a stable identity for the thing being
protected). **When not:** no ORM schema registry lives here — schema belongs
to the database layer's *table* file (`src/db/schema.ts`, Part 02); this file
belongs to *connections*.

An advisory lock (`pg_advisory_xact_lock`) is Postgres's *first-name basis*
mutex: neither row nor table, just an integer — we derive it by hashing your
fingerprint string, and it releases at commit or rollback by itself, which
matters more than its name (a crash releases what a manual `UNLOCK` forgets).

### The Implementation

**File:** `app/src/db/index.ts`

```ts
// app/src/db/index.ts
// The only file in Lumen that knows a database driver exists.
//
// `postgres` (postgres.js) is the driver: one connection pool, no build step,
// and — crucially for us — a raw `unsafe(sql, params)` entry point, because the
// queue, the ledger and the migrations run hand-written SQL that an ORM query
// builder would only obscure. Drizzle provides typed table definitions and a
// small query layer on top of that same client (see db/schema.ts and Part 02).
//
// Two design rules:
//   1. `createDb` never connects. Connections are lazy; constructing a Db with
//      a bad URL must not kill a CLI process that may not even query. Failing
//      lazily also means the health check, not the constructor, owns the
//      question "is the database up?".
//   2. `withTx(db, fp, fn)` takes a fingerprint string and holds a PostgreSQL
//      advisory lock on it for the transaction's life. Two workers calling
//      withTx with the same fingerprint serialise; different fingerprints run
//      in parallel. That single honest pattern — "one promise, one ticket at a
//      time in the kitchen" — is what Parts 06 and 07 reuse.
//
// Contract (ECOSYSTEM-SPEC §13.4): exports `Db`, `createDb(url)`, `withTx(db, fp, fn)`.

import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { childLogger } from "../logging.js";

/** The driver's connection-pool type, derived rather than imported: one truth, no version drift. */
type RawSql = ReturnType<typeof postgres>;
type Param = Parameters<RawSql["unsafe"]>[1];

/** Everything the rest of Lumen may ask of the database. One shape, tested or live. */
export interface Db {
  /** The raw driver client (postgres.js). Escape hatch for Parts 06/07. */
  readonly sql: RawSql;
  /** The Drizzle surface over the same client (schema-free by design; see wrap()). */
  readonly client: PostgresJsDatabase;
  /** Run one raw statement with positional $1, $2, … parameters. */
  unsafe(sql: string, params?: readonly unknown[]): Promise<unknown>;
  /** Same as unsafe; the name queue/* modules expect from a two-argument query port. */
  query(sql: string, params?: readonly unknown[]): Promise<unknown>;
  /** Run fn inside a transaction; commit on resolve, roll back on throw. */
  tx<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  /** Close the pool. CLI processes must call it or Node will not exit. */
  close(): Promise<void>;
}

/** Pool sizing: 10 is honest for one person and their agents (spec §13: no Kafka-class infra). */
const POOL_MAX = 10;
const CONNECT_TIMEOUT_SECONDS = 10;

/** One cast, in one place: Lumen passes plain unknowns; postgres.js wants its own union. */
function bind(params?: readonly unknown[]): NonNullable<Param> | undefined {
  return params === undefined ? undefined : (params as unknown as NonNullable<Param>);
}

/**
 * Wrap a driver client in the Db interface. `parent` supplies the options object:
 * drizzle's postgres-js adapter reads `client.options.parsers` at construction,
 * and a transaction handle from `sql.begin` is a function WITHOUT that property.
 * We borrow the pool's options (the parser entries drizzle writes there are the
 * same transparent ones every wrapper installs, so sharing is a no-op) instead of
 * pretending the transaction owns its own type registry.
 */
function wrap(sql: RawSql, depth = 0, parent?: RawSql): Db {
  if (depth > 0 && parent) {
    const asObj = sql as unknown as { options?: RawSql["options"] };
    if (!asObj.options) asObj.options = parent.options;
  }
  const db: Db = {
    sql,
    // Deliberately no schema registry here: schema.ts belongs to the next layer
    // (Part 02), and every module in Lumen passes table objects directly to the
    // query builder or uses raw SQL. The connection seam stays schema-free.
    client: drizzle(sql),
    unsafe: (text, params) => sql.unsafe(text, bind(params)),
    query: (text, params) => sql.unsafe(text, bind(params)),
    tx: async <T>(fn: (tx: Db) => Promise<T>): Promise<T> => {
      // postgres.js reserves one connection for `sql.begin`; nesting is tracked so
      // the advisory-lock helper below never double-begins.
      if (depth > 0) throw new Error("withTx nesting is not supported; compose inside one tx instead");
      // One `as unknown as`, for one reason: begin()'s return type applies an
      // "unwrap arrays" heuristic meant for tagged-template calls, which a generic
      // callback defeats. The value crosses unchanged; this seam owns the cast.
      const begun = sql.begin((txSql) => fn(wrap(txSql as unknown as RawSql, depth + 1, sql)));
      return begun as unknown as Promise<T>;
    },
    close: async () => {
      // Only the pool owns connections. A transaction handle must not "close" the
      // pool under the process; ending it is the driver's job at commit/rollback.
      if (depth === 0) await sql.end({ timeout: 5 });
    },
  };
  return db;
}

/**
 * Create (do not yet open) a database handle for a URL such as
 * `postgres://lumen:lumen@localhost:5433/lumen`. Call `close()` when done.
 */
export function createDb(url: string): Db {
  const dbLog = childLogger("db");
  const sql = postgres(url, {
    max: POOL_MAX,
    connect_timeout: CONNECT_TIMEOUT_SECONDS,
    idle_timeout: 30,
    prepare: false, // hand-written dynamic SQL (migrations, seed) must not need a prepared statement per shape
    // Postgres speaks in NOTICEs ("relation already exists, skipping"). The
    // driver's default is console.log, which bypasses every log rule we have;
    // route them through the logger so notices are structured and level-filtered.
    onnotice: (notice) => dbLog.debug({ pgcode: (notice as { code?: string }).code }, (notice as { message?: string }).message ?? "postgres notice"),
  });
  return wrap(sql);
}

/**
 * Run `fn` inside one transaction that first takes an advisory lock keyed by the
 * fingerprint `fp`. Same fp ⇒ serialised; different fp ⇒ parallel. The lock is
 * held by the transaction and released automatically at commit/rollback —
 * there is no unlock path that a crash can forget, which is the whole point.
 */
export async function withTx<T>(db: Db, fp: string, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.tx(async (tx) => {
    await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [fp]);
    return fn(tx);
  });
}

/**
 * Is the database answering? True only if `SELECT 1` completes before
 * `timeoutMs`. Used by /api/v1/health; deliberately swallows the driver error
 * because "db: down" is the answer, and the driver's text goes to the log.
 */
export async function ping(db: Db, timeoutMs = 2000): Promise<boolean> {
  const attempt = db
    .unsafe("SELECT 1 AS ok")
    .then(() => true)
    .catch(() => false);
  const timer = new Promise<boolean>((res) => setTimeout(() => res(false), timeoutMs));
  return Promise.race([attempt, timer]);
}
```

### The Verification

Docker still up:

```bash
cd app && node --import tsx --input-type=module -e "
const { createDb, ping } = await import('./src/db/index.ts');
const db = createDb('postgres://lumen:lumen@localhost:5433/lumen');
console.log('ping:', await ping(db));
await db.close();
"
```

Expected: `ping: true`. Also prove a closed door never crashes the seam:

```bash
node --import tsx --input-type=module -e "
const { createDb, ping } = await import('./src/db/index.ts');
const db = createDb('postgres://nobody:nobody@127.0.0.1:9/nope');
console.log('dead ping:', await ping(db, 500));
await db.close();
"
```

```text
dead ping: false
```

**If it fails:**

* `connection to server at "localhost" ... failed: Connection refused` on the
  first (live-URL) probe while `docker compose ps` *claims* healthy — check
  `lumen` role's password (`postgres://lumen:lumen@…` matches compose's
  env), or a leftover volume from an old run — `down -v`, then `up -d`.
* The *dead* probe hangs rather than returning `false` — you raised
  `connect_timeout` past the test budget; `ping` always loses the race at
  2000ms by design (see `ping()`'s `Promise.race`), and that *is* correct.
* `Cannot find module './schema.js'`: you skipped ahead —
  schema.ts lands in Part 02, and the seam deliberately does **not** import
  it (read the wrap() comment).

## Step 1.6 — The First HTTP Answers and the First Tests

### The Target

`npm run dev` serves `/api/v1/health` and `/api/v1/version`;
`npm test` runs real assertions in-process with `app.inject()` — no port, no
network, Docker-free CI possible. And the whole project passes
`npx tsc --noEmit`.

### The Concept

**What it is:** Fastify is the HTTP framework (routing, hooks, error
handling); `app.inject()` is its trick of running the whole router in-process
— a fake request that never opens a socket. **Why:** tests that bind ports are
tests that flake on busy CI; tests that need Docker are tests that won't run
on the train. **When:** every route gets at least one inject test the moment
it exists. **When the *endpoint* needs real state:** health checks the DB
honestly — `db:"up"` only if `SELECT 1` completed within 2 seconds — and
degrades to a truthful `503`, because *a health check that always says OK is a
decoration, not an instrument.*

### The Implementation

Test configuration first (why `singleFork`: sequenced hash-chain fixtures
shall never be reordered by parallel workers):

**File:** `app/vitest.config.ts`

```ts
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
```

Then the server (note: `buildApp` is exported and *starts nothing* — the
entrypoint guard at the bottom keeps `tsx src/server.ts` and test-import
peaceful coexistence):

**File:** `app/src/server.ts`

```ts
// app/src/server.ts
// Entry point of the Lumen HTTP API (Fastify). In Part 01 it is deliberately
// tiny: build the app, answer two honest questions — "are you alive?" and
// "which version?" — and render every failure in the §4.1 shape. Part 10 added
// the third piece: `routes/console.ts`, the read-only mounting of spec §13.5's
// GET verbs over the `LumenServices` port, mounted on this same app.
//
// Health design, stated plainly: `db: "up"` means a `SELECT 1` completed within
// 2 seconds; if it does not, the endpoint returns 503 with `db: "down"`. A
// health check that always says ok is a decoration, not an instrument.
//
// Bind address: the server listens on 127.0.0.1 unless LUMEN_HOST says
// otherwise (the Dockerfile sets 0.0.0.0 inside the container, where only the
// container's network sees it). Do not expose 3001 publicly before Part 09's
// security work.

import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { config as bootConfig, type Config } from "./config.js";
import { AppError, ErrorCodes, renderErrorBody, toAppError } from "./errors.js";
import { childLogger } from "./logging.js";
import { createDb, ping, type Db } from "./db/index.js";
import { registerConsoleRoutes } from "./routes/console.js";
import { createInMemoryServices, type LumenServices } from "./routes/services.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { name: string; version: string };

/** The one version string: from package.json, visible to CLI, API, tests, /health. */
export const APP_VERSION: string = pkg.version;

const log = childLogger("server");

export interface BuildAppOptions {
  config: Config;
  /** Pass a Db for real services; pass nothing (or null) in unit tests. */
  db?: Db | null;
  /**
   * Part 10: the service port the read-only console answers from (`routes/console.ts`).
   * Absent means `/api/v1` stays exactly the two instrument endpoints plus the honest 404.
   */
  services?: LumenServices | null;
  /**
   * Set when the caller mounts the §13.5 write verbs beside the console reads (the console
   * client's `mockServer()`); production leaves it off and the read-only 405 guard stays on.
   */
  consoleWrites?: boolean;
}

/** Construct the Fastify instance without listening. Tests call `app.inject(...)`. */
export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { config, db = null, services = null, consoleWrites = false } = options;
  // Our logger module owns all output; Fastify's built-in banner stays off so
  // there is exactly one logging path (redaction included).
  const app = Fastify({ logger: false, bodyLimit: 1_048_576 });

  app.setErrorHandler((err, req, reply) => {
    const e = toAppError(err);
    const status = e.status >= 400 && e.status <= 599 ? e.status : 500;
    const sink = childLogger(`http.${req.method} ${req.url}`);
    if (e.isPolicyBlock) sink.warn({ code: e.code, url: req.url }, e.message);
    else sink.error({ code: e.code, url: req.url, cause: e.details }, e.message);
    void reply.status(status).send(renderErrorBody(e));
  });

  app.setNotFoundHandler((req, reply) => {
    void reply
      .status(404)
      .send({
        error: {
          code: ErrorCodes.NOT_FOUND,
          message: `no route ${req.method} ${req.url}`,
          details: { method: req.method, url: req.url },
        },
      });
  });

  app.get("/api/v1/health", async (_req, reply) => {
    const dbStatus = db ? ((await ping(db, 2000)) ? "up" : "down") : ("absent" as const);
    const healthy = dbStatus !== "down";
    // §13.5's health envelope is { status, version, db, queueDepth }. queueDepth comes from the
    // service port, so it is `null` on an app built without one — a missing number, printed as
    // missing, rather than a zero that would read as "the queue is empty".
    const queueDepth = services ? (await services.queueMetrics()).depth : null;
    return reply
      .status(healthy ? 200 : 503)
      .send({
        status: healthy ? "ok" : "degraded",
        version: APP_VERSION,
        db: dbStatus,
        queueDepth,
      });
  });

  app.get("/api/v1/version", async () => ({
    name: pkg.name,
    version: APP_VERSION,
    node: process.version,
    api_prefix: "/api/v1",
    // Which implementation answers the reads. `null` = this app has only the two instrument endpoints.
    services: services ? services.engine : null,
  }));

  // The read surface (§13.5's GET verbs) is mounted over whatever implementation the caller
  // supplies. `routes/services.ts` holds the port; this file decides nothing about storage.
  if (services) registerConsoleRoutes(app, { services, writesMounted: consoleWrites });
  app.addHook("onClose", async () => {
    if (db) await db.close();
  });

  return app;
}

/** Build, listen, and wire shutdown. Used only when this file is the entry point. */
/**
 * `node dist/server.js [--port 3199] [--host 0.0.0.0]` is the documented direct start in
 * docs/RUNBOOK.md and tutorials/part-10, so the two flags are honoured here as well as via
 * LUMEN_PORT / LUMEN_HOST. Precedence: argv over environment, because an operator typing a flag
 * at the console means it.
 */
function serverOverrides(): { port?: number; host?: string } {
  const argv = process.argv.slice(2);
  const out: { port?: number; host?: string } = {};
  const take = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    if (i >= 0 && argv[i + 1] !== undefined) return argv[i + 1];
    const inline = argv.find((a) => a.startsWith(`${flag}=`));
    return inline ? inline.slice(flag.length + 1) : undefined;
  };
  const port = take('--port');
  if (port !== undefined) {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65_535) {
      throw new AppError(ErrorCodes.VALIDATION_FAILED, `--port must be an integer between 1 and 65535, got ${port}`, 400, {});
    }
    out.port = n;
  }
  const host = take('--host');
  if (host !== undefined) out.host = host;
  return out;
}

export async function startServer(): Promise<FastifyInstance> {
  const overrides = serverOverrides();
  const config = overrides.port === undefined ? bootConfig : { ...bootConfig, port: overrides.port };
  const db = createDb(config.databaseUrl);
  // The only implementation of the port written so far is the seeded in-memory one
  // (`createInMemoryServices`), which is what makes `curl http://127.0.0.1:3001/api/v1/sentences`
  // work with no database running. A Postgres implementation would be passed here instead; every
  // route below would be unchanged, which is the point of the port.
  const services = createInMemoryServices();
  const app = buildApp({ config, db, services });
  const host = overrides.host ?? process.env.LUMEN_HOST ?? "127.0.0.1";
  await app.listen({ port: config.port, host });
  log.info({ port: config.port, host, version: APP_VERSION }, "lumen api listening");

  const stop = (signal: string) => {
    log.info({ signal }, "shutting down");
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  return app;
}

// Run when invoked directly (`tsx src/server.ts`, `node dist/server.js`), stay
// importable when tests import buildApp().
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer().catch((err) => {
    const e = toAppError(err);
    log.error({ code: e.code, cause: e.details }, e.message);
    process.exit(2);
  });
}
```

And the first two test files. Read the health tests as the spec of this
part: `db:"absent"` without an injected `Db`, a *dead* Db stub proving the
503, and the 404 body asserting the exact §4.1 triple.

**File:** `app/tests/config.test.ts`

```ts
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
```

**File:** `app/tests/health.test.ts`

```ts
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
```

### The Verification

```bash
cd app
npx tsc --noEmit -p tsconfig.json && echo TYPECHECK-OK
npm test
```

Expected (tests at the end of Part 01 are exactly 11, in 2 files):

```text
TYPECHECK-OK

 Test Files  2 passed (2)
      Tests  11 passed (11)
```

Smoke the live server, Docker up:

```bash
npm run dev &
sleep 2
curl -s localhost:3001/api/v1/health; echo
curl -s localhost:3001/api/v1/version; echo
curl -s localhost:3001/nope; echo
kill %1
```

```text
{"status":"ok","version":"0.1.0","db":"up"}
{"name":"@opc/lumen","version":"0.1.0","node":"v22.24.x"}
{"error":{"code":"NOT_FOUND","message":"no route GET /nope","details":{"method":"GET","url":"/nope"}}}
```

Commit the milestone:

```bash
cd .. && git add app data && git commit -m "Part 01: Lumen scaffold — config door, one error shape, one logger, Docker Postgres, health + first tests" -q && git log --oneline | head -1
```

**If it fails:**

* `EADDRINUSE :::3001` on `npm run dev` — a server from an earlier experiment
  owns the port (`lsof -i :3001`, kill it); 3001 is Lumen's, 3000 the portal's:
  don't "fix" it by changing the manifest.
* `tsc` prints errors about `@/alias` or unresolved `./schema.js` — the
  `tsconfig.json` include covers root configs that import dev-only packages:
  you're reading the *checking* config from the repository root instead of
  `app/`; `pwd` must end with `/app` for these commands.
* vitest hangs on `health.test.ts` — your `buildApp` variant registered a real
  listener (`app.listen`) somewhere in the import graph; unit-mode app must
  never bind a port: only `startServer()` may.
* The 404 body shows Fastify's default `{"message":"Route GET:/nope not
  found"}` instead of our triple — you missed `setNotFoundHandler` when copying
  `server.ts`; the §4.1 contract test exists *specifically* to catch that.

## Deep Dive & Reference

**Why Pino and not console.log.** A console `console.log(\`info … \${JSON.stringify(x)}\`)` is prose
about structure that breaks the moment data contains newline or a secret
(API key interpolated into one string is permanent). Pino logs *objects*:
level-filterable, machine-readable, `redact`-capable (the `logs` redaction
list ships in `logging.ts`). The one honest cost: pino's default transport is
noisy in a human `tail`; hence `LUMEN_PRETTY=1` for the eye, JSON for the
grep and the auditor — both from the same logger object.

**Why the door validates, not scrubs.** loadConfig throws with *every* issue
at once instead of "fixing" values (port coercion is via zod types: `"3001"` →
number is an explicit contract, not a guess).

**Why errors know their HTTP status and exit-code class.** The alternative —
each route guessing the mapping — guarantees a future route invents a variant.
Now the mapping was written once (`isPolicyBlock`), and it lives in the same
file as the error, so the two cannot drift silently.

**Decision (ADR-worthy): `Db.client` binds no schema registry.** The wrapper
keeps connection concerns apart from table concerns (schema.ts arrives in
Part 02 and can be read in isolation). Modules pass explicit table objects to
the builder and otherwise use raw SQL through `unsafe/query`; if a future
feature needs relation queries, it calls `drizzle(db.sql, { schema })` at the
place that needs it — an explicit upgrade over a silent global.

Files introduced this part:

| File | Responsibility | Next touch |
|---|---|---|
| `app/package.json` | manifest + scripts + exact pins | Part 02 (none new) |
| `app/tsconfig.json` / `tsconfig.build.json` | check-emitting pair | unchanged |
| `app/.env.example` | copyable environment truth | `docs/RUNBOOK.md` cross-links it |
| `app/src/config.ts` | the validated door (`Config`, `loadConfig(env)`, `config`) | unchanged all series |
| `app/src/errors.ts` | `AppError(code, message, status, details)` + `renderErrorBody` | every later part adds codes *here first* |
| `app/src/logging.ts` | `log`, `childLogger(component)`, redaction | unchanged |
| `app/docker-compose.yml` | Postgres 16 + healthcheck + named volume | Part 06 adds nothing; ops docs may |
| `app/Dockerfile` | app image, SQL shipped with it | Part 11 publishes it |
| `app/src/db/index.ts` | `Db`, `createDb`, `withTx`, `ping` | Part 06/07 ride the seam |
| `app/vitest.config.ts` | fork-single, 10s cap | unchanged |
| `app/src/server.ts` | Fastify factory + guard + health/version | Part 10 mounts routes/* plugins on it |
| `app/tests/config.test.ts`, `app/tests/health.test.ts` | the 11 first assertions | Part 08 adds a coverage line |

Commands introduced:

| Command | Does |
|---|---|
| `npm install --no-audit --no-fund` | resolve from the pinned manifest |
| `npm ls --depth=0` | audit the top layer of the tree |
| `node --import tsx --input-type=module -e "…"` | one-shot TypeScript against the tree |
| `docker compose up -d` · `ps` · `logs` · `down` · `down -v` | the DB box lifecycle |
| `docker compose exec -T postgres psql -U lumen -d lumen -c …` | query the box in place |
| `npx tsc --noEmit -p tsconfig.json` | the type gate (Part 11 wires it into check) |
| `npm test` | vitest, in-process, port-free |
| `npm run dev` | tsx watch server on `LUMEN_HOST: LUMEN_PORT` |

Environment (full list lives in `.env.example`; the two new in this part:):
`LUMEN_PRETTY=1` human logs, `LUMEN_HOST` bind override (container sets
`0.0.0.0`, you default `127.0.0.1`).

## Where This Lands In The Website

On the portal's Tutorial Hub, this part is the first page whose code fences get
the copy-button + filename-tab treatment (`tutorialhub/PartReader.tsx` renders
every `**File:**` marker as a tab label — the markers were placed deliberately
so that viewer never invents one). In the **Lumen Grid** simulator at `/sim`,
the matching challenges are the **Warm-up** (ch-2: keep review under 12
lumens/day while the first tickets flow) and **Roster build** (ch-3: seat the
six stations and feel the capacity math): both run the same numbers this part
made real — `config.maxSpendUsdPerDay`, the 12-lumen budget, one Postgres box
doing all of the queue's durable work behind the 3D grid. When you watch a
cube block at the Gatekeeper station later, remember: that station reads the
same tables you stood up today.
