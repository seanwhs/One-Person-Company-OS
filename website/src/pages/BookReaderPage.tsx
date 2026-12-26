import * as React from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  ListTree,
  ScrollText,
  Sigma,
  SquarePen,
  Timer,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { MarkdownArticle } from '@/components/reader/MarkdownArticle';
import { BOOK_BY_ID, BOOKS } from '@/lib/books';
import { chapterUrl } from '@/lib/content';
import { PRACTICE_BY_ID } from '@/lib/ecosystem';
import { progressActions, useProgress } from '@/lib/progress';
import type { BookMeta, ChapterMeta } from '@/types/contracts';
import type { LabLink } from '@/lib/crossmap';
import { assetUrl, chapterHref, CHALLENGE_BY_ID, docxHref, LAB_BY_ID, labHref, partHref, tutorialPartsFor } from '@/lib/crossmap';
import {
  FONT_STEPS,
  formatNumber,
  manifestChapter,
  portalHref,
  prefersReducedMotion,
  rememberPage,
  resolveAsset,
  useActiveHeading,
  useBracketKeys,
  useCopy,
  useManifest,
  useMarkdown,
  useReadDocument,
  useReaderPrefs,
  useReadingProgress,
} from '@/lib/reader';
import { Eyebrow, PageIntro, SectionHead } from '@/features/portal/Chrome';
import { CommandText, MissingContent, Notice, ReaderSkeleton } from '@/features/portal/States';
import { PrefsControls, RailGroup, RailLink, ReaderShell } from '@/features/portal/ReaderShell';
import { ChecklistSummary, LabChecklist, PanelEditor } from '@/features/portal/Worksheets';

/**
 * The reading experience for both manuscripts: chapter rail on the left (a drawer under `lg`),
 * the article at the reader's saved measure and text size, a progress rule that also writes the
 * per-chapter percentage into the shared store, and — for the workbook — live worksheets and lab
 * checklists built from the `::: panel` blocks and `- [ ]` items in the markdown itself.
 */

interface OutlineRow {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

type ReadDoc = ReturnType<typeof useReadDocument>['doc'];

export default function BookReaderPage() {
  const { bookId } = useParams();
  const [params] = useSearchParams();
  const book = bookId ? BOOK_BY_ID[bookId] : undefined;

  if (!book || !book.chapters.length) return <UnknownBook bookId={bookId ?? ''} />;

  const requested = params.get('c') ?? '';
  const chapter = book.chapters.find((c) => c.file === requested) ?? book.chapters.find((c) => requested && c.file.startsWith(requested)) ?? book.chapters[0];

  return <BookReader key={`${book.id}:${chapter.file}`} book={book} chapter={chapter} />;
}

function UnknownBook({ bookId }: { bookId: string }) {
  return (
    <div className="py-6">
      <PageIntro
        kicker="Reader · unknown manuscript"
        title="That book is not on the shelf"
        standfirst={
          <>
            <code className="font-mono text-[13px]">/books/{bookId || '—'}</code> does not match a manuscript in this ecosystem. The two that
            do are below; a chapter deep-link looks like <code className="font-mono text-[13px]">#/books/main?c=05-own-the-sentence….md</code>.
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2">
        {BOOKS.map((b) => (
          <article key={b.id} className="panel flex flex-col p-5">
            <img
              src={assetUrl(b.id === 'main' ? 'cartoons/book-cover.png' : 'cartoons/workbench-day.png')}
              alt=""
              className="mb-3 aspect-[16/9] w-full rounded-md object-cover"
              loading="lazy"
            />
            <h2 className="display text-lg">{b.title}</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">{b.subtitle}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link to={chapterHref(b.id, b.chapters[0]?.file ?? '')}>
                  <BookOpen />
                  Open chapter 1
                </Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link to="/books">Both books</Link>
              </Button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function BookReader({ book, chapter }: { book: BookMeta; chapter: ChapterMeta }) {
  const navigate = useNavigate();
  const { manifest } = useManifest();
  const progress = useProgress();
  const prefs = useReaderPrefs();
  const { copied, copy } = useCopy();
  const articleRef = React.useRef<HTMLDivElement>(null);
  const [outline, setOutline] = React.useState<OutlineRow[]>([]);
  const onHeadings = React.useCallback((rows: OutlineRow[]) => setOutline(rows), []);

  const url = chapterUrl(book.id, chapter.file);
  const { text, state, reload } = useMarkdown(url);
  const { doc, state: docState } = useReadDocument(text, chapter.file);
  const meta = manifestChapter(manifest, book.id, chapter.file);
  const activeId = useActiveHeading(articleRef);
  const isWorkbook = book.id === 'workbook';

  const readKey = `book:${chapter.file}`;
  const storedPct = progress.readPct[readKey] ?? 0;
  const report = React.useCallback((pct: number) => progressActions.setReadPct(`book:${chapter.file}`, pct), [chapter.file]);
  const livePct = useReadingProgress(articleRef, report);
  const shownPct = Math.max(livePct, storedPct);

  const index = book.chapters.findIndex((c) => c.file === chapter.file);
  const prev = index > 0 ? book.chapters[index - 1] : undefined;
  const next = index >= 0 && index < book.chapters.length - 1 ? book.chapters[index + 1] : undefined;

  const goPrev = React.useCallback(() => {
    if (prev) navigate(chapterHref(book.id, prev.file));
  }, [prev, navigate, book.id]);
  const goNext = React.useCallback(() => {
    if (next) navigate(chapterHref(book.id, next.file));
  }, [next, navigate, book.id]);
  useBracketKeys(goPrev, goNext);

  React.useEffect(() => {
    rememberPage(chapterHref(book.id, chapter.file), `${book.id === 'main' ? 'Book 1' : 'Workbook'} · ${chapter.title}`);
  }, [book.id, chapter.file, chapter.title]);

  const wordCount = meta?.words ?? 0;
  const minutes = meta?.minutes ?? chapter.minutes;
  const practice = chapter.practice ? PRACTICE_BY_ID[chapter.practice] : undefined;
  const relatedParts = tutorialPartsFor(chapter.number);
  const lab = chapter.number >= 1 ? LAB_BY_ID[`Lab ${chapter.number - 1}`] : undefined;

  const status = (
    <>
      <Badge variant={book.accent === 'jade' ? 'secondary' : 'default'} size="sm">
        {book.id === 'main' ? 'Book 1' : 'Book 2'} · chapter {String(chapter.number).padStart(2, '0')}
      </Badge>
      <Badge variant="outline" size="sm">
        {chapter.section}
      </Badge>
      {practice ? (
        <Badge variant="success" size="sm">
          {practice.id} {practice.name}
        </Badge>
      ) : null}
      <span className="flex items-center gap-1.5 font-mono text-[10.5px] text-muted-foreground">
        <Timer className="size-3" aria-hidden /> {minutes} min{wordCount ? ` · ${formatNumber(wordCount)} words` : ''}
      </span>
      <span className="font-mono text-[10.5px] text-muted-foreground" aria-live="polite">
        {Math.round(shownPct)}% read
      </span>
      {doc?.missingFigures.length ? (
        <Badge variant="warn" size="sm">
          {doc.missingFigures.length} figure{doc.missingFigures.length > 1 ? 's' : ''} pending
        </Badge>
      ) : null}
      {isWorkbook ? (
        <Badge variant="ink" size="sm">
          <SquarePen className="size-3" aria-hidden /> {doc ? doc.panels.length + doc.checklists.length : '—'} interactive
        </Badge>
      ) : null}
    </>
  );

  const toolbarRight = (
    <div className="flex items-center gap-1.5">
      <PrefsControls
        fontIndex={prefs.prefs.font}
        steps={FONT_STEPS.length}
        scale={prefs.scale}
        measure={prefs.prefs.measure}
        onBump={prefs.bump}
        onMeasure={prefs.setMeasure}
        onReset={prefs.reset}
      />
      <span className="hidden h-6 w-px bg-border sm:block" aria-hidden />
      <Tip content="Copy this chapter as plain markdown">
        <Button variant="ghost" size="icon" className="size-8" aria-label="Copy chapter markdown" disabled={!text} onClick={() => copy(text ?? '', chapter.file)}>
          {copied === chapter.file ? <Check className="size-4 text-secondary" /> : <Copy className="size-4" />}
        </Button>
      </Tip>
      <Tip content="Copy a link that opens this chapter">
        <Button variant="ghost" size="icon" className="size-8" aria-label="Copy link to this chapter" onClick={() => copy(portalHref(chapterHref(book.id, chapter.file)), 'link')}>
          {copied === 'link' ? <Check className="size-4 text-secondary" /> : <Link2 className="size-4" />}
        </Button>
      </Tip>
      {isWorkbook ? (
        <Tip content="Open the lab console">
          <Button variant="ghost" size="icon" className="size-8" aria-label="Open the lab console" onClick={() => navigate('/workbook')}>
            <Sigma className="size-4" />
          </Button>
        </Tip>
      ) : null}
      <Button variant="subtle" size="sm" asChild className="shrink-0">
        <a href={docxHref(book.docx)} download aria-label="Download the .docx manuscript">
          <Download />
          .docx
        </a>
      </Button>
    </div>
  );

  const rail = (
    <>
      <RailGroup
        title={book.id === 'main' ? 'Book 1 · contents' : 'Workbook · phases'}
        action={
          <Link to="/books" className="rule-label text-[9.5px] text-primary hover:underline">
            both books
          </Link>
        }
      >
        <ul className="space-y-0.5">
          {book.chapters.map((c) => {
            const cPct = progress.readPct[`book:${c.file}`] ?? 0;
            return (
              <li key={c.file}>
                <RailLink
                  to={chapterHref(book.id, c.file)}
                  active={c.file === chapter.file}
                  title={c.title}
                  meta={`ch ${String(c.number).padStart(2, '0')} · ${c.minutes} min`}
                  leading={<span className="font-mono text-[10px] tabular-nums opacity-70">{String(c.number).padStart(2, '0')}</span>}
                  trailing={
                    cPct > 4 ? (
                      <span
                        className={`mt-1.5 block size-1.5 shrink-0 rounded-full ${cPct > 92 ? 'bg-secondary' : 'bg-primary/70'}`}
                        title={`${Math.round(cPct)}% read`}
                        aria-label={`${Math.round(cPct)} percent read`}
                      />
                    ) : null
                  }
                />
              </li>
            );
          })}
        </ul>
      </RailGroup>

      <RailGroup title="Other manuscript">
        {BOOKS.filter((b) => b.id !== book.id).map((other) => (
          <RailLink
            key={other.id}
            to={chapterHref(other.id, other.chapters[0]?.file ?? '')}
            title={other.title}
            meta={`${other.chapters.length} files · ${other.subtitle.slice(0, 42)}…`}
          />
        ))}
      </RailGroup>
    </>
  );

  const aside = (
    <>
      <section className="panel p-4">
        <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
          <ListTree className="size-3.5" aria-hidden /> In this chapter
        </p>
        {docState === 'loading' || !outline.length ? (
          <p className="mt-2 text-[12px] text-muted-foreground">{docState === 'loading' ? 'Reading the file…' : 'This file has no sub-headings.'}</p>
        ) : (
          <nav aria-label="Chapter contents" className="reader-rail mt-2 max-h-72 overflow-y-auto pr-1">
            <ul className="space-y-0.5">
              {outline
                .filter((row) => row.level > 1)
                .map((row) => (
                  <li key={row.id}>
                    <RailLink
                      title={row.text}
                      indent={row.level === 3}
                      active={activeId === row.id}
                      onClick={() => {
                        document.getElementById(row.id)?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
                      }}
                    />
                  </li>
                ))}
            </ul>
          </nav>
        )}
      </section>

      <ChapterCrossLinks
        chapter={chapter}
        parts={relatedParts}
        lab={lab}
        practice={practice}
        challenge={practice ? Object.values(CHALLENGE_BY_ID).find((c) => c.practice === practice.id) : undefined}
      />

      {isWorkbook ? (
        <section className="panel p-4">
          <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
            <SquarePen className="size-3.5" aria-hidden /> This phase’s exercises
          </p>
          {doc ? (
            <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
              {doc.panels.length} worksheet{doc.panels.length === 1 ? '' : 's'} · {doc.checklists.length} checklist group
              {doc.checklists.length === 1 ? '' : 's'} · <ChecklistSummary groups={doc.checklists} />
            </p>
          ) : (
            <p className="mt-2 text-[12px] text-muted-foreground">Scanning the file for worksheets…</p>
          )}
          <Button variant="outline" size="sm" className="mt-3 w-full" asChild>
            <Link to="/workbook">Lab console</Link>
          </Button>
        </section>
      ) : null}

      <section className="panel p-4">
        <Eyebrow>Source file</Eyebrow>
        <p className="mt-2 font-mono text-[11px] leading-relaxed break-all text-muted-foreground">
          books/src/{book.id === 'main' ? 'main-book' : 'workbook'}/{chapter.file}
        </p>
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
          The reader fetches the copy this site was built with. If the repository changed, re-sync and reload:
        </p>
        <div className="mt-2">
          <CommandText command="node scripts/sync-content.mjs" />
        </div>
        <Button
          variant="outline"
          size="sm"
          className="mt-3 w-full"
          onClick={() => {
            progressActions.setReadPct(readKey, 100);
            if (next) navigate(chapterHref(book.id, next.file));
            else navigate('/books');
          }}
        >
          <Check />
          {next ? 'Mark read, continue' : 'Mark read, end of book'}
        </Button>
      </section>
    </>
  );

  return (
    <ReaderShell
      trail={[
        { label: 'Books', to: '/books' },
        { label: book.id === 'main' ? 'Book 1' : 'Workbook', to: `/books/${book.id}` },
        { label: chapter.title },
      ]}
      railTitle={book.id === 'main' ? 'Book 1 contents' : 'Workbook contents'}
      rail={rail}
      aside={aside}
      toolbarRight={toolbarRight}
      progressPct={shownPct}
      scale={prefs.scale}
      measure={prefs.prefs.measure}
      status={status}
      prev={prev ? { label: prev.title, to: chapterHref(book.id, prev.file) } : null}
      next={next ? { label: next.title, to: chapterHref(book.id, next.file) } : null}
    >
      <div ref={articleRef}>
        {state === 'loading' || docState === 'loading' ? <ReaderSkeleton lines={12} /> : null}
        {state === 'missing' ? (
          <MissingContent
            what={`Chapter “${chapter.title}” is not in the bundle`}
            where={`website/public/content/books/${book.id}/${chapter.file}`}
            hint="This chapter is listed in the book's table of contents, so either the markdown has not been written yet or it has not been copied into the site. Nothing is invented here."
            onRetry={reload}
          />
        ) : null}
        {state === 'ready' && doc ? (
          <>
            {doc.body.trim().length < 40 ? (
              <Notice tone="warn" title="The file exists but is empty" className="mb-6">
                <p>
                  <code className="font-mono">{chapter.file}</code> came back with {doc.body.trim().length} characters of prose. Write the
                  chapter in <code className="font-mono">books/src/{book.id === 'main' ? 'main-book' : 'workbook'}</code>, then re-sync.
                </p>
              </Notice>
            ) : null}
            <MarkdownArticle markdown={doc.body} assetRewriter={resolveAsset} onHeadings={onHeadings} />
            {isWorkbook ? <WorksheetsBlock doc={doc} fileKey={chapter.file} /> : null}
            <ChapterFooter chapter={chapter} book={book} readPct={shownPct} />
          </>
        ) : null}
      </div>
    </ReaderShell>
  );
}

function ChapterFooter({ chapter, book, readPct }: { chapter: ChapterMeta; book: BookMeta; readPct: number }) {
  const progress = useProgress();
  const stored = progress.readPct[`book:${chapter.file}`] ?? 0;
  const pct = Math.max(stored, readPct);
  return (
    <footer className="mt-12 border-t pt-5 text-[12px] text-muted-foreground">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="rule-label text-[10px]">End of chapter {String(chapter.number).padStart(2, '0')}</span>
        <span>{Math.round(pct)}% of this chapter scrolled on this device</span>
        <span className="font-mono text-[10.5px]">{chapter.file}</span>
        <Link to={`/search?q=${encodeURIComponent(chapter.title)}`} className="ml-auto flex items-center gap-1 font-semibold text-primary hover:underline">
          <ExternalLink className="size-3.5" aria-hidden /> Search this phrase across the ecosystem
        </Link>
      </p>
      <p className="mt-2 leading-relaxed">
        The printed copy of <span className="font-semibold text-foreground">{book.title}</span> is{' '}
        <a href={docxHref(book.docx)} download className="font-semibold text-primary underline underline-offset-2">
          {book.docx.split('/').pop()}
        </a>
        , built from the same markdown by <code className="font-mono">tools/build-books.mjs</code>.
      </p>
    </footer>
  );
}

function WorksheetsBlock({ doc, fileKey }: { doc: NonNullable<ReadDoc>; fileKey: string }) {
  if (!doc.panels.length && !doc.checklists.length) return null;
  return (
    <section className="mt-10 scroll-mt-32" aria-labelledby={`worksheets-${fileKey}`}>
      <SectionHead
        id={`worksheets-${fileKey}`}
        eyebrow={`Interactive copy of the exercises in ${fileKey}`}
        title="Fill the worksheets, tick the lab items"
        note="These panels and checkboxes are the same ones printed above, wired to the progress store so the workbook console and this reader always agree. Blank lines are yours; the answer keys chapter has worked versions."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {doc.panels.map((panel) => (
          <PanelEditor key={panel.id} panel={panel} />
        ))}
      </div>
      {doc.checklists.length ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {doc.checklists.map((group) => (
            <LabChecklist key={group.id} group={group} />
          ))}
        </div>
      ) : null}
      <Notice tone="info" title="Why the workbook is interactive at all" className="mt-4">
        <p>
          A lab you did not write down is a lab you did not do. Everything typed here stays in this browser under{' '}
          <code className="font-mono">lumen.portal.progress.v1</code>; export it from the workbook console as a file you can commit.
        </p>
      </Notice>
    </section>
  );
}

function ChapterCrossLinks({
  chapter,
  parts,
  lab,
  practice,
  challenge,
}: {
  chapter: ChapterMeta;
  parts: string[];
  lab?: LabLink;
  practice?: { id: string; name: string; anchor: string };
  challenge?: { id: string; label: string } | null;
}) {
  return (
    <section className="panel p-4" aria-label="Where this chapter lands in the ecosystem">
      <Eyebrow>Where this chapter lands</Eyebrow>
      {practice ? (
        <p className="mt-2 text-[12.5px] leading-relaxed">
          <span className="font-semibold">
            {practice.id} · {practice.name}
          </span>{' '}
          <span className="italic text-muted-foreground">“{practice.anchor}”</span>
        </p>
      ) : null}
      <ul className="mt-3 space-y-1.5 text-[12px]" aria-label="Cross-references">
        {parts.length ? (
          <li className="flex items-start gap-2">
            <Boxes className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Build it in{' '}
              {parts.map((p, i) => (
                <span key={p}>
                  {i > 0 ? ' and ' : ''}
                  <Link to={partHref(p)} className="font-semibold text-primary hover:underline">
                    {p.replace('part-', 'Part ')}
                  </Link>
                </span>
              ))}
            </span>
          </li>
        ) : (
          <li className="flex items-start gap-2 text-muted-foreground">
            <Boxes className="mt-0.5 size-3.5 shrink-0" aria-hidden /> No tutorial part builds this chapter directly.
          </li>
        )}
        {lab ? (
          <li className="flex items-start gap-2">
            <ScrollText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Do it in{' '}
              <Link to={labHref(lab)} className="font-semibold text-primary hover:underline">
                {lab.id}
              </Link>{' '}
              <span className="text-muted-foreground">({lab.title})</span>
            </span>
          </li>
        ) : null}
        {challenge ? (
          <li className="flex items-start gap-2">
            <Sigma className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Prove it in the sim:{' '}
              <Link to={`/sim?ch=${encodeURIComponent(challenge.id)}`} className="font-semibold text-primary hover:underline">
                {challenge.label}
              </Link>
            </span>
          </li>
        ) : null}
        <li className="flex items-start gap-2">
          <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">
            Keys <kbd className="rounded border bg-background px-1 font-mono text-[10px]">[</kbd>{' '}
            <kbd className="rounded border bg-background px-1 font-mono text-[10px]">]</kbd> move through the book · chapter {chapter.number} of{' '}
            {BOOKS.find((b) => b.id === 'main')?.chapters.length ?? 18}
          </span>
        </li>
      </ul>
    </section>
  );
}
