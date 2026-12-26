import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Boxes,
  Download,
  FileCode2,
  Gauge,
  Hammer,
  Library as LibraryIcon,
  ScrollText,
  Search,
  Timer,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/ui/tabs';
import { ProgressRing } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { BADGES, completionSummary, useProgress, type BadgeId } from '@/lib/progress';
import { ANCHORS, AUTHOR, ECOSYSTEM_STATS, SIX_PRACTICES } from '@/lib/ecosystem';
import { BOOKS } from '@/lib/books';
import { TUTORIALS } from '@/lib/tutorials';
import { LIBRARY_BASE } from '@/lib/content';
import { ARTEFACTS, assetUrl, CHALLENGE_LINKS, chapterHref, challengeHref, docxHref, labHref, partHref, PRACTICE_ROUTES } from '@/lib/crossmap';
import { formatNumber, relativeDay, resumeTarget, useManifest, useProbedAssets, prefersReducedMotion } from '@/lib/reader';
import { ACCENT_BORDER, ACCENT_TEXT, Eyebrow, Kbd, SectionHead, StatStrip } from '@/features/portal/Chrome';
import { CommandText, MissingContent } from '@/features/portal/States';
import type { Practice } from '@/types/contracts';
import type { PracticeRoute } from '@/lib/crossmap';

/**
 * The landing page of the Lumen Learning Portal: the six practices as the spine of the ecosystem,
 * three honest ways in, the real counts from the content manifest, the conductor's own dashboard,
 * and the four artefacts the repository ships. Every number here is either from `lib/ecosystem.ts`
 * (the spec's teaching numbers) or from `content/manifest.json` (measured at build time).
 */

const FIRST_CHAPTER = BOOKS[0]?.chapters[1]?.file ?? BOOKS[0]?.chapters[0]?.file ?? '';
const FIRST_PART = TUTORIALS[0]?.id ?? 'part-00';

export default function HomePage() {
  const { manifest, state: manifestState, reload } = useManifest();
  const [params] = useSearchParams();
  const practiceParam = params.get('practice');

  React.useEffect(() => {
    if (!practiceParam) return;
    const el = document.getElementById(`practice-${practiceParam}`);
    el?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  }, [practiceParam]);

  const docxPaths = BOOKS.map((b) => docxHref(b.docx));
  const probed = useProbedAssets(docxPaths);

  return (
    <div className="pb-6">
      <Hero />

      <section aria-labelledby="practices-head" className="mt-16">
        <SectionHead
          id="practices-head"
          index="01"
          eyebrow="The spine of the whole ecosystem"
          title="Six practices, each with a failure it prevents"
          note="A practice here is a habit with a named failure mode and a subsystem that carries it in code. Every chapter, part, lab and challenge is one row of this table."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/about">The method behind them</Link>
            </Button>
          }
        />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {SIX_PRACTICES.map((practice) => (
            <PracticeCard key={practice.id} practice={practice} route={PRACTICE_ROUTES[practice.id]} />
          ))}
        </div>
      </section>

      <section aria-labelledby="paths-head" className="mt-16">
        <SectionHead
          id="paths-head"
          index="02"
          eyebrow="Choose your door"
          title="Three ways in, depending on what you owe the world"
          note="You do not have to read all eighteen chapters before the code works, and you do not have to build the service before the practice lands. Pick the path that matches the pressure you are under."
        />
        <div className="grid gap-4 lg:grid-cols-12">
          <PathReader />
          <PathEngineer />
          <PathAuditor />
        </div>
      </section>

      <section aria-labelledby="numbers-head" className="mt-16 grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <SectionHead id="numbers-head" index="03" eyebrow="Measured at build time" title="What is actually in this repository" />
          {manifestState === 'loading' ? (
            <Skeleton className="h-28 w-full rounded-lg" />
          ) : manifestState === 'missing' || !manifest ? (
            <MissingContent
              what="The content manifest has not been generated"
              where="website/public/content/manifest.json"
              hint="Counts below fall back to the fixed numbers in the ecosystem spec; chapter and word counts appear after the first sync."
              onRetry={reload}
            />
          ) : null}
          {manifest ? (
            <>
              <StatStrip
                minColumn="8.5rem"
                items={[
                  { label: 'Book 1 chapters', value: String(manifest.books.find((b) => b.id === 'main')?.chapters.length ?? ECOSYSTEM_STATS.bookChapters), hint: 'main-book markdown' },
                  { label: 'Workbook files', value: String(manifest.books.find((b) => b.id === 'workbook')?.chapters.length ?? 7), hint: 'five phases + keys' },
                  { label: 'Tutorial parts', value: String(manifest.tutorials.length), hint: `${formatNumber(ECOSYSTEM_STATS.tutorialLinesOfCode)}+ code lines` },
                  { label: 'Reference docs', value: String(manifest.counts.docs), hint: 'spec, security, runbook' },
                  { label: 'Artwork', value: String(manifest.counts.figures + manifest.counts.cartoons), hint: `${manifest.counts.figures} figures · ${manifest.counts.cartoons} cartoons` },
                  { label: 'Words shipped', value: `${Math.round(manifest.counts.words / 1000)}k`, hint: 'text the browser actually reads' },
                ]}
              />
              <p className="mt-3 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                <Timer className="size-3.5" aria-hidden />
                manifest generated {relativeDay(manifest.generatedAt)} · {new Date(manifest.generatedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC
              </p>
            </>
          ) : (
            <StatStrip
              minColumn="8.5rem"
              items={[
                { label: 'Book 1 chapters', value: String(ECOSYSTEM_STATS.bookChapters) },
                { label: 'Tutorial parts', value: String(ECOSYSTEM_STATS.tutorials) },
                { label: 'Workbook labs', value: String(ECOSYSTEM_STATS.labs) },
                { label: 'Sim challenges', value: String(ECOSYSTEM_STATS.challenges) },
                { label: 'Tables', value: String(ECOSYSTEM_STATS.tables) },
                { label: 'Roles', value: String(ECOSYSTEM_STATS.roles) },
              ]}
            />
          )}
        </div>

        <ConductorDashboard />
      </section>

      <section aria-labelledby="sim-head" className="mt-16">
        <SectionHead
          id="sim-head"
          index="04"
          eyebrow="The Lumen Grid — the one-person company simulator"
          title="Break the company on purpose, in ninety seconds"
          note="Six agent stations on a shophouse floor, work items as glowing cubes, a deterministic gate that refuses what has no owner, and an event deck that deals you prompt injection, a flash sale and a tired operator. Nothing here needs a server, and none of it is a toy: the thresholds are the ones from Book 1."
          action={
            <Button asChild>
              <Link to="/sim">
                Open the Lumen Grid
                <ArrowRight />
              </Link>
            </Button>
          }
        />
        <div className="grid gap-6 panel overflow-hidden lg:grid-cols-12">
          <figure className="relative lg:col-span-5 xl:col-span-4">
            <img
              src={assetUrl('cartoons/conductor.png')}
              alt="A conductor with six robots on a shophouse floor, the Lumen Grid"
              loading="lazy"
              className="h-full min-h-52 w-full object-cover"
            />
            <figcaption className="absolute bottom-0 left-0 right-0 bg-shophouse-midnight/75 px-3 py-2 text-[11px] text-white/85">
              Six stations, one inbox chute, one red-button room. Review capacity: 12 lumens a day.
            </figcaption>
          </figure>
          <div className="flex flex-col gap-4 p-5 lg:col-span-7 xl:col-span-8">
            <p className="prose-book max-w-2xl text-[0.98rem] leading-relaxed text-muted-foreground">
              Every challenge is tied to a practice and to a tutorial part, so the sim is not a distraction from the
              build — it is the same machine seen from above. Score reads:
              <span className="mt-2 block font-mono text-[11.5px] text-foreground">
                outcomes·10 − red-button breaches·100 − uncited answers·15 − abandoned dead-letters·8 − capacity overflow·5
              </span>
            </p>
            <ul className="flex flex-wrap gap-2" aria-label="Sim challenges">
              {CHALLENGE_LINKS.map((ch) => (
                <li key={ch.id}>
                  <Link to={challengeHref(ch)}>
                    <span className="rail-item flex items-center gap-2 rounded-full border bg-card/70 px-3 py-1 text-xs transition-colors hover:border-primary/60 hover:text-primary">
                      <span className="font-mono text-[10px] text-muted-foreground">{ch.id}</span>
                      {ch.label}
                      <span className="rule-label text-[9px] text-muted-foreground">{ch.practice}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-auto flex flex-wrap items-center gap-3 border-t pt-3 text-[11.5px] text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Boxes className="size-3.5" aria-hidden /> React Three Fiber, no external 3D assets
              </span>
              <span className="flex items-center gap-1.5">
                <Gauge className="size-3.5" aria-hidden /> isometric orthographic camera, instanced meshes
              </span>
              <span className="flex items-center gap-1.5">
                <Badge variant="outline">reduced-motion table fallback</Badge>
              </span>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="artefacts-head" className="mt-16">
        <SectionHead
          id="artefacts-head"
          index="05"
          eyebrow="Four artefacts, one authority"
          title="The book, the workbook, the build series and the machine"
          note="All four are built from the same files: docs/ECOSYSTEM-SPEC.md fixes the names, and tools/build-books.mjs turns the same markdown you are reading into the .docx you can print."
        />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {ARTEFACTS.map((a) => (
            <article key={a.key} className="panel flex flex-col p-5">
              <p className="rule-label text-[10px] text-primary">{a.label}</p>
              <h3 className="display mt-1 text-lg leading-snug">{a.title}</h3>
              <p className="mt-2 flex-1 text-[13px] leading-relaxed text-muted-foreground">{a.detail}</p>
              <p className="mt-3 flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
                <FileCode2 className="size-3.5" aria-hidden /> {a.count}
              </p>
              <p className="mt-1 font-mono text-[10.5px] text-muted-foreground/80">{a.source}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button variant="subtle" size="sm" asChild>
                  <Link to={a.to}>
                    Open
                    <ArrowRight />
                  </Link>
                </Button>
                {a.download ? (
                  <DocxButton docx={a.download} ready={probed.ready[docxHref(a.download)]} loading={probed.state === 'loading'} />
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="state-head" className="mt-16 grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SectionHead id="state-head" eyebrow="Read it, fork it, argue with it" title="Static by design" />
          <div className="space-y-3 text-[15px] leading-relaxed text-muted-foreground">
            <p>
              This portal has no server. <code className="font-mono text-[13px]">scripts/sync-content.mjs</code> copies the
              books, tutorials, docs and artwork into <code className="font-mono text-[13px]">website/public/</code> before
              every build, and the pages you just used fetch those copied files at runtime. GitHub Pages serves exactly what
              the repository contains, which is also why your uploads live in IndexedDB and travel as a JSON manifest.
            </p>
            <p>
              Search everything from anywhere with <Kbd>⌘</Kbd> <Kbd>Ctrl</Kbd> + <Kbd>K</Kbd>. Reading position, worksheet
              answers and lab ticks are stored on this device only — nothing is posted anywhere.
            </p>
            <p className="flex flex-wrap items-center gap-2">
              <span className="rule-label text-[10px]">Regenerate the portal content</span>
              <CommandText command="node scripts/sync-content.mjs" />
              <span className="rule-label text-[10px]">build the books</span>
              <CommandText command="node tools/build-books.mjs" />
            </p>
          </div>
        </div>
        <div className="lg:col-span-5">
          <div className="panel cover-strip h-full p-5">
            <p className="rule-label text-[10px] text-muted-foreground">Anchor sentences from the book</p>
            <div className="mt-3 space-y-3">
              {[ANCHORS[0], ANCHORS[1], ANCHORS[5], ANCHORS[9]].map((a) => (
                <AnchorSentence key={a} text={a} />
              ))}
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t pt-3 text-[11.5px]">
              <Link to="/search?q=idempotency" className="flex items-center gap-1.5 font-semibold text-primary hover:underline">
                <Search className="size-3.5" /> Search the ecosystem
              </Link>
              <span aria-hidden>·</span>
              <Link to="/library" className="flex items-center gap-1.5 font-semibold text-primary hover:underline">
                <LibraryIcon className="size-3.5" /> Your library
              </Link>
              <span aria-hidden>·</span>
              <Link to="/upload" className="flex items-center gap-1.5 font-semibold text-primary hover:underline">
                <Download className="size-3.5" /> Upload &amp; export
              </Link>
            </div>
          </div>
        </div>
      </section>

      {manifestState === 'missing' ? null : (
        <p className="mt-10 border-t pt-4 text-[11.5px] text-muted-foreground">
          The portal reads {manifest ? `${manifest.counts.chapters} chapter files, ${manifest.tutorials.length} tutorial parts and ${manifest.counts.docs} reference docs` : 'the files in public/content'} from{' '}
          <code className="font-mono">{LIBRARY_BASE}</code> and <code className="font-mono">content/</code>. Figures and cartoons come from <code className="font-mono">assets/</code>, unchanged.
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------ hero */

function Hero() {
  const main = BOOKS[0];
  return (
    <header className="grid items-start gap-10 pt-2 lg:grid-cols-12">
      <div className="lg:col-span-7 xl:col-span-7">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant="outline">Draft Edition</Badge>
          <span className="eyebrow">Lumen Learning Portal · Singapore</span>
        </div>
        <h1 className="display mt-4 text-[clamp(2.4rem,6vw,4.2rem)] leading-[0.98] tracking-tight">
          The One-Person
          <br />
          Company <span className="text-primary">OS</span>
        </h1>
        <p className="mt-4 max-w-xl text-[1.15rem] leading-relaxed text-muted-foreground">
          Architect, automate and operate an AI-native team of one. Two books, sixteen labs, twelve build parts, a
          reference implementation — and a simulator you are allowed to break.
        </p>
        <p className="display mt-5 max-w-lg border-l-4 border-accent pl-4 text-[1.1rem] leading-snug italic">
          One person. Six roles. Zero unowned sentences.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button size="lg" asChild>
            <Link to={chapterHref('main', FIRST_CHAPTER)}>
              <BookOpen />
              Start reading Book 1
            </Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link to={partHref(FIRST_PART)}>
              <Hammer />
              Build Lumen — Part 00
            </Link>
          </Button>
        </div>
        <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-muted-foreground">
          <span>
            <span className="font-semibold text-foreground">{AUTHOR.name}</span> · {AUTHOR.role}
          </span>
          <span className="flex items-center gap-1.5">
            <Users className="size-3.5" aria-hidden /> {AUTHOR.location}
          </span>
        </p>
        {main ? (
          <dl className="mt-7 grid max-w-xl grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4">
            {[
              { k: 'Chapters', v: String(ECOSYSTEM_STATS.bookChapters) },
              { k: 'Practices', v: String(ECOSYSTEM_STATS.practices) },
              { k: 'Words', v: `${Math.round(ECOSYSTEM_STATS.bookWords / 1000)}k` },
              { k: 'Endpoints', v: String(ECOSYSTEM_STATS.endpoints) },
            ].map((s) => (
              <div key={s.k} className="bg-card/80 px-3 py-2">
                <dt className="rule-label text-[9.5px] text-muted-foreground">{s.k}</dt>
                <dd className="display text-xl leading-tight tabular-nums">{s.v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>

      <div className="lg:col-span-5 xl:col-span-5">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-1">
          <div className="cover-frame relative overflow-hidden rounded-lg bg-shophouse-paper p-3">
            <img
              src={assetUrl('cartoons/book-cover.png')}
              alt="Book cover: a shophouse at night with six glowing windows"
              className="w-full rounded-sm"
              loading="eager"
            />
            <p className="mt-2 flex items-center justify-between gap-2 px-1 pb-1 text-[11px] text-muted-foreground">
              <span className="rule-label text-[9.5px]">Book 1 · cover</span>
              <span className="font-mono">cartoons/book-cover.png</span>
            </p>
          </div>
          <DocRow />
        </div>
      </div>
    </header>
  );
}

function DocRow() {
  const paths = BOOKS.map((b) => docxHref(b.docx));
  const probed = useProbedAssets(paths);
  return (
    <div className="panel p-4">
      <p className="rule-label text-[10px] text-muted-foreground">Print-ready manuscripts</p>
      <ul className="mt-2 space-y-2">
        {BOOKS.map((b, i) => (
          <li key={b.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold">{b.id === 'main' ? 'Book 1 — main manuscript' : 'Book 2 — companion workbook'}</span>
              <span className="block font-mono text-[10.5px] text-muted-foreground">{b.docx.split('/').pop()}</span>
            </span>
            <DocxButton docx={b.docx} ready={probed.ready[paths[i]]} loading={probed.state === 'loading'} compact />
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t pt-2 text-[11px] leading-relaxed text-muted-foreground">
        The .docx is built from the same markdown this reader shows, by <code className="font-mono">tools/build-books.mjs</code>. If it
        is missing, the manuscript has not been compiled yet.
      </p>
    </div>
  );
}

function DocxButton({ docx, ready, loading, compact = false }: { docx: string; ready?: boolean; loading: boolean; compact?: boolean }) {
  const href = docxHref(docx);
  const name = docx.split('/').pop() ?? docx;
  if (loading) {
    return <Skeleton className={compact ? 'h-8 w-24' : 'h-8 w-32'} />;
  }
  if (!ready) {
    return (
      <Tip content={`${name} is not in ${LIBRARY_BASE}/ yet. Build it with \`node tools/build-books.mjs\`, then \`node scripts/sync-content.mjs\`.`}>
        <span className="inline-flex h-8 items-center rounded-md border border-dashed px-3 text-[12px] text-muted-foreground">
          Not built yet
        </span>
      </Tip>
    );
  }
  return (
    <Button variant="subtle" size="sm" asChild className={compact ? 'h-8 shrink-0' : ''}>
      <a href={href} download={name} aria-label={`Download ${name}`}>
        <Download />
        .docx
      </a>
    </Button>
  );
}

function AnchorSentence({ text }: { text: string }) {
  return (
    <p className="display border-l-2 border-accent/70 pl-3 text-[1.02rem] leading-snug italic">“{text}”</p>
  );
}

/* ---------------------------------------------------------------- practice card */

function PracticeCard({ practice, route }: { practice: Practice; route: PracticeRoute }) {
  const accentText = ACCENT_TEXT[practice.accent];
  const border = ACCENT_BORDER[practice.accent];
  return (
    <article id={`practice-${practice.id}`} className={`panel flex scroll-mt-28 flex-col border-l-4 ${border} p-5`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`rule-label text-[10px] ${accentText}`}>
            {practice.id} · {practice.seal}
          </p>
          <h3 className="display mt-1 text-xl leading-snug">{practice.name}</h3>
        </div>
        <span className={`display shrink-0 text-3xl leading-none opacity-25 ${accentText}`} aria-hidden>
          {practice.id}
        </span>
      </div>
      <p className="mt-3 text-[13.5px] leading-relaxed">{practice.definition}</p>
      <p className="mt-3 rounded border bg-background/60 px-3 py-2 text-[12px] leading-relaxed">
        <span className="rule-label text-[9px] text-destructive">Prevents</span>
        <span className="mt-0.5 block text-muted-foreground">{practice.prevents}</span>
      </p>
      <p className="display mt-3 text-[0.98rem] leading-snug italic text-foreground/90">“{practice.anchor}”</p>
      <p className="mt-3 font-mono text-[11px] text-muted-foreground">
        subsystem <span className="text-foreground">`{practice.subsystem}`</span>
      </p>
      <ul className="mt-4 grid grid-cols-2 gap-1.5 border-t pt-3 text-[11.5px]" aria-label={`Cross-references for ${practice.name}`}>
        <CrossChip to={chapterHref('main', route.chapter.file)} icon={<BookOpen className="size-3" />} label={`Book 1 ch. ${route.chapter.number}`} title={route.chapter.title} />
        <CrossChip to={partHref(route.part)} icon={<Hammer className="size-3" />} label={route.part.replace('part-', 'Part ')} title="Tutorial part" />
        <CrossChip to={labHref(route.lab)} icon={<ScrollText className="size-3" />} label={route.lab.id} title={route.lab.title} />
        <CrossChip to={challengeHref(route.challenge)} icon={<Boxes className="size-3" />} label="Sim" title={route.challenge.label} />
      </ul>
    </article>
  );
}

function CrossChip({ to, icon, label, title }: { to: string; icon: React.ReactNode; label: string; title: string }) {
  return (
    <li>
      <Link to={to} title={title} className="flex items-center gap-1.5 rounded border bg-background/70 px-2 py-1 text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary">
        <span className="shrink-0" aria-hidden>
          {icon}
        </span>
        <span className="truncate font-mono text-[10.5px] uppercase tracking-wide">{label}</span>
      </Link>
    </li>
  );
}

/* ---------------------------------------------------------------- start-here paths */

function PathShell({
  span,
  eyebrow,
  title,
  body,
  image,
  alt,
  first,
  links,
}: {
  span: string;
  eyebrow: string;
  title: string;
  body: string;
  image: string;
  alt: string;
  first: { label: string; to: string };
  links: { label: string; to: string }[];
}) {
  return (
    <article className={`panel flex flex-col overflow-hidden ${span}`}>
      <figure className="relative h-32 overflow-hidden">
        <img src={image} alt={alt} loading="lazy" className="h-full w-full object-cover" />
        <figcaption className="rule-label absolute left-3 top-3 rounded bg-shophouse-midnight/75 px-2 py-1 text-[9px] text-white/90">{eyebrow}</figcaption>
      </figure>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="display text-xl leading-snug">{title}</h3>
        <p className="mt-2 flex-1 text-[13.5px] leading-relaxed text-muted-foreground">{body}</p>
        <Button variant="subtle" size="sm" asChild className="mt-4 self-start">
          <Link to={first.to}>
            {first.label}
            <ArrowRight />
          </Link>
        </Button>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-[11.5px]">
          {links.map((l) => (
            <li key={l.to}>
              <Link to={l.to} className="font-medium text-primary/90 hover:underline">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

function PathReader() {
  const main = BOOKS[0];
  return (
    <PathShell
      span="lg:col-span-4"
      eyebrow="Path 1 · the reader"
      title="You want the argument, not the code"
      body="Read Book 1 in order and let each chapter's Four Questions do the work: what it is, why it matters, when to use it and when not to, how it works in practice. Two hours of reading, then the practice is yours to argue with."
      image={assetUrl('cartoons/lumen-receipt.png')}
      alt="A receipt, a lantern bulb and a cat: the lumen unit"
      first={{ label: 'Chapter 1 — why one-person companies break', to: chapterHref('main', main?.chapters[1]?.file ?? '') }}
      links={[
        { label: 'Front matter & cast', to: chapterHref('main', main?.chapters[0]?.file ?? '') },
        { label: 'The appendices', to: chapterHref('main', '17-appendices.md') },
      ]}
    />
  );
}

function PathEngineer() {
  return (
    <PathShell
      span="lg:col-span-5"
      eyebrow="Path 2 · the engineer"
      title="You need it running by Friday"
      body="Go straight to the twelve-part build series and type the whole service: strict TypeScript, Fastify, 21 Postgres tables, the gate engine, the queue with a breaker, the hash-chained ledger, thirty golden questions. Each part ends with verification commands and expected output, so you always know whether it worked."
      image={assetUrl('figures/fig-04-system-architecture.png')}
      alt="The Lumen control plane architecture diagram"
      first={{ label: 'Part 00 — orientation and toolchain', to: partHref('part-00') }}
      links={[
        { label: 'Part 06 — queue & idempotency', to: partHref('part-06') },
        { label: 'Workbook console', to: '/workbook' },
        { label: 'Reference docs', to: '/library?cat=doc' },
      ]}
    />
  );
}

function PathAuditor() {
  return (
    <PathShell
      span="lg:col-span-3"
      eyebrow="Path 3 · the auditor"
      title="Someone must prove it"
      body="Vera Lin asks for artefacts, not stories. Chapters 12, 13 and 15 plus the evidence-bundle commands are the shortest path to a system that can survive a bad quarter."
      image={assetUrl('cartoons/hash-ledger.png')}
      alt="Ledger books chained together with jade links"
      first={{ label: 'Chapter 15 — evidence', to: chapterHref('main', '15-observability-evidence-and-passing-an-audit.md') }}
      links={[
        { label: 'SECURITY.md', to: '/library?doc=security' },
        { label: "Vera's audit challenge", to: challengeHref('ch-7') },
      ]}
    />
  );
}

/* ------------------------------------------------------------- conductor dashboard */

function ConductorDashboard() {
  const progress = useProgress();
  const summary = completionSummary(progress);
  const last = resumeTarget();

  return (
    <section className="panel flex h-fit flex-col gap-4 p-5 lg:col-span-4 xl:col-span-4" aria-labelledby="dashboard-head">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Eyebrow>Conductor&apos;s dashboard</Eyebrow>
          <h3 id="dashboard-head" className="display mt-1 text-xl leading-snug">
            Your own track
          </h3>
        </div>
        <span className="text-primary">
          <ProgressRing value={summary.total} size={56} stroke={5} label={`Programme completion ${summary.total}%`} />
        </span>
      </div>

      <div className="space-y-2">
        {summary.parts.map((p) => (
          <Meter key={p.label} value={p.value} label={p.label} tone={p.value > 66 ? 'success' : p.value > 25 ? 'secondary' : 'primary'} />
        ))}
      </div>

      <ul className="grid grid-cols-3 gap-2 border-t pt-3">
        {(Object.keys(BADGES) as BadgeId[]).map((id) => {
          const earned = progress.badges.includes(id);
          const badge = BADGES[id];
          return (
            <li key={id}>
              <Tip content={`${badge.title} — ${badge.note}`}>
                <span
                  className={`flex flex-col items-center gap-1 rounded-md border px-1.5 py-2 text-center transition-colors ${
                    earned ? 'border-secondary/50 bg-secondary/10 text-secondary' : 'border-dashed text-muted-foreground/70'
                  }`}
                  aria-label={`${badge.title}: ${earned ? 'earned' : 'not yet earned'}`}
                >
                  <BadgeCheck className="size-4" aria-hidden />
                  <span className="rule-label text-[8.5px] leading-tight">{badge.title}</span>
                </span>
              </Tip>
            </li>
          );
        })}
      </ul>

      <div className="rounded-md border bg-background/70 p-3">
        <p className="rule-label text-[9.5px] text-muted-foreground">Resume</p>
        {last ? (
          <>
            <p className="mt-1 text-[13px] font-semibold leading-snug">{last.label}</p>
            <Button variant="subtle" size="sm" asChild className="mt-2">
              <Link to={last.to}>
                Pick up where you stopped
                <ArrowRight />
              </Link>
            </Button>
          </>
        ) : (
          <>
            <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
              Nothing read yet on this device. Start at chapter 1, or let the tutorial series drive.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="subtle" size="sm" asChild>
                <Link to={chapterHref('main', FIRST_CHAPTER)}>Chapter 1</Link>
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <Link to={partHref(FIRST_PART)}>Part 00</Link>
              </Button>
            </div>
          </>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        Last visit {relativeDay(progress.lastSeenAt)} · started {relativeDay(progress.startedAt)} · stored locally, key{' '}
        <code className="font-mono">lumen.portal.progress.v1</code>
      </p>
    </section>
  );
}

export const HOME_SEARCH_HINTS = ['idempotency', 'rope', 'gate', 'quarantine', 'ledger'];
