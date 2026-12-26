import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CloudUpload, Download, ExternalLink, Eye, LayoutGrid, Pencil, Rows3, Search, SlidersHorizontal, Tags, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input, Select, Skeleton } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tip } from '@/components/ui/tooltip';
import { CATEGORY_META, formatBytes, removeItem, type LibraryCategory, type LibraryItem } from '@/lib/library';
import { allTags, filterItems, SORT_LABEL, useCatalogue, type SortKey } from '@/lib/catalogue';
import { relativeDay } from '@/lib/reader';
import { Eyebrow, Kbd, PageIntro, SectionHead, StatStrip } from '@/features/portal/Chrome';
import { MissingContent, Notice } from '@/features/portal/States';
import { CoverThumb, ItemViewer } from '@/features/portal/viewers';

/**
 * The reader's own shelf: the bundled artefacts plus everything uploaded through the uploader, all
 * in one 12-column catalogue with category tabs, tag filter, text search, sort, grid/list views and
 * a viewer per kind — markdown, comic flip-through, video, plain text, or download for .docx/.pdf.
 */

const CATEGORIES: (LibraryCategory | 'all')[] = ['all', 'book', 'doc', 'comic', 'video', 'story'];

export default function LibraryPage() {
  const { items, state, stats, error, refresh } = useCatalogue();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = React.useState(params.get('q') ?? '');
  const [category, setCategory] = React.useState<LibraryCategory | 'all'>((params.get('cat') as LibraryCategory | null) ?? 'all');
  const [tag, setTag] = React.useState<string | null>(params.get('tag'));
  const [sort, setSort] = React.useState<SortKey>('recent');
  const [view, setView] = React.useState<'grid' | 'list'>('grid');
  const [openId, setOpenId] = React.useState<string | null>(params.get('item') ?? params.get('doc') ?? null);
  const searchRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const fromUrl = params.get('item') ?? params.get('doc');
    if (fromUrl) setOpenId((prev) => (prev === fromUrl ? prev : fromUrl));
  }, [params]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const shown = filterItems(items, { category, query, tag, sort });
  const open =
    items.find((i) => i.id === openId) ??
    (openId ? items.find((i) => i.id.endsWith(`-${openId}`) || i.id === openId) ?? null : null);
  const tags = allTags(items);

  const syncParam = (key: string, value: string | null): void => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="pb-6">
      <PageIntro
        kicker="Library · dynamic content manager"
        title={
          <>
            Your shelf, on this device, <span className="text-secondary">offline forever</span>
          </>
        }
        standfirst="The portal is a static GitHub Pages site, so uploads cannot be committed to a server. Instead every file you add goes into IndexedDB with its metadata, and the whole catalogue can be exported as one JSON manifest — which is how a library moves between machines, and how it gets installed back into the repository."
        meta={
          <>
            <span>{items.length} entries</span>
            <span>{stats ? formatBytes(stats.bytes) : '—'} of stored files</span>
            <span>press <Kbd>/</Kbd> to search</span>
          </>
        }
        aside={
          <div className="panel p-4">
            <Eyebrow>Add material</Eyebrow>
            <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
              Books (.docx/.pdf), docs (.md/.txt), comics (image sets), videos (.mp4 or a link) and stories (.md). The uploader guesses the
              category from the file.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link to="/upload">
                  <CloudUpload />
                  Upload or paste
                </Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link to="/upload#manifest">Manifest export</Link>
              </Button>
            </div>
          </div>
        }
      />

      {error ? (
        <Notice tone="danger" title="This browser will not open its storage" className="mb-8">
          <p>
            {error} IndexedDB is blocked in private windows on some browsers. The rest of the portal — books, tutorials, workbook, sim — is
            static files and still works.
          </p>
        </Notice>
      ) : null}

      <section aria-labelledby="catalogue-head">
        <SectionHead
          id="catalogue-head"
          eyebrow={`${shown.length} of ${items.length} entries shown`}
          title="Catalogue"
          action={
            <div className="flex items-center gap-1.5">
              <Tip content="Grid view">
                <Button variant={view === 'grid' ? 'secondary' : 'ghost'} size="icon" className="size-8" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')}>
                  <LayoutGrid />
                </Button>
              </Tip>
              <Tip content="List view">
                <Button variant={view === 'list' ? 'secondary' : 'ghost'} size="icon" className="size-8" aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                  <Rows3 />
                </Button>
              </Tip>
            </div>
          }
        />

        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="reader-rail min-w-0 overflow-x-auto pb-1">
          <Tabs
            value={category}
            onValueChange={(v) => {
              const next = v as LibraryCategory | 'all';
              setCategory(next);
              syncParam('cat', next === 'all' ? null : next);
            }}
            className="w-max min-w-full"
          >
            <TabsList aria-label="Content category">
              {CATEGORIES.map((c) => {
                const count = c === 'all' ? items.length : items.filter((i) => i.category === c).length;
                return (
                  <TabsTrigger key={c} value={c}>
                    {c === 'all' ? 'Everything' : CATEGORY_META[c].label}
                    <span className="font-mono text-[10px] opacity-70">{count}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>
          </div>

          <div className="flex flex-1 flex-wrap items-center gap-2 lg:justify-end">
            <div className="relative min-w-48 flex-1 lg:max-w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                ref={searchRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  syncParam('q', e.target.value || null);
                }}
                placeholder="Search titles, summaries, tags…"
                aria-label="Search the library"
                className="h-9 pl-8 text-[13px]"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Tags className="size-3.5 text-muted-foreground" aria-hidden />
              <Select
                value={tag ?? ''}
                aria-label="Filter by tag"
                onChange={(e) => {
                  const v = e.target.value || null;
                  setTag(v);
                  syncParam('tag', v);
                }}
                className="h-9 w-36 text-[13px]"
              >
                <option value="">All tags</option>
                {tags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="size-3.5 text-muted-foreground" aria-hidden />
              <Select value={sort} aria-label="Sort entries" onChange={(e) => setSort(e.target.value as SortKey)} className="h-9 w-40 text-[13px]">
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
                  <option key={k} value={k}>
                    {SORT_LABEL[k]}
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="ghost" size="sm" onClick={refresh} className="h-9">
              Rescan
            </Button>
          </div>
        </div>

        {state === 'loading' ? (
          <div className="grid grid-cols-12 gap-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="col-span-6 h-52 rounded-lg md:col-span-4 xl:col-span-3" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <MissingContent
            what={items.length ? 'Nothing matches this filter' : 'The shelf is empty'}
            where="indexedDB: lumen-library / items"
            hint={
              items.length
                ? 'Clear the search and tag filters to see the whole catalogue, which starts with both manuscripts, the reference docs and four artwork sets.'
                : 'Seeding failed or storage was cleared. Rescan, or upload something — the bundled artefacts re-seed themselves on the next visit.'
            }
            onRetry={items.length ? () => {
              setQuery('');
              setTag(null);
              setCategory('all');
            } : refresh}
          />
        ) : view === 'grid' ? (
          <ul className="grid grid-cols-12 gap-4">
            {shown.map((item) => (
              <li key={item.id} className="col-span-12 sm:col-span-6 lg:col-span-4 xl:col-span-3">
                <ItemCard item={item} onOpen={() => setOpenId(item.id)} />
              </li>
            ))}
          </ul>
        ) : (
          <ul className="overflow-hidden rounded-lg border bg-card/50">
            {shown.map((item) => (
              <li key={item.id} className="border-b last:border-b-0">
                <ItemRow item={item} onOpen={() => setOpenId(item.id)} onDeleted={refresh} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {open ? (
        <Dialog open onOpenChange={(v) => { if (!v) { setOpenId(null); syncParam('item', null); } }}>
          <DialogContent
            title={open.title}
            description={`${CATEGORY_META[open.category].label} · ${open.source} · ${relativeDay(open.updatedAt)}`}
            className="w-[min(96vw,64rem)]"
          >
            <DialogBody className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={open.source === 'bundled' ? 'secondary' : 'default'}>{open.source}</Badge>
                <Badge variant="outline">{open.storage}</Badge>
                {open.sizeBytes ? (
                  <span className="font-mono text-[11px] text-muted-foreground">{formatBytes(open.sizeBytes)}</span>
                ) : null}
                {open.pages?.length ? <span className="font-mono text-[11px] text-muted-foreground">{open.pages.length} pages</span> : null}
                <span className="ml-auto flex gap-1.5">
                  {open.url ? (
                    <Button variant="ghost" size="sm" asChild className="h-8">
                      <a href={open.url} target="_blank" rel="noreferrer noopener">
                        <ExternalLink />
                        Source
                      </a>
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" className="h-8" asChild>
                    <Link to={`/upload?item=${encodeURIComponent(open.id)}`}>
                      <Pencil />
                      Edit
                    </Link>
                  </Button>
                </span>
              </div>

              {open.summary ? <p className="text-[13.5px] leading-relaxed text-muted-foreground">{open.summary}</p> : null}

              <ItemViewer item={open} />

              {open.tags.length || open.links?.length ? (
                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  {open.tags.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTag(t);
                        setOpenId(null);
                      }}
                      className="rounded-full border bg-background/70 px-2.5 py-0.5 font-mono text-[10.5px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                    >
                      #{t}
                    </button>
                  ))}
                  {open.links?.map((l) => (
                    <Link key={l.to} to={l.to} className="flex items-center gap-1 text-[12px] font-semibold text-primary hover:underline">
                      {l.label} <ArrowLike />
                    </Link>
                  ))}
                </div>
              ) : null}
            </DialogBody>
          </DialogContent>
        </Dialog>
      ) : null}

      {category !== 'all' && shown.length > 0 ? (
        <section className="mt-14">
          <SectionHead eyebrow={`About the ${CATEGORY_META[category].label.toLowerCase()} category`} title={CATEGORY_META[category].hint} />
          <StatStrip
            minColumn="10rem"
            items={[
              { label: 'Entries', value: String(shown.length), hint: 'in this category' },
              { label: 'Uploads', value: String(shown.filter((i) => i.source !== 'bundled').length), hint: 'added by you' },
              { label: 'Stored here', value: formatBytes(shown.reduce((s, i) => s + (i.sizeBytes ?? 0), 0)), hint: 'bytes in IndexedDB' },
              { label: 'Accepts', value: CATEGORY_META[category].accept.split(',')[0] ?? '—', hint: 'first file rule' },
            ]}
          />
        </section>
      ) : null}
    </div>
  );
}

function ArrowLike() {
  return <ExternalLink className="size-3" aria-hidden />;
}

function ItemCard({ item, onOpen }: { item: LibraryItem; onOpen: () => void }) {
  return (
    <article className="panel flex h-full flex-col overflow-hidden">
      <button type="button" onClick={onOpen} className="block w-full text-left" aria-label={`Open ${item.title}`}>
        <CoverThumb item={item} />
      </button>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="display text-[1.02rem] leading-snug">{item.title}</h3>
          <Badge variant={item.source === 'bundled' ? 'outline' : 'default'} size="sm" className="shrink-0">
            {item.category}
          </Badge>
        </div>
        {item.summary ? <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-muted-foreground">{item.summary}</p> : null}
        <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10.5px] text-muted-foreground">
          <span>{relativeDay(item.updatedAt)}</span>
          {item.sizeBytes ? <span>· {formatBytes(item.sizeBytes)}</span> : null}
          {item.pages?.length ? <span>· {item.pages.length} pages</span> : null}
          {item.tags.slice(0, 2).map((t) => (
            <span key={t}>· #{t}</span>
          ))}
        </p>
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
          <Button variant="subtle" size="sm" onClick={onOpen}>
            <Eye />
            View
          </Button>
          {item.url || item.storage === 'idb' ? (
            <Tip content={item.storage === 'idb' ? 'Download the stored file' : 'Open the bundled file'}>
              <Button variant="ghost" size="icon" className="size-8" aria-label={`Download ${item.title}`} asChild>
                <a href={item.storage === 'idb' ? undefined : item.url} download={item.fileName ?? item.title} target="_blank" rel="noreferrer noopener">
                  <Download />
                </a>
              </Button>
            </Tip>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function ItemRow({ item, onOpen, onDeleted }: { item: LibraryItem; onOpen: () => void; onDeleted: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-4 px-4 py-3 transition-colors hover:bg-muted/60">
      <button type="button" onClick={onOpen} aria-label={`Open ${item.title}`} className="shrink-0">
        <CoverThumb item={item} className="h-14 w-20" />
      </button>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} className="display block truncate text-left text-[1.02rem] hover:text-primary">
          {item.title}
        </button>
        <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
          {item.summary || item.fileName || item.url || '—'}
        </p>
      </div>
      <Badge variant="outline" size="sm">
        {item.category}
      </Badge>
      <span className="hidden font-mono text-[11px] text-muted-foreground sm:block">{item.sizeBytes ? formatBytes(item.sizeBytes) : '—'}</span>
      <span className="hidden font-mono text-[11px] text-muted-foreground md:block">{relativeDay(item.updatedAt)}</span>
      <span className="flex items-center gap-1">
        <Button variant="ghost" size="sm" onClick={onOpen} aria-label={`View ${item.title}`}>
          <Eye />
        </Button>
        <DeleteButton item={item} onDeleted={onDeleted} />
      </span>
    </div>
  );
}

function DeleteButton({ item, onDeleted }: { item: LibraryItem; onDeleted: () => void }) {
  const [confirming, setConfirming] = React.useState(false);
  if (item.source === 'bundled') {
    return (
      <Tip content="Bundled with the repository — it cannot be deleted, only hidden by filtering">
        <span className="inline-flex size-8 items-center justify-center text-muted-foreground/50">
          <Trash2 className="size-4" />
        </span>
      </Tip>
    );
  }
  return (
    <Dialog open={confirming} onOpenChange={setConfirming}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-destructive" aria-label={`Delete ${item.title}`}>
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent title={`Delete “${item.title}”?`} description="Removes the entry and its stored file from this browser. Exported manifests are not touched.">
        <DialogBody className="space-y-4">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {item.pages?.length ? `${item.pages.length} stored pages · ` : ''}
            {item.sizeBytes ? formatBytes(item.sizeBytes) : 'no file bytes'} · added {relativeDay(item.createdAt)}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                void removeItem(item.id).then(() => {
                  setConfirming(false);
                  onDeleted();
                });
              }}
            >
              <Trash2 />
              Delete for good
            </Button>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                Keep it
              </Button>
            </DialogTrigger>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
