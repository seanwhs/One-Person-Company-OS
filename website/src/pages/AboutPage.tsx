import * as React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Boxes, Building2, Compass, FileText, Hammer, Layers, Library as LibraryIcon, Map, Quote, ScrollText, Tag } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DOCS_INDEX } from '@/lib/tutorials';
import { AUTHOR, ECOSYSTEM_STATS, GROUND_RULES, SIX_PRACTICES, SIX_ROLES } from '@/lib/ecosystem';
import { LABS, assetUrl } from '@/lib/crossmap';
import { ARTWORK, ARTWORK_SUMMARY, loadArchive, type ArchiveManifest, type ArtworkEntry } from '@/lib/artwork';
import { formatNumber } from '@/lib/reader';
import { formatBytes } from '@/lib/library';
import { useCatalogue } from '@/lib/catalogue';
import { ACCENT_TEXT, Eyebrow, PageIntro, SectionHead, StatStrip } from '@/features/portal/Chrome';
import { Notice } from '@/features/portal/States';

/**
 * About the author, the method, the repository and the pictures: everything a reader needs in order
 * to decide whether to trust the rest of the site, plus the artwork credits with their provenance.
 */

const FOUR_QUESTIONS: { q: string; body: string }[] = [
  {
    q: 'What it is',
    body: 'The definition, in plain English, in the sentence where the term first appears. No term is explained with another term you have not met yet.',
  },
  {
    q: 'Why it matters',
    body: 'The failure it prevents and the number it moves. If a concept cannot be tied to something breaking, it does not get a chapter.',
  },
  {
    q: 'When to use it — and when not to',
    body: 'The conditions, and the honest counter-conditions. Every practice in this kit has a case where it is the wrong tool, and the book says which.',
  },
  {
    q: 'How it works in practice',
    body: 'Runnable code, a command, an artefact you can hold. The Four Questions end with something you can do in the next hour.',
  },
];

const REPO_ROWS: { path: string; what: string; to?: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { path: 'books/src/main-book/', what: `${ECOSYSTEM_STATS.bookChapters} chapter files of Book 1 — the same markdown the reader renders and the .docx is built from`, to: '/books/main', icon: BookOpen },
  { path: 'books/src/workbook/', what: '7 workbook files: five phases of labs, plus worked answer keys and the rubric', to: '/workbook', icon: ScrollText },
  { path: 'tutorials/', what: `${ECOSYSTEM_STATS.tutorials} build parts, 4–7 steps each, with verification commands and expected output`, to: '/tutorials', icon: Hammer },
  { path: 'app/', what: 'The Lumen reference implementation: Fastify 5, Drizzle, 21 tables, the gate engine, the queue, tests', icon: Building2 },
  { path: 'website/', what: 'This portal, plus the Lumen Grid simulator in React Three Fiber', to: '/sim', icon: Boxes },
  { path: 'data/fixtures/', what: 'The shared sample universe: sentences, roles, tool registry, work items, golden questions', icon: Layers },
  { path: 'docs/', what: `${DOCS_INDEX.length} reference documents, with ECOSYSTEM-SPEC.md as the authority every other file defers to`, to: '/library?cat=doc', icon: FileText },
  { path: 'assets/', what: `${ARTWORK_SUMMARY.total} artworks listed in assets/README.md with their provenance`, to: '/library?cat=comic', icon: Map },
  { path: 'gates/', what: 'The gate specs the books and tutorials quote verbatim: ship, payout, memory-write', icon: Tag },
];

export default function AboutPage() {
  const [kind, setKind] = React.useState<'all' | 'cartoon' | 'figure' | 'reused'>('all');
  const [archive, setArchive] = React.useState<ArchiveManifest | null>(null);
  const [plate, setPlate] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState('');
  const { items } = useCatalogue();

  React.useEffect(() => {
    let alive = true;
    void loadArchive().then((m) => {
      if (alive) setArchive(m);
    });
    return () => {
      alive = false;
    };
  }, []);

  const rows = ARTWORK.filter((a) => {
    if (kind === 'cartoon' && a.kind !== 'cartoon') return false;
    if (kind === 'figure' && a.kind !== 'figure') return false;
    if (kind === 'reused' && a.origin !== 'reused') return false;
    const q = query.trim().toLowerCase();
    return !q || `${a.path} ${a.caption} ${a.alt} ${a.usedIn.join(' ')} ${a.madeBy} ${a.origin}`.toLowerCase().includes(q);
  });

  return (
    <div className="pb-6">
      <PageIntro
        kicker="About · the author, the method, the material"
        title={
          <>
            Written and built by <span className="text-primary">{AUTHOR.name}</span>
          </>
        }
        standfirst={AUTHOR.bio[0]}
        meta={
          <>
            <span>{AUTHOR.role}</span>
            <span>{AUTHOR.location}</span>
            <Badge variant="outline" size="sm">
              Draft Edition
            </Badge>
          </>
        }
        aside={
          <figure className="figure-frame overflow-hidden">
            <img
              src={assetUrl('figures/fig-01-four-questions.png')}
              alt="The Four-Question loop: what it is, why it matters, when to use it, how it works in practice"
              className="w-full"
              loading="lazy"
            />
            <figcaption className="border-t bg-card/70 px-3 py-2 text-[11.5px] text-muted-foreground">
              Figure A-1. Every major concept in both books passes through these four headings, in this order.
            </figcaption>
          </figure>
        }
      />

      <section aria-labelledby="method-head" className="mb-14">
        <SectionHead
          id="method-head"
          index="01"
          eyebrow="The Four-Question method"
          title="No concept arrives without four headings"
          note="Written for a smart reader who is not a mind-reader: dummies-friendly, thorough, verbose on hard ideas, tight on simple ones, and never leaving an exercise to the reader."
        />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {FOUR_QUESTIONS.map((f, i) => (
            <article key={f.q} className="panel flex flex-col p-5">
              <p className="rule-label text-[9.5px] text-primary">Question {i + 1}</p>
              <h3 className="display mt-1 text-lg leading-snug">{f.q}</h3>
              <p className="mt-2 flex-1 text-[13px] leading-relaxed text-muted-foreground">{f.body}</p>
            </article>
          ))}
        </div>
        <p className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
          <Quote className="size-3.5" aria-hidden />
          Chapters also carry a vignette from the same cast, one or more listings, a table, a figure, and a
          <span className="font-mono text-[11.5px]">::: callout type=key</span> block with exactly five bullets — the shape a
          reader learns to expect.
        </p>
      </section>

      <section aria-labelledby="author-head" className="mb-14 grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SectionHead id="author-head" index="02" eyebrow="Who wrote this" title={AUTHOR.name} note={AUTHOR.bio[1]} />
          <div className="space-y-4">
            <div className="panel p-5">
              <Eyebrow>Credentials</Eyebrow>
              <ul className="mt-2 space-y-1.5 text-[13.5px]">
                {AUTHOR.credentials.map((c) => (
                  <li key={c} className="flex items-start gap-2">
                    <span className="mt-1.5 inline-block size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                    {c}
                  </li>
                ))}
              </ul>
              <p className="mt-4 border-t pt-3 text-[13px] leading-relaxed text-muted-foreground">{AUTHOR.bio[2]}</p>
            </div>
            <ol className="relative space-y-4 border-l pl-5">
              {AUTHOR.timeline.map((t) => (
                <li key={t.period} className="relative">
                  <span className="absolute -left-[1.42rem] top-1.5 size-2 rounded-full bg-accent" aria-hidden />
                  <p className="text-[13.5px] font-semibold">{t.period}</p>
                  <p className="text-[12.5px] leading-relaxed text-muted-foreground">{t.entry}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div className="lg:col-span-5">
          <div className="panel h-fit p-5">
            <Eyebrow>What he works on</Eyebrow>
            <ul className="mt-3 space-y-2 text-[13px]">
              {AUTHOR.focus.map((f) => (
                <li key={f} className="rounded border bg-background/60 px-3 py-2 leading-snug">
                  {f}
                </li>
              ))}
            </ul>
            <div className="mt-4 border-t pt-3">
              <Eyebrow>The cast, recurring</Eyebrow>
              <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
                Kai Chen (architect, Meridian Studio) · Mei Tan (keeper of the gates) · Adrian Lim (design studio) · Maya Tan (NotifyHub) ·
                Weni Arifin (Jakarta, zero dollars) · Vera Lin (Director of Information Security, wants evidence) · Damian Koh (Northstar
                Automations, sells velocity) · Uncle Seng Huat · Auntie Lim · Siti · Rizal · Farah · Priya. They are case characters, not a
                novel: one short vignette per chapter, then the practice.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="rules-head" className="mb-14">
        <SectionHead
          id="rules-head"
          index="03"
          eyebrow="Ground rules"
          title="Four sentences that do not change"
          note="The lumen, the red button, the rope, the ledger. Everything else in the ecosystem is an elaboration of one of these."
        />
        <div className="grid gap-4 md:grid-cols-2">
          {GROUND_RULES.map((r) => (
            <article key={r.label} className="panel border-l-4 border-l-ochre p-5">
              <h3 className="display text-lg">{r.label}</h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">{r.body}</p>
            </article>
          ))}
        </div>
        <details className="panel mt-4 p-5">
          <summary className="cursor-pointer text-[13px] font-semibold">
            The six roles, in one line each ({SIX_ROLES.length} of them, one of which is you)
          </summary>
          <ul className="mt-3 space-y-2">
            {SIX_ROLES.map((role) => (
              <li key={role.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12.5px]">
                <span className="rule-label text-[9.5px]" style={{ color: role.color }}>
                  {role.id} {role.name}
                </span>
                <span className="text-muted-foreground">{role.job}</span>
                <span className="font-mono text-[10.5px] text-muted-foreground/80">never: {role.mayNever.join(', ')}</span>
              </li>
            ))}
          </ul>
        </details>
        <div className="mt-4 flex flex-wrap gap-2">
          {SIX_PRACTICES.map((p) => (
            <Link key={p.id} to={`/?practice=${p.id}`}>
              <span className={`inline-flex items-center gap-2 rounded-full border bg-card/70 px-3 py-1 text-[12px] transition-colors hover:border-primary/60 ${ACCENT_TEXT[p.accent]}`}>
                <span className="rule-label text-[9px]">{p.id}</span>
                {p.name}
              </span>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="repo-head" className="mb-14">
        <SectionHead
          id="repo-head"
          index="04"
          eyebrow="What is in the repository"
          title="Four artefacts, one authority"
          note="opc-os is a single repository: two books, a twelve-part build series, a reference implementation, a portal, a simulator, and the JSON fixtures all of them read from."
        />
        <ul className="overflow-hidden rounded-lg border bg-card/50">
          {REPO_ROWS.map((row) => {
            const Icon = row.icon;
            return (
              <li key={row.path} className="flex flex-wrap items-start gap-4 border-b px-4 py-3 last:border-b-0">
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-56 flex-1">
                  <span className="block font-mono text-[12px] text-foreground">{row.path}</span>
                  <span className="mt-0.5 block text-[12.5px] leading-relaxed text-muted-foreground">{row.what}</span>
                </span>
                {row.to ? (
                  <Link to={row.to} className="flex items-center gap-1 text-[12px] font-semibold text-primary hover:underline">
                    open <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                ) : (
                  <span className="text-[11.5px] text-muted-foreground">source only</span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <StatStrip
            minColumn="7.5rem"
            items={[
              { label: 'Chapters', value: String(ECOSYSTEM_STATS.bookChapters) },
              { label: 'Labs', value: String(LABS.length) },
              { label: 'Parts', value: String(ECOSYSTEM_STATS.tutorials) },
              { label: 'Tables', value: String(ECOSYSTEM_STATS.tables) },
              { label: 'Endpoints', value: String(ECOSYSTEM_STATS.endpoints) },
              { label: 'Rules', value: String(ECOSYSTEM_STATS.securityRules) },
            ]}
          />
          <div className="panel flex flex-col justify-center gap-2 p-5 text-[12.5px] leading-relaxed text-muted-foreground">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
              <Compass className="size-4 text-accent" aria-hidden /> The authority
            </p>
            <p>
              <code className="font-mono text-[12px]">docs/ECOSYSTEM-SPEC.md</code> fixes names, paths, schemas, identifiers, colours and
              cross-links. If a page disagrees with it, the spec wins; when the code and a tutorial disagree, the tutorial says so out loud.
            </p>
            <Link to="/library?doc=ecosystem-spec" className="font-semibold text-primary hover:underline">
              Read the spec inside the portal
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="art-head" className="mb-14">
        <SectionHead
          id="art-head"
          index="05"
          eyebrow={`Artefacts · ${ARTWORK_SUMMARY.total} files · ${formatBytes(ARTWORK_SUMMARY.bytes)}`}
          title="Artwork credits and provenance"
          note="Twenty cartoons and seventeen diagrams, all listed in assets/README.md with the command that makes them. Figures come from a deterministic script — change the fixtures, rerun, the chart moves — so no diagram can quietly disagree with a table."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter artwork…"
                aria-label="Filter the artwork credits"
                className="h-9 w-36 text-[13px] sm:w-44"
              />
              <Tabs value={kind} onValueChange={(v) => setKind(v as typeof kind)} className="max-w-full">
                <TabsList>
                  {(['all', 'cartoon', 'figure', 'reused'] as const).map((k) => (
                    <TabsTrigger key={k} value={k} className="text-[12px]">
                      {k === 'all' ? 'All' : k === 'cartoon' ? 'Cartoons' : k === 'figure' ? 'Figures' : 'Restaged'}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            </div>
          }
        />
        {rows.length === 0 ? (
          <p className="panel-quiet p-6 text-[13px] text-muted-foreground">
            No artwork matches “{query}”. Try <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setQuery('gate')}>gate</button>,{' '}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setQuery('ledger')}>ledger</button> or{' '}
            <button type="button" className="font-semibold text-primary hover:underline" onClick={() => setQuery('hawker')}>hawker</button>.
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((a) => (
              <li key={a.path}>
                <ArtworkCard a={a} />
              </li>
            ))}
          </ul>
        )}
        <Notice tone="info" title="Where the portals show them" className="mt-4">
          <p>
            The library groups this artwork into {items.filter((i) => i.category === 'comic').length || 5} flip-through sets so you can page through it
            like a comic, and the readers rewrite <code className="font-mono">../assets/…</code> paths to the copied files automatically. If a
            book references a figure that is not on disk, the reader prints a pending notice naming the file rather than a broken image.
          </p>
        </Notice>
      </section>

      <section aria-labelledby="lineage-head" className="mb-14">
        <SectionHead
          id="lineage-head"
          index="06"
          eyebrow={`Lineage archive · ${archive ? archive.count : 0} plates`}
          title="Artwork reused from the earlier books in this universe"
          note={archive?.policy ?? 'The archive manifest is generated by tools/collect-reused-art.py; run npm run content to refresh it.'}
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/library?cat=comic">Open in the library</Link>
            </Button>
          }
        />
        {archive ? (
          <>
            <p className="mb-4 text-sm text-muted-foreground">
              {archive.reviewed_subjects} of {archive.count} plates have a reviewed subject. Book 1 reproduces selected
              reviewed plates in its lineage appendix, and the workbook opens its phases with the earlier workbook plates —
              the rest stay here so nothing is redrawn or wasted, and nothing is captioned by guess.
            </p>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {archive.items.map((it) => (
                <li key={it.id} className="overflow-hidden rounded-md border bg-card/70">
                  <button
                    type="button"
                    onClick={() => setPlate(plate === it.id ? null : it.id)}
                    aria-expanded={plate === it.id}
                    className="block w-full text-left"
                  >
                    <img src={assetUrl(it.file)} alt={it.subject ?? it.id} loading="lazy" className="h-40 w-full object-cover" />
                    <span className="block px-3 py-2">
                      <span className="block text-[13px] font-semibold leading-snug">{it.subject ?? 'Uncatalogued plate'}</span>
                      <span className="mt-0.5 block font-mono text-[10.5px] uppercase tracking-[0.1em] text-muted-foreground">
                        {it.id} · {it.width}×{it.height}
                      </span>
                    </span>
                  </button>
                  {plate === it.id ? (
                    <div className="border-t bg-muted/40 px-3 py-2 text-[12px] leading-relaxed">
                      <p>
                        <span className="font-semibold">Source:</span> {it.source_book}
                        {it.also_in?.length ? ` (also in ${it.also_in.join(', ')})` : ''}
                      </p>
                      <p>
                        <span className="font-semibold">Part:</span> <code className="font-mono">{it.source_part}</code>
                      </p>
                      <p>
                        <span className="font-semibold">Measured:</span> {it.style}, {Math.round((it.bytes ?? 0) / 1024)} KB after resize+quantise
                      </p>
                      <p className="text-muted-foreground">{it.licence}</p>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            No archive here yet. Run <code className="font-mono">python3 tools/collect-reused-art.py</code> against the uploads,
            then <code className="font-mono">npm run content</code>.
          </p>
        )}
      </section>

      <section aria-labelledby="edition-head" className="mb-6">
        <SectionHead id="edition-head" index="06" eyebrow="Edition and licensing" title="Draft Edition — read it, fork it, argue with it" />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <div className="panel p-5">
            <Eyebrow>Edition</Eyebrow>
            <p className="display mt-2 text-lg">Draft Edition</p>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              Cover, header and footer carry this label in both books. Nothing here mentions earlier drafts: the text you read is the text the
              code runs, and both are published from the same files.
            </p>
          </div>
          <div className="panel p-5">
            <Eyebrow>Licence</Eyebrow>
            <p className="display mt-2 text-lg">CC BY-NC-SA 4.0 · MIT</p>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              Prose and artwork: CC BY-NC-SA 4.0. Code — including{' '}
              <code className="font-mono">app/</code> and everything in this tutorial series — MIT. The boundary is deliberate: the practice and
              the practice’s material travel under the same terms as the sample data.
            </p>
          </div>
          <div className="panel p-5">
            <Eyebrow>Sample data</Eyebrow>
            <p className="display mt-2 text-lg">Synthetic, and labelled</p>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              Every number in the fixtures, seeds, charts and listings was generated for this ecosystem: the prices are illustrative, the hashes
              come from literal seeds, and no customer, company or real person appears in them. FlashMart, Lantern Trails, NotifyHub and Northstar
              Automations are fiction.
            </p>
          </div>
          <div className="panel p-5">
            <Eyebrow>Feedback</Eyebrow>
            <ul className="mt-2 space-y-1.5 text-[13px]">
              <li className="flex items-center gap-2">
                <LibraryIcon className="size-3.5 text-muted-foreground" aria-hidden />
                <Link to="/library?doc=contributing" className="font-semibold text-primary hover:underline">
                  CONTRIBUTING.md
                </Link>{' '}
                — how to change content and rebuild
              </li>
              <li className="flex items-center gap-2">
                <ScrollText className="size-3.5 text-muted-foreground" aria-hidden />
                <Link to={DOCS_INDEX[5] ? '/library?doc=glossary' : '/library'} className="font-semibold text-primary hover:underline">
                  GLOSSARY.md
                </Link>{' '}
                — every term, in plain English
              </li>
              <li className="flex items-center gap-2">
                <BookOpen className="size-3.5 text-muted-foreground" aria-hidden />
                <Link to="/search?q=TODO" className="font-semibold text-primary hover:underline">
                  Find a placeholder
                </Link>{' '}
                — this kit ships with zero TODOs; a hit is a bug report
              </li>
            </ul>
          </div>
          <div className="panel p-5 md:col-span-2">
            <Eyebrow>How this site works</Eyebrow>
            <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
              React 19, Vite, Tailwind, React Three Fiber — a static bundle with no server, no cookies and no analytics. Your reading position,
              worksheet answers and lab ticks live in{' '}
              <code className="font-mono">localStorage</code>; your uploads live in IndexedDB; both can be exported as JSON. Content is copied into{' '}
              <code className="font-mono">website/public/</code> before build by{' '}
              <code className="font-mono">scripts/sync-content.mjs</code>, which is also why a page can tell you precisely which file is missing
              instead of showing you filler.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="subtle" size="sm" asChild>
                <Link to="/books">
                  <BookOpen />
                  The books
                </Link>
              </Button>
              <Button variant="subtle" size="sm" asChild>
                <Link to="/tutorials">
                  <Hammer />
                  The build series
                </Link>
              </Button>
              <Button variant="subtle" size="sm" asChild>
                <Link to="/workbook">
                  <ScrollText />
                  The lab console
                </Link>
              </Button>
              <Button variant="subtle" size="sm" asChild>
                <Link to="/sim">
                  <Boxes />
                  The Lumen Grid
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      <p className="border-t pt-4 text-[11.5px] text-muted-foreground">
        {formatNumber(ARTWORK_SUMMARY.new)} artworks made for this edition · {formatNumber(ARTWORK_SUMMARY.reused)} restaged from the
        universe’s earlier covers · {ARTWORK_SUMMARY.figures} deterministic diagrams from{' '}
        <code className="font-mono">tools/make-figures.py</code> · inventory in <code className="font-mono">assets/README.md</code>
      </p>
    </div>
  );
}

function ArtworkCard({ a }: { a: ArtworkEntry }) {
  return (
    <article className={`panel flex h-full gap-3 overflow-hidden border-l-4 ${a.origin === 'reused' ? 'border-l-accent' : a.kind === 'figure' ? 'border-l-secondary' : 'border-l-primary'} p-3`}>
      <figure className="w-24 shrink-0 overflow-hidden rounded border bg-card">
        <img src={assetUrl(a.path.replace(/^assets\//, ''))} alt="" loading="lazy" className="h-full w-full object-cover" />
      </figure>
      <div className="min-w-0">
        <p className="rule-label text-[9px] text-muted-foreground">
          {a.kind === 'figure' ? 'diagram' : 'cartoon'} · {a.origin === 'reused' ? 'restaged composition' : 'new for this edition'}
        </p>
        <h3 className="mt-0.5 text-[13px] font-semibold leading-snug">{a.caption}</h3>
        <p className="mt-1 font-mono text-[10.5px] break-all text-muted-foreground">{a.path}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          used in {a.usedIn.join(', ')} · {formatBytes(a.bytes)}
        </p>
        <p className="mt-1 text-[10.5px] italic text-muted-foreground/85">{a.madeBy} · {a.format}</p>
      </div>
    </article>
  );
}
