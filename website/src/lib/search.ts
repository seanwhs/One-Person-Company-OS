import { BOOKS } from '@/lib/books';
import { DOCS_INDEX, TUTORIALS } from '@/lib/tutorials';
import { CONTENT_BASE, fetchText } from '@/lib/content';

export type HitKind = 'book' | 'tutorial' | 'doc' | 'lab' | 'page';

export interface SearchDocument {
  kind: HitKind;
  id: string;
  title: string;
  url: string;
  body: string;
}

/**
 * Client-side search over the actual shipped text. GitHub Pages cannot run an index server,
 * and the corpus is small (two books, twelve tutorials, a handful of docs), so the browser
 * fetches each markdown file once, caches it in `lib/content.ts`, and scores it in memory.
 * Uploaded library items are appended by the caller so user content is searchable too.
 */

export interface IndexablePage {
  id: string;
  kind: HitKind;
  title: string;
  url: string;
  fetch: () => Promise<string | null>;
}

export function portalIndexablePages(): IndexablePage[] {
  const pages: IndexablePage[] = [];
  for (const book of BOOKS) {
    for (const ch of book.chapters) {
      pages.push({
        id: `book-${book.id}-${ch.file}`,
        kind: 'book',
        title: `${book.id === 'main' ? 'Book 1' : 'Workbook'} · ${ch.title}`,
        url: `#/books/${book.id}?c=${encodeURIComponent(ch.file)}`,
        fetch: () => fetchText(`${CONTENT_BASE}/books/${book.id}/${ch.file}`),
      });
    }
  }
  for (const t of TUTORIALS) {
    pages.push({
      id: `tutorial-${t.id}`,
      kind: 'tutorial',
      title: `${t.id.replace('part-', 'Part ')} · ${t.title}`,
      url: `#/tutorials/${t.id}`,
      fetch: () => fetchText(`${CONTENT_BASE}/tutorials/${t.file}`),
    });
  }
  for (const d of DOCS_INDEX) {
    pages.push({
      id: `doc-${d.id}`,
      kind: 'doc',
      title: `Reference · ${d.title}`,
      url: `#/library?doc=${encodeURIComponent(d.id)}`,
      fetch: () => fetchText(`${CONTENT_BASE}/docs/${d.file}`),
    });
  }
  return pages;
}

export async function buildSearchDocuments(pages: IndexablePage[], concurrency = 6): Promise<SearchDocument[]> {
  const docs: SearchDocument[] = [];
  const queue = [...pages];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (;;) {
      const page = queue.shift();
      if (!page) return;
      const text = await page.fetch();
      if (text) docs.push({ kind: page.kind, id: page.id, title: page.title, url: page.url, body: text });
    }
  });
  await Promise.all(workers);
  return docs;
}

export interface Hit {
  title: string;
  url: string;
  snippet: string;
  kind: HitKind;
  score: number;
}

/** Tiny scoring: title hit ×8, phrase hit ×5, word hit ×2, proximity bonus. */
export function searchDocs(docs: SearchDocument[], query: string, limit = 30): Hit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const hits: Hit[] = [];
  for (const doc of docs) {
    const hay = doc.body;
    const lower = hay.toLowerCase();
    const titleLower = doc.title.toLowerCase();
    let score = 0;
    let first = Number.POSITIVE_INFINITY;
    let allWords = true;
    for (const w of words) {
      const inTitle = titleLower.includes(w);
      const idx = lower.indexOf(w);
      if (idx < 0) {
        allWords = false;
        continue;
      }
      first = Math.min(first, idx);
      score += inTitle ? 8 : 0;
      score += lower.includes(q) ? 5 : 2;
      const boundary = new RegExp(`\\b${escapeRe(w)}`, 'i').test(hay);
      if (boundary) score += 1;
    }
    if (!allWords || score === 0) continue;
    const start = Math.max(0, first - 70);
    const snippet = `${start ? '…' : ''}${hay.slice(start, first + 150).replace(/[#>*`|]/g, '').replace(/\s+/g, ' ').trim()}…`;
    hits.push({ title: doc.title, url: doc.url, snippet, kind: doc.kind, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
