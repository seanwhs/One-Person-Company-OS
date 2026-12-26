/**
 * Shared domain vocabulary for the whole portal.
 *
 * Everything here mirrors `docs/ECOSYSTEM-SPEC.md` (the authority for the repo).
 * If a label changes there, change it here too — the books, tutorials, workbook,
 * reference implementation and the 3D simulation all use these same strings so a
 * learner never sees two names for one thing.
 */

export type PracticeId = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6';

export interface Practice {
  id: PracticeId;
  name: string;
  seal: string;
  definition: string;
  prevents: string;
  /** Lumen subsystem name, e.g. `sentence`. */
  subsystem: string;
  /** Tailwind-ish colour token used by cards, stations and legends. */
  accent: 'terracotta' | 'jade' | 'ochre' | 'blue' | 'plum' | 'ink';
  /** The sentence the chapter leaves on the whiteboard. */
  anchor: string;
}

export type RoleKey = 'architect' | 'builder' | 'critic' | 'gatekeeper' | 'librarian' | 'scribe';
export type RopeLevel = 'rope:file' | 'rope:feature' | 'rope:service';

export interface RoleDef {
  key: RoleKey;
  id: string;
  name: string;
  kind: 'human' | 'agent';
  job: string;
  may: string[];
  mayNever: string[];
  firedWhen: string;
  defaultRope: RopeLevel;
  /** Hex used by the 3D stations and the rosters. */
  color: string;
}

export interface ToolDef {
  key: string;
  display: string;
  risk: 'low' | 'medium' | 'high' | 'red_button';
  holder: RoleKey[];
  note: string;
}

export interface ChapterMeta {
  /** Path under `public/content/books/<bookId>/`, e.g. `05-own-the-sentence.md`. */
  file: string;
  /** H1 without the "Chapter N —" prefix. */
  title: string;
  /** Chapter number for the reader rail and deep links; 0 = front matter. */
  number: number;
  minutes: number;
  section: string;
  practice?: PracticeId;
  summary: string;
}

export interface BookMeta {
  id: 'main' | 'workbook';
  title: string;
  subtitle: string;
  edition: string;
  author: string;
  chapters: ChapterMeta[];
  /** Download path of the built .docx under `public/library/`. */
  docx: string;
  wordCount: number;
  accent: 'terracotta' | 'jade';
  blurb: string;
}

export interface TutorialMeta {
  /** e.g. `part-05`. */
  id: string;
  file: string;
  title: string;
  minutes: number;
  /** Chapters of Book 1 this part implements. */
  bookChapters: number[];
  /** Workbook labs this part answers. */
  labs: string[];
  /** Sim challenges unlocked by finishing the part. */
  challenges: string[];
  summary: string;
  stack: string[];
}

export type Severity = 'info' | 'tip' | 'warning' | 'caution' | 'seal' | 'lab';

export interface DocMeta {
  id: string;
  title: string;
  file: string;
  kind: 'doc' | 'spec' | 'runbook';
  summary: string;
}

export interface GlossaryEntry {
  term: string;
  definition: string;
  seeAlso?: string[];
}

export interface SimChallengeRef {
  id: string;
  title: string;
  practice: PracticeId;
}

export interface AuthorBio {
  name: string;
  role: string;
  location: string;
  credentials: string[];
  focus: string[];
  timeline: { period: string; entry: string }[];
  practiceList: string[];
  bio: string[];
}

export interface FigureCredit {
  path: string;
  alt: string;
  caption: string;
  /** 'new' = generated for this edition of the ecosystem, 'reused' = from the author's library. */
  origin: 'new' | 'reused';
  usedIn: string[];
}

export interface NavItem {
  to: string;
  label: string;
  hint: string;
}

export const NAV: NavItem[] = [
  { to: '/', label: 'Home', hint: 'The ecosystem at a glance' },
  { to: '/books', label: 'Books', hint: 'Book 1 and the Companion Workbook' },
  { to: '/tutorials', label: 'Tutorials', hint: 'Twelve-part engineering series' },
  { to: '/workbook', label: 'Workbook', hint: 'Labs, worksheets, answer keys' },
  { to: '/sim', label: 'Lumen Grid', hint: 'The 3D one-person-company simulator' },
  { to: '/library', label: 'Library', hint: 'Your uploaded books, docs, comics, videos, stories' },
  { to: '/upload', label: 'Uploader', hint: 'Add your own material to the catalogue' },
  { to: '/about', label: 'About', hint: 'Author, method, artwork credits' },
];
