import type { ChapterMeta } from '@/types/contracts';
import { BOOKS } from '@/lib/books';
import { TUTORIALS } from '@/lib/tutorials';

/**
 * Loading and light parsing of the ecosystem's own text.
 *
 * The markdown is NOT bundled into the JS: `scripts/sync-content.mjs` copies `books/src/**`,
 * `tutorials/*.md` and `docs/*.md` into `public/content/` before dev/build, and this module
 * fetches it at runtime. That is what keeps a GitHub Pages deployment honest — the portal reads
 * exactly the files the repository publishes, and the .docx is built from the same sources.
 */

export const CONTENT_BASE = withBase('content');
export const LIBRARY_BASE = withBase('library');
export const ASSET_BASE = withBase('assets');

function withBase(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}

const cache = new Map<string, string>();

export async function fetchText(url: string): Promise<string | null> {
  const hit = cache.get(url);
  if (hit !== undefined) return hit;
  try {
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) return null;
    const text = await res.text();
    cache.set(url, text);
    return text;
  } catch {
    return null;
  }
}

export function chapterUrl(bookId: string, file: string): string {
  return `${CONTENT_BASE}/books/${bookId}/${file}`;
}

export function tutorialUrl(file: string): string {
  return `${CONTENT_BASE}/tutorials/${file}`;
}

export function docUrl(file: string): string {
  return `${CONTENT_BASE}/docs/${file}`;
}

/** Rewrites the book sources' `../assets/…` figure paths to portal-served paths. */
export function rewriteAssetPaths(md: string): string {
  return md.replace(/\]\((?:\.\.\/)+assets\//g, `](${ASSET_BASE}/`);
}

export function firstParagraph(md: string): string {
  const body = md
    .split('\n')
    .filter((l) => !/^#|^:::|^```|^\s*$/.test(l))
    .join(' ')
    .replace(/\s+/g, ' ');
  const cut = body.slice(0, 220);
  return cut.length === body.length ? cut : `${cut.trimEnd()}…`;
}

/** `# Part 5 — Title` / `# Chapter 5 — Title`, used for index labels even if sync is stale. */
export function titleFromMarkdown(md: string, fallback: string): string {
  const m = /^#\s+(.+)$/m.exec(md);
  return m?.[1]?.trim() ?? fallback;
}

export interface OutlineRow {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Headings, ignoring anything inside a fenced code block or a `:::` directive body.
 * Used for the reading rail, the search index and the "jump to step" control.
 */
export function extractOutline(md: string): OutlineRow[] {
  const rows: OutlineRow[] = [];
  let fence: string | null = null;
  let directive: string | null = null;
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    if (fence) {
      if (line.trim().startsWith(fence)) fence = null;
      continue;
    }
    const openFence = /^\s*(```|~~~)/.exec(line);
    if (openFence) {
      fence = openFence[1] ?? '```';
      continue;
    }
    if (!directive && /^\s*:::\s*(listing|callout|panel)\b/.test(line)) {
      directive = ':::';
      continue;
    }
    if (directive && /^\s*:::\s*$/.test(line)) {
      directive = null;
      continue;
    }
    if (directive) continue;
    const h = /^(#{1,3})\s+(.+)$/.exec(line);
    if (!h?.[1] || !h[2]) continue;
    const level = h[1].length as 1 | 2 | 3;
    const text = h[2].replace(/[*_`]/g, '').trim();
    rows.push({ level, text, id: slugify(text) });
  }
  return rows;
}

export function countWords(md: string): number {
  const stripped = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/:::[\s\S]*?:::/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ');
  return stripped.split(/\s+/).filter(Boolean).length;
}

export function readingMinutes(words: number, wpm = 220): number {
  return Math.max(1, Math.round(words / wpm));
}

export function allChapters(): { bookId: string; bookTitle: string; chapter: ChapterMeta }[] {
  return BOOKS.flatMap((b) => b.chapters.map((c) => ({ bookId: b.id, bookTitle: b.title, chapter: c })));
}

export function tutorialFiles(): string[] {
  return TUTORIALS.map((t) => t.file);
}
