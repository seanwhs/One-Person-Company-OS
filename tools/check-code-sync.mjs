#!/usr/bin/env node
/**
 * tools/check-code-sync.mjs — prove the tutorials and the code cannot drift apart silently.
 *
 * Every `**File:** `path`` listing in `tutorials/part-*.md` must equal that file on disk, because
 * the series promises complete, runnable code and a reader copy-pastes it. Book listings are
 * allowed to be single declarations (a chapter prints one function, not a whole module), so books
 * are checked for path existence only — `tools/check-book-markup.py` does that.
 *
 *   node tools/check-code-sync.mjs          report drift, exit 1 if any
 *   node tools/check-code-sync.mjs --fix    rewrite the offending blocks from the files on disk
 *   node tools/check-code-sync.mjs --list   list the listings it will compare
 *   node tools/check-code-sync.mjs --quiet  only print problems
 *
 * Fences may be three or four backticks: a file whose own text contains ``` has to be quoted in a
 * longer fence, which is why the marker length is remembered and matched on close.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TUT = path.join(REPO, 'tutorials');
const argv = process.argv.slice(2);
const QUIET = argv.includes('--quiet');
const LIST = argv.includes('--list');
const FIX = argv.includes('--fix');

const FILE_LINE = /^\s*(?:[-*+]\s+|>\s+)?\*\*File:\*\*\s*`([^`]+)`\s*$/;
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;

/** Every listing a markdown file declares, with its span in lines. */
export function listingsFrom(md) {
  const lines = md.split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = FILE_LINE.exec(lines[i] ?? '');
    if (!m) continue;
    // Only a real declaration: the path must look like a path, not a sentence about the convention.“".replace('“','').replace('’','')
    const rel = m[1] ?? '';
    // Find the fence that belongs to this File: line. Repeats of the same path are a typo; the
    // first *different* path, or a new `## step` heading, means this listing has no code.
    let j = i + 1;
    let fence = null;
    while (j < lines.length) {
      const line = lines[j] ?? '';
      const f = FENCE.exec(line);
      if (f && (f[2] ?? '').length >= 3) {
        fence = { open: j, marker: f[2] ?? '```' };
        break;
      }
      const next = FILE_LINE.exec(line);
      if (next?.[1] === rel) {
        i = j; // duplicate File: line for the same path — treat the later one as authoritative
        j += 1;
        continue;
      }
      if (next || /^##\s/.test(line)) break;
      j += 1;
    }
    if (!fence) {
      found.push({ rel, line: i + 1, error: 'no code fence follows the **File:** line' });
      continue;
    }
    const close = new RegExp('^\\s*' + (fence.marker[0] === '`' ? '`' : '~') + '{' + fence.marker.length + ',}\\s*$');
    const body = [];
    let k = fence.open + 1;
    for (; k < lines.length; k += 1) {
      if (close.test(lines[k] ?? '')) break;
      body.push(lines[k] ?? '');
    }
    found.push({ rel, lang: (FENCE.exec(lines[fence.open] ?? '')?.[3] ?? '').trim(), body: body.join('\n'), line: i + 1, bodyStart: fence.open + 1, bodyEnd: k });
    i = k;
  }
  return found;
}

/** Files whose own text contains a fence must be quoted in a longer fence. */
function fenceFor(text) {
  const longest = Math.max(0, ...[...text.matchAll(/(`{3,})/g)].map((m) => (m[1] ?? '').length));
  return '`'.repeat(Math.max(3, longest + 1));
}

const normalise = (t) => t.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '') + '\n';

const SKIP = /^(diagram|terminal|console|output|transcript|tree|scratch)/i;
const files = readdirSync(TUT).filter((f) => /^part-\d{2}.*\.md$/.test(f)).sort();
const problems = [];
const structural = [];
const toFix = new Map();
let compared = 0;

for (const f of files) {
  const md = readFileSync(path.join(TUT, f), 'utf8');
  for (const l of listingsFrom(md)) {
    if (l.error) {
      structural.push(`${f}:${l.line}  ${l.rel} — ${l.error}`);
      continue;
    }
    if (l.rel.startsWith('~/') || l.rel.startsWith('/tmp/') || SKIP.test(l.rel) || l.rel.includes(' ')) continue;
    const abs = path.join(REPO, l.rel);
    if (!existsSync(abs)) {
      structural.push(`${f}:${l.line}  ${l.rel} — no such file in the repository`);
      continue;
    }
    compared += 1;
    if (LIST) {
      console.log(`${f}:${l.line}  ${l.rel}`);
      continue;
    }
    const disk = normalise(readFileSync(abs, 'utf8'));
    const doc = normalise(l.body);
    if (disk === doc) continue;
    const needsLongerFence = /^`{3}$/.test('`'.repeat(3)) && l.body.includes('```');
    if (FIX) {
      toFix.set(f, [...(toFix.get(f) ?? []), { ...l, disk, needsLongerFence }]);
      continue;
    }
    const dl = disk.split('\n');
    const cl = doc.split('\n');
    let at = 0;
    while (at < Math.max(dl.length, cl.length) && dl[at] === cl[at]) at += 1;
    problems.push(
      `${f}:${l.line}  ${l.rel} — differs at listing line ${at + 1} (disk ${dl.length} lines, document ${cl.length} lines)` +
        (at < Math.max(dl.length, cl.length) ? `\n      disk: ${(dl[at] ?? '').trim().slice(0, 88)}\n      doc : ${(cl[at] ?? '').trim().slice(0, 88)}` : ''),
    );
  }
}

if (LIST) process.exit(0);

if (FIX) {
  let blocks = 0;
  for (const [f, list] of toFix) {
    const lines = readFileSync(path.join(TUT, f), 'utf8').split('\n');
    for (const l of [...list].sort((a, b) => b.bodyStart - a.bodyStart)) {
      const body = l.disk.replace(/\n+$/, '').split('\n');
      const marker = fenceFor(l.disk);
      const openLine = lines[l.bodyStart - 1] ?? '';
      const lang = (FENCE.exec(openLine)?.[3] ?? '').trim();
      lines.splice(l.bodyStart - 1, l.bodyEnd - l.bodyStart + 2, `${marker}${lang}`, ...body, marker);
      blocks += 1;
    }
    writeFileSync(path.join(TUT, f), lines.join('\n'));
    console.log(`${f}: refreshed ${list.length} listing block(s) from the files on disk`);
  }
  console.log(blocks ? `total blocks refreshed: ${blocks}` : 'nothing to refresh');
  for (const s of structural) console.log('STRUCTURE ' + s);
  process.exit(0);
}

if (!QUIET) console.log(`compared ${compared} tutorial listings against the files they claim to create`);
for (const p of problems) console.log('DRIFT     ' + p);
for (const s of structural) console.log('STRUCTURE ' + s);
console.log(`drift: ${problems.length} · structural: ${structural.length}`);
process.exit(problems.length + structural.length ? 1 : 0);
