# Lumen — the reference implementation

**Lumen** is the conductor console for a one-person company: the product you
build while reading
[*The One-Person Company OS*](../books/README.md). Everything in this folder is
complete and runnable; the tutorial series builds it step by step
([Part 00 — Introduction](../tutorials/part-00-introduction.md) is the entry
point, and this foundation is
[Part 01 — Scaffold & Docker](../tutorials/part-01-scaffold-and-docker.md) plus
[Part 02 — Schema & Migrations](../tutorials/part-02-schema-and-migrations.md)).

The authoritative names, tables, numbers and contracts live in
[`docs/ECOSYSTEM-SPEC.md`](../docs/ECOSYSTEM-SPEC.md). If this README and the
spec disagree, the spec wins.

## What lives here

| Path | What it is |
|---|---|
| `src/config.ts` | Every `LUMEN_*` environment variable enters through this validated door |
| `src/errors.ts` | The one error shape (`code` / `message` / `details`) for API and CLI |
| `src/logging.ts` | Pino logger with redaction: structured, timestamped, secret-safe |
| `src/db/` | The 21-table Drizzle schema (spec §5) and the connection helper |
| `drizzle/` | Hand-written SQL migrations `0001_init.sql … 0005_indexes.sql` |
| `db/seed.sql` | Canonical sample data: 6 roles, 7 sentences, 12 work items, 20 tickets, a 6-entry hash chain, cost entries |
| `src/cli.ts` + `src/commands/` | The `lumen` command (Commander); domains register in `src/commands/index.ts` |
| `src/server.ts` | Fastify API on port 3001 (`/api/v1/health`, `/api/v1/version`) |
| `tests/` | vitest suites; none of them need Docker or a network |

Directories for Parts 03–11 (`src/sentence/`, `src/gate/`, `src/queue/`, …) are
created by their own tutorials; the layout is fixed by spec §6.

## Prerequisites (tool/version matrix)

| Tool | Version | Why |
|---|---|---|
| Node.js | 22.x (22.24 or later) | ESM + `fetch` + run-time type-stripping era this code targets |
| npm | 10.x | ships with Node 22 |
| Docker Engine | 27.x (+ Compose v2) | runs PostgreSQL 16 in a container, not on your laptop |
| Git | 2.45+ | the repo is a delivery artifact |

## First run

```bash
cp .env.example .env              # canonical dev defaults are already inside
docker compose up -d              # PostgreSQL 16 on host port 5433
npm install --no-audit --no-fund  # 144 packages, ~30 s, documented offline-friendly versions
npm run db:migrate                # applies drizzle/0001 … 0005 in name order
npm run db:seed                   # canonical sample data (idempotent)
npm test                          # vitest: config, health, error-shape, SQL splitter — no DB needed
npm run dev                       # API on http://127.0.0.1:3001/api/v1/health
```

Check the answers:

```bash
curl -s http://127.0.0.1:3001/api/v1/health
# {"status":"ok","version":"0.1.0","db":"up"}
docker compose ps                 # postgres should read "healthy"
npm run db:status                 # row counts: role 6, sentences 7, tickets 20, …
```

## CLI

The `lumen` command (binary name from `package.json`) supports `--json`,
`--log-level` and `--database-url` on every subcommand, and exits `0` on
success, `1` on a deliberate policy block, `2` on a runtime error.

```bash
npx tsx src/cli.ts db migrate     # run before `npm run build` in dev
npx tsx src/cli.ts db seed
npx tsx src/cli.ts version --json
```

After `npm run build` the same commands exist as `node dist/cli.js …`; Parts
05+ add `npm run lumen -- <command>` conveniences as their domains land.

## Environment variables

All prefixed `LUMEN_`; see [`.env.example`](./.env.example) for the annotated
list. The canonical development URL is
`postgres://lumen:lumen@localhost:5433/lumen` (Postgres listens on host port
**5433** so a local 5432 server is never disturbed; the API listens on
**3001**; the website dev server owns **3000**).

## Deliberate constraints (from spec §4.1)

- **No Redis, no Kafka.** The queue is a PostgreSQL table worked with
  `SELECT … FOR UPDATE SKIP LOCKED`. One stateful service, one backup story.
- **One LLM adapter.** `src/providers/` speaks OpenAI-compatible
  `/chat/completions`; tests always use the deterministic `FakeProvider`.
- **Red buttons stay human.** `tool:email:send`, `tool:db:delete` and
  `tool:stripe:charge` are `risk='red_button'` rows the registry refuses to
  grant to agents.
