import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, BookOpen, Boxes, Check, CheckCheck, Copy, Ham, Hammer, Link2, ListChecks, ScrollText, SquareTerminal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ProgressRing } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { MarkdownArticle } from '@/components/reader/MarkdownArticle';
import { BOOKS } from '@/lib/books';
import { TUTORIAL_BY_ID, TUTORIALS } from '@/lib/tutorials';
import { tutorialUrl } from '@/lib/content';
import { PRACTICE_BY_ID } from '@/lib/ecosystem';
import { progressActions, useProgress } from '@/lib/progress';
import type { TutorialMeta } from '@/types/contracts';
import { chapterHref, CHALLENGE_BY_ID, LAB_BY_ID, labHref, partHref } from '@/lib/crossmap';
import {
  FONT_STEPS,
  copyText,
  formatNumber,
  manifestTutorial,
  portalHref,
  rememberPage,
  resolveAsset,
  scrollToHeading,
  useActiveHeading,
  useBracketKeys,
  useCopy,
  useMarkdown,
  useReaderPrefs,
  useReadDocument,
  useReadingProgress,
  useManifest,
} from '@/lib/reader';
import { Eyebrow, PageIntro, SectionHead } from '@/features/portal/Chrome';
import { MissingContent, Notice, ReaderSkeleton } from '@/features/portal/States';
import { PrefsControls, RailGroup, RailLink, ReaderShell } from '@/features/portal/ReaderShell';
import { ChecklistSummary, LabChecklist, PanelEditor } from '@/features/portal/Worksheets';

interface OutlineRow {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

/**
 * The tutorial reader. Same chrome as the books, plus the three things a build part needs: a step
 * tracker where every `## Step N.M — …` heading is a real checkbox, a copyable run-list of the
 * shell blocks in the part, and the sim challenges this part unlocks.
 */

export default function TutorialReaderPage() {
  const { partId } = useParams();
  const part = partId ? TUTORIAL_BY_ID[partId] : undefined;
  if (!part) return <UnknownPart partId={partId ?? ''} />;
  return <TutorialReader key={part.id} part={part} />;
}

function UnknownPart({ partId }: { partId: string }) {
  return (
    <div className="py-6">
      <PageIntro
        kicker="Tutorial hub · unknown part"
        title="There is no part with that number"
        standfirst={
          <>
            <code className="font-mono text-[13px]">/tutorials/{partId || '—'}</code> is not one of the twelve. They run in order, and each
            one names its own prerequisites.
          </>
        }
      />
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {TUTORIALS.map((t) => (
          <li key={t.id}>
            <Link to={partHref(t.id)} className="panel flex items-center justify-between gap-3 p-4 transition-colors hover:border-primary/60">
              <span className="min-w-0">
                <span className="rule-label block text-[9.5px] text-primary">{t.id}</span>
                <span className="display block truncate text-[0.98rem]">{t.title}</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TutorialReader({ part }: { part: TutorialMeta }) {
  const navigate = useNavigate();
  const progress = useProgress();
  const prefs = useReaderPrefs();
  const { copied, copy } = useCopy();
  const articleRef = React.useRef<HTMLDivElement>(null);
  const [outline, setOutline] = React.useState<OutlineRow[]>([]);
  const onHeadings = React.useCallback((rows: OutlineRow[]) => setOutline(rows), []);

  const { text, state, reload } = useMarkdown(tutorialUrl(part.file));
  const { doc, state: docState } = useReadDocument(text, part.id);
  const { manifest } = useManifest();
  const m = manifestTutorial(manifest, part.id);
  const activeId = useActiveHeading(articleRef);

  const readKey = `part:${part.id}`;
  const storedPct = progress.readPct[readKey] ?? 0;
  const report = React.useCallback((pct: number) => progressActions.setReadPct(`part:${part.id}`, pct), [part.id]);
  const livePct = useReadingProgress(articleRef, report);
  const shownPct = Math.max(livePct, storedPct);

  const index = TUTORIALS.findIndex((t) => t.id === part.id);
  const prev = index > 0 ? TUTORIALS[index - 1] : undefined;
  const next = index >= 0 && index < TUTORIALS.length - 1 ? TUTORIALS[index + 1] : undefined;
  const goPrev = React.useCallback(() => prev && navigate(partHref(prev.id)), [prev, navigate]);
  const goNext = React.useCallback(() => next && navigate(partHref(next.id)), [next, navigate]);
  useBracketKeys(goPrev, goNext);

  React.useEffect(() => {
    rememberPage(partHref(part.id), `${part.id.replace('part-', 'Part ')} · ${part.title}`);
  }, [part.id, part.title]);

  const steps = doc?.steps ?? [];
  const stepIds = steps.map((s) => `step-${s.num}`);
  const doneCount = stepIds.filter((id) => progress.steps[`${part.id}:${id}`]).length;
  const allDone = steps.length > 0 && doneCount === steps.length;

  const commands = doc?.commands ?? [];
  const runList = commands.map((c) => c.code).join('\n');

  const status = (
    <>
      <Badge variant="default" size="sm">
        {part.id.replace('part-', 'Part ')} · {index + 1} of {TUTORIALS.length}
      </Badge>
      {doc?.banner ? (
        <>
          <Badge variant="outline" size="sm" title="Already complete before this part">
            <Check /> {doc.banner.completed}
          </Badge>
          <Badge variant="success" size="sm" title="This part">
            Active {doc.banner.active}
          </Badge>
          <Badge variant="secondary" size="sm" title="Next in the series">
            Next {doc.banner.next} <ArrowRight className="size-3" aria-hidden />
          </Badge>
        </>
      ) : (
        <Badge variant="warn" size="sm">
          status banner not found
        </Badge>
      )}
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <Hammer className="size-3" aria-hidden /> {m?.minutes ?? part.minutes} min
        </span>
        <span>{m?.words ? `${formatNumber(m.words)} words` : 'not measured'}</span>
        <span>{m?.codeLines ? `${formatNumber(m.codeLines)} code lines` : '—'}</span>
        <span aria-live="polite">{Math.round(shownPct)}% read</span>
      </span>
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
      <Tip content="Copy the part as plain markdown">
        <Button variant="ghost" size="icon" className="size-8" aria-label="Copy part markdown" disabled={!text} onClick={() => copy(text ?? '', part.file)}>
          {copied === part.file ? <Check className="size-4 text-secondary" /> : <Copy className="size-4" />}
        </Button>
      </Tip>
      <Tip content="Copy a link that opens this part">
        <Button variant="ghost" size="icon" className="size-8" aria-label="Copy link to this part" onClick={() => copy(portalHref(partHref(part.id)), 'link')}>
          {copied === 'link' ? <Check className="size-4 text-secondary" /> : <Link2 className="size-4" />}
        </Button>
      </Tip>
      {commands.length ? (
        <Tip content="Copy every shell block in this part">
          <Button variant="subtle" size="sm" className="shrink-0" onClick={() => copy(runList, 'cmds')}>
            {copied === 'cmds' ? <Check className="size-4 text-secondary" /> : <SquareTerminal className="size-3.5" />}
            Run-list
          </Button>
        </Tip>
      ) : null}
    </div>
  );

  const rail = (
    <>
      <RailGroup title="The series">
        <ol className="space-y-0.5">
          {TUTORIALS.map((t) => {
            const tSteps = t.id === part.id ? steps.length : 0;
            const tDone = t.id === part.id ? doneCount : 0;
            return (
              <li key={t.id}>
                <RailLink
                  to={partHref(t.id)}
                  active={t.id === part.id}
                  title={`${t.id.replace('part-', '')} · ${t.title}`}
                  meta={t.id === part.id ? `${doneCount}/${steps.length || '—'} steps · ${t.minutes} min` : `${t.labs.join(', ') || 'no lab'} · ${t.minutes} min`}
                  leading={
                    <span className="mt-0.5 font-mono text-[10px] tabular-nums opacity-70">{t.id.replace('part-', '')}</span>
                  }
                  trailing={
                    t.id === part.id && tSteps ? (
                      <span className={tDone === tSteps ? 'text-secondary' : 'text-primary'}>
                        <ProgressRing value={(tDone / tSteps) * 100} size={18} stroke={2.5} label={`${tDone} of ${tSteps} steps ticked`} />
                      </span>
                    ) : (progress.readPct[`part:${t.id}`] ?? 0) > 4 ? (
                      <span className="mt-1.5 block size-1.5 rounded-full bg-primary/70" aria-label="opened" />
                    ) : null
                  }
                />
              </li>
            );
          })}
        </ol>
      </RailGroup>

      <RailGroup title="In this part">
        {docState === 'loading' || !outline.length ? (
          <Skeleton className="h-16 rounded-md" />
        ) : (
          <nav aria-label="Part contents">
            <ul className="space-y-0.5">
              {outline
                .filter((r) => r.level > 1)
                .map((r) => (
                  <li key={r.id}>
                    <RailLink title={r.text} indent={r.level === 3} active={activeId === r.id} onClick={() => scrollToHeading(r.id)} />
                  </li>
                ))}
            </ul>
          </nav>
        )}
      </RailGroup>
    </>
  );

  const aside = (
    <>
      <section className="panel p-4" aria-labelledby="step-tracker">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
              <ListChecks className="size-3.5" aria-hidden /> Step tracker
            </p>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              {steps.length ? `${doneCount} of ${steps.length} ticked` : 'Steps appear once the part is synced'}
            </p>
          </div>
          <span className={doneCount === steps.length && steps.length ? 'text-secondary' : 'text-primary'}>
            <ProgressRing value={steps.length ? (doneCount / steps.length) * 100 : 0} size={40} stroke={4} label={`${doneCount} of ${steps.length} steps done`} />
          </span>
        </div>

        {docState === 'loading' && !steps.length ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-6" />
            <Skeleton className="h-6" />
            <Skeleton className="h-6" />
          </div>
        ) : steps.length ? (
          <>
            <ol className="mt-3 space-y-1.5">
              {steps.map((s) => {
                const key = `${part.id}:step-${s.num}`;
                const isDone = Boolean(progress.steps[key]);
                return (
                  <li key={s.num} className="flex items-start gap-2">
                    <input
                      id={key}
                      type="checkbox"
                      checked={isDone}
                      onChange={() => {
                        progressActions.setStep(key, !isDone);
                        if (!isDone) progressActions.setReadPct(`part:${part.id}`, 100);
                      }}
                      className="mt-0.5 size-3.5 shrink-0 accent-[var(--jade,#186A5E)]"
                    />
                    <label htmlFor={key} className="min-w-0 flex-1 cursor-pointer text-[12.5px] leading-snug">
                      <span className="font-mono text-[10.5px] text-muted-foreground">{s.num}</span>{' '}
                      <span className={isDone ? 'text-muted-foreground line-through decoration-muted-foreground/50' : ''}>{s.title}</span>
                    </label>
                    <Tip content="Jump to this step">
                      <Button variant="ghost" size="icon" className="size-6 shrink-0" aria-label={`Jump to step ${s.num}`} onClick={() => scrollToHeading(s.id)}>
                        <ArrowRight className="size-3.5" />
                      </Button>
                    </Tip>
                  </li>
                );
              })}
            </ol>
            <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-[11.5px]"
                onClick={() => {
                  for (const s of steps) progressActions.setStep(`${part.id}:step-${s.num}`, !allDone);
                }}
              >
                <CheckCheck className="size-3.5" />
                {allDone ? 'Clear all steps' : 'Tick all steps'}
              </Button>
              <Link to="/workbook" className="inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-semibold text-primary hover:border-primary/60">
                <ScrollText className="size-3.5" aria-hidden /> Companion labs
              </Link>
            </div>
          </>
        ) : (
          <p className="mt-3 rounded border border-dashed p-3 text-[11.5px] leading-relaxed text-muted-foreground">
            No <code className="font-mono">## Step N.M —</code> headings were found in {part.file}. If the part is still a stub, that is why:
            write it, run <code className="font-mono">node scripts/sync-content.mjs</code>, reload.
          </p>
        )}
      </section>

      {commands.length ? (
        <section className="panel p-4" aria-labelledby="run-list">
          <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
            <SquareTerminal className="size-3.5" aria-hidden /> Run these commands
          </p>
          <p className="mt-1 text-[11.5px] text-muted-foreground">
            {commands.length} shell block{commands.length === 1 ? '' : 's'} in this part — the same copy button lives on every listing in the
            text.
          </p>
          <ul className="reader-rail mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
            {commands.slice(0, 24).map((c) => (
              <li key={c.id} className="overflow-hidden rounded border bg-background/70">
                {c.section ? <p className="rule-label border-b bg-muted/50 px-2 py-1 text-[9px] text-muted-foreground">{c.section}</p> : null}
                <pre className="max-h-32 overflow-auto px-2 py-1.5 font-mono text-[11px] leading-relaxed text-foreground/90">{c.code}</pre>
                <div className="flex justify-end border-t px-2 py-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 text-[11px]"
                    onClick={() => void copyText(c.code)}
                    aria-label={`Copy ${commands.indexOf(c) + 1}`}
                  >
                    <Copy className="size-3" aria-hidden /> copy
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <SimPanel part={part} />
      <CrossLinkPanel part={part} />
    </>
  );

  return (
    <ReaderShell
      trail={[
        { label: 'Tutorials', to: '/tutorials' },
        { label: part.id.replace('part-', 'Part ') },
        { label: part.title },
      ]}
      railTitle="The series"
      rail={rail}
      aside={aside}
      toolbarRight={toolbarRight}
      progressPct={shownPct}
      scale={prefs.scale}
      measure={prefs.prefs.measure}
      status={status}
      prev={prev ? { label: `${prev.id.replace('part-', 'Part ')} · ${prev.title}`, to: partHref(prev.id) } : null}
      next={next ? { label: `${next.id.replace('part-', 'Part ')} · ${next.title}`, to: partHref(next.id) } : null}
      footer={
        <section className="mt-10" aria-labelledby="part-foot">
          <SectionHead id="part-foot" eyebrow="Where this part came from" title="Sources and next moves" />
          <div className="grid gap-3 sm:grid-cols-2">
            {doc?.panels.length ? (
              <div className="panel p-4">
                <Eyebrow>Worksheet panels</Eyebrow>
                <p className="mt-2 text-[12.5px] text-muted-foreground">This part also carries {doc.panels.length} panel block(s); they are editable here and in the workbook.</p>
                <div className="mt-3 space-y-3">
                  {doc.panels.slice(0, 2).map((p) => (
                    <PanelEditor key={p.id} panel={p} />
                  ))}
                </div>
              </div>
            ) : null}
            {doc?.checklists.length ? (
              <div className="panel p-4">
                <Eyebrow>Checklists in this part</Eyebrow>
                <div className="mt-3 space-y-3">
                  {doc.checklists.slice(0, 2).map((g) => (
                    <div key={g.id}>
                      <LabChecklist group={g} />
                      <ChecklistSummary groups={[g]} />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <Notice tone="ok" title="Before you close the part" className="mt-4">
            <p>
              Every part ends with <code className="font-mono">## Deep Dive &amp; Reference</code> and{' '}
              <code className="font-mono">## Where This Lands In The Website</code>. If your sim score or portal page disagrees with what the
              part promised, that is a bug in the ecosystem — not in you.
            </p>
          </Notice>
        </section>
      }
    >
      <div ref={articleRef}>
        {state === 'loading' || docState === 'loading' ? <ReaderSkeleton lines={12} /> : null}
        {state === 'missing' ? (
          <MissingContent
            what={`“${part.title}” is not in the bundle`}
            where={`website/public/content/tutorials/${part.file}`}
            hint={
              Number(part.id.replace('part-', '')) > 7
                ? 'Parts 08 to 11 are still being written alongside the reference implementation. The hub already lists them, so you can see the shape of the series before the prose lands.'
                : 'The file exists in tutorials/ at the repository root but was not copied into the site.'
            }
            onRetry={reload}
          />
        ) : null}
        {state === 'ready' && doc ? <MarkdownArticle markdown={doc.body} assetRewriter={resolveAsset} onHeadings={onHeadings} /> : null}
      </div>
    </ReaderShell>
  );
}

/* ------------------------------------------------------------------- side panels */

function SimPanel({ part }: { part: TutorialMeta }) {
  const progress = useProgress();
  const challenges = part.challenges.map((id) => CHALLENGE_BY_ID[id]).filter(Boolean);
  return (
    <section className="panel p-4" aria-labelledby="sim-panel">
      <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
        <Boxes className="size-3.5" aria-hidden /> Open this in the sim
      </p>
      {challenges.length ? (
        <ul className="mt-2 space-y-2">
          {challenges.map((c) => {
            const practice = PRACTICE_BY_ID[c.practice];
            const done = progress.simChallenges.includes(c.id);
            const best = progress.simBest[c.id];
            return (
              <li key={c.id}>
                <Link to={`/sim?ch=${encodeURIComponent(c.id)}`} className="rail-item flex items-start gap-2 rounded-md border px-2.5 py-2 text-[12.5px] transition-colors hover:border-primary/60">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">
                      <span className="font-mono text-[10px] text-muted-foreground">{c.id}</span> {c.label}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {practice ? `${practice.id} ${practice.name}` : c.practice}
                      {best !== undefined ? ` · best ${best}` : ''}
                    </span>
                  </span>
                  <Badge variant={done ? 'success' : 'outline'} size="sm" className="shrink-0">
                    {done ? 'cleared' : 'unplayed'}
                  </Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-[12px] text-muted-foreground">
          This part has no mapped challenge — free play covers it. <Link to="/sim" className="font-semibold text-primary hover:underline">Open the grid</Link>.
        </p>
      )}
    </section>
  );
}

function CrossLinkPanel({ part }: { part: TutorialMeta }) {
  const chapters = BOOKS[0]?.chapters ?? [];
  const labs = part.labs.map((id) => LAB_BY_ID[id]).filter(Boolean);
  return (
    <section className="panel p-4" aria-labelledby="cross-panel">
      <Eyebrow>This part maps to</Eyebrow>
      <ul className="mt-2 space-y-1.5 text-[12px]">
        {part.bookChapters.length ? (
          <li className="flex items-start gap-2">
            <BookOpen className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0">
              {part.bookChapters.map((n, i) => {
                const ch = chapters.find((c) => c.number === n);
                return (
                  <span key={n}>
                    {i > 0 ? '; ' : ''}
                    {ch ? (
                      <Link to={chapterHref('main', ch.file)} className="font-semibold text-primary hover:underline">
                        ch. {ch.number} — {ch.title}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">chapter {n}</span>
                    )}
                  </span>
                );
              })}
            </span>
          </li>
        ) : null}
        {labs.length ? (
          <li className="flex items-start gap-2">
            <ScrollText className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              {labs.map((l, i) => (
                <span key={l.id}>
                  {i > 0 ? '; ' : ''}
                  <Link to={labHref(l)} className="font-semibold text-primary hover:underline">
                    {l.id}
                  </Link>{' '}
                  <span className="text-muted-foreground">{l.title}</span>
                </span>
              ))}
            </span>
          </li>
        ) : null}
        <li className="flex items-start gap-2">
          <Ham className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="break-all font-mono text-[11px] text-muted-foreground">tutorials/{part.file}</span>
        </li>
      </ul>
      <p className="mt-3 border-t pt-2 text-[11px] leading-relaxed text-muted-foreground">Stack in this part: {part.stack.join(' · ')}.</p>
    </section>
  );
}
