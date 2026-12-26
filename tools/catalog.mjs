#!/usr/bin/env node
/**
 * tools/catalog.mjs — regenerate docs/CONTENT-CATALOG.json by scanning the repository.
 *
 * The portal's Library shelf and the books' Appendix I both come from this file, so it is built
 * from what is actually on disk rather than typed by hand. `category` is always one of the five
 * shelves the portal understands (book | doc | comic | video | story); the finer grouping lives in
 * `tags`. Rich metadata (words, minutes, sha256, provenance) is included where it can be measured.
 *
 *   node tools/catalog.mjs            # write docs/CONTENT-CATALOG.json
 *   node tools/catalog.mjs --check    # report drift, write nothing, exit 1 if stale
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(REPO, 'docs', 'CONTENT-CATALOG.json');
const CHECK = process.argv.includes('--check');

const SERIES = 'The One-Person Company OS';
const EDITION = 'Draft Edition';
const AUTHOR = 'Sean Wong';

const MANIFEST = readJson('assets/reused/manifest.json');

function readJson(rel) {
  const p = path.join(REPO, rel);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function listDir(rel, re) {
  const dir = path.join(REPO, rel);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => re.test(f))
    .sort();
}

function sha(rel) {
  const p = path.join(REPO, rel);
  return existsSync(p) ? createHash('sha256').update(readFileSync(p)).digest('hex') : null;
}

function size(rel) {
  const p = path.join(REPO, rel);
  return existsSync(p) ? statSync(p).size : 0;
}

/** Prose words, counted the way sync-content.mjs counts them, so numbers agree everywhere. */
function words(md) {
  const stripped = md
    .replace(/^\s*```[\s\S]*?^\s*```/gm, ' ')
    .replace(/:::[\s\S]*?:::/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ');
  return stripped.split(/\s+/).filter(Boolean).length;
}

function codeLines(md) {
  return [...md.matchAll(/^\s*:::\s*listing[\s\S]*?^\s*:::\s*$/gm)].reduce((n, m) => n + m[0].split('\n').length - 3, 0);
}

const headingOf = (md, fallback) => (/^\s*#\s+(.+)$/m.exec(md)?.[1]?.trim() ?? fallback);

function titleCaseFile(name) {
  return name
    .replace(/^\d+[-_]/, '')
    .replace(/\.[a-z]+$/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

const items = [];
const add = (o) => items.push({ status: 'present', ...o });

/* --- manuscripts --------------------------------------------------------- */

const BOOKS = [
  {
    id: 'main',
    docx: 'books/main-book.docx',
    srcDir: 'books/src/main-book',
    title: `${SERIES} — Architect, Automate and Operate an AI-Native Team of One`,
    shelf: 'book',
    tags: ['book', 'main-book', 'manuscript'],
    blurb: 'Book 1: eighteen chapters of instruction, complete runnable code, sample data and reference tables.',
  },
  {
    id: 'workbook',
    docx: 'books/companion-workbook.docx',
    srcDir: 'books/src/workbook',
    title: `${SERIES} Companion Workbook — Labs, Worksheets, Debugging Drills and Complete Answer Keys`,
    shelf: 'book',
    tags: ['book', 'workbook', 'manuscript'],
    blurb: 'Book 2: sixteen labs in five phases with rubrics, plus worked answer keys for all of them.',
  },
];

for (const b of BOOKS) {
  const docxPresent = existsSync(path.join(REPO, b.docx));
  add({
    id: `manuscript-${b.id}`,
    kind: 'book',
    title: b.title,
    path: b.docx,
    category: 'book',
    tags: [...b.tags, 'docx'],
    summary: b.blurb,
    source: 'generated',
    medium: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    bytes: size(b.docx),
    sha256: sha(b.docx),
    status: docxPresent ? 'present' : 'pending build',
    portal_integration: 'reads as a download card on the Books shelf',
  });

  for (const file of listDir(b.srcDir, /^\d{2}-.+\.md$/)) {
    const rel = `${b.srcDir}/${file}`;
    const md = readFileSync(path.join(REPO, rel), 'utf8');
    const w = words(md);
    add({
      id: `${b.id}-${file.replace(/\.md$/, '')}`,
      kind: 'chapter',
      title: headingOf(md, titleCaseFile(file)),
      path: rel,
      category: 'doc',
      tags: [b.id === 'main' ? 'main-book' : 'workbook', 'chapter', b.id],
      summary: firstSentence(md, b.id === 'main' ? 'Book 1 chapter' : 'Workbook phase'),
      source: 'uploaded',
      medium: 'text/markdown',
      words: w,
      code_lines: codeLines(md),
      figures: (md.match(/!\[[^\]]*\]\(\.\.\/assets\//g) ?? []).length,
      listings: (md.match(/^\s*:::\s*listing/gm) ?? []).length,
      tables: (md.match(/^\s*\|.*\|\s*$/gm) ?? []).length,
      minutes: Math.max(1, Math.round(w / 220)),
      sha256: sha(rel),
    });
  }
}

/* --- tutorials ----------------------------------------------------------- */

for (const file of listDir('tutorials', /^part-\d{2}-.+\.md$/)) {
  const rel = `tutorials/${file}`;
  const md = readFileSync(path.join(REPO, rel), 'utf8');
  const part = file.slice(5, 7);
  const w = words(md);
  const cl = codeLines(md) + [...md.matchAll(/^```[a-z]*$/gm)].length;
  add({
    id: `tutorial-part-${part}`,
    kind: 'tutorial',
    title: headingOf(md, `Part ${Number(part)} — ${titleCaseFile(file)}`),
    path: rel,
    category: 'doc',
    tags: ['build-series', 'tutorial', `part-${part}`],
    summary: firstSentence(md, `Tutorial part ${Number(part)}`),
    source: 'uploaded',
    medium: 'text/markdown',
    words: w,
    code_lines: cl,
    minutes: Math.max(1, Math.round(w / 200) + Math.round(cl / 40)),
    status_banner: (/^Status:.*$/m.exec(md)?.[0] ?? '').trim(),
    steps: (md.match(/^## Step /gm) ?? []).length,
    sha256: sha(rel),
  });
}

/* --- reference docs ------------------------------------------------------ */

for (const file of listDir('docs', /^[A-Z0-9-]+\.md$/)) {
  const rel = `docs/${file}`;
  const md = readFileSync(path.join(REPO, rel), 'utf8');
  const w = words(md);
  add({
    id: `doc-${file.replace(/\.md$/, '').toLowerCase()}`,
    kind: 'doc',
    title: headingOf(md, titleCaseFile(file)),
    path: rel,
    category: 'doc',
    tags: ['reference', file.replace(/\.md$/, '').toLowerCase()],
    summary: firstSentence(md, 'Reference document'),
    source: 'uploaded',
    medium: 'text/markdown',
    words: w,
    minutes: Math.max(1, Math.round(w / 200)),
    sha256: sha(rel),
  });
}
for (const rel of ['README.md', 'CONTRIBUTING.md', 'app/README.md', 'assets/README.md', 'books/figures-index.md', 'tutorials/README.md']) {
  if (!existsSync(path.join(REPO, rel))) continue;
  const md = readFileSync(path.join(REPO, rel), 'utf8');
  const w = words(md);
  add({
    id: `readme-${rel.replace(/[/\\.]/g, '-').toLowerCase()}`,
    kind: 'doc',
    title: headingOf(md, titleCaseFile(rel)),
    path: rel,
    category: 'doc',
    tags: ['reference', 'entrypoint'],
    summary: firstSentence(md, 'Repository document'),
    source: 'uploaded',
    medium: 'text/markdown',
    words: w,
    minutes: Math.max(1, Math.round(w / 200)),
    sha256: sha(rel),
  });
}

/* --- data fixtures ------------------------------------------------------- */

for (const file of listDir('data/fixtures', /\.json$/)) {
  const rel = `data/fixtures/${file}`;
  const parsed = readJson(rel);
  const rows = Array.isArray(parsed) ? parsed.length : parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 0;
  add({
    id: `fixture-${file.replace(/\.json$/, '').toLowerCase()}`,
    kind: 'fixture',
    title: `${titleCaseFile(file)} fixture`,
    path: rel,
    category: 'doc',
    tags: ['fixture', 'sample-data', 'machine-readable'],
    summary: parsed === null ? 'Sample fixture (sample data invented for this kit).' : `Sample fixture with ${rows} top-level records (sample data invented for this kit).`,
    source: 'uploaded',
    medium: 'application/json',
    bytes: size(rel),
    rows,
    sha256: sha(rel),
  });
}
for (const rel of ['data/samples/hawker-orders.csv', 'data/samples/flashmart-orders.csv']) {
  if (!existsSync(path.join(REPO, rel))) continue;
  const body = readFileSync(path.join(REPO, rel), 'utf8').trim().split('\n');
  add({
    id: `sample-${path.basename(rel).replace(/\.csv$/, '').toLowerCase()}`,
    kind: 'fixture',
    title: `${titleCaseFile(rel)} sample set`,
    path: rel,
    category: 'doc',
    tags: ['fixture', 'sample-data', 'csv'],
    summary: `CSV sample with ${Math.max(0, body.length - 1)} rows and columns: ${body[0] ?? ''}`,
    source: 'uploaded',
    medium: 'text/csv',
    rows: Math.max(0, body.length - 1),
    sha256: sha(rel),
  });
}

/* --- artwork: generated -------------------------------------------------- */

for (const file of listDir('assets/figures', /\.(png|svg|jpg)$/)) {
  const rel = `assets/figures/${file}`;
  add({
    id: `figure-${file.replace(/\.[a-z]+$/, '')}`,
    kind: 'figure',
    title: titleCaseFile(file).replace(/^Fig \d+ /, 'Figure ') || file,
    path: rel,
    category: 'comic',
    tags: ['technical-figure', 'generated', 'diagram'],
    summary: captionForFigure(file),
    source: 'generated',
    medium: 'image/png',
    generator: 'tools/make-figures.py',
    bytes: size(rel),
    sha256: sha(rel),
    used_in: chaptersReferencing(rel),
  });
}

for (const file of listDir('assets/cartoons', /\.(png|jpg)$/)) {
  const rel = `assets/cartoons/${file}`;
  add({
    id: `cartoon-${file.replace(/\.[a-z]+$/, '')}`,
    kind: 'cartoon',
    title: titleCaseFile(file),
    path: rel,
    category: 'comic',
    tags: ['illustration', 'generated', 'shophouse-style'],
    summary: `${file.replace(/\.png$/, '').replace(/-/g, ' ')} — flat-vector illustration generated for this ecosystem, no embedded text.`,
    source: 'generated',
    medium: 'image/png',
    bytes: size(rel),
    sha256: sha(rel),
    used_in: chaptersReferencing(rel),
  });
}

/* --- artwork: reused archive (comic page sets) --------------------------- */

if (MANIFEST?.items?.length) {
  const groups = new Map();
  for (const it of MANIFEST.items) {
    const key = it.id.split('-')[0];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  for (const [key, list] of groups) {
    const bookName = list[0].source_book;
    add({
      id: `reused-set-${key}`,
      kind: 'comic',
      title: `Plates from ${bookName}`,
      path: `assets/reused/`,
      category: 'comic',
      tags: ['reused', 'comic-plates', key, ...list.map((i) => i.kind)].filter(isTagString),
      summary: `${list.length} plates reused from ${bookName}: ${list
        .slice(0, 3)
        .map((i) => (i.subject ?? 'uncatalogued plate').toLowerCase())
        .join('; ')} and more. Extracted from the author's own manuscript, de-duplicated by content hash, resized to at most ${Math.max(...list.map((i) => i.width, ...list.map((i) => i.height)))} px and palette-quantised.`,
      source: 'reused',
      medium: 'image-set',
      pages: list.map((i) => i.file),
      page_count: list.length,
      bytes: list.reduce((n, i) => n + (i.bytes ?? 0), 0),
      licence: 'CC BY-NC-SA 4.0 (author’s own earlier work)',
      provenance: list.map((i) => ({ file: i.file, subject: i.subject, source_part: i.source_part, original_sha256: i.original_sha256 ?? i.sha256 })),
    });
  }
  // Each reviewed plate individually, so search finds a single image by subject.
  for (const it of MANIFEST.items) {
    add({
      id: `reused-${it.id}`,
      kind: 'plate',
      title: it.subject ?? `Uncatalogued plate ${it.id}`,
      path: it.file,
      category: 'comic',
      tags: ['reused', 'plate', it.id.split('-')[0], it.kind].filter(isTagString),
      summary: it.subject
        ? `${it.subject}. Reused from ${it.source_book}${it.also_in?.length ? ` (also appears in ${it.also_in.join(', ')})` : ''}; ${it.style}, ${it.width}×${it.height}.`
        : `Plate from ${it.source_book}, identified only by measurement (${it.style}, ${it.width}×${it.height}); content not reviewed.`,
      source: 'reused',
      medium: it.file.endsWith('.png') ? 'image/png' : 'image/jpeg',
      bytes: it.bytes ?? 0,
      sha256: it.sha256,
      licence: 'CC BY-NC-SA 4.0 (author’s own earlier work)',
    });
  }
}

/* --- the orientation film ------------------------------------------------ */

if (existsSync(path.join(REPO, 'website/public/library/lumen-orientation.mp4'))) {
  add({
    id: 'video-lumen-orientation',
    kind: 'video',
    title: 'Lumen orientation film',
    path: 'website/public/library/lumen-orientation.mp4',
    category: 'video',
    tags: ['video', 'orientation', 'generated'],
    summary: 'A short silent title film assembled from this ecosystem’s own artwork, so the portal’s video viewer has something real to play without an external link.',
    source: 'generated',
    medium: 'video/mp4',
    bytes: size('website/public/library/lumen-orientation.mp4'),
    sha256: sha('website/public/library/lumen-orientation.mp4'),
  });
}

/* --- stories ------------------------------------------------------------- */

for (const rel of ['data/samples/field-notes.md', 'docs/STORIES.md']) {
  if (!existsSync(path.join(REPO, rel))) continue;
  const md = readFileSync(path.join(REPO, rel), 'utf8');
  add({
    id: `story-${path.basename(rel).replace(/\.md$/, '')}`,
    kind: 'story',
    title: headingOf(md, titleCaseFile(rel)),
    path: rel,
    category: 'story',
    tags: ['story', 'shophouse-universe'],
    summary: firstSentence(md, 'Story from the same universe'),
    source: 'uploaded',
    medium: 'text/markdown',
    words: words(md),
  });
}

/* --- reference implementation ------------------------------------------- */

const appSrc = path.join(REPO, 'app/src');
const tsFiles = existsSync(appSrc) ? walk('app/src').filter((f) => f.endsWith('.ts')) : [];
add({
  id: 'reference-implementation',
  kind: 'app',
  title: 'Lumen — reference implementation',
  path: 'app/',
  category: 'doc',
  tags: ['typescript', 'node-22', 'fastify', 'postgres', 'reference-implementation'],
  summary: `${tsFiles.length} TypeScript modules under app/src implementing the six practices: owned sentences, deterministic gates, the queue, the memory cage, the ledger, evals and cost. Built by the twelve-part tutorial series.`,
  source: 'uploaded',
  medium: 'source',
  files: tsFiles.length,
  lines: tsFiles.reduce((n, f) => n + readFileSync(path.join(REPO, f), 'utf8').split('\n').length, 0),
});

function walk(rel) {
  const dir = path.join(REPO, rel);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const child = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(child));
    else out.push(child);
  }
  return out;
}

/* --- helpers ------------------------------------------------------------- */

function firstSentence(md, fallback) {
  const clean = md
    .split('\n')
    .filter((l) => l.trim() && !/^\s*#|^\s*:::|^\s*\||^\s*>|^\s*!?\[|^\s*```/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/[*_`]/g, '');
  const m = /^(.{40,320}?[.!?])(\s|$)/.exec(clean);
  const s = (m?.[1] ?? clean.slice(0, 220)).trim();
  return s || fallback;
}

function captionForFigure(file) {
  const known = {
    'fig-01-four-questions.png': 'The four-question loop: what, why, when, how, and the cost of skipping one.',
    'fig-02-lumen-pyramid.png': 'Where the twelve lumens of a day go, from skim-and-trust up to red-button decisions.',
    'fig-03-role-permission-matrix.png': 'Six roles crossed against the tool registry, with the red-button column refused for everyone.',
    'fig-04-system-architecture.png': 'The whole Lumen control plane: portal, API, service layer, gate engine, queue, Postgres, one human.',
    'fig-05-sentence-lifecycle.png': 'An owned sentence moving from draft to approved to shipped, or to expired and archived.',
    'fig-06-gate-pipeline.png': 'The deterministic gates in the order they run, and what each one blocks.',
    'fig-07-queue-lifecycle.png': 'One queue ticket: idempotency key, breaker states, shed decision and the dead-letter path.',
    'fig-08-memory-cage-flow.png': 'The memory cage: chunk, hash, approve, retrieve, cite or refuse.',
    'fig-09-ledger-hash-chain.png': 'The hash-chained ledger and how a single tampered row is detected.',
    'fig-10-eval-loop.png': 'Thirty golden questions, verdicts, and the rope that gets shortened when the count lies.',
    'fig-11-cost-per-outcome.png': 'Cost and lumen cost per outcome for a week of real-looking work.',
    'fig-12-defence-layers.png': 'Layered prompt-injection defences between hostile content and a tool call.',
    'fig-13-capacity-plan.png': 'Review capacity as a plan: demand, committed lumens, reserve, and the overflow line.',
    'fig-14-gate-boundaries.png': 'Where the gates sit — pre-commit, CI, night build, release, payout, memory write.',
    'fig-15-micro-team.png': 'A 2.5-person week: two humans, an agent bench, and the review bottleneck between them.',
    'fig-16-90-day-roadmap.png': 'The 30/60/90 conductor plan with its gate dates and evidence.',
    'fig-17-evidence-trail.png': 'The evidence trail: sentence, gate, ledger, evals, bundle, audit.',
  };
  return known[file] ?? `${titleCaseFile(file)} — technical diagram generated by tools/make-figures.py.`;
}

function chaptersReferencing(rel) {
  const name = path.basename(rel);
  const hits = [];
  for (const b of BOOKS) {
    for (const file of listDir(b.srcDir, /\.md$/)) {
      const md = readFileSync(path.join(REPO, b.srcDir, file), 'utf8');
      if (md.includes(name)) hits.push(`${b.id}/${file}`);
    }
  }
  for (const dir of ['app/src', 'app', 'website/src']) {
    for (const f of walk(dir)) {
      if (!/\.(ts|tsx|mjs)$/.test(f)) continue;
      const body = readFileSync(path.join(REPO, f), 'utf8');
      if (body.includes(name)) hits.push(f);
    }
  }
  return [...new Set(hits)].slice(0, 8);
}

/** JSON has no `undefined`: a non-string tag becomes null and breaks client-side sorting. */
function isTagString(t) {
  return typeof t === 'string' && t.length > 0;
}

/* --- portal-ready urls --------------------------------------------------- */

/**
 * The portal serves copies of everything through `public/`, so a catalogue record needs a second
 * path: the site-relative URL that actually resolves after `npm run content`. `path` stays the
 * repository truth (so the CLI and CI can check files), `url` is what the Library shelf opens.
 */
function portalUrl(item) {
  const p = item.path ?? '';
  if (!p) return null;
  if (p.startsWith('books/src/main-book/')) return `content/books/main/${p.split('/').pop()}`;
  if (p.startsWith('books/src/workbook/')) return `content/books/workbook/${p.split('/').pop()}`;
  if (p.startsWith('tutorials/')) return `content/tutorials/${p.split('/').pop()}`;
  if (p.startsWith('docs/') && p.endsWith('.md')) return `content/docs/${p.split('/').pop()}`;
  if (p.startsWith('assets/')) return p;
  if (p === 'books/main-book.docx' || p === 'books/companion-workbook.docx') return `library/${p.split('/').pop()}`;
  if (p.startsWith('data/') || p.startsWith('website/')) return null;
  if (p.endsWith('.md')) return null; // README files stay repository-only
  return null;
}

const LIBRARY_KINDS = new Set(['book', 'doc', 'comic', 'video', 'story', 'plate', 'figure', 'cartoon', 'fixture']);
for (const i of items) {
  const url = portalUrl(i);
  if (url) i.url = url;
  i.in_library = LIBRARY_KINDS.has(i.kind) && Boolean(url);
}

/* --- assemble ------------------------------------------------------------ */

const counts = {};
for (const i of items) counts[i.kind] = (counts[i.kind] ?? 0) + 1;
const shelves = {};
for (const i of items) shelves[i.category] = (shelves[i.category] ?? 0) + 1;

const catalog = {
  schema: 'lumen-content-catalog@1',
  generated_by: 'tools/catalog.mjs',
  generated_at: new Date().toISOString().slice(0, 19) + 'Z',
  repository: 'opc-os',
  series: SERIES,
  edition: EDITION,
  author: AUTHOR,
  author_kicker:
    'Enterprise Architect · AI-Native Full-Stack Developer · ACTA-Certified Technical Trainer · Singapore',
  product: 'Lumen — the conductor console for a one-person company (app/)',
  sim: 'Lumen Grid — the one-person-company simulator (website/src/features/sim)',
  portal: 'Lumen Learning Portal (website/)',
  authority: 'docs/ECOSYSTEM-SPEC.md',
  notes: {
    url_semantics:
      'path is the repository truth; url is the site-relative location the portal opens after website/scripts/sync-content.mjs has run (content/*, library/*, assets/*). in_library marks the records the Library shelf should seed.',
    reused:
      'assets/reused/ holds plates extracted from the author\'s own earlier books; Book 1 Appendix K and the workbook phase openers reproduce selected reviewed plates, so these entries carry source: "reused" and a licence line.',
  },
  legend: {
    kind: 'book | chapter | tutorial | doc | fixture | figure | cartoon | comic | plate | video | story | app',
    category: 'the portal shelf, always one of book | doc | comic | video | story',
    source: 'generated (reproduced by a tool), uploaded (authored file), reused (imported from the author’s earlier titles in assets/reused/)',
    words: 'prose words excluding code and ::: directive bodies, counted the way website/scripts/sync-content.mjs counts them',
    used_in: 'repository files that reference the asset by name',
  },
  counts: { items: items.length, by_kind: counts, by_shelf: shelves, reused_plates: MANIFEST?.count ?? 0 },
  items,
};

const body = JSON.stringify(catalog, null, 2) + '\n';
if (CHECK) {
  const prev = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  const stripMeta = (s) => s.replace(/"generated_at": "[^"]*"/g, '"generated_at": ""');
  if (stripMeta(prev) === stripMeta(body)) {
    console.log('catalog is current');
    process.exit(0);
  }
  console.log('catalog is stale — run: node tools/catalog.mjs');
  process.exit(1);
}
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, body);
console.log(`wrote docs/CONTENT-CATALOG.json — ${items.length} entries · ${JSON.stringify(shelves)}`);
