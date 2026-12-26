import * as React from 'react';
import { ASSET_BASE, CONTENT_BASE, fetchText } from '@/lib/content';
import { BOOKS } from '@/lib/books';
import { DOCS_INDEX } from '@/lib/tutorials';
import { listItems, seedBundledCatalog, libraryStats, type LibraryItem } from '@/lib/library';

/**
 * The catalogue the Library and Uploader pages share.
 *
 * A first visit gets a seeded shelf built from what the repository actually ships — both .docx
 * manuscripts, the reference docs, the tutorial parts as reading material, and the artwork grouped
 * into flip-through sets — and, when `docs/CONTENT-CATALOG.json` exists, whatever the catalog tool
 * exported. Uploaded items are added on top of those references, never instead of them.
 */

export type SeedEntry = Omit<LibraryItem, 'createdAt' | 'updatedAt' | 'source' | 'storage'>;

const FIGURES = [
  'fig-01-four-questions.png',
  'fig-02-lumen-pyramid.png',
  'fig-03-role-permission-matrix.png',
  'fig-04-system-architecture.png',
  'fig-05-sentence-lifecycle.png',
  'fig-06-gate-pipeline.png',
  'fig-07-queue-lifecycle.png',
  'fig-08-memory-cage-flow.png',
  'fig-09-ledger-hash-chain.png',
  'fig-10-eval-loop.png',
  'fig-11-cost-per-outcome.png',
  'fig-12-defence-layers.png',
  'fig-13-capacity-plan.png',
  'fig-14-gate-boundaries.png',
  'fig-15-micro-team.png',
  'fig-16-90-day-roadmap.png',
  'fig-17-evidence-trail.png',
];

export const BUNDLED_COVERS: Record<string, string> = {
  'seed-book-main': `${ASSET_BASE}/cartoons/book-cover.png`,
  'seed-book-workbook': `${ASSET_BASE}/cartoons/workbench-day.png`,
  'seed-doc-ecosystem-spec': `${ASSET_BASE}/figures/fig-04-system-architecture.png`,
  'seed-doc-security': `${ASSET_BASE}/cartoons/prompt-injection-wolf.png`,
  'seed-doc-runbook': `${ASSET_BASE}/cartoons/conductor.png`,
};

const CARTOONS = [
  'book-cover.png',
  'book-cover-workbook.png',
  'conductor.png',
  'gate-dino.png',
  'lumen-receipt.png',
  'review-overload.png',
  'sentence-door-key.png',
  'gate-checkpoint.png',
  'hawker-queue.png',
  'idempotency-stamp.png',
  'memory-cage.png',
  'hash-ledger.png',
  'golden-evals.png',
  'prompt-injection-wolf.png',
  'cost-meter.png',
  'micro-team.png',
  'release-the-boy.png',
  'teach-one-person.png',
  'incident-drill.png',
  'workbench-day.png',
];

const figureUrl = (f: string): string => `${ASSET_BASE}/figures/${f}`;
const cartoonUrl = (f: string): string => `${ASSET_BASE}/cartoons/${f}`;

export function bundledSeed(): SeedEntry[] {
  const entries: SeedEntry[] = [];

  for (const book of BOOKS) {
    entries.push({
      id: `seed-book-${book.id}`,
      title: book.title,
      category: 'book',
      tags: ['book', book.id === 'main' ? 'book-1' : 'book-2', 'draft-edition'],
      summary: book.blurb,
      url: book.docx,
      fileName: book.docx.split('/').pop(),
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      links: [{ label: 'Read online', to: `/books/${book.id}` }],
    });
  }

  for (const doc of DOCS_INDEX) {
    entries.push({
      id: `seed-doc-${doc.id}`,
      title: doc.title,
      category: 'doc',
      tags: ['reference', doc.kind],
      summary: doc.summary,
      url: `${CONTENT_BASE}/docs/${doc.file}`,
      fileName: doc.file,
      mime: 'text/markdown',
    });
  }

  entries.push(
    {
      id: 'seed-comic-roles',
      title: 'The six roles — a flip-through',
      category: 'comic',
      tags: ['artwork', 'cartoons', 'roles'],
      summary: 'Conductor, roster and the gate dinosaur: the cartoons that stand beside chapters 3, 5 and 6.',
      pages: ['conductor.png', 'micro-team.png', 'gate-dino.png', 'release-the-boy.png'].map(cartoonUrl),
      url: cartoonUrl("conductor.png"),
      mime: 'image/png',
      links: [{ label: 'Chapter 3 — the six roles', to: '/books/main?c=03-the-ai-native-org-chart-six-roles.md' }],
    },
    {
      id: 'seed-comic-machine',
      title: 'Queue, memory, ledger — the machine in pictures',
      category: 'comic',
      tags: ['artwork', 'cartoons'],
      summary: 'Paper tickets at the hawker stall, the memory in its brass cage, the ledger chained with jade links.',
      pages: ['hawker-queue.png', 'idempotency-stamp.png', 'memory-cage.png', 'hash-ledger.png', 'gate-checkpoint.png', 'prompt-injection-wolf.png'].map(cartoonUrl),
      url: cartoonUrl('hawker-queue.png'),
      mime: 'image/png',
    },
    {
      id: 'seed-figures-core',
      title: 'Figures 1–9 — the frame',
      category: 'comic',
      tags: ['figures', 'diagrams', 'architecture'],
      summary: 'The deterministic diagrams made by tools/make-figures.py: four questions, the lumen pyramid, the architecture, the gate pipeline.',
      pages: FIGURES.slice(0, 9).map(figureUrl),
      url: figureUrl(FIGURES[0] ?? ''),
      mime: 'image/png',
    },
    {
      id: 'seed-figures-evidence',
      title: 'Figures 10–17 — evidence and economics',
      category: 'comic',
      tags: ['figures', 'diagrams', 'audit'],
      summary: 'Eval loop, cost per outcome, defence layers, capacity plan, the ninety-day roadmap and the evidence trail.',
      pages: FIGURES.slice(9).map(figureUrl),
      url: figureUrl(FIGURES[9] ?? ''),
      mime: 'image/png',
    },
  );

  entries.push({
    id: 'seed-comic-covers',
    title: 'Covers and the workbench',
    category: 'comic',
    tags: ['artwork', 'covers'],
    summary: 'The night shophouse with six lit windows, the same street by daylight with a workbench, and the cast that lives in them.',
    pages: ['book-cover.png', 'book-cover-workbook.png', 'workbench-day.png', 'teach-one-person.png', 'incident-drill.png'].map(cartoonUrl),
    url: cartoonUrl('book-cover.png'),
    mime: 'image/png',
  });

  return entries;
}

/** The image a catalogue card should show, if there is one worth loading. */
export function coverFor(item: LibraryItem): string | null {
  const mapped = BUNDLED_COVERS[item.id];
  if (mapped) return mapped;
  const first = item.pages?.[0];
  if (first && (item.category === 'comic' || /\.(png|jpe?g|webp|gif|svg)$/i.test(first))) return first;
  if (item.category === 'comic' && item.storage === 'idb') return item.id;
  return null;
}

export const ARTWORK_INDEX = { figures: FIGURES, cartoons: CARTOONS };

interface CatalogJson {
  items?: { id?: string; title?: string; category?: string; tags?: string[]; summary?: string; url?: string; cover?: string }[];
}

function catalogSeed(raw: string): SeedEntry[] {
  let parsed: CatalogJson;
  try {
    parsed = JSON.parse(raw) as CatalogJson;
  } catch {
    return [];
  }
  const categories = ['book', 'doc', 'comic', 'video', 'story'] as const;
  return (parsed.items ?? []).flatMap((item) => {
    if (!item.id || !item.title) return [];
    const category = categories.find((c) => c === item.category) ?? 'doc';
    return [
      {
        id: `catalog-${item.id}`,
        title: item.title,
        category,
        tags: (item.tags ?? []).filter((t): t is string => typeof t === 'string' && t.length > 0).slice(0, 12),
        summary: item.summary ?? 'Listed in docs/CONTENT-CATALOG.json.',
        url: item.url ?? '',
        mime: 'text/markdown',
      } as SeedEntry,
    ];
  });
}

export type CatalogueState = 'loading' | 'ready' | 'empty';

let seededOnce = false;

export function useCatalogue(): {
  items: LibraryItem[];
  state: CatalogueState;
  stats: { items: number; bytes: number; byCategory: Record<LibraryItem['category'], number> } | null;
  error: string | null;
  refresh: () => void;
} {
  const [items, setItems] = React.useState<LibraryItem[]>([]);
  const [stats, setStats] = React.useState<{ items: number; bytes: number; byCategory: Record<LibraryItem['category'], number> } | null>(null);
  const [state, setState] = React.useState<CatalogueState>('loading');
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    let alive = true;
    setState('loading');
    void (async () => {
      try {
        if (!seededOnce) {
          await seedBundledCatalog(bundledSeed());
          const catalog = await fetchText(`${CONTENT_BASE}/CONTENT-CATALOG.json`);
          if (catalog) await seedBundledCatalog(catalogSeed(catalog));
          seededOnce = true;
        }
        const [list, s] = await Promise.all([listItems(), libraryStats()]);
        if (!alive) return;
        setItems(list);
        setStats(s);
        setState(list.length ? 'ready' : 'empty');
        setError(null);
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : 'IndexedDB is not available in this browser.');
        setState('empty');
      }
    })();
    return () => {
      alive = false;
    };
  }, [nonce]);

  return { items, state, stats, error, refresh: () => setNonce((n) => n + 1) };
}

export type SortKey = 'recent' | 'title' | 'size' | 'category';

export const SORT_LABEL: Record<SortKey, string> = {
  recent: 'Recently updated',
  title: 'Title A–Z',
  size: 'Largest first',
  category: 'Grouped by kind',
};

export const SORT_FIELD: Record<SortKey, (a: LibraryItem, b: LibraryItem) => number> = {
  recent: (a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0),
  title: (a, b) => a.title.localeCompare(b.title),
  size: (a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0),
  category: (a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
};

export function allTags(items: LibraryItem[]): string[] {
  const set = new Set<string>();
  for (const i of items) for (const t of i.tags) set.add(t);
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function filterItems(
  items: LibraryItem[],
  opts: { category: LibraryItem['category'] | 'all'; query: string; tag: string | null; sort: SortKey },
): LibraryItem[] {
  const q = opts.query.trim().toLowerCase();
  const out = items.filter((i) => {
    if (opts.category !== 'all' && i.category !== opts.category) return false;
    if (opts.tag && !i.tags.includes(opts.tag)) return false;
    if (q && !`${i.title} ${i.summary} ${i.tags.join(' ')} ${i.fileName ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
  return out.sort(SORT_FIELD[opts.sort]);
}
