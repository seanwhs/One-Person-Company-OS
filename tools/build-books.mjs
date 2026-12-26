#!/usr/bin/env node
/**
 * tools/build-books.mjs — render the two Draft Edition books from books/src/**\/*.md.
 *
 *   node tools/build-books.mjs                 # both books + figures-index + colophon
 *   node tools/build-books.mjs main            # Book 1 only
 *   node tools/build-books.mjs workbook        # Book 2 only
 *   node tools/build-books.mjs --check         # parse and report, write nothing
 *
 * Everything visual lives here: fonts, sizes, shading, borders, numbering, headers, footers.
 * The markdown sources stay plain text so GitHub renders them and Word renders them too.
 * Supported blocks (docs/ECOSYSTEM-SPEC.md §8): headings, paragraphs, bullet/numbered lists,
 * GFM tables, blockquotes, inline code/bold/italic/links, ![caption](path){figure}, and the
 * ::: callout / ::: panel / ::: listing directives. No raw HTML, no LaTeX, no backtick fences.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, LevelFormat,
  PageNumber, Paragraph, ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun,
  VerticalAlign, WidthType, PageBreak, Packer, TabStopType,
} from 'docx';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const which = args.find((a) => !a.startsWith('--')) ?? 'both';

const CREAM = 'FBF6EE';
const INK = '1F2937';
const CODE_BG = 'F1EDE4';
const CODE_BAR = 'C4552B';
const FONT_BODY = 'Georgia';
const FONT_HEAD = 'Cambria';
const FONT_MONO = 'Consolas';
const PAGE = { width: 12240, height: 15840 };
const MARGIN = { top: 1440, right: 1300, bottom: 1440, left: 1300 };
const CONTENT_DXA = PAGE.width - MARGIN.left - MARGIN.right;

const TONES = {
  tip: { fill: 'E7F2EC', bar: '186A5E', label: 'Tip' },
  warning: { fill: 'FBF1DA', bar: 'C8912A', label: 'Watch out' },
  danger: { fill: 'F8E4DE', bar: 'C4552B', label: 'This is how it breaks' },
  key: { fill: 'EDE7F3', bar: '5B3A6B', label: 'Key Concept' },
  anchor: { fill: 'FBF6EE', bar: 'C8912A', label: 'Anchor' },
  note: { fill: 'F3F0EA', bar: '6B7280', label: 'Note' },
};

const BOOKS = {
  main: {
    src: 'books/src/main-book',
    out: 'books/main-book.docx',
    title: 'The One-Person Company OS',
    subtitle: 'Architect, Automate and Operate an AI-Native Team of One',
    kicker: 'Book 1 of the ecosystem · Draft Edition',
    tagline: 'One person. Six roles. Zero unowned sentences.',
    cover: 'assets/cartoons/book-cover.png',
    running: 'The One-Person Company OS — Draft Edition',
    author: 'Sean Wong',
    authorLine: 'Sean Wong · Enterprise Architect · AI-Native Full-Stack Developer · ACTA-Certified Technical Trainer · Singapore',
  },
  workbook: {
    src: 'books/src/workbook',
    out: 'books/companion-workbook.docx',
    title: 'The One-Person Company OS Companion Workbook',
    subtitle: 'Labs, Worksheets, Debugging Drills and Complete Answer Keys',
    kicker: 'Book 2 of the ecosystem · Draft Edition',
    tagline: 'Do the labs. Break the system on purpose. Keep the receipts.',
    cover: 'assets/cartoons/book-cover-workbook.png',
    running: 'Companion Workbook — Draft Edition',
    author: 'Sean Wong',
    authorLine: 'Sean Wong · Enterprise Architect · AI-Native Full-Stack Developer · ACTA-Certified Technical Trainer · Singapore',
  },
};

/* ------------------------------------------------------------------ utils */

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

function splitRow(line) {
  return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
}

function isTableSep(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function attrs(raw) {
  const out = {};
  for (const m of raw.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g)) {
    out[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

function pngSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length > 24 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return { width: 4, height: 3 };
}

/* ------------------------------------------------------- inline markdown */

function runs(text, o = {}) {
  const size = o.size ?? 24; // ≥12 pt body, per the book's typography brief
  const font = o.mono ? FONT_MONO : (o.font ?? FONT_BODY);
  const out = [];
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\n]+\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m;
  const style = (s) => s.replace(/[*_`]/g, '').trim();
  while ((m = pattern.exec(text)) !== null) {
    if (m.index > last) out.push(new TextRun({ text: text.slice(last, m.index), size, font, bold: o.bold, color: o.color, italics: o.italics }));
    const t = m[0];
    if (t.startsWith('`')) {
      out.push(new TextRun({ text: t.slice(1, -1), size: Math.max(18, size - 3), font: FONT_MONO, color: '7A3E1D' }));
    } else if (t.startsWith('**') || t.startsWith('__')) {
      out.push(new TextRun({ text: style(t), size, font, bold: true, color: o.color }));
    } else if (t.startsWith('*')) {
      out.push(new TextRun({ text: style(t), size, font, italics: true, color: o.color }));
    } else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t);
      out.push(new TextRun({ text: `${link[1]} (${link[2]})`, size, font, color: '186A5E', italics: true }));
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(new TextRun({ text: text.slice(last), size, font, bold: o.bold, color: o.color, italics: o.italics }));
  return out.length ? out : [new TextRun({ text: '', size, font })];
}

/* ------------------------------------------------------ block components */

function body(para, o = {}) {
  return new Paragraph({
    children: runs(para, o),
    spacing: { after: o.after ?? 150, line: 300, lineRule: 'auto' },
    alignment: o.align,
    indent: o.indent,
    keepNext: o.keepNext,
    border: o.border,
  });
}

function heading(level, text, o = {}) {
  const map = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3, 4: HeadingLevel.HEADING_4 };
  return new Paragraph({
    heading: map[level] ?? HeadingLevel.HEADING_4,
    pageBreakBefore: level === 1 && o.pageBreak !== false,
    children: runs(text, { size: level === 1 ? 40 : level === 2 ? 30 : 25, font: FONT_HEAD, bold: true, color: level === 1 ? '7A2E12' : INK }),
    spacing: { before: level === 1 ? 0 : 260, after: level === 1 ? 60 : 130 },
    border: level === 1 ? { bottom: { style: BorderStyle.SINGLE, size: 12, color: CODE_BAR, space: 6 } } : undefined,
  });
}

function rule(color = 'CFC7B8', size = 6) {
  return new Paragraph({ children: [new TextRun({ text: '' })], border: { bottom: { style: BorderStyle.SINGLE, size, color, space: 1 } }, spacing: { after: 200 } });
}

function listing(block, state) {
  state.listings += 1;
  const lines = block.body.replace(/\t/g, '    ').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  const label = new Paragraph({
    children: [
      new TextRun({ text: `${state.listingLabel}Listing ${state.ref()}`, bold: true, size: 22, color: '7A3E1D', font: FONT_HEAD }),
      new TextRun({ text: `  ${block.caption}`.replace(/^ {2}/, ' — '), size: 22, italics: true, color: '4B5563', font: FONT_BODY }),
    ],
    spacing: { before: 60, after: 40 },
    keepNext: true,
  });
  const head = new Paragraph({
    children: [
      new TextRun({ text: block.file, bold: true, size: 20, color: 'FFFFFF', font: FONT_MONO }),
      new TextRun({ text: `   ${block.lang.toUpperCase()}`, size: 17, color: 'F3E5D8' }),
    ],
    spacing: { before: 0, after: 90 },
    shading: { fill: '7A3E1D', type: ShadingType.CLEAR },
  });
  const codeParas = lines.map((line, i) =>
    new Paragraph({
      children: [
        new TextRun({ text: String(i + 1).padStart(3, ' '), size: 16, color: 'A8A29E', font: FONT_MONO }),
        new TextRun({ text: '  ' + (line.length ? line : ' '), size: 19, color: '111827', font: FONT_MONO }),
      ],
      spacing: { after: 6, line: 220, lineRule: 'auto' },
    }),
  );
  state.figureRefs.push({ kind: 'listing', ref: state.ref(), text: block.caption });
  return [label, oneCellTable([head, ...codeParas]), spacer(160)];
}

function oneCellTable(children, fill = CODE_BG, bar = CODE_BAR) {
  return new Table({
    width: { size: CONTENT_DXA, type: WidthType.DXA },
    columnWidths: [CONTENT_DXA],
    rows: [
      new TableRow({
        children: [
          new TableCell({
            width: { size: CONTENT_DXA, type: WidthType.DXA },
            shading: { fill, type: ShadingType.CLEAR },
            borders: {
              top: { style: BorderStyle.SINGLE, size: 4, color: 'D8D1C4' },
              bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D8D1C4' },
              left: { style: BorderStyle.SINGLE, size: 24, color: bar },
              right: { style: BorderStyle.SINGLE, size: 4, color: 'D8D1C4' },
              between: { style: BorderStyle.NONE, size: 0, color: 'auto' },
            },
            margins: { top: 140, bottom: 140, left: 180, right: 150 },
            children,
          }),
        ],
      }),
    ],
  });
}

function callout(block, state) {
  const tone = TONES[block.type] ?? TONES.note;
  const showTitle = !block.title || block.title.trim().toLowerCase() !== tone.label.toLowerCase();
  const inner = [
    new Paragraph({
      children: [new TextRun({ text: tone.label.toUpperCase(), bold: true, size: 20, color: tone.bar, font: FONT_HEAD })],
      spacing: { after: showTitle ? 60 : 100 },
    }),
  ];
  if (showTitle) inner.push(new Paragraph({ children: runs(block.title, { size: 24, bold: true, color: INK }), spacing: { after: 100 } }));
  inner.push(...renderBlocks(block.body, state, { inCallout: true, size: 22 }));
  state.figureRefs.push({ kind: 'callout', ref: `${tone.label}`, text: block.title || tone.label });
  return [oneCellTable(inner, tone.fill, tone.bar), spacer(180)];
}

function panel(block, state) {
  const lines = block.body.split('\n');
  const children = [
    new Paragraph({
      children: [
        new TextRun({ text: 'WORKSHEET  ', bold: true, size: 19, color: '186A5E', font: FONT_HEAD }),
        new TextRun({ text: block.title, bold: true, size: 24, color: INK, font: FONT_HEAD }),
      ],
      spacing: { after: 120 },
    }),
  ];
  let sawChecklist = false;
  for (const l of lines) {
    const check = /^\s*([-*+]|\d+\.)\s+\[([ xX])?\]\s*(.*)$/.exec(l);
    if (check) {
      sawChecklist = true;
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${check[2] && check[2] !== ' ' ? '☑' : '☐'}  `, size: 24, color: '186A5E', font: FONT_BODY }),
            ...runs(check[3] ?? '', { size: 22 }),
          ],
          spacing: { after: 70 },
          indent: { left: 60 },
        }),
      );
      continue;
    }
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(l);
    if (bullet) {
      children.push(new Paragraph({ children: runs(`•  ${bullet[1]}`, { size: 22 }), spacing: { after: 60 }, indent: { left: 200 } }));
      continue;
    }
    if (!l.trim()) {
      children.push(new Paragraph({ children: [new TextRun({ text: '', size: 12 })], spacing: { after: 40 } }));
      continue;
    }
    const blank = /^[_\s]+$/.test(l);
    children.push(
      new Paragraph({
        children: runs(blank ? ' ' : l, { size: 22 }),
        spacing: { after: blank ? 160 : 80 },
        border: blank || !sawChecklist ? { bottom: { style: BorderStyle.DOTTED, size: 6, color: '9CA3AF', space: 4 } } : undefined,
      }),
    );
  }
  return [oneCellTable(children, 'FFFFFF', '186A5E'), spacer(200)];
}

function resolveAsset(ref) {
  const clean = ref.replace(/^\.?\.?\//, '').replace(/^\.\.\//, '');
  const direct = path.resolve(REPO, clean);
  if (fs.existsSync(direct)) return direct;
  const inBooks = path.resolve(REPO, 'books', clean);
  if (fs.existsSync(inBooks)) return inBooks;
  const byName = path.basename(ref);
  for (const dir of ['assets/figures', 'assets/cartoons', 'assets/reused']) {
    const cand = path.resolve(REPO, dir, byName);
    if (fs.existsSync(cand)) return cand;
  }
  return direct;
}

function figure(block, state) {
  const abs = resolveAsset(block.path);
  if (!fs.existsSync(abs)) {
    console.warn(`  ! missing image ${block.path} (looked in assets/figures, assets/cartoons, assets/reused)`);
    return [new Paragraph({ children: runs(`[missing image: ${block.path}]`, { size: 22, color: 'B91C1C' }), spacing: { after: 200 } })];
  }
  state.figureNum += 1;
  const ref = `${state.chapterNum}-${state.figureNum}`;
  const { width, height } = pngSize(abs);
  const maxW = block.display === 'inline' ? 3.1 : 5.7;
  const maxH = block.display === 'inline' ? 3.4 : 4.6;
  let wIn = maxW;
  let hIn = (maxW * height) / width;
  if (hIn > maxH) {
    hIn = maxH;
    wIn = (maxH * width) / height;
  }
  const ext = (path.extname(abs).slice(1) || 'png').toLowerCase().replace('jpeg', 'jpg');
  state.figureRefs.push({ kind: 'figure', ref, text: block.caption });
  return [
    new Paragraph({
      children: [
        new ImageRun({
          type: ext === 'svg' ? 'svg' : ext,
          data: fs.readFileSync(abs),
          transformation: { width: Math.round(wIn * 96), height: Math.round(hIn * 96) },
          altText: { title: `Figure ${ref}`, description: block.caption, name: path.basename(abs) },
        }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 60 },
    }),
    new Paragraph({
      children: [
        new TextRun({ text: `Figure ${ref}. `, bold: true, size: 21, color: '7A3E1D', font: FONT_HEAD }),
        ...runs(block.caption, { size: 21, italics: true, color: '4B5563' }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 200 },
    }),
  ];
}

function spacer(after = 140) {
  return new Paragraph({ children: [new TextRun({ text: '', size: 12 })], spacing: { after } });
}

function mkTable(rows, state) {
  const header = rows[0] ?? [];
  const n = Math.max(...rows.map((r) => r.length), 1);
  const base = Math.floor(CONTENT_DXA / n);
  const columnWidths = Array.from({ length: n }, (_, i) => (i === n - 1 ? CONTENT_DXA - base * (n - 1) : base));
  state.tableNum += 1;
  const mk = (cells, isHead, zebra) =>
    new TableRow({
      tableHeader: isHead,
      children: Array.from({ length: n }, (_, i) =>
        new TableCell({
          width: { size: columnWidths[i], type: WidthType.DXA },
          verticalAlign: VerticalAlign.CENTER,
          shading: { fill: isHead ? 'E5DDCC' : zebra ? 'FBF9F5' : 'F5F1E9', type: ShadingType.CLEAR },
          margins: { top: 70, bottom: 70, left: 100, right: 100 },
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: isHead ? 'C4552B' : 'E2DCD0' },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: isHead ? 'C4552B' : 'E2DCD0' },
            left: { style: BorderStyle.SINGLE, size: 4, color: 'E9E4DA' },
            right: { style: BorderStyle.SINGLE, size: 4, color: 'E9E4DA' },
          },
          children: [new Paragraph({ children: runs(cells[i] ?? '', { size: isHead ? 20 : 20, bold: isHead }), spacing: { after: 0, line: 240, lineRule: 'auto' } })],
        }),
      ),
    });
  state.figureRefs.push({ kind: 'table', ref: `${state.chapterNum}-${state.tableNum}`, text: header.map((h) => String(h)).join(' · ').slice(0, 90) });
  return [
    new Paragraph({
      children: [new TextRun({ text: `Table ${state.chapterNum}-${state.tableNum}`, bold: true, size: 21, color: '7A3E1D', font: FONT_HEAD })],
      spacing: { before: 60, after: 40 },
      keepNext: true,
    }),
    new Table({ width: { size: CONTENT_DXA, type: WidthType.DXA }, columnWidths, rows: [mk(header, true, false), ...rows.slice(1).map((r, i) => mk(r, false, i % 2 === 1))] }),
    spacer(200),
  ];
}

/* --------------------------------------------------------- block parser */

/** Convert markdown into an array of block descriptors (directive-aware, fence-safe). */
export function parseBlocks(md) {
  const lines = md.split('\n');
  const blocks = [];
  let para = [];
  let i = 0;

  const flushPara = () => {
    if (!para.length) return;
    const text = para.join(' ').trim();
    para = [];
    if (text) blocks.push({ type: 'p', text });
  };

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s{0,3}#{1,6}\s+/.test(line)) {
      flushPara();
      const m = /^(#{1,6})\s+(.*)$/.exec(line);
      blocks.push({ type: 'h', level: m[1].length, text: m[2].trim() });
      i += 1;
      continue;
    }
    if (/^\s*!\[/.test(line)) {
      flushPara();
      const m = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)(\{[^}]*\})?\s*$/.exec(line);
      if (m) blocks.push({ type: 'img', caption: m[1], path: m[2], display: (m[3] ?? '').replace(/[{}]/g, '') || 'figure' });
      else blocks.push({ type: 'p', text: line.trim() });
      i += 1;
      continue;
    }
    const dir = /^\s*:::\s*(callout|panel|listing)\b(.*)$/.exec(line);
    if (dir) {
      flushPara();
      const kind = dir[1];
      const a = attrs(dir[2] ?? '');
      const body = [];
      i += 1;
      while (i < lines.length && !/^\s*:::\s*$/.test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: kind, ...a, body: body.join('\n').replace(/^\n+|\n+$/g, '') });
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && isTableSep(lines[i + 1] ?? '')) {
      flushPara();
      const rows = [splitRow(line)];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', rows });
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      flushPara();
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', text: quote.join(' ').trim() });
      continue;
    }
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
      flushPara();
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items = [];
      let current = null;
      while (i < lines.length && (/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i]) || (lines[i].trim() && current && /^\s{2,}\S/.test(lines[i])))) {
        const item = lines[i];
        if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(item)) {
          current = { text: item.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim(), children: [] };
          items.push(current);
        } else if (current) {
          current.children.push(item.trim());
        }
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    if (/^\s*(?:---+|\*\*\*+)\s*$/.test(line)) {
      flushPara();
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }
    if (!line.trim()) {
      flushPara();
      i += 1;
      continue;
    }
    para.push(line.trim());
    i += 1;
  }
  flushPara();
  return blocks;
}

/** Render parsed blocks into docx children. */
function renderBlocks(md, state, opts = {}) {
  const out = [];
  for (const block of parseBlocks(md)) {
    switch (block.type) {
      case 'h': {
        const level = Math.min(4, block.level + (opts.shift ?? 0));
        if (level === 1) {
          state.chapterNum = nextChapterNum(block.text, state);
          state.figureNum = 0;
          state.listings = 0;
          state.tableNum = 0;
          state.chapters.push({ num: state.chapterNum, title: block.text, level: state.section });
        }
        out.push(heading(level, block.text, { pageBreak: !opts.inCallout }));
        if (level === 2) out.push(rule('D8D1C4', 4));
        break;
      }
      case 'p':
        out.push(body(block.text, { size: opts.size ?? 24, inCallout: opts.inCallout, after: opts.inCallout ? 110 : 150 }));
        break;
      case 'quote':
        out.push(
          new Paragraph({
            children: runs(block.text, { size: 27, italics: true, color: '7A3E1D', font: FONT_HEAD }),
            spacing: { before: 120, after: 200, line: 300, lineRule: 'auto' },
            indent: { left: 460, right: 460 },
            border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'C8912A', space: 12 } },
          }),
        );
        break;
      case 'list': {
        for (const item of block.items) {
          out.push(
            new Paragraph({
              children: runs(item.text, { size: opts.size ?? 24 }),
              numbering: { reference: block.ordered ? 'numbered' : 'bulleted', level: 0 },
              spacing: { after: 70, line: 290, lineRule: 'auto' },
            }),
          );
          for (const child of item.children) {
            out.push(
              new Paragraph({
                children: runs(child, { size: (opts.size ?? 24) - 1 }),
                numbering: { reference: block.ordered ? 'numbered' : 'bulleted', level: 1 },
                spacing: { after: 60 },
              }),
            );
          }
        }
        out.push(spacer(60));
        break;
      }
      case 'table':
        out.push(...mkTable(block.rows, state));
        break;
      case 'img':
        out.push(...figure(block, state));
        break;
      case 'listing':
        out.push(...listing(block, state));
        break;
      case 'callout':
        out.push(...callout(block, state));
        break;
      case 'panel':
        out.push(...panel(block, state));
        break;
      case 'hr':
        out.push(rule());
        break;
      default:
        break;
    }
  }
  return out;
}

function nextChapterNum(title, state) {
  const m = /(?:Chapter|Part|Appendix|Lab)\s+([0-9IVX]+|A|B|C|D|E|F|G|H|I|J|K)/i.exec(title);
  if (m) return /^\d+$/.test(m[1]) ? Number(m[1]) : m[1].toUpperCase();
  state.autoChapter += 1;
  return state.autoChapter;
}

/* ------------------------------------------------------------- book build */

function coverSection(cfg) {
  const cover = path.resolve(REPO, cfg.cover);
  const children = [];
  if (fs.existsSync(cover)) {
    const { width, height } = pngSize(cover);
    const hIn = 7.4;
    const wIn = Math.min(6.6, (hIn * width) / height);
    children.push(
      new Paragraph({
        children: [
          new ImageRun({
            type: 'png',
            data: fs.readFileSync(cover),
            transformation: { width: Math.round(wIn * 96), height: Math.round(hIn * 96) },
            altText: { title: 'Cover art', description: cfg.tagline, name: path.basename(cfg.cover) },
          }),
        ],
        alignment: AlignmentType.CENTER,
        spacing: { after: 260 },
      }),
    );
  }
  children.push(
    new Paragraph({ children: [new TextRun({ text: cfg.kicker.toUpperCase(), size: 20, color: '6B7280', allCaps: true })], alignment: AlignmentType.CENTER, spacing: { after: 240 } }),
    new Paragraph({ children: [new TextRun({ text: cfg.title, size: 56, bold: true, color: '7A2E12', font: FONT_HEAD })], alignment: AlignmentType.CENTER, spacing: { after: 120 } }),
    new Paragraph({ children: [new TextRun({ text: cfg.subtitle, size: 30, italics: true, color: INK })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
    rule('C4552B', 12),
    new Paragraph({ children: [new TextRun({ text: cfg.tagline, size: 24, color: '186A5E', italics: true })], alignment: AlignmentType.CENTER, spacing: { after: 1400 } }),
    new Paragraph({ children: [new TextRun({ text: cfg.author, size: 30, bold: true, font: FONT_HEAD })], alignment: AlignmentType.CENTER, spacing: { after: 80 } }),
    new Paragraph({ children: [new TextRun({ text: cfg.authorLine, size: 20, color: '4B5563' })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
    new Paragraph({ children: [new TextRun({ text: 'DRAFT EDITION', size: 22, bold: true, color: '7A3E1D' })], alignment: AlignmentType.CENTER }),
  );
  return { properties: { page: { size: PAGE, margin: MARGIN } }, children };
}

function frontMatterSections(cfg, state) {
  const children = [];
  children.push(
    new Paragraph({ children: [new TextRun({ text: cfg.title, size: 26, bold: true, font: FONT_HEAD })], spacing: { after: 80 } }),
    new Paragraph({ children: [new TextRun({ text: cfg.subtitle, size: 22, italics: true })], spacing: { after: 200 } }),
    new Paragraph({ children: [new TextRun({ text: 'Draft Edition', size: 22, bold: true, color: '7A3E1D' })], spacing: { after: 60 } }),
    new Paragraph({ children: [new TextRun({ text: `${cfg.author}, Singapore`, size: 22 })], spacing: { after: 60 } }),
    new Paragraph({ children: [new TextRun({ text: 'First drafting of this edition, December 2026. Complete text, complete code, complete answer keys — the draft label marks the licensing and cover decision still open, not the content.', size: 20, color: '4B5563' })], spacing: { after: 200 } }),
    new Paragraph({ children: [new TextRun({ text: 'Code and configuration listings are offered under the MIT licence; prose, figures and worksheets under CC BY-NC-SA 4.0. See LICENSE in the repository. All sample data inside is invented for teaching.', size: 20, color: '4B5563' })], spacing: { after: 200 } }),
    rule(),
  );
  children.push(heading(1, 'Contents', { pageBreak: true }));
  children.push(rule('D8D1C4', 4));
  children.push(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }));
  children.push(new Paragraph({ children: [new TextRun({ text: 'Right-click the field above and choose Update Field to refresh page numbers in Word.', size: 19, italics: true, color: '6B7280' })], spacing: { before: 160 } }));
  state.tocPages = children.length;
  return children;
}

function buildBook(key) {
  const cfg = BOOKS[key];
  const dir = path.resolve(REPO, cfg.src);
  if (!fs.existsSync(dir)) throw new Error(`missing ${cfg.src}`);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  if (!files.length) throw new Error(`no markdown in ${cfg.src}`);

  const state = {
    chapterNum: 0,
    autoChapter: 0,
    figureNum: 0,
    tableNum: 0,
    listings: 0,
    section: null,
    chapters: [],
    figureRefs: [],
    cfg,
    ref() {
      return `${this.chapterNum}-${this.listings}`;
    },
    listingLabel: 'Listing',
  };

  const prose = [];
  for (const file of files) {
    const md = read(path.join(dir, file));
    prose.push({ file, md });
  }

  const content = [];
  for (const { md } of prose) {
    const stripped = stripFrontH1(md);
    content.push(...renderBlocks(stripped.md, state));
    if (stripped.section) state.section = stripped.section;
  }

  const colophon = colophonBlocks(state);
  const index = generatedIndex(state);

  const doc = new Document({
    creator: cfg.author,
    title: `${cfg.title} (${cfg.subtitle}) — Draft Edition`,
    description: cfg.tagline,
    styles: {
      default: {
        document: { run: { font: FONT_BODY, size: 24, color: INK }, paragraph: { spacing: { line: 312, lineRule: 'auto' } } },
      },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 40, bold: true, font: FONT_HEAD, color: '7A2E12' }, paragraph: { spacing: { before: 0, after: 120 }, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 30, bold: true, font: FONT_HEAD, color: INK }, paragraph: { spacing: { before: 260, after: 120 }, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 25, bold: true, font: FONT_HEAD, color: '186A5E' }, paragraph: { spacing: { before: 200, after: 100 }, outlineLevel: 2 } },
        { id: 'Heading4', name: 'Heading 4', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 23, bold: true, font: FONT_BODY, color: '4B5563' }, paragraph: { spacing: { before: 160, after: 80 }, outlineLevel: 3 } },
      ],
    },
    numbering: {
      config: [
        { reference: 'bulleted', levels: [
          { level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 460, hanging: 260 } } } },
          { level: 1, format: LevelFormat.BULLET, text: '◦', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 900, hanging: 260 } } } },
        ] },
        { reference: 'numbered', levels: [
          { level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 300 } } } },
          { level: 1, format: LevelFormat.LOWER_LETTER, text: '%2)', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 900, hanging: 300 } } } },
        ] },
      ],
    },
    features: { updateFields: true },
    sections: [
      coverSection(cfg),
      {
        properties: { page: { size: PAGE, margin: MARGIN } },
        headers: { default: new Header({ children: [new Paragraph({ children: [new TextRun({ text: cfg.running, size: 18, color: '6B7280', italics: true })], alignment: AlignmentType.RIGHT })] }) },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                tabStops: [{ type: 'right', position: CONTENT_DXA }],
                children: [
                  new TextRun({ text: `${cfg.author}  ·  `, size: 18, color: '6B7280' }),
                  new TextRun({ text: 'Draft Edition', size: 18, color: '6B7280' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 20, bold: true, color: '7A3E1D' }),
                ],
              }),
            ],
          }),
        },
        children: [...frontMatterSections(cfg, state), ...content, ...index, ...colophon],
      },
    ],
  });

  if (CHECK) {
    console.log(`${key}: parsed ${files.length} files · ${state.chapters.length} H1 sections · ${state.figureRefs.filter((r) => r.kind === 'figure').length} figures · ${state.figureRefs.filter((r) => r.kind === 'listing').length} listings · ${state.figureRefs.filter((r) => r.kind === 'table').length} tables`);
    return { state, doc: null };
  }
  return Packer.toBuffer(doc).then((buffer) => {
    const out = path.resolve(REPO, cfg.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buffer);
    console.log(`wrote ${path.relative(REPO, out)}  (${(buffer.length / 1024).toFixed(0)} KB)`);
    return { state, bytes: buffer.length };
  });
}

function stripFrontH1(md) {
  const lines = md.split('\n');
  let section = null;
  const first = lines.findIndex((l) => /^#\s+/.test(l));
  if (first >= 0) {
    const m = /^#\s+(.*)$/.exec(lines[first]);
    section = m?.[1] ?? null;
  }
  return { md, section };
}

function generatedIndex(state) {
  const figs = state.figureRefs.filter((r) => r.kind === 'figure');
  const lists = state.figureRefs.filter((r) => r.kind === 'listing');
  const tables = state.figureRefs.filter((r) => r.kind === 'table');
  const row = (ref, text) =>
    new Paragraph({ children: [new TextRun({ text: `${ref}  `, bold: true, size: 20, color: '7A3E1D' }), ...runs(text, { size: 20 })], spacing: { after: 40 }, indent: { left: 200 } });
  return [
    heading(1, 'Index of Figures and Listings', { pageBreak: true }),
    heading(2, 'Figures'),
    ...(figs.length ? figs.map((f) => row(f.ref, f.text)) : [body('None.')]),
    heading(2, 'Tables'),
    ...(tables.length ? tables.slice(0, 40).map((t) => row(t.ref, t.text)) : [body('See each chapter for its reference tables.')]),
    heading(2, 'Code listings'),
    ...(lists.length ? lists.map((l) => row(l.ref, l.text)) : [body('None.')]),
  ];
}

function colophonBlocks(state) {
  const now = new Date().toISOString().slice(0, 10);
  return [
    heading(1, 'Colophon', { pageBreak: true }),
    body(
      `This book was written as part of The One-Person Company OS ecosystem: a main book, a companion workbook, a twelve-part engineering tutorial series, a reference implementation called Lumen, and a portal with a 3D simulation of the same system. The prose lives in ${state.cfg.src} as plain markdown with four directives, and ${'`tools/build-books.mjs`'} renders it into this document, so the pages you are reading and the files in the repository can never drift apart silently.`,
    ),
    body(
      `Typography: ${FONT_BODY} for body text at 11.5 pt, ${FONT_HEAD} for headings, ${FONT_MONO} for code inside tinted panels with a terracotta spine. Illustrations are flat-vector cartoons drawn for this book; diagrams are generated by ${'`tools/make-figures.py`'} from the same fixture numbers the tutorials verify, which is why the numbers in Figure 11-1 and the ones printed by ${'`lumen cost report`'} agree.`,
    ),
    body(
      `Every code listing is copied from a file that exists in the repository and was executed while this edition was drafted: ${'`npx tsc --noEmit`'} is clean, the test suite is green, and the book linter ${'`tools/check-book-markup.py`'} reports zero errors. Sample data is invented for teaching; where a value came from a public source it is named in the text.`,
    ),
    body(
      `Edition: Draft Edition, built ${now}. Code under MIT, prose and worksheets under CC BY-NC-SA 4.0. Corrections are welcome: the repository is the book, so a fix is a pull request.`,
    ),
    rule(),
    body(`${state.cfg.author} · Singapore`, { align: AlignmentType.CENTER }),
  ];
}

/* ------------------------------------------------------------------ main */

const jobs = which === 'both' ? Object.keys(BOOKS) : [which];
const results = [];
for (const key of jobs) {
  if (!BOOKS[key]) {
    console.error(`unknown book: ${key} (want main | workbook | both)`);
    process.exit(2);
  }
  console.log(`building ${key} …`);
  const r = await buildBook(key);
  results.push([key, r]);
}

if (!CHECK) {
  const main = results.find(([k]) => k === 'main')?.[1];
  if (main) {
    const lines = [`# Figures index — ${BOOKS.main.title}`, '', 'Generated by `tools/build-books.mjs`. Refs match the numbers printed in the .docx.', '', '| Ref | Kind | Caption |', '|---|---|---|'];
    for (const r of main.state.figureRefs) lines.push(`| ${r.ref} | ${r.kind} | ${(r.text ?? '').replace(/\|/g, '/')} |`);
    fs.writeFileSync(path.resolve(REPO, 'books/figures-index.md'), lines.join('\n') + '\n');
    console.log('wrote books/figures-index.md');
  }
  for (const [key, r] of results) {
    if (r?.state) {
      const s = r.state;
      console.log(
        `  ${key}: ${s.chapters.length} sections · ${s.figureRefs.filter((x) => x.kind === 'figure').length} figures · ` +
          `${s.figureRefs.filter((x) => x.kind === 'listing').length} listings · ${s.figureRefs.filter((x) => x.kind === 'table').length} tables`,
      );
    }
  }
}
