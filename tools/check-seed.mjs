#!/usr/bin/env node
/**
 * tools/check-seed.mjs — prove app/db/seed.sql agrees with the schema and the canonical fixtures.
 *
 * The seed is the one file every other artefact quotes: the books print its rows, the workbook's
 * answer keys run its commands, the portal describes it, and `data/fixtures/*.json` is the same
 * data in another shape. Verifying that agreement by hand is exactly the task that goes stale
 * silently, so it is a script now.
 *
 * Checks
 *   1. every INSERT parses as `INSERT INTO t (cols) VALUES … ON CONFLICT (k) DO NOTHING;`
 *   2. each table is declared in app/src/db/schema.ts and each column is one it declares
 *   3. row counts per table equal the counts the ecosystem documents
 *   4. canonical invariants (docs/ECOSYSTEM-SPEC.md §13.2/§13.3):
 *        roles rol-1…rol-6 with exactly one human seat; the seven sentences with their slugs,
 *        owners and statuses; the three red-button tools; no agent holding a red button
 *   5. agreement with data/fixtures/sentences.json on id, slug, title, owner, status
 *   6. re-applicability: every statement ends in ON CONFLICT DO NOTHING
 *
 *   node tools/check-seed.mjs            full report
 *   node tools/check-seed.mjs --quiet    problems and the summary line only
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUIET = process.argv.includes('--quiet');
const sql = readFileSync(path.join(REPO, 'app/db/seed.sql'), 'utf8');
const schemaSrc = readFileSync(path.join(REPO, 'app/src/db/schema.ts'), 'utf8');

/** Counts the ecosystem documents for app/db/seed.sql. Change the seed, change this, in one commit. */
const EXPECTED = {
  role: 6,
  tool_registry: 7,
  tool_grant: 5,
  sentence: 7,
  sentence_revision: 7,
  work_item: 12,
  gate: 6,
  ledger_entry: 6,
  queue_ticket: 20,
  cost_entry: 6,
};

/** Text between a `{` and its matching `}`, quote-aware. */
function braceSpan(src, from) {
  let depth = 0;
  let inString = null;
  for (let i = from; i < src.length; i += 1) {
    const ch = src[i];
    if (inString) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ')' || ch === ']') {
      depth -= 1;
      if (depth === 0) return src.slice(from + 1, i);
    }
  }
  return '';
}

/** table name → declared SQL column names. */
function schemaTables(src) {
  const out = new Map();
  const snake = (n) => n.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()).replace(/^_/, '');
  const re = /pgTable\(\s*['"]([a-z_0-9]+)['"]\s*,\s*\{/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const table = m[1];
    if (!table) continue;
    const body = braceSpan(src, re.lastIndex - 1);
    const named = [...body.matchAll(/\b([A-Za-z]\w*)\s*:\s*\w+\(\s*['"]([a-z_0-9]+)['"]/g)].map((x) => x[2] ?? '');
    const fallback = [...body.matchAll(/^\s+([A-Za-z]\w*)\s*:/gm)].map((x) => snake(x[1] ?? ''));
    const cols = named.length ? named : fallback;
    if (table) out.set(table, cols.filter(Boolean));
  }
  return out;
}

const tableCols = schemaTables(schemaSrc);

/** Split a VALUES body into top-level `(...)` groups. Quote-aware, so prose with ')' is safe. */
function splitTuples(body) {
  const out = [];
  let depth = 0;
  let inString = false;
  let cur = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (inString) {
      cur += ch;
      if (ch === "'") {
        if (body[i + 1] === "'") {
          cur += body[++i];
          continue;
        }
        inString = false;
      }
      continue;
    }
    if (ch === "'") {
      inString = true;
      cur += ch;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      if (depth === 1) {
        cur = '';
        continue;
      }
    }
    if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        out.push(cur);
        cur = '';
        continue;
      }
    }
    if (depth >= 1) cur += ch === '\n' ? ' ' : ch;
  }
  return out;
}

/** Split one tuple into raw field strings, keeping quoted literals intact. */
function splitFields(tuple) {
  const fields = [];
  let inString = false;
  let str = '';
  let plain = '';
  for (let i = 0; i < tuple.length; i += 1) {
    const ch = tuple[i];
    if (inString) {
      if (ch === "'") {
        if (tuple[i + 1] === "'") {
          str += "'";
          i += 1;
          continue;
        }
        inString = false;
        continue;
      }
      str += ch;
      continue;
    }
    if (ch === "'") {
      inString = true;
      continue;
    }
    if (ch === ',') {
      fields.push(str || plain.trim());
      str = '';
      plain = '';
      continue;
    }
    plain += ch === '\n' ? ' ' : ch;
  }
  fields.push(str || plain.trim());
  return fields;
}

const problems = [];
const notes = [];
const fail = (msg) => problems.push(msg);

/* --- parse statements ---------------------------------------------------- */

const statements = [];
for (const chunk of sql.split(/\n(?=INSERT INTO )/)) {
  const head = /^INSERT INTO ([a-z_0-9]+)\s*\(([^)]*)\)\s*(VALUES)?/m.exec(chunk);
  if (!head) {
    if (chunk.includes('INSERT INTO')) fail(`unparsable INSERT: ${chunk.slice(0, 70).replace(/\n/g, ' ')}`);
    continue;
  }
  const valuesAt = (head.index ?? 0) + head[0].length;
  const tail = chunk.slice(valuesAt);
  const conflict = /ON CONFLICT \(([^)]*)\) DO NOTHING;/.exec(tail);
  if (!conflict) fail(`${head[1]}: statement does not end with ON CONFLICT (…) DO NOTHING;`);
  const body = conflict ? tail.slice(0, conflict.index) : tail;
  statements.push({
    table: head[1] ?? '',
    columns: (head[2] ?? '').split(',').map((c) => c.trim()).filter(Boolean),
    body,
    conflictTarget: conflict?.[1]?.trim() ?? '',
  });
}

const counts = new Map();
for (const st of statements) {
  const tuples = splitTuples(st.body);
  counts.set(st.table, (counts.get(st.table) ?? 0) + tuples.length);
  if (!tableCols.has(st.table)) {
    fail(`seed inserts into "${st.table}", which app/src/db/schema.ts does not declare`);
    continue;
  }
  const declared = new Set(tableCols.get(st.table) ?? []);
  for (const c of st.columns) {
    if (!declared.has(c)) fail(`${st.table}.${c}: not declared in schema.ts (declared: ${[...declared].join(', ')})`);
  }
}

const rowsOf = (table) =>
  statements
    .filter((s) => s.table === table)
    .flatMap((s) => splitTuples(s.body).map((t) => Object.fromEntries(s.columns.map((c, i) => [c, splitFields(t)[i] ?? '']))));

/* --- canonical invariants ------------------------------------------------ */

const roles = rowsOf('role');
const roleIds = roles.map((r) => r.id).sort();
const WANT_ROLES = ['rol-1', 'rol-2', 'rol-3', 'rol-4', 'rol-5', 'rol-6'];
if (JSON.stringify(roleIds) !== JSON.stringify(WANT_ROLES)) fail(`role ids are [${roleIds.join(', ')}]; spec §13.2 wants [${WANT_ROLES.join(', ')}]`);
const humans = roles.filter((r) => r.kind === 'human').map((r) => r.id);
if (humans.length !== 1 || humans[0] !== 'rol-1') fail(`exactly one human seat (rol-1) is expected; found [${humans.join(', ')}]`);

const tools = rowsOf('tool_registry');
const redButtons = tools.filter((t) => t.risk === 'red_button').map((t) => t.key).sort();
const WANT_RED = ['tool:db:delete', 'tool:email:send', 'tool:stripe:charge'];
if (JSON.stringify(redButtons) !== JSON.stringify(WANT_RED)) fail(`red-button tools are [${redButtons.join(', ')}]; spec §3 wants [${WANT_RED.join(', ')}]`);

const grants = rowsOf('tool_grant');
const agentSeats = new Set(roles.filter((r) => r.kind === 'agent').map((r) => r.id));
const agentReds = grants.filter((g) => redButtons.includes(g.tool_key ?? '') && agentSeats.has(g.role_id ?? ''));
if (agentReds.length) fail(`spec §3 violated: agents hold red buttons -> ${agentReds.map((g) => `${g.role_id}:${g.tool_key}`).join(', ')}`);
notes.push(`grants: ${grants.length} rows (${grants.filter((g) => redButtons.includes(g.tool_key ?? '')).length} to human seats), ${agentReds.length} forbidden`);

const CANON = [
  ['sent-0001', 'cake-shop-regulars-10-percent', 'Adrian Lim', 'expired'],
  ['sent-0002', 'badge-feature-scope', 'Kai Chen', 'approved'],
  ['sent-0003', 'refund-policy', 'Mei Tan', 'approved'],
  ['sent-0004', 'temple-open-today', '', 'quarantined'],
  ['sent-0005', 'notify-idempotency-rule', 'Maya Tan', 'approved'],
  ['sent-0006', 'citation-required', 'Kai Chen', 'approved'],
  ['sent-0007', 'red-button-human-only', 'Vera Lin', 'approved'],
];
const norm = (v) => (!v || /^NULL$/i.test(v.trim()) || v.trim() === '(none)' ? '' : v.trim());
const sentences = rowsOf('sentence');
const byId = new Map(sentences.map((s) => [s.id, s]));
for (const [id, slug, owner, status] of CANON) {
  const row = byId.get(id);
  if (!row) {
    fail(`${id} is missing from the seed`);
    continue;
  }
  if (row.slug !== slug) fail(`${id}: seed slug "${row.slug}" ≠ spec §13.3 "${slug}"`);
  if (norm(row.owner) !== owner) fail(`${id}: seed owner "${row.owner}" ≠ spec §13.3 "${owner || '(unowned)'}"`);
  if (row.status !== status) fail(`${id}: seed status "${row.status}" ≠ spec §13.3 "${status}"`);
}

/* --- seed ↔ fixtures ----------------------------------------------------- */

try {
  const fx = JSON.parse(readFileSync(path.join(REPO, 'data/fixtures/sentences.json'), 'utf8'));
  const frows = Array.isArray(fx) ? fx : (fx.sentences ?? []);
  const fmap = new Map(frows.map((r) => [r.id, r]));
  for (const s of sentences) {
    const f = fmap.get(s.id);
    if (!f) {
      fail(`seed sentence ${s.id} has no counterpart in data/fixtures/sentences.json`);
      continue;
    }
    for (const field of ['slug', 'title', 'status', 'owner']) {
      const a = norm(s[field] ?? '');
      const b = norm(String(f[field] ?? ''));
      if (a !== b) fail(`${s.id}.${field}: seed "${a}" ≠ fixture "${b}"`);
    }
  }
  for (const f of frows) if (!byId.get(f.id)) fail(`fixture sentence ${f.id} is absent from the seed`);
} catch (e) {
  fail(`data/fixtures/sentences.json unreadable: ${e instanceof Error ? e.message : String(e)}`);
}

/* --- counts -------------------------------------------------------------- */

for (const [table, want] of Object.entries(EXPECTED)) {
  const got = counts.get(table) ?? 0;
  if (got !== want) fail(`${table}: ${got} seeded rows, ${want} documented`);
}
for (const [table, got] of counts) {
  if (!(table in EXPECTED)) notes.push(`${table}: ${got} rows (not in the documented expectation list)`);
}

/* --- report -------------------------------------------------------------- */

if (!QUIET) {
  const tupleTotal = [...counts.values()].reduce((a, b) => a + b, 0);
  console.log(`seed.sql: ${statements.length} INSERT statements · ${tupleTotal} rows · ${counts.size} tables`);
  console.log(`schema.ts declares ${tableCols.size} tables: ${[...tableCols.keys()].join(', ')}`);
  for (const n of notes) console.log(`note    ${n}`);
}
for (const p of problems) console.log(`PROBLEM ${p}`);
console.log(`${problems.length} problem(s)`);
process.exit(problems.length ? 1 : 0);
