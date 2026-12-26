import * as React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Boxes, CheckCircle2, ChevronRight, CircleDashed, Clock, Hammer, ScrollText, SquareTerminal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/ui/tabs';
import { Tip } from '@/components/ui/tooltip';
import { BOOKS } from '@/lib/books';
import { CONTENT_BASE, tutorialUrl } from '@/lib/content';
import { ECOSYSTEM_STATS, PRACTICE_BY_ID } from '@/lib/ecosystem';
import { TUTORIALS } from '@/lib/tutorials';
import { useProgress } from '@/lib/progress';
import type { TutorialMeta } from '@/types/contracts';
import { docxHref, LAB_BY_ID, partHref, PRACTICE_ROUTES } from '@/lib/crossmap';
import { fetchPrefix, formatNumber, manifestTutorial, parseBanner, useManifest, type BannerStatus } from '@/lib/reader';
import { Eyebrow, PageIntro, SectionHead, StatStrip } from '@/features/portal/Chrome';
import { CommandText, MissingContent, Notice } from '@/features/portal/States';

/**
 * The tutorial hub: twelve parts that build Lumen, each with the status banner the part itself
 * prints, the real measured size from the content manifest, and the chapter / lab / challenge
 * cross-links from the spec's cross-map. Steps ticked come from the same store the reader writes.
 */

const PHASES: { label: string; note: string; parts: string[] }[] = [
  { label: 'Foundation', note: 'Orientation, scaffold, the 21-table control plane', parts: ['part-00', 'part-01', 'part-02'] },
  { label: 'Contracts', note: 'Owned sentences, deterministic gates, least privilege', parts: ['part-03', 'part-04', 'part-05'] },
  { label: 'Runtime', note: 'Queue with idempotency and a breaker, caged memory, hash ledger', parts: ['part-06', 'part-07'] },
  { label: 'Evidence', note: 'Evals, cost, observability, the injection assault', parts: ['part-08', 'part-09'] },
  { label: 'Graduation', note: 'The API bridge, then ship, operate and hand it over', parts: ['part-10', 'part-11'] },
];

export default function TutorialsPage() {
  const { manifest, state: manifestState, reload } = useManifest();
  const progress = useProgress();
  const [banners, setBanners] = React.useState<Record<string, BannerStatus | 'pending' | null>>({});

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, BannerStatus | 'pending' | null> = {};
      for (const t of TUTORIALS) {
        const head = await fetchPrefix(`${CONTENT_BASE}/tutorials/${t.file}`, 1800);
        next[t.id] = head ? (parseBanner(head) ?? 'pending') : null;
      }
      if (!cancelled) setBanners(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const measured = TUTORIALS.map((t) => manifestTutorial(manifest, t.id)).filter(Boolean).length;
  const totalMinutes = TUTORIALS.reduce((sum, t) => {
    const m = manifestTutorial(manifest, t.id);
    return sum + (m?.minutes ?? t.minutes);
  }, 0);
  const totalWords = TUTORIALS.reduce((sum, t) => sum + (manifestTutorial(manifest, t.id)?.words ?? 0), 0);
  const totalCode = TUTORIALS.reduce((sum, t) => sum + (manifestTutorial(manifest, t.id)?.codeLines ?? 0), 0);

  const stepCount = (partId: string): number => (manifestTutorial(manifest, partId)?.outline ?? []).filter((o) => o.level === 2 && /^Step\s\d/.test(o.text)).length;
  const stepDone = (partId: string): number =>
    (manifestTutorial(manifest, partId)?.outline ?? [])
      .filter((o) => o.level === 2 && /^Step\s(\d+(?:\.\d+)?)/.test(o.text))
      .filter((o) => progress.steps[`${partId}:step-${/^Step\s(\d+(?:\.\d+)?)/.exec(o.text)?.[1] ?? ''}`])
      .length;

  const activeParts = TUTORIALS.filter((t) => stepDone(t.id) > 0);
  const resumePart = activeParts[activeParts.length - 1] ?? TUTORIALS[0];

  return (
    <div className="pb-6">
      <PageIntro
        kicker="Tutorial hub · the build series"
        title={
          <>
            Twelve parts, one <span className="text-primary">reference implementation</span>
          </>
        }
        standfirst="Start with an empty folder, finish with a strict TypeScript service on Fastify, a 21-table PostgreSQL control plane, six governed practice modules, a CLI, an HTTP API, a published portal and a simulator. Every part is written against docs/ECOSYSTEM-SPEC.md and every step ends with commands and their expected output."
        meta={
          <>
            <span className="flex items-center gap-1.5">
              <Clock className="size-3.5" aria-hidden /> {Math.round(totalMinutes / 60)} hours of build time
            </span>
            <span className="flex items-center gap-1.5">
              <BookOpen className="size-3.5" aria-hidden /> {measured}/{TUTORIALS.length} parts measured in the manifest
            </span>
            <span className="flex items-center gap-1.5">
              <SquareTerminal className="size-3.5" aria-hidden /> {formatNumber(totalCode || ECOSYSTEM_STATS.tutorialLinesOfCode)} code lines
            </span>
          </>
        }
        aside={
          <div className="panel p-4">
            <Eyebrow>Resume the series</Eyebrow>
            <p className="display mt-2 text-lg leading-snug">{resumePart.title}</p>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {stepDone(resumePart.id)}/{stepCount(resumePart.id) || '—'} steps ticked ·{' '}
              {(progress.readPct[`part:${resumePart.id}`] ?? 0) > 0 ? `${progress.readPct[`part:${resumePart.id}`]}% scrolled` : 'not opened yet'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" asChild>
                <Link to={partHref(resumePart.id)}>
                  Continue
                  <ArrowRight />
                </Link>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <Link to={partHref('part-00')}>Start at part 00</Link>
              </Button>
            </div>
            <ul className="mt-4 space-y-1.5 border-t pt-3 text-[11.5px] text-muted-foreground">
              <li className="flex items-center gap-2">
                <Boxes className="size-3.5" aria-hidden /> Companion labs live in the{' '}
                <Link to="/workbook" className="font-semibold text-primary hover:underline">
                  workbook console
                </Link>
              </li>
              <li className="flex items-center gap-2">
                <ScrollText className="size-3.5" aria-hidden /> The .docx manuscripts: {' '}
                <a href={docxHref(BOOKS[0]?.docx ?? 'library/main-book.docx')} download className="font-semibold text-primary hover:underline">
                  Book 1
                </a>
                ,{' '}
                <a href={docxHref(BOOKS[1]?.docx ?? 'library/companion-workbook.docx')} download className="font-semibold text-primary hover:underline">
                  Workbook
                </a>
              </li>
            </ul>
          </div>
        }
      />

      {manifestState === 'missing' ? (
        <MissingContent
          what="No tutorial parts are in the bundle"
          where="website/public/content/tutorials/"
          hint="The twelve parts exist in tutorials/ at the repository root; the sync step copies them next to the site. Sizes below show the planned minutes from the table of contents instead."
          onRetry={reload}
          className="mb-10"
        />
      ) : (
        <StatStrip
          minColumn="9rem"
          items={[
            { label: 'Parts synced', value: `${measured} / ${TUTORIALS.length}`, hint: 'part-00 … part-11' },
            { label: 'Prose words', value: totalWords ? formatNumber(totalWords) : '—', hint: 'measured outside code fences' },
            { label: 'Code lines', value: totalCode ? formatNumber(totalCode) : '—', hint: 'byte-identical to app/' },
            { label: 'Total build time', value: `${Math.round(totalMinutes / 60)} h`, hint: `${totalMinutes} min across parts` },
            { label: 'Steps ticked', value: `${Object.values(progress.steps).filter(Boolean).length}`, hint: 'on this device' },
            { label: 'Milestones', value: String(PHASES.length), hint: 'foundation → graduation' },
          ]}
        />
      )}

      <section className="mt-14" aria-labelledby="series-phase-0">
        <SectionHead
          eyebrow="Milestone 1"
          title="Run the whole series from the top"
          note="Parts must be done in order: Part 02's tables are what Part 03's SQL adapter reads, and Part 04's gate engine is what Part 05's orchestrator calls. Nothing is left as an exercise for the reader."
        />

        {PHASES.map((phase, i) => (
          <div key={phase.label} className="mb-10" id={`phase-${phase.label.toLowerCase()}`}>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-dashed pb-2">
              <Eyebrow>Milestone {i + 1}</Eyebrow>
              <h3 className="display text-xl">{phase.label}</h3>
              <p className="text-[12.5px] text-muted-foreground">{phase.note}</p>
              <span className="ml-auto font-mono text-[11px] text-muted-foreground">{phase.parts.length} parts</span>
            </div>
            <ul className="space-y-3">
              {phase.parts.map((partId) => {
                const t = TUTORIALS.find((x) => x.id === partId);
                if (!t) return null;
                const m = manifestTutorial(manifest, t.id);
                return (
                  <PartRow
                    key={partId}
                    t={t}
                    banner={banners[t.id]}
                    stepDone={stepDone(t.id)}
                    stepTotal={stepCount(t.id)}
                    manifestPresent={Boolean(m)}
                    minutes={m?.minutes ?? t.minutes}
                    words={m?.words ?? 0}
                    codeLines={m?.codeLines ?? 0}
                  />
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <Notice tone="info" title="Reading the parts on GitHub instead" className="mb-8">
        <p>
          This hub renders the same markdown the portal ships — no second copy. If a part shows as missing, the file has not been
          written yet: rebuild content with <CommandText command="node scripts/sync-content.mjs" /> after the author commits it.
        </p>
      </Notice>

      <p className="border-t pt-4 text-[11.5px] text-muted-foreground">
        Files live in <code className="font-mono">tutorials/</code> and are mirrored to <code className="font-mono">website/public/content/tutorials/</code>.
        Series index: <code className="font-mono">{tutorialUrl(TUTORIALS[0]?.file ?? 'part-00-introduction.md').replace(CONTENT_BASE, 'public/')}</code>.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        <Button asChild variant="default">
          <Link to={partHref('part-00')}>
            <Hammer />
            Start at part 00
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link to="/books/main">
            <BookOpen />
            Read the book it implements
          </Link>
        </Button>
        <Button asChild variant="subtle">
          <Link to="/search?q=idempotency">
            <CheckCircle2 />
            Search the series
          </Link>
        </Button>
      </div>
    </div>
  );
}

function PartRow({
  t,
  banner,
  stepDone,
  stepTotal,
  manifestPresent,
  minutes,
  words,
  codeLines,
}: {
  t: TutorialMeta;
  banner: BannerStatus | 'pending' | null | undefined;
  stepDone: number;
  stepTotal: number;
  manifestPresent: boolean;
  minutes: number;
  words: number;
  codeLines: number;
}) {
  const route = Object.values(PRACTICE_ROUTES).find((r) => r.part === t.id);
  const practice = route ? PRACTICE_BY_ID[route.practice] : undefined;
  const pct = stepTotal ? Math.round((stepDone / stepTotal) * 100) : 0;

  return (
    <li>
      <Link to={partHref(t.id)} className="group grid gap-4 rounded-lg border bg-card/60 p-4 transition-colors hover:border-primary/50 hover:bg-card md:grid-cols-12">
        <div className="md:col-span-2 flex items-start gap-3">
          <span className="display text-2xl leading-none tabular-nums text-muted-foreground group-hover:text-primary">
            {t.id.replace('part-', '')}
          </span>
          <div className="min-w-0">
            <Badge variant={manifestPresent ? (route ? 'success' : 'secondary') : 'warn'} size="sm" className="mt-1">
              {manifestPresent ? (banner === 'pending' || !banner ? 'in the bundle' : `active: ${banner.active}`) : 'not synced'}
            </Badge>
            {practice ? (
              <p className="rule-label mt-1.5 text-[9px] text-muted-foreground">
                {practice.id} · {practice.name}
              </p>
            ) : null}
          </div>
        </div>

        <div className="min-w-0 md:col-span-7">
          <h4 className="display text-[1.1rem] leading-snug">
            {t.title}
            <ChevronRight className="ml-1 inline size-4 opacity-0 transition-opacity group-hover:opacity-60" aria-hidden />
          </h4>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{t.summary}</p>
          <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground" aria-label={`${t.id} cross-references`}>
            <li className="flex items-center gap-1.5">
              <BookOpen className="size-3.5" aria-hidden />
              {t.bookChapters.length ? (
                t.bookChapters.map((n, i) => {
                  const ch = BOOKS[0]?.chapters.find((c) => c.number === n);
                  return (
                    <span key={n}>
                      {i > 0 ? ', ' : ''}
                      <span className="underline decoration-dotted underline-offset-2">
                        {ch ? ch.title : `Chapter ${n}`}
                      </span>
                    </span>
                  );
                })
              ) : (
                <span>no single chapter</span>
              )}
            </li>
            <li className="flex items-center gap-1.5">
              <ScrollText className="size-3.5" aria-hidden />
              {t.labs.length ? (
                t.labs.map((labId, i) => {
                  const lab = LAB_BY_ID[labId];
                  return (
                    <span key={labId}>
                      {i > 0 ? ', ' : ''}
                      {lab ? (
                        <span className="underline decoration-dotted underline-offset-2">{lab.id}</span>
                      ) : (
                        <span className="underline decoration-dotted underline-offset-2">{labId}</span>
                      )}
                    </span>
                  );
                })
              ) : (
                <span>no lab</span>
              )}
            </li>
            <li className="flex items-center gap-1.5">
              <Boxes className="size-3.5" aria-hidden />
              {t.challenges.length ? t.challenges.join(', ') : 'free play'}
            </li>
          </ul>
        </div>

        <div className="md:col-span-3">
          <div className="flex flex-wrap gap-1.5">
            {banner && banner !== 'pending' ? (
              <>
                <Badge variant="outline" size="sm" title="Completed before this part">
                  <CheckCircle2 className="size-3" aria-hidden /> {banner.completed}
                </Badge>
                <Badge variant="success" size="sm" title="This part">
                  <CircleDashed className="size-3" aria-hidden /> {banner.active}
                </Badge>
                <Badge variant="secondary" size="sm" title="Up next">
                  <ArrowRight className="size-3" aria-hidden /> {banner.next}
                </Badge>
              </>
            ) : (
              <Badge variant={manifestPresent ? 'outline' : 'warn'} size="sm">
                {manifestPresent ? 'banner not found in this file' : `planned · ${t.minutes} min`}
              </Badge>
            )}
          </div>

          <dl className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
            <div>
              <dt className="rule-label text-[8.5px] text-muted-foreground">Time</dt>
              <dd className="font-mono tabular-nums">{minutes} min</dd>
            </div>
            <div>
              <dt className="rule-label text-[8.5px] text-muted-foreground">Words</dt>
              <dd className="font-mono tabular-nums">{words ? formatNumber(words) : '—'}</dd>
            </div>
            <div>
              <dt className="rule-label text-[8.5px] text-muted-foreground">Code</dt>
              <dd className="font-mono tabular-nums">{codeLines ? formatNumber(codeLines) : '—'}</dd>
            </div>
          </dl>

          <div className="mt-2">
            {stepTotal ? (
              <Meter value={pct} label={`${stepDone}/${stepTotal} steps`} tone={pct === 100 ? 'success' : 'primary'} />
            ) : (
              <p className="text-[11px] text-muted-foreground">Step list appears after the part is synced.</p>
            )}
          </div>

          <div className="mt-2 flex flex-wrap gap-1">
            {t.stack.slice(0, 4).map((s) => (
              <Tip key={s} content="Stack used in this part">
                <span className="rounded-full border bg-background/70 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">{s}</span>
              </Tip>
            ))}
          </div>
        </div>
      </Link>
    </li>
  );
}
