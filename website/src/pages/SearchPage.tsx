import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookOpen, Hammer, Library as LibraryIcon, Search, ScrollText, FileText, Sigma, CircleSlash, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/input';
import { buildSearchDocuments, portalIndexablePages, searchDocs, type Hit, type HitKind, type SearchDocument } from '@/lib/search';
import { staticSearchDocuments } from '@/lib/crossmap';
import { listItems } from '@/lib/library';
import { Eyebrow, Kbd, PageIntro, SectionHead } from '@/features/portal/Chrome';
import { MissingContent, Notice } from '@/features/portal/States';
import { HOME_SEARCH_HINTS } from './HomePage';

/**
 * Full-page search across everything the portal can read locally: both books chapter by chapter,
 * the twelve parts, the reference docs, the portal's own pages, practices, roles, tools and
 * sentences, and the reader's library entries. Shallow scoring, no index server, deep-linkable as
 * `#/search?q=…` — the same engine the ⌘K palette uses, with room to show its work.
 */

const KIND_META: Record<HitKind, { label: string; icon: React.ComponentType<{ className?: string }>; variant: 'default' | 'secondary' | 'outline' | 'success' | 'ink' }> = {
  book: { label: 'Books', icon: BookOpen, variant: 'default' },
  tutorial: { label: 'Tutorials', icon: Hammer, variant: 'secondary' },
  doc: { label: 'Reference', icon: FileText, variant: 'outline' },
  lab: { label: 'Labs', icon: ScrollText, variant: 'success' },
  page: { label: 'Portal & library', icon: LibraryIcon, variant: 'ink' },
};

const GROUP_ORDER: HitKind[] = ['book', 'tutorial', 'doc', 'lab', 'page'];

let indexPromise: Promise<SearchDocument[]> | null = null;

async function buildIndex(): Promise<SearchDocument[]> {
  const portal = await buildSearchDocuments(portalIndexablePages());
  const items = await listItems();
  const libraryDocs: SearchDocument[] = items.map((i) => ({
    kind: 'page' as const,
    id: `lib:${i.id}`,
    title: `Library · ${i.category} · ${i.title}`,
    url: `#/library?item=${encodeURIComponent(i.id)}`,
    body: [i.title, i.summary, i.tags.join(' '), i.fileName ?? '', i.text ?? ''].join('\n'),
  }));
  return [...portal, ...staticSearchDocuments(), ...libraryDocs];
}

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = React.useState(params.get('q') ?? '');
  const [hits, setHits] = React.useState<Hit[]>([]);
  const [docs, setDocs] = React.useState<SearchDocument[]>([]);
  const [state, setState] = React.useState<'indexing' | 'idle' | 'ready'>('indexing');
  const [only, setOnly] = React.useState<HitKind | 'all'>('all');
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    let alive = true;
    if (!indexPromise) {
      indexPromise = buildIndex().catch(() => [] as SearchDocument[]);
    }
    void indexPromise.then((list) => {
      if (!alive) return;
      setDocs(list);
      setState('ready');
    });
    return () => {
      alive = false;
    };
  }, []);

  React.useEffect(() => {
    if (state !== 'ready') return;
    setHits(searchDocs(docs, query, 60));
  }, [docs, query, state]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === '/') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commit = (value: string): void => {
    setQuery(value);
    const next = new URLSearchParams(params);
    if (value) next.set('q', value);
    else next.delete('q');
    setParams(next, { replace: true });
  };

  const grouped = GROUP_ORDER.map((kind) => ({
    kind,
    list: hits.filter((h) => (kind === 'page' ? h.kind === 'page' : h.kind === kind)),
  })).filter((g) => g.list.length && (only === 'all' || g.kind === only));

  const indexablePages = docs.length;

  return (
    <div className="pb-6">
      <PageIntro
        kicker="Search · one index, four artefacts"
        title={
          <>
            Find the sentence you half-remember
          </>
        }
        standfirst="Everything here is fetched from the files the repository ships and scored in your browser: eighteen chapters, seven workbook files, twelve parts, the reference docs, the portal's own pages, and whatever you uploaded. Nothing is sent anywhere."
        meta={
          <>
            <span>
              <Kbd>⌘</Kbd> <Kbd>K</Kbd> for the palette · <Kbd>/</Kbd> to focus this search
            </span>
            <span>{state === 'ready' ? `${indexablePages} documents indexed` : 'indexing the corpus…'}</span>
          </>
        }
        aside={
          <div className="panel p-4">
            <Eyebrow>Try one of these</Eyebrow>
            <ul className="mt-2 flex flex-wrap gap-2">
              {[...HOME_SEARCH_HINTS, 'canonical json', 'four questions', 'bus factor'].map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => commit(s)}
                    className="rounded-full border bg-background/70 px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t pt-2 text-[11.5px] leading-relaxed text-muted-foreground">
              Results are links into the reader, positioned by the file that contains the phrase. Deep links look like{' '}
              <code className="font-mono break-all">#/search?q=idempotency</code> and can be shared.
            </p>
          </div>
        }
      />

      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          commit(query);
        }}
        className="mb-8"
      >
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            ref={inputRef}
            value={query}
            autoFocus={query.length === 0}
            onChange={(e) => commit(e.target.value)}
            placeholder="Search the ecosystem: idempotency, rope, quarantine, canonical json, Vera…"
            aria-label="Search query"
            className="h-12 rounded-lg pl-11 text-[15px]"
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setOnly('all')} aria-pressed={only === 'all'} className={`rounded-full border px-3 py-1 text-[11.5px] transition-colors ${only === 'all' ? 'border-primary bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:border-foreground/40'}`}>
            All kinds <span className="font-mono">{hits.length}</span>
          </button>
          {GROUP_ORDER.map((k) => {
            const count = hits.filter((h) => h.kind === k).length;
            const Icon = KIND_META[k].icon;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setOnly(k)}
                aria-pressed={only === k}
                disabled={!count}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] transition-colors disabled:opacity-40 ${only === k ? 'border-primary bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:border-foreground/40'}`}
              >
                <Icon className="size-3.5" aria-hidden /> {KIND_META[k].label} <span className="font-mono">{count}</span>
              </button>
            );
          })}
        </div>
      </form>

      {state === 'indexing' ? (
        <div className="space-y-3" aria-busy="true" aria-live="polite">
          <Skeleton className="h-5 w-40" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-lg" />
          ))}
          <p className="text-[12px] text-muted-foreground">
            Fetching the files through the same cache the readers use. It happens once per visit.
          </p>
        </div>
      ) : null}

      {state === 'ready' && query.trim().length < 2 ? (
        <MissingContent
          what="Type at least two characters"
          where="content/books · content/tutorials · content/docs · your library"
          hint="Short queries return everything and help nobody. Two words are better: “gate evidence”, “dead letter”, “rope downgrade”."
          className="mb-8"
        />
      ) : null}

      {state === 'ready' && query.trim().length >= 2 && hits.length === 0 ? (
        <Notice tone="warn" title={`Nothing in the bundle contains “${query}”`} className="mb-8">
          <p>
            That is an answer, not a failure: this kit does not use the phrase. Try <code className="font-mono">lumen</code>,{' '}
            <code className="font-mono">ledger verify</code>, <code className="font-mono">shutter</code>, or clear the search and browse{' '}
            <Link className="font-semibold text-primary hover:underline" to="/tutorials">
              the twelve parts
            </Link>
            . If you expected a term to be here, it belongs in{' '}
            <Link className="font-semibold text-primary hover:underline" to="/library?doc=glossary">
              GLOSSARY.md
            </Link>
            .
          </p>
        </Notice>
      ) : null}

      {grouped.map((group) => {
        const Icon = KIND_META[group.kind].icon;
        return (
          <section key={group.kind} aria-labelledby={`group-${group.kind}`} className="mb-10">
            <SectionHead
              id={`group-${group.kind}`}
              eyebrow={`${group.list.length} match${group.list.length === 1 ? '' : 'es'}`}
              title={KIND_META[group.kind].label}
              action={
                <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <Icon className="size-3.5" aria-hidden />
                  {group.kind === 'book' ? 'chapter files' : group.kind === 'tutorial' ? 'build parts' : group.kind === 'doc' ? 'reference documents' : 'index entries'}
                </span>
              }
            />
            <ul className="space-y-2">
              {group.list.map((hit, i) => (
                <li key={`${hit.url}-${i}`}>
                  <ResultRow hit={hit} query={query} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {state === 'ready' && hits.length > 0 ? (
        <div className="flex flex-wrap items-center gap-3 border-t pt-4 text-[11.5px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Sparkles className="size-3.5" aria-hidden /> Scoring: title match ×8, exact phrase ×5, word ×2, word-boundary bonus.
          </span>
          <span className="flex items-center gap-1.5">
            <Sigma className="size-3.5" aria-hidden /> Runs entirely in this browser tab.
          </span>
          {query ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-7"
              onClick={() => {
                commit('');
                inputRef.current?.focus();
              }}
            >
              <CircleSlash className="size-3.5" /> Clear
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ResultRow({ hit, query }: { hit: Hit; query: string }) {
  const library = hit.url.includes('item=');
  const external = /^https?:/.test(hit.url);
  const to = hit.url.startsWith('#') ? hit.url.slice(1) : hit.url;
  const meta = KIND_META[hit.kind];

  const body = (
    <>
      <div className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant={meta.variant} size="sm">
              {meta.label}
            </Badge>
            <span className="display truncate text-[1.02rem]">{highlight(hit.title, query)}</span>
          </span>
          <span className="mt-1.5 block text-[13px] leading-relaxed text-muted-foreground">{highlight(hit.snippet, query)}</span>
          <span className="mt-1 block font-mono text-[10.5px] text-muted-foreground/70">
            {library ? 'from your library' : external ? 'external reference' : `score ${hit.score}`} · {routeLabel(hit.url)}
          </span>
        </span>
      </div>
    </>
  );

  const className = 'panel block p-4 transition-colors hover:border-primary/60 hover:bg-card';
  return external ? (
    <a href={hit.url} target="_blank" rel="noreferrer noopener" className={className}>
      {body}
    </a>
  ) : (
    <Link to={to} className={className}>
      {body}
    </Link>
  );
}

function routeLabel(url: string): string {
  const clean = url.replace(/^#?\/?/, '/');
  return clean.length > 64 ? `${clean.slice(0, 61)}…` : clean;
}

/** Escape the query before using it in a RegExp, then split for <mark> highlighting. */
function highlight(text: string, query: string): React.ReactNode {
  const words = query.trim().split(/\s+/).filter((w) => w.length >= 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return text;
  const re = new RegExp(`(${words.join('|')})`, 'ig');
  const parts = text.split(re);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded bg-accent/30 px-0.5 text-foreground">
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    ),
  );
}
