#!/usr/bin/env node
/**
 * tools/check-fixture-hashes.mjs — prove the stored hashes are derivable, not decorative.
 *
 * The rule (docs/ECOSYSTEM-SPEC.md §5, Book 1 ch. 9, app/src/ledger/chain.ts):
 *
 *     content_hash = sha256( canonical_json(fields) )      hex, lowercase
 *     canonical_json = keys sorted, no insignificant whitespace, UTF-8, the hash field excluded
 *
 * A fixture hash that nobody can re-derive is worse than no hash: it teaches readers that
 * provenance is decoration. This tool checks both places the seven canonical sentences' hashes
 * live — `data/fixtures/sentences.json` (current_revision.content_hash) and `app/db/seed.sql`
 * (the trailing 64-hex literal of each rvs-#### tuple) — and prints the first divergence.
 *
 * If it fails, run `node tools/rehash-fixtures.mjs` to rewrite both from the code's own recipe,
 * then `cd app && npx vitest run tests/fixture-hashes.test.ts` for the deeper check.
 *
 * Exit code: 0 all good · 1 divergence or missing hash.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(REPO, 'data/fixtures/sentences.json');
const SEED = path.join(REPO, 'app/db/seed.sql');

/** The same canonicaliser as app/src/ledger/chain.ts — mirrored here so the tool has no build step. */
function canonicalJson(value) {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`canonicalJson: ${value} has no JSON form`);
    return JSON.stringify(value);
  }
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'bigint' || kind === 'function' || kind === 'symbol' || kind === 'undefined') {
    throw new TypeError(`canonicalJson: cannot encode a ${kind}`);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value !== 'object') throw new TypeError(`canonicalJson: refused ${kind}`);
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .filter(([k]) => k !== 'content_hash' && k !== 'hash_seed')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

const problems = [];
let checked = 0;

/* --- 1. the fixture file ------------------------------------------------- */

const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const rows = Array.isArray(fixture) ? fixture : (fixture.sentences ?? []);
if (!rows.length) problems.push('data/fixtures/sentences.json contains no sentence rows');

const byRevision = new Map();
for (const row of rows) {
  const rev = row.current_revision;
  if (!rev) {
    problems.push(`${row.id ?? '?'}: no current_revision, so nothing is hashed`);
    continue;
  }
  if (typeof rev.content_hash !== 'string' || !/^[0-9a-f]{64}$/.test(rev.content_hash)) {
    problems.push(`${row.id}/${rev.id ?? '?'}: content_hash is missing or not 64 lowercase hex`);
    continue;
  }
  const computed = sha256(canonicalJson(rev));
  checked += 1;
  if (computed !== rev.content_hash) {
    problems.push(`fixture ${row.id} revision ${rev.id ?? '?'}: stored ${rev.content_hash.slice(0, 16)}… re-derived ${computed.slice(0, 16)}…`);
  }
  byRevision.set(rev.id ?? row.id, rev.content_hash);
}

/* --- 2. the seed file --------------------------------------------------- */

if (!existsSync(SEED)) {
  problems.push('app/db/seed.sql is missing');
} else {
  const sql = readFileSync(SEED, 'utf8');
  // Walk each rvs-#### tuple and take the final quoted 64-hex literal before its closing paren.
  const starts = [...sql.matchAll(/\('(rvs-\d{4})'/g)].map((m) => m.index);
  let seen = 0;
  for (const idx of starts) {
    const rvsId = /'(rvs-\d{4})'/.exec(sql.slice(idx, idx + 14))?.[1];
    const tail = sql.slice(idx, sql.indexOf('\nON CONFLICT', idx) === -1 ? idx + 4000 : sql.indexOf('\nON CONFLICT', idx));
    const hexes = [...tail.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
    const hex = hexes[hexes.length - 1];
    if (!rvsId || !hex) continue;
    seen += 1;
    checked += 1;
    const expected = byRevision.get(rvsId);
    if (!expected) {
      problems.push(`seed ${rvsId}: no matching revision in data/fixtures/sentences.json`);
      continue;
    }
    if (expected !== hex) {
      problems.push(`seed ${rvsId}: seed hash ${hex.slice(0, 16)}… ≠ fixture ${expected.slice(0, 16)}…`);
    }
  }
  if (seen === 0) problems.push('seed.sql: no rvs-#### tuple with a 64-hex content_hash was found');
  if (byRevision.size && seen < byRevision.size) {
    problems.push(`seed.sql carries ${seen} revision hashes but the fixture defines ${byRevision.size}`);
  }
}

if (problems.length) {
  console.log(`FAIL  ${checked} hashes checked, ${problems.length} problem(s):`);
  for (const p of problems) console.log('  - ' + p);
  console.log('\nfix: node tools/rehash-fixtures.mjs   (rewrites fixture + seed from the same recipe)');
  process.exit(1);
}

console.log(`ok  ${checked} content hashes re-derived from canonical JSON and matched (fixture + seed.sql)`);
