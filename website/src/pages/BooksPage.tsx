import * as React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Download, FileText, Filter, Library as LibraryIcon, ListChecks, MousePointerClick, Timer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Meter } from '@/components/ui/tabs';
import { ProgressRing } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { BOOKS } from '@/lib/books';
import { PRACTICE_BY_ID } from '@/lib/ecosystem';
import { useProgress } from '@/lib/progress';
import type { BookMeta } from '@/types/contracts';
import { assetUrl, chapterHref, docxHref } from '@/lib/crossmap';
import { formatNumber, manifestBook, useManifest, useProbedAssets } from '@/lib/reader';
import { ACCENT_BORDER, ACCENT_TEXT, Eyebrow, Kbd, PageIntro, SectionHead, StatStrip } from '@/features/portal/Chrome';
import { CommandText, MissingContent, Notice } from '@/features/portal/States';

/**
 * Book Hub front door: both manuscripts, their tables of contents measured from the real files
 * (words and minutes come from `lib/books.ts`, sharpened by the manifest when the markdown is on
 * disk), the .docx builds, and a resume marker per chapter from the local progress store.
 */

const COVER_ART: Record<BookMeta['id'], { file: string; alt: string }> = {
  main: { file: 'cartoons/book-cover.png', alt: 'Book 1 cover art: a shophouse at night with six glowing windows' },
  workbook: { file: 'cartoons/workbench-day.png', alt: 'Companion workbook cover art: the same street in daylight, with a workbench' },
};

export default function BooksPage() {
  const { manifest, state } = useManifest();
  const progress = useProgress();
  const downloads = BOOKS.map((b) => docxHref(b.docx));
  const probed = useProbedAssets(downloads);

  const totalMinutes = BOOKS.reduce((sum, b) => sum + b.chapters.reduce((s, c) => s + c.minutes, 0), 0);
  const readCount = BOOKS.reduce((sum, b) => sum + b.chapters.filter((c) => (progress.readPct[`book:${c.file}`] ?? 0) > 5).length, 0);
  const chapterCount = BOOKS.reduce((sum, b) => sum + b.chapters.length, 0);

  return (
    <div className="pb-6">
      <PageIntro
        kicker="Book hub · two manuscripts, one authority"
        title={
          <>
            The <span className="text-primary">main book</span> and the workbook that makes it stick
          </>
        }
        standfirst="Book 1 is the argument: eighteen chapters, six practices, complete runnable listings. Book 2 is the practice: sixteen labs across five phases, worksheets you fill in, deliberate sabotage, and worked answer keys. Both are rendered here from the same markdown files tools/build-books.mjs compiles into .docx."
        meta={
          <>
            <span className="flex items-center gap-1.5">
              <BookOpen className="size-3.5" aria-hidden /> {chapterCount} chapter files
            </span>
            <span className="flex items-center gap-1.5">
              <Timer className="size-3.5" aria-hidden /> {Math.round(totalMinutes / 60)} hours of reading
            </span>
            <span className="flex items-center gap-1.5">
              <ListChecks className="size-3.5" aria-hidden /> {readCount} started on this device
            </span>
            <span className="flex items-center gap-1.5">
              <FileText className="size-3.5" aria-hidden /> Draft Edition · CC BY-NC-SA 4.0 (prose) · MIT (code)
            </span>
          </>
        }
        aside={
          <div className="panel p-4">
            <Eyebrow>Reading state</Eyebrow>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              Progress is stored in this browser only — one record per chapter file, updated as you scroll.
              Press <Kbd>[</Kbd> <Kbd>]</Kbd> inside a chapter to walk the book.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="subtle" size="sm" asChild>
                <Link to={chapterHref('main', BOOKS[0]?.chapters[1]?.file ?? '')}>
                  Start Book 1 at chapter 1
                  <ArrowRight />
                </Link>
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/workbook">Lab console</Link>
              </Button>
            </div>
          </div>
        }
      />

      {state === 'missing' ? (
        <MissingContent
          what="The books are not in the bundle yet"
          where="website/public/content/books/"
          hint="The tables of contents and reading times below come from lib/books.ts, so you can still see the shape of both books. Open the reader to get the exact rebuild command."
          className="mb-10"
        />
      ) : null}

      <div className="space-y-16">
        {BOOKS.map((book, i) => (
          <BookSpread
            key={book.id}
            book={book}
            index={String(i + 1).padStart(2, '0')}
            manifestWords={manifestBook(manifest, book.id)?.words ?? 0}
            manifestChapters={manifestBook(manifest, book.id)?.chapters}
            docxReady={probed.ready[downloads[i]]}
            probing={probed.state === 'loading'}
          />
        ))}
      </div>

      <section className="mt-16" aria-labelledby="series-numbers">
        <SectionHead
          id="series-numbers"
          eyebrow="From the ecosystem spec"
          title="The teaching numbers, fixed"
          note="Everything in the prose, the fixtures, the sim and these books quotes the same values, so an example never disagrees with a diagram."
        />
        <StatStrip
          minColumn="9rem"
          items={[
            { label: 'Review capacity', value: '12 lm/day', hint: '8 committed, 4 reserved' },
            { label: 'One lumen', value: '≈10 min', hint: 'reviewable and provable' },
            { label: 'Cost target', value: '≤ $3.20', hint: 'per shipped outcome' },
            { label: 'Golden questions', value: '30', hint: '12 adversarial · pass 27' },
            { label: 'Tables', value: '21', hint: 'PostgreSQL 16, no Redis' },
            { label: 'Endpoints', value: '30', hint: '/api/v1 surface' },
            { label: 'Injection cases', value: '24', hint: 'nine rules INJ-01…09' },
            { label: 'Figures + cartoons', value: `${manifest?.counts.figures ?? 17} + ${manifest?.counts.cartoons ?? 20}`, hint: 'assets/, generated' },
          ]}
        />
      </section>

      <Notice title="How to read Book 1 without reading all of it" className="mt-10">
        <p>
          Chapter 1 and 2 are the diagnosis; 5 to 9 are the practices you will actually quote. If you came to build, go
          to <Link className="font-semibold text-primary hover:underline" to="/tutorials">the tutorial series</Link> and let each part point
          back at the chapter it implements. If you came to audit, <Link className="font-semibold text-primary hover:underline" to="/library?doc=security">SECURITY.md</Link> and
          chapters 12, 13 and 15 are the shortest honest path.
        </p>
      </Notice>
    </div>
  );
}

function BookSpread({
  book,
  index,
  manifestWords,
  manifestChapters,
  docxReady,
  probing,
}: {
  book: BookMeta;
  index: string;
  manifestWords: number;
  manifestChapters?: { file: string; words: number; minutes: number }[];
  docxReady?: boolean;
  probing: boolean;
}) {
  const [filter, setFilter] = React.useState('');
  const progress = useProgress();
  const accentText = ACCENT_TEXT[book.accent];
  const border = ACCENT_BORDER[book.accent];
  const cover = COVER_ART[book.id];

  const chapters = book.chapters.map((c) => {
    const m = manifestChapters?.find((x) => x.file === c.file);
    return { ...c, words: m?.words ?? 0, minutes: m?.minutes ?? c.minutes };
  });

  const needle = filter.trim().toLowerCase();
  const shown = needle ? chapters.filter((c) => `${c.title} ${c.section} ${c.summary}`.toLowerCase().includes(needle)) : chapters;
  const totalMinutes = chapters.reduce((s, c) => s + c.minutes, 0);
  const readCount = chapters.filter((c) => (progress.readPct[`book:${c.file}`] ?? 0) > 5).length;
  const words = manifestWords || chapters.reduce((s, c) => s + (c.words || 0), 0);

  const sections: Record<string, typeof chapters> = {};
  for (const c of shown) sections[c.section] = [...(sections[c.section] ?? []), c];

  return (
    <section aria-label={book.title} className="grid gap-8 lg:grid-cols-12">
      <div className="lg:col-span-4 xl:col-span-3">
        <div className="lg:sticky lg:top-28">
          <article className={`panel border-l-4 ${border} overflow-hidden`}>
            <figure className="relative overflow-hidden">
              <img src={assetUrl(cover.file)} alt={cover.alt} className="aspect-[4/3] w-full object-cover" loading="lazy" />
              <figcaption className={`rule-label absolute left-3 top-3 rounded bg-shophouse-midnight/80 px-2 py-1 text-[9px] text-white/90`}>
                Book {book.id === 'main' ? '1' : '2'} · {book.edition}
              </figcaption>
            </figure>
            <div className="p-5">
              <h2 className="display text-2xl leading-tight">{book.title}</h2>
              <p className={`mt-1.5 text-[13px] leading-snug ${accentText}`}>{book.subtitle}</p>
              <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{book.blurb}</p>
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t pt-3 text-[12px]">
                <div>
                  <dt className="rule-label text-[9px] text-muted-foreground">Author</dt>
                  <dd className="mt-0.5 font-semibold">{book.author}</dd>
                </div>
                <div>
                  <dt className="rule-label text-[9px] text-muted-foreground">Chapters</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">{book.chapters.length}</dd>
                </div>
                <div>
                  <dt className="rule-label text-[9px] text-muted-foreground">Words synced</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">{words ? formatNumber(words) : '—'}</dd>
                </div>
                <div>
                  <dt className="rule-label text-[9px] text-muted-foreground">Reading time</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">{Math.round(totalMinutes / 60)} h {totalMinutes % 60} min</dd>
                </div>
              </dl>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button asChild size="sm">
                  <Link to={chapterHref(book.id, book.chapters[0]?.file ?? '')}>
                    <BookOpen />
                    Start reading
                  </Link>
                </Button>
                {probing ? (
                  <Skeleton className="h-8 w-28 rounded-md" />
                ) : docxReady ? (
                  <Button variant="subtle" size="sm" asChild>
                    <a href={docxHref(book.docx)} download aria-label={`Download ${book.docx.split('/').pop()}`}>
                      <Download />
                      {book.docx.split('/').pop()}
                    </a>
                  </Button>
                ) : (
                  <Tip content={`Not built yet. Run \`node tools/build-books.mjs\` in the repo root, then \`node scripts/sync-content.mjs\` in website/ — the portal will find it automatically.`}>
                    <span className="inline-flex h-8 items-center gap-2 rounded-md border border-dashed px-3 text-[12px] text-muted-foreground">
                      <Download className="size-3.5" /> .docx pending
                    </span>
                  </Tip>
                )}
              </div>
              <div className="mt-4 border-t pt-3">
                <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <LibraryIcon className="size-3.5" aria-hidden /> {readCount}/{chapters.length} chapters opened
                  </span>
                  <span className="tabular-nums">{chapters.length ? Math.round((readCount / chapters.length) * 100) : 0}%</span>
                </div>
                <Meter className="mt-2" value={chapters.length ? (readCount / chapters.length) * 100 : 0} label="this book" tone={book.accent === 'jade' ? 'secondary' : 'primary'} />
              </div>
            </div>
          </article>
        </div>
      </div>

      <div className="lg:col-span-8 xl:col-span-9">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div>
            <Eyebrow>
              index {index} · {book.id === 'main' ? 'main-book' : 'workbook'} · books/src/{book.id === 'main' ? 'main-book' : 'workbook'}/
            </Eyebrow>
            <h3 className="display mt-1 text-xl">Table of contents</h3>
          </div>
          <div className="flex w-full max-w-xs items-center gap-2">
            <div className="relative w-full">
              <Filter className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter chapters…"
                aria-label={`Filter chapters in ${book.title}`}
                className="h-9 pl-8 text-[13px]"
              />
            </div>
          </div>
        </div>

        {shown.length === 0 ? (
          <div className="panel-quiet p-6 text-sm text-muted-foreground">
            No chapter in this book matches “{filter}”. Try <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setFilter('gate')}>gate</button>,{' '}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setFilter('queue')}>queue</button> or{' '}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setFilter('ledger')}>ledger</button>.
          </div>
        ) : (
          <div className="space-y-7">
            {Object.entries(sections).map(([section, list]) => (
              <div key={section}>
                <p className="rule-label mb-2 flex items-center gap-2 text-[10px] text-muted-foreground">
                  {section}
                  <span className="h-px flex-1 bg-border" aria-hidden />
                  <span className="font-mono">{list.length}</span>
                </p>
                <ol className="overflow-hidden rounded-lg border bg-card/50">
                  {list.map((c) => {
                    const pct = progress.readPct[`book:${c.file}`] ?? 0;
                    const practice = c.practice ? PRACTICE_BY_ID[c.practice] : undefined;
                    return (
                      <li key={c.file} className="border-b last:border-b-0">
                        <Link
                          to={chapterHref(book.id, c.file)}
                          className="group flex items-start gap-4 px-4 py-3 transition-colors hover:bg-muted/70"
                        >
                          <span className="mt-0.5 flex w-10 shrink-0 flex-col items-center">
                            <span className="display text-lg leading-none tabular-nums text-muted-foreground group-hover:text-primary">
                              {String(c.number).padStart(2, '0')}
                            </span>
                            {pct > 0 ? (
                              <span className={pct > 90 ? 'mt-1 text-secondary' : 'mt-1 text-primary'}>
                                <ProgressRing value={pct} size={18} stroke={2.5} label={`${Math.round(pct)}% read`} />
                              </span>
                            ) : null}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="display block text-[1.02rem] leading-snug">{c.title}</span>
                            <span className="mt-1 block text-[12.5px] leading-relaxed text-muted-foreground">{c.summary}</span>
                            {practice ? (
                              <Badge variant="secondary" size="sm" className="mt-2">
                                {practice.id} {practice.name}
                              </Badge>
                            ) : null}
                          </span>
                          <span className="hidden shrink-0 flex-col items-end gap-1 font-mono text-[10.5px] text-muted-foreground sm:flex">
                            <span className="flex items-center gap-1">
                              <Timer className="size-3" aria-hidden /> {c.minutes} min
                            </span>
                            {c.words ? <span>{formatNumber(c.words)} words</span> : <span>not synced</span>}
                            <span className="max-w-[16rem] truncate text-[9.5px] opacity-70">{c.file}</span>
                          </span>
                          <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
        )}

        <p className="mt-4 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
          <MousePointerClick className="size-3.5" aria-hidden />
          Chapter counts fall back to the fixed table of contents until the markdown lands on disk. Re-sync with{' '}
          <CommandText command="node scripts/sync-content.mjs" />
        </p>
      </div>
    </section>
  );
}
