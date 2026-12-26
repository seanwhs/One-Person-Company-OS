import type { BookMeta, ChapterMeta } from '@/types/contracts';

/**
 * Table of contents for the two books. The markdown lives in `books/src/**` in the
 * repository and is copied to `public/content/books/<id>/` by `scripts/sync-content.mjs`,
 * so the portal always renders exactly what the .docx was built from.
 */

const mainChapters: ChapterMeta[] = [
  { file: '00-front-matter.md', title: 'Front Matter — How to Read This Book, and Who Wrote It', number: 0, minutes: 12, section: 'Front matter', summary: 'The four-question method, the cast, the six practices on one page, and what to skip if you are in a hurry.' },
  { file: '01-why-one-person-companies-break.md', title: 'Why One-Person Companies Break', number: 1, minutes: 22, section: 'Part I — See the Shape', summary: 'The arithmetic of one person times six agents, and the five failure modes that ship themselves.' },
  { file: '02-the-lumen-unit-and-review-capacity.md', title: 'The Lumen and the Fifteen-Minute Lie', number: 2, minutes: 24, section: 'Part I — See the Shape', practice: 'P5', summary: 'Review capacity as the real constraint, and how to budget a day you can actually finish.' },
  { file: '03-the-ai-native-org-chart-six-roles.md', title: 'The Six Roles: An Org Chart That Argues', number: 3, minutes: 26, section: 'Part I — See the Shape', summary: 'Architect, Builder, Critic, Gatekeeper, Librarian, Scribe — jobs, limits, ropes and firing conditions.' },
  { file: '04-system-architecture-of-lumen.md', title: 'Lumen: The Whole System on Two Pages', number: 4, minutes: 28, section: 'Part II — Build the Frame', summary: 'Control plane, tables, gates, ledger, portals; what runs where and why Postgres is enough.' },
  { file: '05-own-the-sentence-owned-sentence-contracts.md', title: 'Own the Sentence', number: 5, minutes: 30, section: 'Part III — Hold the Line', practice: 'P1', summary: 'The Owned Sentence Contract, promotion ceremonies, and the difference between data and instruction.' },
  { file: '06-conduct-the-vibe-deterministic-gates.md', title: 'Conduct the Vibe with Deterministic Gates', number: 6, minutes: 30, section: 'Part III — Hold the Line', practice: 'P2', summary: 'Six checks, ordered on purpose, that decide what merges — never a feeling, never a deadline.' },
  { file: '07-least-privilege-tool-registry-and-red-buttons.md', title: 'Least Privilege and the Red Button', number: 7, minutes: 28, section: 'Part III — Hold the Line', practice: 'P1', summary: 'A tool registry with expiry dates, a red button that stays human, and rope you can see.' },
  { file: '08-remember-the-queue-idempotency-under-pressure.md', title: 'Remember the Queue', number: 8, minutes: 32, section: 'Part IV — Run the Machine', practice: 'P3', summary: 'Tickets, idempotency keys, breakers, shutters, dead-letters — and what the hawker uncle already knew.' },
  { file: '09-cage-the-memory-hashes-citations-ledger.md', title: 'Cage the Memory', number: 9, minutes: 30, section: 'Part IV — Run the Machine', practice: 'P4', summary: 'Hashed documents, owner approval, cite-or-refuse answers, and the append-only ledger.' },
  { file: '10-evals-golden-questions-and-model-drift.md', title: 'Evals, Golden Questions and Model Drift', number: 10, minutes: 28, section: 'Part IV — Run the Machine', practice: 'P2', summary: 'Thirty questions including twelve attacks, and the discipline of a pre-change story.' },
  { file: '11-cost-per-outcome-without-tears.md', title: 'Cost per Outcome, Without Tears', number: 11, minutes: 26, section: 'Part IV — Run the Machine', practice: 'P5', summary: 'Local-first, small-first, ceiling always; the two numbers a conductor reads every morning.' },
  { file: '12-security-threat-model-for-agentic-systems.md', title: 'A Threat Model for Agentic Systems', number: 12, minutes: 30, section: 'Part V — Survive the Worst', practice: 'P4', summary: 'Four attacker types, nine injection rules, and reading adversarial text without obeying it.' },
  { file: '13-incident-response-and-the-friday-rehearsal.md', title: 'Incidents, Rehearsals and the Friday Break', number: 13, minutes: 26, section: 'Part V — Survive the Worst', practice: 'P3', summary: 'Six drills in forty-five minutes, and why the dry run is the only run that is cheap.' },
  { file: '14-the-micro-team-when-to-hire-and-when-not-to.md', title: 'The Micro-Team', number: 14, minutes: 28, section: 'Part VI — Grow It Into a Company', practice: 'P6', summary: 'Two-and-a-half people, what to hire first, and what never to delegate.' },
  { file: '15-observability-evidence-and-passing-an-audit.md', title: 'Evidence and the Audit You Were Not Ready For', number: 15, minutes: 26, section: 'Part VI — Grow It Into a Company', practice: 'P4', summary: 'Vera asks for artefacts, not stories: the audit bundle and how to build it in advance.' },
  { file: '16-the-90-day-conductor-plan.md', title: 'Ninety Days to Conductor', number: 16, minutes: 28, section: 'Part VI — Grow It Into a Company', practice: 'P6', summary: 'The 30/60/90 gates, the ladder of trust, teaching one person, and the sail that will come.' },
  { file: '17-appendices.md', title: 'Appendices — Field Kit', number: 17, minutes: 34, section: 'Reference', summary: 'Glossary, gate library, tool registry, golden questions, incident templates, ADR index, fixture catalogue, reading list.' },
];

const workbookLabs: ChapterMeta[] = [
  { file: '00-front-matter.md', title: 'How to Use This Workbook', number: 0, minutes: 8, section: 'Front matter', summary: 'Materials, rules, the lumen ledger you will keep, and how the answer keys work.' },
  { file: '01-phase-foundation.md', title: 'Phase 1 — Foundation (Labs 0–3)', number: 1, minutes: 55, section: 'Phase 1', summary: 'Baseline audit, scaffold, schema and the first migration.' },
  { file: '02-phase-contracts.md', title: 'Phase 2 — Contracts and Gates (Labs 4–6)', number: 2, minutes: 65, section: 'Phase 2', summary: 'Owned sentences, the six-check gate, tool registry and red buttons.' },
  { file: '03-phase-runtime.md', title: 'Phase 3 — Runtime and Memory (Labs 7–9)', number: 3, minutes: 65, section: 'Phase 3', summary: 'Idempotency under burst, the caged memory, drift and golden questions.' },
  { file: '04-phase-economics.md', title: 'Phase 4 — Economics, Security and Opera (Labs 10–13)', number: 4, minutes: 70, section: 'Phase 4', summary: 'Cost per outcome, injection assault, incident drill, the API bridge.' },
  { file: '05-phase-growth.md', title: 'Phase 5 — Growth and Graduation (Labs 14–15)', number: 5, minutes: 50, section: 'Phase 5', summary: 'The micro-team and second reviewer, then the 90-day conductor plan.' },
  { file: '06-answer-keys.md', title: 'Answer Keys and Self-Assessment', number: 6, minutes: 45, section: 'Reference', summary: 'Worked answers for every lab, the rubric, and the honest score.' },
];

export const BOOKS: BookMeta[] = [
  {
    id: 'main',
    title: 'The One-Person Company OS',
    subtitle: 'Architect, Automate and Operate an AI-Native Team of One',
    edition: 'Draft Edition',
    author: 'Sean Wong',
    chapters: mainChapters,
    docx: 'library/main-book.docx',
    wordCount: 42000,
    accent: 'terracotta',
    blurb:
      'The instructional main book: eighteen chapters, six practices, complete runnable code, sample data, threat models, gate scripts, eval suites and the ninety-day plan.',
  },
  {
    id: 'workbook',
    title: 'The One-Person Company OS Companion Workbook',
    subtitle: 'Labs, Worksheets, Architecture Canvases, Debugging Drills and Answer Keys',
    edition: 'Draft Edition',
    author: 'Sean Wong',
    chapters: workbookLabs,
    docx: 'library/companion-workbook.docx',
    wordCount: 26000,
    accent: 'jade',
    blurb:
      'Sixteen hands-on labs across five phases, with timed targets, worksheets you fill in, deliberate sabotage drills, and complete worked answer keys with rubrics.',
  },
];

export const BOOK_BY_ID: Record<string, BookMeta> = Object.fromEntries(BOOKS.map((b) => [b.id, b]));

export function chapterAnchor(file: string): string {
  return file.replace(/\.md$/, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
}
