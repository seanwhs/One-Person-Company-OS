import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Boxes, CheckCheck, Download, FileCheck2, Filter, Percent, Printer, RotateCcw, ScrollText, SquarePen, Timer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input, Skeleton } from '@/components/ui/input';
import { Meter } from '@/components/ui/tabs';
import { ProgressRing } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tip } from '@/components/ui/tooltip';
import { BOOK_BY_ID, chapterAnchor } from '@/lib/books';
import { chapterUrl, extractOutline, fetchText } from '@/lib/content';
import { ECOSYSTEM_STATS } from '@/lib/ecosystem';
import { LABS, chapterHref, labHref } from '@/lib/crossmap';
import { answerKeyLabs, exportWorkbookJson, importProgress, labStoreKey, readProgressSnapshot, useLabData, type LabDoc } from '@/lib/workbookState';
import { useProgress } from '@/lib/progress';
import { extractChecklists, extractPanels, formatNumber, relativeDay, useManifest } from '@/lib/reader';
import { Eyebrow, PageIntro, SectionHead } from '@/features/portal/Chrome';
import { CommandText, MissingContent, Notice } from '@/features/portal/States';
import { LabChecklist, PanelEditor } from '@/features/portal/Worksheets';

/**
 * The workbook console. It does not restate the labs: it reads the workbook markdown the repository
 * ships, pulls every `::: panel` worksheet and every `- [ ]` checklist item out of it, and gives them
 * one interactive grid per phase with autosave, a completion ring per lab, a computed self-assessment
 * against the answer keys, and an export you can commit.
 */

const WORKBOOK = BOOK_BY_ID['workbook'];

export default function WorkbookPage() {
  const [params] = useSearchParams();
  const progress = useProgress();
  const { manifest, state: manifestState } = useManifest();
  const [docs, setDocs] = React.useState<LabDoc[] | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [nonce, setNonce] = React.useState(0);
  const [filter, setFilter] = React.useState('');
  const wantLab = params.get('lab');

  const files = WORKBOOK?.chapters ?? [];

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      const out: LabDoc[] = [];
      for (const ch of files) {
        const md = await fetchText(chapterUrl('workbook', ch.file));
        if (md === null) {
          out.push({ file: ch.file, title: ch.title, section: ch.section, number: ch.number, minutes: ch.minutes, panels: [], checklists: [], headings: [], present: false });
          continue;
        }
        out.push({
          file: ch.file,
          title: ch.title,
          section: ch.section,
          number: ch.number,
          minutes: ch.minutes,
          panels: extractPanels(md, ch.file),
          checklists: extractChecklists(md, ch.file),
          headings: extractOutline(md).map((r) => r.text),
          present: true,
        });
      }
      if (!cancelled) {
        setDocs(out);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [files, nonce]);

  const answerKeys = docs?.find((d) => d.file === '06-answer-keys.md');
  const keyLabs = React.useMemo(() => answerKeyLabs(answerKeys?.headings ?? []), [answerKeys]);

  const score = useLabData(docs ?? []);

  const needle = filter.trim().toLowerCase();
  const phases = (docs ?? []).filter((d) => d.number > 0 && d.file !== '06-answer-keys.md');
  const visible = (d: LabDoc) =>
    !needle ||
    `${d.title} ${d.section} ${d.panels.map((p) => p.title).join(' ')} ${d.checklists.map((c) => c.heading + ' ' + c.items.map((i) => i.text).join(' ')).join(' ')}`
      .toLowerCase()
      .includes(needle);

  const allPanels = (docs ?? []).reduce((n, d) => n + d.panels.length, 0);
  const allItems = (docs ?? []).reduce((n, d) => n + d.checklists.reduce((m, g) => m + g.items.length, 0), 0);
  const presentFiles = (docs ?? []).filter((d) => d.present).length;

  return (
    <div className="pb-6">
      <PageIntro
        kicker="Companion workbook · lab console"
        title={
          <>
            Do the labs. <span className="text-secondary">Break the system on purpose.</span> Keep the receipts.
          </>
        }
        standfirst="Sixteen labs in five phases. This console reads the workbook's own markdown, so every worksheet and checklist item you see here is one the book actually prints. Your answers save to this device as you type — nothing is uploaded, and the answer keys stay behind their own chapter until you want them."
        meta={
          <>
            <span className="flex items-center gap-1.5">
              <SquarePen className="size-3.5" aria-hidden /> {loading ? 'scanning…' : `${allPanels} worksheets · ${allItems} checklist items`}
            </span>
            <span className="flex items-center gap-1.5">
              <FileCheck2 className="size-3.5" aria-hidden /> {presentFiles}/{files.length} workbook files in the bundle
            </span>
            <span className="flex items-center gap-1.5">
              <Timer className="size-3.5" aria-hidden /> {files.reduce((s, f) => s + f.minutes, 0)} minutes of lab time
            </span>
          </>
        }
        aside={
          <ConsoleControls docs={docs ?? []} score={score} onReset={() => setNonce((n) => n + 1)} />
        }
      />

      {manifestState === 'missing' && !loading ? (
        <MissingContent
          what="The workbook has not been synced into the site"
          where="website/public/content/books/workbook/"
          hint="Five phase files plus the answer keys. Until they are copied, this console can show the lab index (which is fixed) but no worksheets to fill."
          onRetry={() => setNonce((n) => n + 1)}
          className="mb-8"
        />
      ) : null}

      {loading ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-56 rounded-lg" />
          ))}
        </div>
      ) : null}

      {!loading && docs ? (
        <>
          <section aria-labelledby="lab-index-head" className="mb-12">
            <SectionHead
              id="lab-index-head"
              eyebrow="The sixteen labs"
              title="Lab index, with your own completion state"
              note="Ids are canonical (Lab 0 … Lab 15) because the book, the tutorials and the simulator all quote them. Tick a box in any card below and the ring here moves."
            />
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {LABS.map((lab) => {
                const group = docs.flatMap((d) => d.checklists).find((g) => g.id === lab.id);
                const done = group ? (progress.labs[labStoreKey(group)] ?? []).length : 0;
                const total = group?.items.length ?? 0;
                const pctVal = total ? Math.round((done / total) * 100) : 0;
                const hasAnswers = keyLabs.has(lab.id);
                return (
                  <li key={lab.id}>
                    <Link
                      to={labHref(lab)}
                      id={`lab-anchor-${lab.id.replace(/\s+/g, '-')}`}
                      className="panel flex items-start gap-3 p-3.5 transition-colors hover:border-secondary/60"
                    >
                      <span className={done && total && done === total ? 'text-secondary' : 'text-primary'}>
                        <ProgressRing value={pctVal} size={34} stroke={3} label={`${lab.id} ${pctVal}% complete`} />
                      </span>
                      <span className="min-w-0">
                        <span className="rule-label block text-[9.5px] text-muted-foreground">{lab.id} · {lab.file.replace('-phase-', ' / ')}</span>
                        <span className="block text-[13px] font-semibold leading-snug">{lab.title}</span>
                        <span className="mt-1 block text-[11px] text-muted-foreground">
                          {total ? `${done}/${total} items ticked` : 'checklist not in the synced file yet'} ·{' '}
                          {hasAnswers ? 'worked answers in ch. 6' : 'answers pending'}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="console-head">
            <SectionHead
              id="console-head"
              index="01"
              eyebrow="The console"
              title="Worksheets and checklists, phase by phase"
              note="Everything here is the workbook's own content, extracted from the markdown. Type in a panel and it autosaves; tick an item and the lab ring moves; export the whole thing as JSON when you want it as an artefact."
              action={
                <div className="relative w-56">
                  <Filter className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter labs, panels, items…"
                    aria-label="Filter the workbook console"
                    className="h-9 pl-8 text-[13px]"
                  />
                </div>
              }
            />

            <Tabs defaultValue={wantLab ? 'all' : String(phases[0]?.number ?? 1)} className="w-full">
              <div className="reader-rail -mx-1 max-w-full overflow-x-auto px-1 pb-1">
            <TabsList aria-label="Workbook phases" className="w-max">
                <TabsTrigger value="all">All phases</TabsTrigger>
                {phases.map((d) => (
                  <TabsTrigger key={d.file} value={String(d.number)}>
                    {d.section}
                    <span className="ml-1.5 font-mono text-[10px] opacity-70">{d.panels.length + d.checklists.length}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

              <TabsContent value="all">
                <PhaseGrid docs={phases.filter(visible)} keyLabs={keyLabs} />
              </TabsContent>
              {phases.map((d) => (
                <TabsContent key={d.file} value={String(d.number)}>
                  <PhaseDoc doc={d} keyLabs={keyLabs} />
                </TabsContent>
              ))}
            </Tabs>
          </section>

          <SelfAssessment docs={docs} score={score} keyLabs={keyLabs} />

          <section className="mt-14 grid gap-4 lg:grid-cols-3" aria-labelledby="sources-head">
            <SectionHead className="lg:col-span-3" id="sources-head" eyebrow="Sources" title="Where these files come from" />
            {(docs ?? []).map((d) => (
              <article key={d.file} className="panel p-4">
                <p className="rule-label text-[9.5px] text-muted-foreground">
                  {d.present ? 'synced' : 'missing'} · {d.section}
                </p>
                <h3 className="display mt-1 text-[1.05rem] leading-snug">{d.title}</h3>
                <p className="mt-1.5 font-mono text-[11px] break-all text-muted-foreground">
                  books/src/workbook/{d.file}
                </p>
                <p className="mt-2 text-[12px] text-muted-foreground">
                  {d.panels.length} panel{d.panels.length === 1 ? '' : 's'} · {d.checklists.length} checklist group
                  {d.checklists.length === 1 ? '' : 's'} · {d.minutes} min
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="subtle" size="sm" asChild>
                    <Link to={chapterHref('workbook', d.file)}>
                      <ScrollText />
                      Open in reader
                    </Link>
                  </Button>
                  <Tip content={`Anchor: #${chapterAnchor(d.file)}`}>
                    <span className="inline-flex h-8 items-center rounded-md border border-dashed px-2 font-mono text-[10.5px] text-muted-foreground">
                      {d.present ? 'in bundle' : 'not synced'}
                    </span>
                  </Tip>
                </div>
              </article>
            ))}
          </section>

          <p className="mt-10 border-t pt-4 text-[11.5px] leading-relaxed text-muted-foreground">
            The console reads <code className="font-mono">content/books/workbook/*.md</code>. If a lab is missing, the author has written
            a heading we do not parse — re-sync with <CommandText command="node scripts/sync-content.mjs" /> or open the file in the reader to see it
            as printed. Manifest workbook files: {formatNumber(manifest?.books.find((b) => b.id === 'workbook')?.chapters.length ?? 0)} · generated{' '}
            {relativeDay(manifest?.generatedAt ?? null)}.
          </p>
        </>
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- sub-blocks */

function PhaseGrid({ docs, keyLabs }: { docs: LabDoc[]; keyLabs: Set<string> }) {
  if (!docs.length) {
    return <p className="panel-quiet p-6 text-sm text-muted-foreground">No phase file matches the current filter.</p>;
  }
  return (
    <div className="space-y-10">
      {docs.map((d) => (
        <PhaseDoc key={d.file} doc={d} keyLabs={keyLabs} />
      ))}
    </div>
  );
}

function PhaseDoc({ doc, keyLabs }: { doc: LabDoc; keyLabs: Set<string> }) {
  const progress = useProgress();
  if (!doc.present) {
    return (
      <div id={`phase-${doc.number}`} className="mb-6">
        <MissingContent
          what={`${doc.section} is not in the bundle`}
          where={`website/public/content/books/workbook/${doc.file}`}
          hint={`This phase should carry ${doc.file.replace(/^\d+-/, '').replace(/\.md$/, '')} content — labs and worksheets are listed in the index above.`}
        />
      </div>
    );
  }
  const items = doc.checklists.reduce((n, g) => n + g.items.length, 0);
  const done = doc.checklists.reduce((n, g) => n + (progress.labs[labStoreKey(g)] ?? []).length, 0);
  const filled = doc.panels.filter((p) => {
    const v = progress.fields[`wb:panel:${p.id}`];
    return Boolean(v && v.trim() && v.trim() !== p.body.trim());
  }).length;

  return (
    <section id={`phase-${doc.number}`} className="scroll-mt-32" aria-label={doc.title}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3 border-b pb-2">
        <div>
          <Eyebrow>
            {doc.section} · {doc.file}
          </Eyebrow>
          <h3 className="display mt-1 text-xl">{doc.title}</h3>
        </div>
        <div className="flex items-center gap-3 text-[11.5px] text-muted-foreground">
          <span className="font-mono">
            {done}/{items} items · {filled}/{doc.panels.length} worksheets
          </span>
          <Meter className="w-32" value={items ? (done / items) * 100 : 0} tone="secondary" />
          <Button variant="ghost" size="sm" asChild className="h-7">
            <Link to={chapterHref('workbook', doc.file)}>
              Read it
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>

      {items === 0 && doc.panels.length === 0 ? (
        <Notice tone="warn" title="No parseable exercises in this file">
          <p>
            The console looks for <code className="font-mono">::: panel title="…"</code> blocks and <code className="font-mono">- [ ]</code> items under a heading.
            This file is prose only — usually the front matter, which explains the rules instead of exercising them.
          </p>
        </Notice>
      ) : (
        <>
          {doc.checklists.length ? (
            <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {doc.checklists.map((g) => (
                <div key={g.id} id={g.id === 'all' ? undefined : `lab-anchor-${g.id.replace(/\s+/g, '-')}`}>
                  <LabChecklist group={g} />
                  <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                    <span>heading:</span>
                    <code className="font-mono break-all">{g.heading}</code>
                    {keyLabs.has(g.id) ? (
                      <Badge variant="success" size="sm">
                        worked answer available
                      </Badge>
                    ) : null}
                  </p>
                </div>
              ))}
            </div>
          ) : null}
          {doc.panels.length ? (
            <div className="mt-4 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {doc.panels.map((p) => (
                <PanelEditor key={p.id} panel={p} />
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function ConsoleControls({ docs, score, onReset }: { docs: LabDoc[]; score: ReturnType<typeof useLabData>; onReset: () => void }) {
  const [status, setStatus] = React.useState<string | null>(null);

  const download = (): void => {
    const json = exportWorkbookJson(docs);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lumen-workbook-progress.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatus(`Wrote lumen-workbook-progress.json · ${formatNumber(json.length)} bytes`);
  };

  return (
    <div className="panel space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Eyebrow>Your self-assessment</Eyebrow>
          <p className="display mt-1 text-2xl leading-none tabular-nums">{score.total}%</p>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {score.band} · {score.doneItems}/{score.totalItems} lab items · {score.filledPanels}/{score.totalPanels} worksheets written
          </p>
        </div>
        <span className="text-secondary">
          <ProgressRing value={score.total} size={52} stroke={4} label={`Self-assessment ${score.total}%`} />
        </span>
      </div>

      <ul className="space-y-1.5 border-t pt-3">
        {score.parts.map((p) => (
          <li key={p.label}>
            <Meter value={p.value} label={p.label} tone={p.value > 66 ? 'success' : 'primary'} />
            <p className="mt-0.5 text-[10.5px] text-muted-foreground">{p.hint}</p>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap gap-2 border-t pt-3">
        <Button size="sm" variant="subtle" onClick={download}>
          <Download />
          Export progress
        </Button>
        <Button size="sm" variant="ghost" onClick={() => window.print()}>
          <Printer />
          Print summary
        </Button>
        <Dialog>
          <DialogTrigger asChild>
            <Button size="sm" variant="ghost" className="text-destructive">
              <RotateCcw />
              Clear workbook
            </Button>
          </DialogTrigger>
          <DialogContent title="Clear the workbook answers" description="This removes only the workbook's own entries — tutorial steps, reading positions and sim scores stay.">
            <DialogBody>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {score.filledPanels} worksheet answers and {score.doneItems} checklist ticks are stored in{' '}
                <code className="font-mono">lumen.portal.progress.v1</code>. Export first if you want a copy — this cannot be undone.
              </p>
              <div className="mt-4 flex gap-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    importProgress(readProgressSnapshot(), { clearWorkbook: true });
                    onReset();
                    setStatus('Workbook answers cleared on this device.');
                  }}
                >
                  <RotateCcw />
                  Yes, clear them
                </Button>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm">
                    Keep my answers
                  </Button>
                </DialogTrigger>
              </div>
            </DialogBody>
          </DialogContent>
        </Dialog>
      </div>

      {status ? <p className="text-[11.5px] text-secondary" aria-live="polite">{status}</p> : null}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Autosave is per keystroke pause; nothing leaves the browser. The printed manuscript is{' '}
        <a className="font-semibold text-primary hover:underline" href="#/books/workbook">
          in the reader
        </a>{' '}
        and as <code className="font-mono">companion-workbook.docx</code>.
      </p>
    </div>
  );
}

function SelfAssessment({ docs, score, keyLabs }: { docs: LabDoc[]; score: ReturnType<typeof useLabData>; keyLabs: Set<string> }) {
  const progress = useProgress();
  const perPhase = docs
    .filter((d) => d.present && d.checklists.length + d.panels.length > 0)
    .map((d) => {
      const items = d.checklists.reduce((n, g) => n + g.items.length, 0);
      const done = d.checklists.reduce((n, g) => n + (progress.labs[labStoreKey(g)] ?? []).length, 0);
      return { label: d.section, items, done, file: d.file };
    });

  return (
    <section className="mt-14 grid gap-6 lg:grid-cols-12" aria-labelledby="rubric-head">
      <div className="lg:col-span-8">
        <SectionHead
          id="rubric-head"
          index="02"
          eyebrow="Answer keys and the rubric"
          title="What the book will grade you on"
          note="Chapter 6 of the workbook carries the worked answers and the rubric. The bands below are computed by the portal from what you have actually stored, so you can see the difference between reading a lab and doing one."
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="panel p-4">
            <p className="rule-label text-[9.5px] text-muted-foreground">Rubric bands</p>
            <ol className="mt-2 space-y-2 text-[12.5px]">
              {[
                { band: 'Conductor', need: 85, note: 'Every lab ticked, every worksheet written in your own words, evidence exported.' },
                { band: 'Operator', need: 65, note: 'You ran the drills and can show the outputs.' },
                { band: 'Builder', need: 40, note: 'Mechanical parts done; the failure-mode labs are still ahead.' },
                { band: 'Apprentice', need: 1, note: 'You started. That is the hardest lab.' },
              ].map((b) => (
                <li key={b.band} className="flex items-start justify-between gap-3 rounded border bg-background/60 px-3 py-2">
                  <span>
                    <span className="block font-semibold">{b.band}</span>
                    <span className="block text-[11.5px] text-muted-foreground">{b.note}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">≥{b.need}%</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="panel p-4">
            <p className="rule-label text-[9.5px] text-muted-foreground">Phase progress</p>
            <ul className="mt-2 space-y-2">
              {perPhase.length ? (
                perPhase.map((p) => (
                  <li key={p.file}>
                    <Meter value={p.items ? (p.done / p.items) * 100 : 0} label={`${p.label} · ${p.done}/${p.items} items`} tone="secondary" />
                  </li>
                ))
              ) : (
                <li className="text-[12px] text-muted-foreground">Nothing synced to measure yet.</li>
              )}
            </ul>
            <p className="mt-3 border-t pt-2 text-[11.5px] leading-relaxed text-muted-foreground">
              {keyLabs.size ? (
                <>
                  Worked answers are available for {keyLabs.size} lab group{keyLabs.size === 1 ? '' : 's'} in{' '}
                  <code className="font-mono">06-answer-keys.md</code>.
                </>
              ) : (
                <>The answer-keys chapter has not been synced yet, so this console cannot tell you which labs have worked solutions.</>
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="lg:col-span-4">
        <div className="panel h-fit p-4">
          <Eyebrow>Reading the book instead</Eyebrow>
          <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
            The reader shows the same files with the printed worksheets inline, and the right rail carries the live fields for whichever
            phase you are in.
          </p>
          <ul className="mt-3 space-y-2 text-[12.5px]">
            <li className="flex items-center gap-2">
              <CheckCheck className="size-3.5 text-secondary" aria-hidden />
              <Link to={chapterHref('workbook', '00-front-matter.md')} className="font-semibold text-primary hover:underline">
                Rules, materials, the lumen ledger
              </Link>
            </li>
            <li className="flex items-center gap-2">
              <Boxes className="size-3.5" aria-hidden />
              <Link to="/sim" className="font-semibold text-primary hover:underline">
                {ECOSYSTEM_STATS.challenges} sim challenges
              </Link>
              <span className="font-mono text-[11px] text-muted-foreground">({progress.simChallenges.length} cleared)</span>
            </li>
            <li className="flex items-center gap-2">
              <Percent className="size-3.5" aria-hidden />
              <span className="text-muted-foreground">Score band {score.band} at {score.total}%</span>
            </li>
          </ul>
          <p className="mt-3 border-t pt-2 text-[11px] text-muted-foreground">
            Total programme completion including the tutorial series:{' '}
            <span className="font-mono text-foreground">{score.programme}%</span>
          </p>
        </div>
      </div>
    </section>
  );
}
