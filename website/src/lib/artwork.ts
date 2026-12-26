import { CONTENT_BASE, fetchText } from '@/lib/content';
import type { FigureCredit } from '@/types/contracts';

/**
 * The artwork registry, as one typed list the About page, the readers and the library all read.
 * It mirrors `assets/README.md` (the human inventory) and docs/ECOSYSTEM-SPEC.md §9, with the paths
 * exactly as they exist on disk. `origin` is honest: 'new' = produced for this edition, 'reused' =
 * a composition restaged from artwork already published in the author's earlier books in this
 * universe (the daytime workbench is the night cover's street, seen again in daylight).
 */

export interface ArtworkEntry extends FigureCredit {
  kind: 'cartoon' | 'figure';
  /** what the bytes actually are — the cartoons are JPEG despite the .png name */
  format: string;
  /** how it was made, as recorded in the repo tooling */
  madeBy: string;
  bytes: number;
  /** the URL the portal serves it from */
  src: string;
}

const A = (
  path: string,
  alt: string,
  caption: string,
  origin: FigureCredit['origin'],
  usedIn: string[],
  kind: ArtworkEntry['kind'],
  madeBy: string,
  bytes: number,
): ArtworkEntry => ({
  path,
  alt,
  caption,
  origin,
  usedIn,
  kind,
  madeBy,
  bytes,
  format: kind === 'cartoon' ? 'PNG, RGB, 1200×896 (3:4 for the two covers)' : 'PNG 1650×1020, 150 dpi',
  src: path.replace(/^assets\//, 'assets/'),
});

const PY = 'tools/make-figures.py (matplotlib, deterministic)';
const GEN = 'generated for this edition — warm flat-vector, no embedded text';

export const CARTOONS: ArtworkEntry[] = [
  A('assets/cartoons/book-cover.png', 'Shophouse at night with six glowing windows', 'Book 1 cover — the shophouse at night, six lit windows, one person still awake.', 'new', ['Book 1 cover', '/books', '/ (hero)'], 'cartoon', GEN, 181_000),
  A('assets/cartoons/book-cover-workbook.png', 'The same street in daylight with a workbench', 'Book 2 cover — the same street by day, with the workbench dragged out.', 'new', ['Book 2 cover (spec §9)'], 'cartoon', GEN, 197_000),
  A('assets/cartoons/workbench-day.png', 'Daytime shophouse street with a workbench', 'The workbook card art: tools, plans, and coffee already cold.', 'new', ['/books (Book 2 card)', '/upload'], 'cartoon', GEN, 190_000),
  A('assets/cartoons/conductor.png', 'A conductor with six robots', 'The conductor and the bench of six — the org chart that argues.', 'new', ['Ch 3', '/ (Lumen Grid promo)', 'RUNBOOK.md'], 'cartoon', GEN, 228_000),
  A('assets/cartoons/gate-dino.png', 'A dinosaur with a clipboard inspecting a locked sentence', 'The gate dinosaur reads your sentence and asks for the owner.', 'new', ['Ch 5', 'Ch 6', 'Lab 4'], 'cartoon', GEN, 133_000),
  A('assets/cartoons/lumen-receipt.png', 'A kopi-o receipt, a lantern bulb and a cat', 'One lumen: the receipt for ten minutes of someone’s attention.', 'new', ['Ch 2'], 'cartoon', GEN, 130_000),
  A('assets/cartoons/review-overload.png', 'A cat buried under stacks of plates', 'Review debt, drawn as plates nobody cleared.', 'new', ['Ch 2', 'Ch 11'], 'cartoon', GEN, 152_000),
  A('assets/cartoons/sentence-door-key.png', 'An envelope handing a key over at a door', 'An owned sentence is a key with an expiry date.', 'new', ['Ch 5', 'Part 03'], 'cartoon', GEN, 153_000),
  A('assets/cartoons/gate-checkpoint.png', 'A jade gate, a turnstile, one red card stopped', 'The deterministic gate: six checks, one of them stops you.', 'new', ['Ch 6', 'Lab 5'], 'cartoon', GEN, 120_000),
  A('assets/cartoons/hawker-queue.png', 'A hawker queue holding paper tickets', 'Uncle Seng Huat’s queue: tickets, one dish at a time, a pass that shouts.', 'new', ['Ch 8', 'Part 06'], 'cartoon', GEN, 179_000),
  A('assets/cartoons/idempotency-stamp.png', 'A fingerprint stamp collapsing a duplicate order', 'Never cook the same order twice.', 'new', ['Ch 8', 'Lab 7'], 'cartoon', GEN, 141_000),
  A('assets/cartoons/memory-cage.png', 'A glowing book inside a brass cage', 'Caged memory: retrieved, cited, or refused.', 'new', ['Ch 9', 'Part 07'], 'cartoon', GEN, 135_000),
  A('assets/cartoons/hash-ledger.png', 'Ledger books chained with jade links', 'The append-only chain, and the day it reports a broken sequence.', 'new', ['Ch 9', 'Part 07', '/about'], 'cartoon', GEN, 99_000),
  A('assets/cartoons/golden-evals.png', 'A scale weighing a lantern against question dumplings', 'Thirty golden questions, twelve of them hostile.', 'new', ['Ch 10', 'Lab 9'], 'cartoon', GEN, 140_000),
  A('assets/cartoons/prompt-injection-wolf.png', 'A wolf in a sheep costume at a laptop, behind a shield', 'Adversarial text, read but not obeyed.', 'new', ['Ch 12', 'Part 09', 'SECURITY.md'], 'cartoon', GEN, 145_000),
  A('assets/cartoons/cost-meter.png', 'A coin jar, a rice measure and an hourglass', 'Cost per outcome, measured in coins and minutes.', 'new', ['Ch 11', 'Lab 10'], 'cartoon', GEN, 146_000),
  A('assets/cartoons/micro-team.png', 'Two humans and five robots at one table', 'Two-and-a-half people, and what never gets delegated.', 'new', ['Ch 14', 'Lab 13'], 'cartoon', GEN, 185_000),
  A('assets/cartoons/release-the-boy.png', 'A paper boat, a dinosaur, a calm sea', 'Rest as a designed part of the system.', 'new', ['Ch 2', 'Ch 11'], 'cartoon', GEN, 173_000),
  A('assets/cartoons/teach-one-person.png', 'A lantern passed to a younger person', 'The practice travels, and only the practice travels.', 'new', ['Ch 16', 'Lab 15'], 'cartoon', GEN, 140_000),
  A('assets/cartoons/incident-drill.png', 'A robot firefighter and a cat with a stopwatch', 'Six drills, forty-five minutes, on Friday, on purpose.', 'new', ['Ch 13', 'Lab 12'], 'cartoon', GEN, 199_000),
];

export const FIGURES: ArtworkEntry[] = [
  A('assets/figures/fig-01-four-questions.png', 'The Four-Question loop', 'The Four Questions: what it is, why it matters, when to use it, how it works.', 'new', ['Ch 1', '/about', 'front matter'], 'figure', PY, 114_000),
  A('assets/figures/fig-02-lumen-pyramid.png', 'Review capacity and the lumen budget', 'Twelve lumens a day: eight committed, four held for incidents.', 'new', ['Ch 2', 'Lab 1'], 'figure', PY, 151_000),
  A('assets/figures/fig-03-role-permission-matrix.png', 'Role × tool permission matrix', 'Who may use what, and which three tools no agent may hold.', 'new', ['Ch 3', 'Ch 7', 'Lab 6'], 'figure', PY, 109_000),
  A('assets/figures/fig-04-system-architecture.png', 'The Lumen control plane', 'The whole system: tables, gates, ledger, portals, one database.', 'new', ['Ch 4', 'Part 00', 'Part 02'], 'figure', PY, 176_000),
  A('assets/figures/fig-05-sentence-lifecycle.png', 'Sentence lifecycle', 'draft → approved → expired, with quarantine off to the side.', 'new', ['Ch 5', 'Part 03'], 'figure', PY, 172_000),
  A('assets/figures/fig-06-gate-pipeline.png', 'The six gate checks in order', 'Six checks, deliberately ordered, with the fail path drawn.', 'new', ['Ch 6', 'Part 04'], 'figure', PY, 145_000),
  A('assets/figures/fig-07-queue-lifecycle.png', 'Queue states, shutter, breaker, dead-letter', 'Ticket states and the four numbers you read every morning.', 'new', ['Ch 8', 'Part 06'], 'figure', PY, 187_000),
  A('assets/figures/fig-08-memory-cage-flow.png', 'Ingest, hash, retrieve, cite or refuse', 'The memory path, including the refusal branch.', 'new', ['Ch 9', 'Part 07'], 'figure', PY, 164_000),
  A('assets/figures/fig-09-ledger-hash-chain.png', 'Hash chain with tamper detection', 'entry_hash = sha256(prev_hash || canonical_json(payload)).', 'new', ['Ch 9', 'Part 07'], 'figure', PY, 139_000),
  A('assets/figures/fig-10-eval-loop.png', 'Golden questions, verdicts, rope changes', 'The eval loop that tightens or loosens a rope on evidence.', 'new', ['Ch 10', 'Part 08'], 'figure', PY, 152_000),
  A('assets/figures/fig-11-cost-per-outcome.png', 'Cost per outcome from the real fixtures', 'Two numbers a conductor reads every morning: dollars and lumens.', 'new', ['Ch 11', 'Part 08'], 'figure', PY, 105_000),
  A('assets/figures/fig-12-defence-layers.png', 'Defence layers against the attacker model', 'Four attackers, nine injection rules, the data wall.', 'new', ['Ch 12', 'Part 09', 'SECURITY.md'], 'figure', PY, 178_000),
  A('assets/figures/fig-13-capacity-plan.png', 'Capacity plan across a week', 'What a twelve-lumen day looks like when you spend it on purpose.', 'new', ['Ch 2', 'Ch 13'], 'figure', PY, 109_000),
  A('assets/figures/fig-14-gate-boundaries.png', 'The four boundaries of the system', 'Where a request stops being data and becomes an instruction.', 'new', ['Ch 4', 'Ch 12'], 'figure', PY, 138_000),
  A('assets/figures/fig-15-micro-team.png', 'Micro-team topologies', 'One, two and two-and-a-half people, and what breaks at each step.', 'new', ['Ch 14'], 'figure', PY, 122_000),
  A('assets/figures/fig-16-90-day-roadmap.png', 'The 30/60/90 gate timeline', 'Three gates, with the evidence each one demands.', 'new', ['Ch 16', 'Part 11', 'Lab 15'], 'figure', PY, 156_000),
  A('assets/figures/fig-17-evidence-trail.png', 'The evidence trail an audit reads', 'From run to artifact to ledger entry to bundle.', 'new', ['Ch 15', 'Lab 14'], 'figure', PY, 162_000),
];

export const ARTWORK: ArtworkEntry[] = [...CARTOONS, ...FIGURES];

export const ARTWORK_SUMMARY = {
  total: ARTWORK.length,
  cartoons: CARTOONS.length,
  figures: FIGURES.length,
  reused: ARTWORK.filter((a) => a.origin === 'reused').length,
  new: ARTWORK.filter((a) => a.origin === 'new').length,
  bytes: ARTWORK.reduce((s, a) => s + a.bytes, 0),
  scripts: ['tools/make-figures.py', 'the image generations recorded in assets/README.md'],
};

/**
 * The lineage archive: plates extracted from the author's own earlier books by
 * tools/collect-reused-art.py. `assets/reused/manifest.json` is copied next to the portal content by
 * scripts/sync-content.mjs, so the gallery works on GitHub Pages with no server. Every entry carries
 * a reviewed subject — nothing here is captioned by guesswork.
 */
export interface ArchivePlate {
  id: string;
  file: string;
  subject: string | null;
  kind: string;
  style: string;
  width: number;
  height: number;
  source_book: string;
  source_part: string;
  also_in: string[];
  bytes: number;
  licence: string;
}

export interface ArchiveManifest {
  schema: string;
  count: number;
  reviewed_subjects: number;
  policy: string;
  licence: string;
  items: ArchivePlate[];
}

export async function loadArchive(): Promise<ArchiveManifest | null> {
  const raw = await fetchText(`${CONTENT_BASE}/reused/manifest.json`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ArchiveManifest;
    return Array.isArray(parsed.items) ? parsed : null;
  } catch {
    return null;
  }
}

/** Every artwork entry a chapter or lab is listed against, by fuzzy label match. */
export function artworkFor(label: string): ArtworkEntry[] {
  const needle = label.toLowerCase();
  return ARTWORK.filter((a) => a.usedIn.some((u) => u.toLowerCase().includes(needle)));
}
