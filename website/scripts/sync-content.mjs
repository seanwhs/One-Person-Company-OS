#!/usr/bin/env node
/**
 * Copy the repo's real content into the portal's public/ folder, then write a manifest.
 *
 * The portal is a static GitHub Pages site, so anything it must show has to live in the
 * bundle. Rather than importing markdown through the bundler (which would fork a second
 * copy of the text), we mirror the files the books and tutorials are actually built from:
 *
 *   tutorials/part-*.md            → public/content/tutorials/
 *   books/src/main-book/*.md       → public/content/books/main/
 *   books/src/workbook/*.md        → public/content/books/workbook/
 *   docs/*.md                      → public/content/docs/
 *   docs/CONTENT-CATALOG.json      → public/content/CONTENT-CATALOG.json
 *   assets/figures|cartoons/*.png  → public/assets/
 *   books/*.docx                   → public/library/
 *
 * Missing inputs are skipped with a warning, never invented. Run with `npm run content`,
 * or let `predev` / `prebuild` do it. Idempotent: it clears the destination trees first.
 */

import { cpSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(dirnameOf(fileURLToPath(import.meta.url)));
const SITE = resolve(HERE, '..');
const ROOT = resolve(SITE, '..');
const CONTENT = join(SITE, 'public', 'content');
const ASSETS = join(SITE, 'public', 'assets');
const LIBRARY = join(SITE, 'public', 'library');

function dirnameOf(path) {
  return path.replace(/[/\\][^/\\]+$/, '');
}

const warnings = [];
const copied = [];

function ensure(dir) {
  mkdirSync(dir, { recursive: true });
}

function resetDir(dir) {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

function listMarkdown(dir, pattern) {
  if (!existsSync(dir)) {
    warnings.push(`missing source directory: ${relative(ROOT, dir)}`);
    return [];
  }
  return readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort();
}

function copyInto(files, from, to) {
  ensure(to);
  for (const f of files) {
    const src = join(from, f);
    const dest = join(to, f);
    cpSync(src, dest);
    copied.push({ file: relative(SITE, dest), bytes: statSync(src).size });
  }
}

// --- tutorials -------------------------------------------------------------
resetDir(join(CONTENT, 'tutorials'));
const tutorialFiles = listMarkdown(join(ROOT, 'tutorials'), /^part-\d{2}-.*\.md$/);
copyInto(tutorialFiles, join(ROOT, 'tutorials'), join(CONTENT, 'tutorials'));

// --- books -----------------------------------------------------------------
const bookDirs = [
  { id: 'main', src: join(ROOT, 'books', 'src', 'main-book'), docx: join(ROOT, 'books', 'main-book.docx') },
  { id: 'workbook', src: join(ROOT, 'books', 'src', 'workbook'), docx: join(ROOT, 'books', 'companion-workbook.docx') },
];

resetDir(join(CONTENT, 'books'));
const manifestBooks = [];
for (const book of bookDirs) {
  const files = listMarkdown(book.src, /^\d{2}-.+\.md$/);
  copyInto(files, book.src, join(CONTENT, 'books', book.id));
  manifestBooks.push({ id: book.id, chapterFiles: files });
}

// --- docs ------------------------------------------------------------------
resetDir(join(CONTENT, 'docs'));
const docFiles = listMarkdown(
  join(ROOT, 'docs'),
  /^(ECOSYSTEM-SPEC|ARCHITECTURE|SECURITY|RUNBOOK|DECISIONS|GLOSSARY|CONTRIBUTING|DATA|README)\.md$/,
);
copyInto(docFiles, join(ROOT, 'docs'), join(CONTENT, 'docs'));

// the reused archive needs its manifest next to the files so the gallery can caption honestly
if (existsSync(join(ROOT, 'assets', 'reused', 'manifest.json'))) {
  ensure(join(CONTENT, 'reused'));
  cpSync(join(ROOT, 'assets', 'reused', 'manifest.json'), join(CONTENT, 'reused', 'manifest.json'));
  copied.push({ file: 'public/content/reused/manifest.json', bytes: statSync(join(ROOT, 'assets', 'reused', 'manifest.json')).size });
}

// --- catalogue -------------------------------------------------------------
ensure(CONTENT);
const catalog = join(ROOT, 'docs', 'CONTENT-CATALOG.json');
if (existsSync(catalog)) {
  cpSync(catalog, join(CONTENT, 'CONTENT-CATALOG.json'));
  copied.push({ file: 'public/content/CONTENT-CATALOG.json', bytes: statSync(catalog).size });
} else {
  warnings.push('missing docs/CONTENT-CATALOG.json — run `node tools/catalog.mjs`');
}

// --- assets ---------------------------------------------------------------
resetDir(ASSETS);
for (const kind of ['figures', 'cartoons', 'reused']) {
  const dir = join(ROOT, 'assets', kind);
  if (!existsSync(dir)) {
    warnings.push(`missing assets directory: assets/${kind}`);
    continue;
  }
  const out = join(ASSETS, kind);
  ensure(out);
  for (const f of readdirSync(dir).filter((n) => /\.(png|jpg|jpeg|svg|webp)$/i.test(n))) {
    cpSync(join(dir, f), join(out, f));
    copied.push({ file: relative(SITE, join(out, f)), bytes: statSync(join(dir, f)).size });
  }
}

// --- docx artifacts -------------------------------------------------------
resetDir(LIBRARY);
ensure(LIBRARY);
for (const book of bookDirs) {
  if (existsSync(book.docx)) {
    cpSync(book.docx, join(LIBRARY, basename(book.docx)));
    copied.push({ file: `public/library/${basename(book.docx)}`, bytes: statSync(book.docx).size });
  } else {
    warnings.push(`missing ${relative(ROOT, book.docx)} — run \`node tools/build-books.mjs\``);
  }
}
if (existsSync(join(ROOT, 'BOOKLET-ON-PRACTICE.docx'))) {
  cpSync(join(ROOT, 'BOOKLET-ON-PRACTICE.docx'), join(LIBRARY, 'BOOKLET-ON-PRACTICE.docx'));
  copied.push({ file: 'public/library/BOOKLET-ON-PRACTICE.docx', bytes: statSync(join(ROOT, 'BOOKLET-ON-PRACTICE.docx')).size });
}

// --- heading extraction + manifest ---------------------------------------
/** Headings outside fenced code and outside `:::` directive bodies, with slugs. */
function outlineOf(md) {
  const rows = [];
  let fence = null;
  let directive = false;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (fence) {
      if (line.trim().startsWith(fence)) fence = null;
      continue;
    }
    const open = /^\s*(```+|~~~+)/.exec(line);
    if (open) {
      fence = open[1];
      continue;
    }
    if (!directive && /^\s*:::\s*(listing|callout|panel)\b/.test(line)) {
      directive = true;
      continue;
    }
    if (directive && /^\s*:::\s*$/.test(line)) {
      directive = false;
      continue;
    }
    if (directive) continue;
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (!h) continue;
    const text = h[2].replace(/[*_`]/g, '').trim();
    rows.push({ level: h[1].length, text, slug: slug(text) });
  }
  return rows;
}

function slug(text) {
  return (
    text
      .toLowerCase()
      .replace(/[`*_]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

function readIf(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function stats(md) {
  if (md === null) return { words: 0, codeLines: 0 };
  const code = [...md.matchAll(/^\s*```[\s\S]*?^\s*```/gm)].map((m) => m[0]);
  const codeLines = code.reduce((n, block) => n + block.split(/\r?\n/).length - 2, 0);
  const prose = md
    .replace(/^\s*```[\s\S]*?^\s*```/gm, ' ')
    .replace(/:::[\s\S]*?:::/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ');
  return { words: prose.split(/\s+/).filter(Boolean).length, codeLines };
}

const books = manifestBooks.map(({ id, chapterFiles }) => {
  const dirKey = id === 'main' ? 'main-book' : 'workbook';
  const chapters = chapterFiles.map((file) => {
    const md = readIf(join(CONTENT, 'books', id, file));
    const first = md ? (/^#\s+(.+)$/m.exec(md)?.[1] ?? basename(file, '.md')) : basename(file, '.md');
    const s = stats(md);
    return {
      file,
      title: first,
      minutes: Math.max(1, Math.round(s.words / 220)),
      words: s.words,
      outline: md ? outlineOf(md) : [],
    };
  });
  return {
    id,
    srcDir: `books/src/${dirKey}`,
    docx: id === 'main' ? 'library/main-book.docx' : 'library/companion-workbook.docx',
    chapters,
    words: chapters.reduce((n, c) => n + c.words, 0),
  };
});

const tutorials = tutorialFiles.map((file) => {
  const md = readIf(join(CONTENT, 'tutorials', file));
  const title = md ? (/^#\s+(.+)$/m.exec(md)?.[1] ?? basename(file, '.md')) : basename(file, '.md');
  const s = stats(md);
  return {
    id: file.replace(/\.md$/, '').split('-').slice(0, 2).join('-'),
    file,
    title,
    words: s.words,
    codeLines: s.codeLines,
    minutes: Math.max(1, Math.round(s.words / 200) + Math.round(s.codeLines / 40)),
    outline: md ? outlineOf(md) : [],
  };
});

const docs = docFiles.map((file) => {
  const md = readIf(join(CONTENT, 'docs', file));
  return {
    id: basename(file, '.md').toLowerCase(),
    file,
    title: md ? (/^#\s+(.+)$/m.exec(md)?.[1] ?? basename(file, '.md')) : basename(file, '.md'),
    words: stats(md).words,
    outline: md ? outlineOf(md) : [],
  };
});

const manifest = {
  schema: 'lumen-content@1',
  generatedAt: new Date().toISOString(),
  counts: {
    books: books.length,
    chapters: books.reduce((n, b) => n + b.chapters.length, 0),
    tutorials: tutorials.length,
    docs: docs.length,
    figures: readdirSync(join(ASSETS, 'figures')).length,
    cartoons: existsSync(join(ASSETS, 'cartoons')) ? readdirSync(join(ASSETS, 'cartoons')).length : 0,
    reused: existsSync(join(ASSETS, 'reused')) ? readdirSync(join(ASSETS, 'reused')).filter((f) => /\.(png|jpe?g)$/.test(f)).length : 0,
    words: [...books.map((b) => b.words), ...tutorials.map((t) => t.words), ...docs.map((d) => d.words)].reduce((a, b) => a + b, 0),
  },
  books,
  tutorials,
  docs,
  copied: copied.length,
};

ensure(CONTENT);
const stream = createWriteStream(join(CONTENT, 'manifest.json'));
// 2-space JSON keeps a diff of the manifest readable in git.
stream.end(JSON.stringify(manifest, null, 2) + '\n');

console.log(
  `[sync-content] ${manifest.counts.chapters} chapters · ${manifest.counts.tutorials} tutorials · ${manifest.counts.docs} docs · ` +
    `${manifest.counts.figures} figures · ${manifest.counts.cartoons} cartoons · ${copied.length} files · ${manifest.counts.words} words`,
);
if (warnings.length) {
  console.warn('[sync-content] warnings:');
  for (const w of warnings) console.warn(`  - ${w}`);
}
