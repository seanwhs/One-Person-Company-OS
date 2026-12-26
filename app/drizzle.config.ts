// app/drizzle.config.ts — configuration for the optional `drizzle-kit` CLI.
//
// In the Lumen series we hand-write the migration SQL under app/drizzle/ (Parts
// 02 explains why: a migration you cannot read is a migration you cannot trust),
// and apply it with `lumen db migrate`. drizzle-kit still earns its place as a
// development tool: `npx drizzle-kit check` validates the schema, and when a
// later part changes schema.ts you can generate a candidate diff with
// `npx drizzle-kit generate` before editing it into the house style.
import type { Config } from "drizzle-kit";

// The canonical development URL from ECOSYSTEM-SPEC §4.1. A deployment overrides
// it via LUMEN_DATABASE_URL; drizzle-kit reads process.env directly.
const databaseUrl =
  process.env.LUMEN_DATABASE_URL ?? "postgres://lumen:lumen@localhost:5433/lumen";

export default {
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: databaseUrl },
  verbose: true,
  strict: true,
} satisfies Config;
