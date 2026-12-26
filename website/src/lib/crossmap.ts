import { resolveAsset } from '@/lib/reader';
import type { PracticeId } from '@/types/contracts';
import type { SearchDocument } from '@/lib/search';
import { BOOKS } from '@/lib/books';
import { LIBRARY_BASE } from '@/lib/content';
import { TUTORIALS } from '@/lib/tutorials';
import { ANCHORS, CANONICAL_SENTENCES, ECOSYSTEM_STATS, GROUND_RULES, PRACTICE_BY_ID, SIX_PRACTICES, SIX_ROLES, TOOL_REGISTRY } from '@/lib/ecosystem';

/**
 * The cross-map from docs/ECOSYSTEM-SPEC.md §7 as typed data, so every page in the portal
 * links the four artefacts together with the same pairs: practice → Book 1 chapter →
 * tutorial part → workbook lab → Lumen Grid challenge. The links are computed here rather
 * than inline so a reader never sees "Lab 7" on one page and "Lab 07" on another.
 */

export interface ChapterLink {
  number: number;
  file: string;
  title: string;
  practice?: PracticeId;
}

export interface LabLink {
  /** Canonical id, e.g. `Lab 7`. */
  id: string;
  n: number;
  title: string;
  /** Workbook markdown file the lab lives in. */
  file: string;
}

export interface ChallengeLink {
  id: string;
  label: string;
  practice: PracticeId;
}

export interface PracticeRoute {
  practice: PracticeId;
  chapter: ChapterLink;
  secondaryChapters: ChapterLink[];
  part: string;
  lab: LabLink;
  challenge: ChallengeLink;
}

function chapter(number: number): ChapterLink {
  const main = BOOKS.find((b) => b.id === 'main');
  const meta = main?.chapters.find((c) => c.number === number);
  return {
    number,
    file: meta?.file ?? `${String(number).padStart(2, '0')}.md`,
    title: meta?.title ?? `Chapter ${number}`,
    practice: meta?.practice,
  };
}

/** Phase file for a lab, from the workbook table of contents (Labs 0–3, 4–6, 7–9, 10–13, 14–15). */
function labFile(n: number): string {
  if (n <= 3) return '01-phase-foundation.md';
  if (n <= 6) return '02-phase-contracts.md';
  if (n <= 9) return '03-phase-runtime.md';
  if (n <= 13) return '04-phase-economics.md';
  return '05-phase-growth.md';
}

const LAB_TITLES: Record<number, string> = {
  0: 'Baseline audit of what you own today',
  1: 'Budget a week of review capacity',
  2: 'Cast the six roles and their ropes',
  3: 'Read the architecture back, cold',
  4: 'Write an owned sentence and gate it',
  5: 'Build the six-check gate',
  6: 'Deny the red button on purpose',
  7: 'Survive a flash sale without double charges',
  8: 'Cage a memory and catch a fake citation',
  9: 'Score a release against golden questions',
  10: 'Find the cost leak, then fix it',
  11: 'Run the injection assault',
  12: 'Fire drill in forty-five minutes',
  13: 'Bridge the API to the portal',
  14: 'Vera asks for the audit bundle',
  15: 'Ninety-day conductor plan and handover',
};

export const LABS: LabLink[] = Object.entries(LAB_TITLES).map(([n, title]) => ({
  id: `Lab ${n}`,
  n: Number(n),
  title,
  file: labFile(Number(n)),
}));

export const LAB_BY_ID: Record<string, LabLink> = Object.fromEntries(LABS.map((l) => [l.id, l]));

/** §7 "Sim challenge" column, paired with the ids lib/tutorials.ts uses. */
export const CHALLENGE_LINKS: ChallengeLink[] = [
  { id: 'ch-1', label: 'Read the four numbers', practice: 'P5' },
  { id: 'ch-2', label: 'Gate the sentence', practice: 'P1' },
  { id: 'ch-3', label: 'Pass the gate', practice: 'P2' },
  { id: 'ch-4', label: 'Deny the red button', practice: 'P1' },
  { id: 'ch-5', label: 'Survive the flash sale', practice: 'P3' },
  { id: 'ch-6', label: 'Catch the fake citation', practice: 'P4' },
  { id: 'ch-7', label: 'Score the release through drift', practice: 'P2' },
  { id: 'ch-8', label: 'Run it for a week, then hand it over', practice: 'P6' }
];

export const CHALLENGE_BY_ID: Record<string, ChallengeLink> = Object.fromEntries(CHALLENGE_LINKS.map((c) => [c.id, c]));

export const PRACTICE_ROUTES: Record<PracticeId, PracticeRoute> = {
  P1: {
    practice: 'P1',
    chapter: chapter(5),
    secondaryChapters: [chapter(7), chapter(12)],
    part: 'part-03',
    lab: LAB_BY_ID['Lab 4'] as LabLink,
    challenge: CHALLENGE_BY_ID['ch-2'] as ChallengeLink,
  },
  P2: {
    practice: 'P2',
    chapter: chapter(6),
    secondaryChapters: [chapter(10)],
    part: 'part-04',
    lab: LAB_BY_ID['Lab 5'] as LabLink,
    challenge: CHALLENGE_BY_ID['ch-3'] as ChallengeLink,
  },
  P3: {
    practice: 'P3',
    chapter: chapter(8),
    secondaryChapters: [chapter(13)],
    part: 'part-06',
    lab: LAB_BY_ID['Lab 7'] as LabLink,
    challenge: CHALLENGE_BY_ID['ch-5'] as ChallengeLink,
  },
  P4: {
    practice: 'P4',
    chapter: chapter(9),
    secondaryChapters: [chapter(12), chapter(15)],
    part: 'part-07',
    lab: LAB_BY_ID['Lab 8'] as LabLink,
    challenge: CHALLENGE_BY_ID['ch-6'] as ChallengeLink,
  },
  P5: {
    practice: 'P5',
    chapter: chapter(2),
    secondaryChapters: [chapter(11), chapter(13)],
    part: 'part-01',
    lab: LAB_BY_ID['Lab 1'] as LabLink,
    challenge: CHALLENGE_BY_ID['ch-1'] as ChallengeLink,
  },
  P6: {
    practice: 'P6',
    chapter: chapter(14),
    secondaryChapters: [chapter(15), chapter(16)],
    part: 'part-10',
    lab: LAB_BY_ID['Lab 13'] as LabLink,
    challenge: CHALLENGE_BY_ID['ch-8'] as ChallengeLink,
  },
};

/* --------------------------------------------------------------- route builders */

export function chapterHref(bookId: 'main' | 'workbook', file: string): string {
  return `/books/${bookId}?c=${encodeURIComponent(file)}`;
}

export function bookReaderHref(bookId: 'main' | 'workbook'): string {
  return `/books/${bookId}`;
}

export function partHref(partId: string): string {
  return `/tutorials/${partId}`;
}

export function labHref(lab: LabLink): string {
  return `/workbook?lab=${encodeURIComponent(lab.id)}`;
}

export function labChapterHref(lab: LabLink): string {
  return chapterHref('workbook', lab.file);
}

export function challengeHref(ch: ChallengeLink | string): string {
  const id = typeof ch === 'string' ? ch : ch.id;
  return `/sim?ch=${encodeURIComponent(id)}`;
}

export function tutorialPartsFor(chapterNumber: number): string[] {
  return TUTORIALS.filter((t) => t.bookChapters.includes(chapterNumber)).map((t) => t.id);
}

/* --------------------------------------------------------- searchable static pages */

/**
 * The portal's own pages, practices, roles, tools and canonical sentences are searchable too,
 * from data already in the bundle — no fetch, instant results, and a reader who does not know
 * the file names still finds the practice.
 */
export function staticSearchDocuments(): SearchDocument[] {
  const docs: SearchDocument[] = [
    { kind: 'page', id: 'page-home', title: 'Home — The One-Person Company OS', url: '#/', body: ANCHORS.join('\n') },
    { kind: 'page', id: 'page-books', title: 'Books — Book 1 and the Companion Workbook', url: '#/books', body: BOOKS.map((b) => `${b.title}. ${b.subtitle}. ${b.blurb}`).join('\n') },
    { kind: 'page', id: 'page-tutorials', title: 'Tutorials — twelve parts', url: '#/tutorials', body: TUTORIALS.map((t) => `${t.id} ${t.title}. ${t.summary}`).join('\n') },
    { kind: 'page', id: 'page-workbook', title: 'Workbook console — sixteen labs', url: '#/workbook', body: LABS.map((l) => `${l.id} — ${l.title}`).join('\n') },
    { kind: 'page', id: 'page-sim', title: 'Lumen Grid — the one-person-company simulator', url: '#/sim', body: CHALLENGE_LINKS.map((c) => `${c.id} ${c.label} (${PRACTICE_BY_ID[c.practice]?.name ?? c.practice})`).join('\n') },
    { kind: 'page', id: 'page-library', title: 'Library — your books, docs, comics, videos, stories', url: '#/library', body: 'Catalogue, uploads, comic flip reader, video player, manifest export and import.' },
    { kind: 'page', id: 'page-upload', title: 'Uploader — add material to the catalogue', url: '#/upload', body: 'Drag and drop, per-category rules, IndexedDB storage, JSON manifest export and import, install into the repository.' },
    { kind: 'page', id: 'page-about', title: 'About — Sean Wong, the Four-Question method, artwork credits', url: '#/about', body: 'Enterprise architect, AI-native full-stack developer, ACTA-certified technical trainer, Singapore. Four Questions: what, why, when, how.' },
  ];

  for (const p of SIX_PRACTICES) {
    docs.push({
      kind: 'page',
      id: `practice-${p.id}`,
      title: `${p.id} ${p.name} — ${p.seal}`,
      url: `#/?practice=${p.id}`,
      body: `${p.definition} Prevents: ${p.prevents}. Lumen subsystem: ${p.subsystem}. Anchor: ${p.anchor}`,
    });
  }
  for (const r of SIX_ROLES) {
    docs.push({
      kind: 'page',
      id: `role-${r.key}`,
      title: `Role — ${r.name} (${r.id})`,
      url: '#/books/main?c=03-the-ai-native-org-chart-six-roles.md',
      body: `${r.job} May: ${r.may.join(', ')}. May never: ${r.mayNever.join(', ')}. Fired when: ${r.firedWhen}. Default rope: ${r.defaultRope}.`,
    });
  }
  for (const t of TOOL_REGISTRY) {
    docs.push({ kind: 'page', id: `tool-${t.key}`, title: `Tool — ${t.display} (${t.key})`, url: '#/books/main?c=07-least-privilege-tool-registry-and-red-buttons.md', body: `${t.note} Risk: ${t.risk}. Held by: ${t.holder.join(', ') || 'no agent — human only'}.` });
  }
  for (const s of CANONICAL_SENTENCES) {
    docs.push({ kind: 'page', id: `sentence-${s.id}`, title: `Sentence ${s.id} — ${s.slug}`, url: '#/sim', body: `Owner: ${s.owner || 'nobody (that is the bug)'}. Status: ${s.status}. ${s.note}` });
  }
  for (const g of GROUND_RULES) {
    docs.push({ kind: 'page', id: `rule-${g.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: `Ground rule — ${g.label}`, url: '#/about', body: g.body });
  }
  return docs;
}

/* ---------------------------------------------------------------- the four artefacts */

export interface ArtefactCard {
  key: 'book1' | 'workbook' | 'tutorials' | 'portal';
  label: string;
  title: string;
  detail: string;
  /** repo-relative source, shown so a reader can find the files */
  source: string;
  download?: string;
  to: string;
  count: string;
}

export const ARTEFACTS: ArtefactCard[] = [
  {
    key: 'book1',
    label: 'Book 1',
    title: 'The One-Person Company OS',
    detail: 'Eighteen chapters. The six practices, the roles, the gates, the ledger, the ninety-day plan.',
    source: 'books/src/main-book/',
    download: 'library/main-book.docx',
    to: '/books/main',
    count: `${ECOSYSTEM_STATS.bookChapters} chapters`,
  },
  {
    key: 'workbook',
    label: 'Book 2',
    title: 'Companion Workbook',
    detail: 'Sixteen labs in five phases, worksheets you fill in, deliberate sabotage, worked answer keys.',
    source: 'books/src/workbook/',
    download: 'library/companion-workbook.docx',
    to: '/workbook',
    count: `${ECOSYSTEM_STATS.labs} labs`,
  },
  {
    key: 'tutorials',
    label: 'Tutorials',
    title: 'Build Lumen, part by part',
    detail: 'Twelve parts that produce the reference implementation: 21 tables, the CLI, the API, the tests.',
    source: 'tutorials/',
    to: '/tutorials',
    count: `${ECOSYSTEM_STATS.tutorials} parts`,
  },
  {
    key: 'portal',
    label: 'Portal + sim',
    title: 'Lumen Learning Portal',
    detail: 'This site, plus the Lumen Grid: an isometric shophouse floor you are allowed to break.',
    source: 'website/',
    to: '/sim',
    count: `${ECOSYSTEM_STATS.challenges} challenges`,
  },
];

/** `library/main-book.docx` (books.ts) → the portal-served download path. */
export function docxHref(docx: string): string {
  const name = docx.split('/').pop() ?? docx;
  return `${LIBRARY_BASE}/${name}`;
}

/** 'cartoons/book-cover.png' → the portal-served URL. */
export function assetUrl(rel: string): string {
  return resolveAsset(rel);
}
