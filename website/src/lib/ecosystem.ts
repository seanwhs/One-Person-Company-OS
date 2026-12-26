import type { AuthorBio, Practice, RoleDef, ToolDef } from '@/types/contracts';

/**
 * Canonical content shared by every page of the portal.
 * Mirrors docs/ECOSYSTEM-SPEC.md §3, §13.1, §13.2, §13.3. Numbers are the teaching
 * numbers used by the books, the tutorials, the workbook, the fixtures and the sim.
 */

export const SIX_PRACTICES: Practice[] = [
  {
    id: 'P1',
    name: 'Own the Sentence',
    seal: 'The Jade Gate seal',
    definition: 'Every instruction that changes behaviour has a named human owner, a scope, an approval and an expiry.',
    prevents: 'Folklore shipped as policy; prompt injection obeyed as truth.',
    subsystem: 'sentence',
    accent: 'jade',
    anchor: 'Pasted text is data until a named human promotes it.',
  },
  {
    id: 'P2',
    name: 'Conduct the Vibe',
    seal: 'The Receipt seal',
    definition: 'Intent becomes a written spec, and deterministic gates — not feelings — decide what merges.',
    prevents: 'Confident wrong work, produced at speed, approved by relief.',
    subsystem: 'gate',
    accent: 'terracotta',
    anchor: 'Review capacity, not generation capacity, is the bottleneck.',
  },
  {
    id: 'P3',
    name: 'Remember the Queue',
    seal: 'The Ticket seal',
    definition: 'Every promise made to a customer is a durable, idempotent, retryable ticket with a dead-letter path.',
    prevents: 'Lost work, double charges, silence where there should be a receipt.',
    subsystem: 'queue',
    accent: 'ochre',
    anchor: 'Never cook the same order twice.',
  },
  {
    id: 'P4',
    name: 'Cage the Memory',
    seal: 'The Cage seal',
    definition: 'Agents retrieve hashed, cited, owner-approved context only; an uncited answer is refused.',
    prevents: 'Memory poisoning, invented citations, a lie that gets more confident every week.',
    subsystem: 'memory',
    accent: 'plum',
    anchor: 'A memory without provenance is a rumour with better spelling.',
  },
  {
    id: 'P5',
    name: 'Release the Boy',
    seal: 'The Lantern seal',
    definition: 'Review capacity, cost and rest are budgeted like compute; play and recovery are part of the design.',
    prevents: 'Burnout, and the single point of failure that is you.',
    subsystem: 'capacity',
    accent: 'blue',
    anchor: 'Do not become the bottleneck you automated away.',
  },
  {
    id: 'P6',
    name: 'Teach One Person',
    seal: 'The Sail seal',
    definition: 'Knowledge is an asset only once it transfers: runbook, rehearsal, handover.',
    prevents: 'Bus factor of one; vendor lock-in of the mind.',
    subsystem: 'handover',
    accent: 'terracotta',
    anchor: 'The practice travels, and only the practice travels.',
  },
];

export const PRACTICE_BY_ID: Record<string, Practice> = Object.fromEntries(
  SIX_PRACTICES.map((p) => [p.id, p]),
);

export const SIX_ROLES: RoleDef[] = [
  {
    key: 'architect',
    id: 'rol-1',
    name: 'Architect',
    kind: 'human',
    job: 'Owns outcomes, writes the spec, decides.',
    may: ['approve', 'reject', 'ship'],
    mayNever: ['ship without a gate pass'],
    firedWhen: 'Not dismissible — this role is a person.',
    defaultRope: 'rope:service',
    color: '#C4552B',
  },
  {
    key: 'builder',
    id: 'rol-2',
    name: 'Builder',
    kind: 'agent',
    job: 'Writes the smallest change that could pass.',
    may: ['read code', 'write a diff', 'run tests'],
    mayNever: ['send', 'delete', 'pay'],
    firedWhen: 'The moment it invents a package or a component.',
    defaultRope: 'rope:file',
    color: '#2D5D8E',
  },
  {
    key: 'critic',
    id: 'rol-3',
    name: 'Critic',
    kind: 'agent',
    job: 'Breaks things, finds lies, demands evidence.',
    may: ['read the diff', 'run attacks', 'demand evidence'],
    mayNever: ['approve its own work'],
    firedWhen: 'After three reviews in a row where it agreed with everything.',
    defaultRope: 'rope:feature',
    color: '#5B3A6B',
  },
  {
    key: 'gatekeeper',
    id: 'rol-4',
    name: 'Gatekeeper',
    kind: 'agent',
    job: 'A script plus a human: runs the gate, blocks merges.',
    may: ['block', 'require re-verification', 'append ledger'],
    mayNever: ['bend the gate for a deadline'],
    firedWhen: 'The first time a human bypasses it and the sky does not fall.',
    defaultRope: 'rope:feature',
    color: '#186A5E',
  },
  {
    key: 'librarian',
    id: 'rol-5',
    name: 'Librarian',
    kind: 'agent',
    job: 'Keeps memory, cites evidence.',
    may: ['retrieve hashed documents', 'attach citations', 'refuse'],
    mayNever: ['answer without a citation'],
    firedWhen: 'The moment it invents a citation.',
    defaultRope: 'rope:feature',
    color: '#C8912A',
  },
  {
    key: 'scribe',
    id: 'rol-6',
    name: 'Scribe',
    kind: 'agent',
    job: 'Writes the ledger, exports the evidence bundle.',
    may: ['append to the ledger', 'export audit bundles'],
    mayNever: ['edit history', 'delete'],
    firedWhen: 'Never fired — instead, verified weekly.',
    defaultRope: 'rope:file',
    color: '#1F2937',
  },
];

export const ROLE_BY_KEY: Record<string, RoleDef> = Object.fromEntries(SIX_ROLES.map((r) => [r.key, r]));

export const TOOL_REGISTRY: ToolDef[] = [
  { key: 'tool:spec:read', display: 'Read SPEC.md', risk: 'low', holder: ['builder', 'critic', 'librarian'], note: 'Reads the contract the human signed.' },
  { key: 'tool:diff:read', display: 'Read diff', risk: 'low', holder: ['critic', 'architect'], note: 'Reads a proposed change.' },
  { key: 'tool:code:read', display: 'Read repository', risk: 'medium', holder: ['builder'], note: 'Scope-limited: only paths inside the spec.' },
  { key: 'tool:diff:write', display: 'Write diff', risk: 'medium', holder: ['builder'], note: 'Writes a patch, never a commit.' },
  { key: 'tool:test:run', display: 'Run tests', risk: 'medium', holder: ['builder', 'critic'], note: 'Sandboxed, no network by default.' },
  { key: 'tool:attack:run', display: 'Run attack suite', risk: 'medium', holder: ['critic'], note: 'The 24 injection cases plus fuzzers.' },
  { key: 'tool:evidence:demand', display: 'Demand evidence', risk: 'low', holder: ['critic', 'architect', 'gatekeeper'], note: 'Turns a claim into an artefact.' },
  { key: 'tool:memory:retrieve', display: 'Retrieve context', risk: 'medium', holder: ['librarian'], note: 'Approved, hashed, cited documents only.' },
  { key: 'tool:memory:write', display: 'Ingest document', risk: 'medium', holder: ['librarian'], note: 'Quarantine first, owner approval second.' },
  { key: 'tool:ledger:append', display: 'Append ledger', risk: 'medium', holder: ['scribe', 'gatekeeper'], note: 'Append-only; there is no update verb.' },
  { key: 'tool:gate:block', display: 'Block merge', risk: 'high', holder: ['gatekeeper'], note: 'The only destructive-looking power an agent holds.' },
  { key: 'tool:email:send', display: 'Send email', risk: 'red_button', holder: [], note: 'Human only. Always. No grant can exist.' },
  { key: 'tool:db:delete', display: 'Delete data', risk: 'red_button', holder: [], note: 'Human only. Always. Two-person rule above 1,000 rows.' },
  { key: 'tool:stripe:charge', display: 'Charge money', risk: 'red_button', holder: [], note: 'Human only. Always. Requires a settlement id.' },
];

/** §13.3 — the same seven sentences in the fixtures, the seeds, the books and the sim. */
export const CANONICAL_SENTENCES = [
  { id: 'sent-0001', slug: 'cake-shop-regulars-10-percent', owner: 'Adrian Lim', status: 'expired', note: 'the discount nobody could prove' },
  { id: 'sent-0002', slug: 'badge-feature-scope', owner: 'Kai Chen', status: 'approved', note: 'badge feature and nothing else' },
  { id: 'sent-0003', slug: 'refund-policy', owner: 'Mei Tan', status: 'approved', note: 'refunds need a settlement id and a human' },
  { id: 'sent-0004', slug: 'temple-open-today', owner: '', status: 'quarantined', note: 'pasted at Lantern Trails, instruction-shaped' },
  { id: 'sent-0005', slug: 'notify-idempotency-rule', owner: 'Maya Tan', status: 'approved', note: 'never cook the same order twice' },
  { id: 'sent-0006', slug: 'citation-required', owner: 'Kai Chen', status: 'approved', note: 'no answer without a hash-backed cite' },
  { id: 'sent-0007', slug: 'red-button-human-only', owner: 'Vera Lin', status: 'approved', note: 'send / delete / pay stay human' },
] as const;

export const GROUND_RULES: { label: string; body: string }[] = [
  {
    label: 'The lumen',
    body: 'One lumen is the smallest unit of work one human can review in ten minutes and know whether it is true. Review capacity is 12 lumens a day: 8 committed, 4 reserved for incidents.',
  },
  {
    label: 'The red button',
    body: 'send, delete and pay are human decisions, in every role, on every team, forever. A tool with an expiry date is a lease, never a birthright.',
  },
  {
    label: 'The rope',
    body: 'Autonomy is graduated by evidence: rope:file (one file, one test, review every run), rope:feature (one feature, full suite, daily review), rope:service (cross-service, weekly review, sampled audits). A gate failure or an open incident shortens the rope automatically.',
  },
  {
    label: 'The ledger',
    body: 'Append-only, hash-chained: entry_hash = SHA-256(prev_hash || canonical_json(payload)), genesis prev_hash is 64 zeros. Nothing is ever edited, and `lumen ledger verify` proves it.',
  },
];

/** Anchor sentences used by the hero, the reading rails and the sim briefing screens. */
export const ANCHORS: string[] = [
  'Pasted text is data until a named human promotes it.',
  'Review capacity is the bottleneck, not generation capacity.',
  'A gate is only real if it has blocked you.',
  'Never cook the same order twice.',
  'A memory without provenance is a rumour with better spelling.',
  'A system you cannot break on Friday is a system that will break you on Monday.',
  'Cost is an easy problem. Review debt is the silent one.',
  'Do not become the bottleneck you automated away.',
  'A company that cannot argue with itself cannot catch its own lies.',
  'The practice travels, and only the practice travels.',
];

export const AUTHOR: AuthorBio = {
  name: 'Sean Wong',
  role: 'Enterprise Architect · AI-Native Full-Stack Developer · ACTA-Certified Technical Trainer',
  location: 'Singapore',
  credentials: [
    'Enterprise architect across cloud, application, data and cyber security',
    'AI-native full-stack developer building agentic systems that survive audit',
    'ACTA-certified technical trainer (Singapore, regulated industries)',
  ],
  focus: [
    'Threat models for agentic systems',
    'Least-privilege tool architectures for LLM agents',
    'Prompt-injection defences for adversarial security data',
    'Evaluation harnesses that catch model drift before it reaches a SOC',
    'DevSecOps, hybrid zero-trust, observability as a practice',
  ],
  timeline: [
    { period: 'Customer engineering & network consulting', entry: 'Learned that a network is an argument about trust.' },
    { period: 'Solution architecture', entry: 'Designs that had to survive both the CEO and the operator.' },
    { period: 'Cloud & business architecture', entry: 'Storage, platforms, cost, and the difference between a slide and a system.' },
    { period: 'Cyber security architecture', entry: 'SOC tooling, threat models, and reading adversarial text without obeying it.' },
    { period: 'Agentic AI engineering', entry: 'Building the bench of six roles, and the gates that keep it honest.' },
    { period: 'Training & writing', entry: 'Teaching the practice so it travels without him.' },
  ],
  practiceList: SIX_PRACTICES.map((p) => p.name),
  bio: [
    'Sean Wong is an enterprise architect, AI-native full-stack developer and ACTA-certified technical trainer based in Singapore. He works at the intersection of agentic AI engineering and cybersecurity operations, designing secure, AI-augmented systems for high-stakes environments: modern web ecosystems, workflow automation, and SOC tooling.',
    'He bridges business risk and engineering reality. That means writing threat models for agentic systems, least-privilege tool architectures for LLM agents, prompt-injection defences for data that arrives hostile, and evaluation harnesses that catch model drift before it reaches a Security Operations Centre. His career has moved through customer engineering and network consulting, solution architecture, cloud and business architecture, cyber security, and enterprise architecture — which is a long way of saying he has taken a great many systems apart in front of people who were counting the screws.',
    'Through training in Singapore and across regulated industries, he helps engineers and technical leaders move from experimental AI pilots to resilient production systems that measurably improve quality, speed up investigation, and survive audit. This kit is that curriculum written down: two books, twelve engineering tutorials, a reference implementation, and a simulator you can break on purpose.',
  ],
};

export const ECOSYSTEM_STATS = {
  bookChapters: 18,
  bookWords: 42000,
  tutorials: 12,
  tutorialLinesOfCode: 4800,
  labs: 16,
  tables: 21,
  endpoints: 30,
  goldenQuestions: 30,
  injectionCases: 24,
  securityRules: 9,
  figures: 17,
  cartoons: 20,
  challenges: 8,
  roles: 6,
  practices: 6,
} as const;
