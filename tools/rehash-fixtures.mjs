#!/usr/bin/env node
/**
 * tools/rehash-fixtures.mjs — make every stored content hash actually derivable.
 *
 * Sentence revisions carry a `content_hash` so a reader can prove the text they approved is the
 * text the gate read. A hand-typed hash is worse than none, because it teaches the wrong habit and
 * fails the first time anyone checks. This tool recomputes each hash with the same rule the code
 * uses (Book 1 ch. 9, `app/src/ledger/chain.ts`): SHA-256 over the canonical JSON of the revision
 * fields — keys sorted, no insignificant whitespace, UTF-8 — excluding the hash field itself.
 *
 * It rewrites two files and nothing else:
 *   data/fixtures/sentences.json   (current_revision.content_hash)
 *   app/db/seed.sql                (the 64-hex literal at the end of each rvs-#### tuple)
 *
 * `node tools/check-fixture-hashes.mjs ...` is not a thing; the proof lives in
 * `app/tests/fixture-hashes.test.ts`, which runs in CI and reads both files.
 *
 * Usage:  node tools/rehash-fixtures.mjs [--check]
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(REPO, 'data/fixtures/sentences.json');
const SEED = path.join(REPO, 'app/db/seed.sql');
const CHECK = process.argv.includes('--check');

/** Mirror of app/src/ledger/chain.ts canonicalJson: sorted keys, no whitespace, JSON strings. */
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
  const entries = Object.keys(value)
    .filter((k) => typeof value[k] !== 'undefined')
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
  return `{${entries.join(',')}}`;
}

function hashRevision(revision) {
  const rest = Object.fromEntries(Object.entries(revision).filter(([k]) => k !== 'content_hash' && k !== 'hash_seed'));
  return createHash('sha256').update(Buffer.from(canonicalJson(rest), 'utf8')).digest('hex');
}

const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const rows = Array.isArray(fixture) ? fixture : fixture.sentences;
if (!Array.isArray(rows)) throw new Error('unexpected sentences.json shape');

const byRevision = new Map();
let rewritten = 0;
for (const row of rows) {
  const rev = row.current_revision;
  if (!rev || !rev.id) continue;
  const fresh = hashRevision(rev);
  byRevision.set(rev.id, fresh);
  if (rev.content_hash !== fresh) {
    rev.content_hash = fresh;
    rewritten += 1;
  }
}

let seed = readFileSync(SEED, 'utf8');
let seedHits = 0;
// Each revision tuple ends with: '<approved_by>', '<approved_at>', '<expires_at>', '<64 hex>')
seed = seed.replace(/'(rvs-\d{4})'((?:[^;]*?),\s*'([0-9a-f]{64})'\))/gs, (whole, rvsId, head, oldHex) => {
  const fresh = byRevision.get(rvsId);
  if (!fresh) return whole;
  if (fresh === oldHex) return whole;
  seedHits += 1;
  return `'${rvsId}'${head.slice(0, head.length - oldHex.length)}'${fresh}')`;
});

if (CHECK) {
  const staleFixture = rows.filter((r) => r.current_revision && r.current_revision.content_hash !== byRevision.get(r.current_revision.id)).length;
  const staleSeed = seedHits;
  console.log(`fixture stale rows: ${staleFixture}, seed literals needing rewrite: ${staleSeed}`);
  process.exit(staleFixture + staleSeed ? 1 : 0);
}

writeFileSync(FIXTURE, `${JSON.stringify(fixture, null, 2)}\n`);
writeFileSync(SEED, seed);
const seedNow = [...readFileSync(SEED, 'utf8').matchAll(/'(rvs-\d{4})'[\s\S]*?'([0-9a-f]{64})'\)/g)].filter((m) => byRevision.get(m[1]) === m[2]).length;
console.log(`rehashed ${rewritten} fixture revisions, ${seedHits} seed literals; ${seedNow}/${byRevision.size} seed hashes now match the code`);
