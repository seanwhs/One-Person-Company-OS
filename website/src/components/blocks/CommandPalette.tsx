import * as React from 'react';
import { useLocation } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { buildSearchDocuments, portalIndexablePages, searchDocs } from '@/lib/search';
import type { Hit } from '@/lib/search';
import { cn } from '@/lib/cn';

const KIND_LABEL: Record<Hit['kind'], string> = {
  book: 'Book',
  tutorial: 'Tutorial',
  doc: 'Reference',
  lab: 'Lab',
  page: 'Page',
};

/**
 * ⌘K / Ctrl-K palette. The index is built lazily on first open (fetching every markdown file
 * once through `lib/content.ts`'s cache) and reused after that, so searching stays instant and
 * works offline on GitHub Pages without any search service.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [query, setQuery] = React.useState('');
  const [hits, setHits] = React.useState<Hit[]>([]);
  const [indexing, setIndexing] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const docsRef = React.useRef<Awaited<ReturnType<typeof buildSearchDocuments>> | null>(null);
  const location = useLocation();

  React.useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    let cancelled = false;
    if (!docsRef.current) {
      setIndexing(true);
      void buildSearchDocuments(portalIndexablePages()).then((docs) => {
        if (cancelled) return;
        docsRef.current = docs;
        setIndexing(false);
        setHits(searchDocs(docs, query));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [open, query]);

  React.useEffect(() => {
    if (docsRef.current) setHits(searchDocs(docsRef.current, query));
    setActive(0);
  }, [query]);

  React.useEffect(() => {
    if (!open) {
      setQuery('');
      setHits([]);
    }
  }, [open, location.pathname]);

  if (!open) return null;

  const go = (url: string): void => {
    onOpenChange(false);
    if (url.startsWith('#')) {
      window.location.hash = url.slice(1);
    } else {
      window.open(url, '_blank', 'noreferrer');
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[10vh]" role="dialog" aria-modal="true" aria-label="Search the ecosystem">
      <button type="button" className="absolute inset-0 cursor-default bg-midnight/55 backdrop-blur-[2px]" onClick={() => onOpenChange(false)} aria-label="Close search" />
      <div className="relative w-full max-w-2xl overflow-hidden rounded-lg border bg-background shadow-lift">
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <Search className="size-4 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((i) => Math.min(hits.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                const hit = hits[active];
                if (hit) go(hit.url);
              } else if (e.key === 'Escape') {
                onOpenChange(false);
              }
            }}
            placeholder="Search chapters, tutorials, labs, reference docs…"
            aria-label="Search query"
            className="border-0 px-0 shadow-none focus-visible:ring-0"
          />
          <Button variant="ghost" size="icon" onClick={() => onOpenChange(false)} aria-label="Close search">
            <X />
          </Button>
        </div>
        <div className="max-h-[54vh] overflow-y-auto">
          {indexing ? <p className="px-4 py-6 text-sm text-muted-foreground">Indexing the four artefacts…</p> : null}
          {!indexing && query.length < 2 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              Type at least two characters. Everything here is local: the two books, twelve tutorials, the reference docs and your uploads.
            </p>
          ) : null}
          {!indexing && query.length >= 2 && hits.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">No match for “{query}”. Try “idempotency”, “rope”, “gate”, “quarantine”, “ledger”, “lumen”.</p>
          ) : null}
          <ul>
            {hits.map((hit, i) => (
              <li key={`${hit.url}-${i}`}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(hit.url)}
                  className={cn('flex w-full flex-col gap-1 border-b px-4 py-3 text-left transition-colors', i === active ? 'bg-primary/8' : 'hover:bg-muted')}
                >
                  <span className="flex items-center gap-2">
                    <Badge variant={hit.kind === 'tutorial' ? 'secondary' : hit.kind === 'book' ? 'default' : 'outline'}>{KIND_LABEL[hit.kind]}</Badge>
                    <span className="font-semibold">{hit.title}</span>
                  </span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{hit.snippet}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-center justify-between border-t bg-card/50 px-4 py-2 text-[11px] text-muted-foreground">
          <span>↑ ↓ to move · Enter to open · Esc to close</span>
          <span>{hits.length} results</span>
        </div>
      </div>
    </div>
  );
}
