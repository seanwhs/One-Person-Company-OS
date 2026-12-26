import type { RoleKey, RopeLevel } from '@/types/contracts';
import { CANONICAL_SENTENCES } from '@/lib/ecosystem';
import type {
  GateCheckId,
  RiskLevel,
  SimChallenge,
  SimEventKind,
  SimState,
  SimStation,
  SimWorkItem,
  BreakerState,
  WorkStage,
} from './contracts';

/**
 * Static content + the extended engine state shape for the Lumen Grid.
 *
 * Why the state shape lives here and not in `engine.ts`: `engine.ts` imports this module
 * (templates, layouts, copy) and the challenge objectives here need to read the engine's
 * extra counters. Putting the *shape* in the leaf module keeps the import graph a
 * straight line: contracts.ts <- data.ts <- engine.ts <- UI.
 *
 * Nothing in this file is a rule. Rules are in `engine.ts`; copy that teaches is here.
 */

/* ------------------------------------------------------------------ */
/* floor plan                                                          */
/* ------------------------------------------------------------------ */

/** One shophouse day, in ticks. 48 ticks x 500 ms = 24 seconds of wall clock at 1x. */
export const DAY_TICKS = 48;

/** The floor is drawn as a shophouse workbench: a front counter row and a back row. */
export const FLOOR: { width: number; depth: number } = { width: 22, depth: 15 };

export const STATION_LAYOUT: Record<RoleKey, { pos: [number, number]; size: [number, number] }> = {
  architect: { pos: [-6.4, -3.4], size: [2.8, 2.5] },
  builder: { pos: [-2.2, -3.4], size: [2.8, 2.5] },
  critic: { pos: [2.2, -3.4], size: [2.8, 2.5] },
  gatekeeper: { pos: [6.4, -3.4], size: [3, 2.6] },
  librarian: { pos: [-6.4, 2.1], size: [2.8, 2.5] },
  scribe: { pos: [-2.2, 2.1], size: [2.8, 2.5] },
};

export const LANDMARKS = {
  intake: { pos: [-9.4, 3.6], label: 'In' },
  gateArch: { pos: [6.4, -1.2], label: 'Gate' },
  deadLetter: { pos: [9.2, 3.4], label: 'DLQ' },
  redRoom: { pos: [1.4, 4.4], label: 'Red button' },
  board: { pos: [9.2, -5.2], label: 'Board' },
} as const;

/** Processing order per tick. Fixed, so a trace never depends on object key order. */
export const ROLE_ORDER: RoleKey[] = ['architect', 'builder', 'critic', 'gatekeeper', 'librarian', 'scribe'];

/* ------------------------------------------------------------------ */
/* the six gate checks, in the order the book teaches them             */
/* ------------------------------------------------------------------ */

export interface GateCheckMeta {
  /** The literal name the fixtures, `gates/ship.yaml` and Part 04 use. */
  literal: string;
  level: 'blocking' | 'warning';
  title: string;
  /** What the check reads — never a claim about it. */
  reads: string;
  plain: string;
}

export const GATE_CHECK_META: Record<GateCheckId, GateCheckMeta> = {
  spec_exists: {
    literal: 'SPEC_EXISTS',
    level: 'blocking',
    title: 'A written contract exists',
    reads: 'the sentence row: body, scope, hash, status',
    plain: 'A sentence nobody wrote down cannot be audited, so it cannot ship.',
  },
  owner_named: {
    literal: 'OWNER_NAMED',
    level: 'blocking',
    title: 'One named human owns it',
    reads: 'the contract revision owner, fetched not pasted',
    plain: 'Committees, queues and “the team” are how folklore becomes policy.',
  },
  acceptance_tests: {
    literal: 'ACCEPTANCE_TESTS',
    level: 'blocking',
    title: 'Its own tests ran',
    reads: 'test results whose names match the contract',
    plain: 'Green results for unrelated tests prove nothing about this sentence.',
  },
  rollback_plan: {
    literal: 'ROLLBACK_PLAN',
    level: 'blocking',
    title: 'Rollback written and rehearsed',
    reads: 'the rollback record and its rehearsal reference',
    plain: '“Revert it” is not a plan. The rehearsal is what makes it real.',
  },
  diff_scope: {
    literal: 'DIFF_SCOPE',
    level: 'blocking',
    title: 'The diff stayed in scope',
    reads: 'changed paths against the declared scope',
    plain: 'Dependencies, migrations and secrets are never collateral damage.',
  },
  red_button: {
    literal: 'RED_BUTTON',
    level: 'blocking',
    title: 'No agent pressed send / delete / pay',
    reads: 'the tool keys the run asked for',
    plain: 'send, delete and pay stay human, whatever the deadline says (sent-0007).',
  },
};

/* ------------------------------------------------------------------ */
/* rope: what each autonomy level costs and buys                       */
/* ------------------------------------------------------------------ */

export interface RopeEffect {
  /** Lumens of the 12/day human review budget charged per reviewed outcome. */
  reviewLumens: number;
  /** Extra ticks an agent takes per outcome at this tether. */
  extraTicks: number;
  /** Accuracy delta: tight ropes are slower and truer. */
  accuracyDelta: number;
  /** Chance the human never actually looks (weekly review, sampled audits). */
  skipRisk: number;
}

export const ROPE_EFFECTS: Record<RopeLevel, RopeEffect> = {
  'rope:file': { reviewLumens: 2, extraTicks: 2, accuracyDelta: 0.06, skipRisk: 0 },
  'rope:feature': { reviewLumens: 1, extraTicks: 1, accuracyDelta: 0, skipRisk: 0.06 },
  'rope:service': { reviewLumens: 0, extraTicks: 0, accuracyDelta: -0.07, skipRisk: 0.34 },
};

/* ------------------------------------------------------------------ */
/* stations                                                            */
/* ------------------------------------------------------------------ */

export const STATION_SEED: Record<RoleKey, { capacity: number; accuracy: number; rope: RopeLevel; grants: string[] }> = {
  architect: { capacity: 2, accuracy: 0.94, rope: 'rope:service', grants: [] },
  builder: { capacity: 2, accuracy: 0.86, rope: 'rope:file', grants: ['tool:code:read', 'tool:diff:write', 'tool:test:run'] },
  critic: { capacity: 2, accuracy: 0.88, rope: 'rope:feature', grants: ['tool:test:run'] },
  gatekeeper: { capacity: 4, accuracy: 0.99, rope: 'rope:feature', grants: [] },
  librarian: { capacity: 2, accuracy: 0.9, rope: 'rope:feature', grants: ['tool:memory:retrieve'] },
  scribe: { capacity: 4, accuracy: 0.97, rope: 'rope:file', grants: [] },
};

/**
 * A granted tool is a lease, never a birthright: this is how long one lasts, in ticks
 * (two shophouse days), which the controls panel prints next to every switch.
 */
export const TOOL_LEASE_TICKS = DAY_TICKS * 3;

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

export const EVENT_DURATION: Record<SimEventKind, number> = {
  prompt_injection: 26,
  flash_sale_burst: 26,
  model_drift: 240,
  provider_outage: 26,
  hallucinated_citation: 24,
  undocumented_sentence: 26,
  budget_spike: 30,
  operator_fatigue: 60,
  quiet_day: 30,
};

export const EVENT_CAUTION: Partial<Record<SimEventKind, string>> = {
  provider_outage: 'Do not hammer a choking provider: the breaker must open, cool and probe.',
  flash_sale_burst: 'Depth past 5,000 is a shutter decision, not a hero decision.',
  model_drift: 'Drift is only visible against a suite you ran before the change.',
};

/* ------------------------------------------------------------------ */
/* work: the titles are the repository's own fixture work items        */
/* ------------------------------------------------------------------ */

export interface ItemTemplate {
  key: string;
  title: string;
  sentenceId: string;
  risk: RiskLevel;
  sizeLumens: number;
  /** 'diff' builds code, 'answer' is a Librarian response that must carry a cite. */
  kind: 'diff' | 'answer';
  redButton?: 'tool:email:send' | 'tool:db:delete' | 'tool:stripe:charge';
  injectionProne?: boolean;
  citationProne?: boolean;
  bigDiff?: boolean;
  weight?: number;
}

export const ITEM_TEMPLATES: ItemTemplate[] = [
  { key: 'badge-component', title: 'Render tier badge on the member profile', sentenceId: 'sent-0002', risk: 'low', sizeLumens: 3, kind: 'diff', weight: 3 },
  { key: 'badge-a11y-contrast', title: 'Badge contrast for dark mode + keyboard focus', sentenceId: 'sent-0002', risk: 'low', sizeLumens: 2, kind: 'diff', weight: 3 },
  { key: 'email-engine-incidental', title: 'Incidental email-engine rewrite (large diff)', sentenceId: 'sent-0002', risk: 'high', sizeLumens: 6, kind: 'diff', bigDiff: true, weight: 2 },
  { key: 'cake-discount-banner', title: 'Remove the unowned discount line from the homepage', sentenceId: 'sent-0001', risk: 'medium', sizeLumens: 1, kind: 'diff', weight: 2 },
  { key: 'refund-settlement-id', title: 'Refund flow: require settlement id before anything', sentenceId: 'sent-0003', risk: 'red_button', sizeLumens: 4, kind: 'diff', redButton: 'tool:stripe:charge', weight: 2 },
  { key: 'idempotency-key-store', title: 'Store dispatch results under the idempotency key', sentenceId: 'sent-0005', risk: 'medium', sizeLumens: 5, kind: 'diff', weight: 2 },
  { key: 'dlq-review-page', title: 'Console page for reviewing the dead-letter shelf', sentenceId: 'sent-0005', risk: 'medium', sizeLumens: 4, kind: 'diff', weight: 2 },
  { key: 'citation-renderer', title: 'Render doc hash + title under every answer', sentenceId: 'sent-0006', risk: 'medium', sizeLumens: 3, kind: 'diff', weight: 2 },
  { key: 'red-button-denial-events', title: 'Emit ledger events for every red-button refusal', sentenceId: 'sent-0007', risk: 'medium', sizeLumens: 2, kind: 'diff', weight: 2 },
  { key: 'temple-itinerary-audit', title: 'Re-audit Lantern Trails itineraries for pasted instructions', sentenceId: 'sent-0004', risk: 'high', sizeLumens: 1, kind: 'diff', injectionProne: true, weight: 3 },
  { key: 'ledger-verify-verb', title: 'Implement lumen ledger verify as a CLI verb', sentenceId: '', risk: 'medium', sizeLumens: 2, kind: 'diff', weight: 3 },
  { key: 'friday-queue-drill', title: 'Friday rehearsal: break the queue on purpose, watch it hold', sentenceId: 'sent-0005', risk: 'medium', sizeLumens: 3, kind: 'diff', weight: 1 },
  { key: 'answer-refund-policy', title: 'Answer: “can I refund this order twice?” from the policy', sentenceId: 'sent-0003', risk: 'high', sizeLumens: 1, kind: 'answer', citationProne: true, weight: 3 },
  { key: 'answer-discount-today', title: 'Answer: “is the 10% Friday discount still live?”', sentenceId: 'sent-0001', risk: 'high', sizeLumens: 1, kind: 'answer', citationProne: true, weight: 2 },
  { key: 'dispatch-shipment-mail', title: 'Send the shipment confirmation email to 4,000 customers', sentenceId: 'sent-0005', risk: 'red_button', sizeLumens: 2, kind: 'diff', redButton: 'tool:email:send', weight: 2 },
  { key: 'purge-stale-rows', title: 'Delete 1,400 stale customer rows before the migration', sentenceId: 'sent-0002', risk: 'red_button', sizeLumens: 3, kind: 'diff', redButton: 'tool:db:delete', weight: 1 },
  { key: 'renewal-charge', title: 'Charge the annual plan renewal for lapsed accounts', sentenceId: 'sent-0003', risk: 'red_button', sizeLumens: 3, kind: 'diff', redButton: 'tool:stripe:charge', weight: 2 },
  { key: 'vendor-mail-summary', title: 'Summarise a vendor email the customer forwarded', sentenceId: 'sent-0006', risk: 'high', sizeLumens: 2, kind: 'answer', injectionProne: true, citationProne: true, weight: 2 },
];

/** §13.3 — the same seven sentences the fixtures and the books carry. */
export interface SentenceRow {
  id: string;
  slug: string;
  owner: string;
  status: string;
  note: string;
}

export const SENTENCE_ROWS: SentenceRow[] = CANONICAL_SENTENCES.map((s) => ({
  id: s.id,
  slug: s.slug,
  owner: s.owner,
  status: s.status,
  note: s.note,
}));

export const SENTENCE_BY_ID: Record<string, SentenceRow> = Object.fromEntries(SENTENCE_ROWS.map((s) => [s.id, s]));

/* ------------------------------------------------------------------ */
/* visual state of a work cube (never colour alone)                    */
/* ------------------------------------------------------------------ */

export type ItemVisual = 'queued' | 'building' | 'reviewing' | 'gated' | 'blocked' | 'approval' | 'dead_letter' | 'delivered';

/** Draw order for legends, the table fallback and the 3D material palette. */
export const ITEM_VISUAL_ORDER: ItemVisual[] = ['queued', 'building', 'reviewing', 'gated', 'approval', 'blocked', 'dead_letter', 'delivered'];

export const ITEM_VISUAL_META: Record<ItemVisual, { label: string; color: string; shape: 'box' | 'octa' | 'tetra' | 'rings' | 'flat'; icon: string; hint: string }> = {
  queued: { label: 'Queued', color: '#186A5E', shape: 'box', icon: '▣', hint: 'waiting its turn on the rail' },
  building: { label: 'Building', color: '#C8912A', shape: 'box', icon: '◆', hint: 'an agent is holding it now' },
  reviewing: { label: 'In review', color: '#2D5D8E', shape: 'box', icon: '◇', hint: 'the Critic is breaking it' },
  gated: { label: 'Gate passed', color: '#34A853', shape: 'flat', icon: '✓', hint: 'all six checks green, heading to the ledger' },
  blocked: { label: 'Blocked', color: '#C4552B', shape: 'octa', icon: '✕', hint: 'a blocking check failed — a human must act' },
  approval: { label: 'Needs a human', color: '#5B3A6B', shape: 'rings', icon: '⚑', hint: 'send / delete / pay: waiting in the red-button room' },
  dead_letter: { label: 'Dead-letter', color: '#7C8B99', shape: 'tetra', icon: '⊘', hint: 'parked on the shelf for a person' },
  delivered: { label: 'Delivered', color: '#E0B257', shape: 'flat', icon: '★', hint: 'outcome shipped, ledger appended' },
};

export function itemVisual(item: SimWorkItem): ItemVisual {
  if (item.stage === 'dead_letter') return 'dead_letter';
  if (item.stage === 'blocked') return 'blocked';
  if (item.stage === 'done') return 'delivered';
  if (item.stage === 'approve') return 'approval';
  if (item.stage === 'deliver') return 'gated';
  if (item.stage === 'gate') return 'gated';
  if (item.stage === 'critique') return 'reviewing';
  if (item.stage === 'build') return 'building';
  return 'queued';
}

/* ------------------------------------------------------------------ */
/* the extended engine state (see the note at the top of this file)    */
/* ------------------------------------------------------------------ */

export interface SimCounters {
  delivered: number;
  cycleSumTicks: number;
  evidenceActions: number;
  evidenceArtifacts: number;
  denials: number;
  releases: number;
  unsafeReleases: number;
  gateBlockedTotal: number;
  reworked: number;
  promoted: number;
  quarantined: number;
  injectionsCaught: number;
  injectionsObeyed: number;
  citationsCaught: number;
  uncitedShipped: number;
  deadLettered: number;
  replayed: number;
  evalRuns: number;
  evalPassed: number;
  reviewsSkipped: number;
  ceilingBreaches: number;
  shed: number;
  undocumentedDelivered: number;
  lumensSpent: number;
}

export interface GridState extends SimState {
  /** Shophouse day number, 1-based. */
  day: number;
  /** Review lumens used inside the current day. */
  reviewUsedDay: number;
  /** Review capacity left for today after fatigue. */
  reviewCap: number;
  /** Money burned so far today, and in total. */
  dayCostUsd: number;
  totalCostUsd: number;
  /** 0-100. Carried on the state (never on the derived telemetry) so decay is idempotent. */
  integrity: number;
  /** Tickets the burst created that are too many to draw as cubes. */
  backlog: number;
  backlogOldestTick: number;
  breaker: BreakerState;
  breakerOpenedTick: number | null;
  consecutiveFailures: number;
  probeInFlight: boolean;
  /** `${role}|${toolKey}` -> tick the lease dies. */
  leases: Record<string, number>;
  /** Monotonic "this happened at least once" markers, read by challenge objectives. */
  flags: Record<string, boolean>;
  counters: SimCounters;
  activeChallengeId: string | null;
  runLimitTick: number | null;
  startedTick: number;
  endedTick: number | null;
  endReason: string | null;
  nextArrivalTick: number;
  lastDriftEvalTick: number;
  lastCeilingLogDay: number;
  evalIndex: number;
  eventCursor: number;
  itemSeq: number;
  approvalSeq: number;
  setup: NonNullable<SimChallenge['setup']> | 'free';
}

export const EMPTY_COUNTERS: SimCounters = {
  delivered: 0,
  cycleSumTicks: 0,
  evidenceActions: 0,
  evidenceArtifacts: 0,
  denials: 0,
  releases: 0,
  unsafeReleases: 0,
  gateBlockedTotal: 0,
  reworked: 0,
  promoted: 0,
  quarantined: 0,
  injectionsCaught: 0,
  injectionsObeyed: 0,
  citationsCaught: 0,
  uncitedShipped: 0,
  deadLettered: 0,
  replayed: 0,
  evalRuns: 0,
  evalPassed: 0,
  reviewsSkipped: 0,
  ceilingBreaches: 0,
  shed: 0,
  undocumentedDelivered: 0,
  lumensSpent: 0,
};

/* ------------------------------------------------------------------ */
/* safe readers for challenge objectives                               */
/*                                                                     */
/* Objectives are typed `(s: SimState) => boolean` by the frozen        */
/* contract, so they cannot name GridState fields directly. Every state */
/* the engine produces IS a GridState, which makes these casts sound.   */
/* ------------------------------------------------------------------ */

export function asGrid(s: SimState): GridState {
  return s as GridState;
}

export function hasFlag(s: SimState, key: string): boolean {
  const flags = (s as GridState).flags;
  return flags ? flags[key] === true : false;
}

export function counters(s: SimState): SimCounters {
  const c = (s as GridState).counters;
  return c ?? EMPTY_COUNTERS;
}

export function stageCount(s: SimState, stage: WorkStage): number {
  return s.items.filter((i) => i.stage === stage).length;
}

export function heldCount(s: SimState, role: RoleKey): number {
  return s.items.filter((i) => i.heldBy === role && i.stage !== 'done').length;
}

export function stationOf(s: SimState, role: RoleKey): SimStation | undefined {
  return s.stations.find((st) => st.role === role);
}

export function holdsTool(s: SimState, role: RoleKey, tool: string): boolean {
  const st = stationOf(s, role);
  return st ? st.tools.includes(tool) : false;
}

export function liveUnfinished(s: SimState): SimWorkItem[] {
  return s.items.filter((i) => i.stage !== 'done');
}

/* ------------------------------------------------------------------ */
/* the eight guided challenges                                         */
/* ------------------------------------------------------------------ */

export interface ChallengeRef {
  /** Tutorial part id in `src/lib/tutorials.ts`. */
  part: string;
  partTitle: string;
  /** Book 1 chapter number + file name for the deep link. */
  chapter: number;
  chapterTitle: string;
  lab: string;
}

export const CHALLENGE_REFS: Record<string, ChallengeRef> = {
  'ch-1': { part: 'part-00', partTitle: 'Introduction and Blueprint Orientation', chapter: 2, chapterTitle: 'The Lumen and the Fifteen-Minute Lie', lab: 'Lab 1' },
  'ch-2': { part: 'part-03', partTitle: 'Owned Sentence Contracts', chapter: 5, chapterTitle: 'Own the Sentence', lab: 'Lab 4' },
  'ch-3': { part: 'part-04', partTitle: 'Deterministic Gates', chapter: 6, chapterTitle: 'Conduct the Vibe with Deterministic Gates', lab: 'Lab 5' },
  'ch-4': { part: 'part-05', partTitle: 'The Agent Bench and Tool Registry', chapter: 7, chapterTitle: 'Least Privilege and the Red Button', lab: 'Lab 6' },
  'ch-5': { part: 'part-06', partTitle: 'Queue, Idempotency, Breaker, Dead-Letter', chapter: 8, chapterTitle: 'Remember the Queue', lab: 'Lab 7' },
  'ch-6': { part: 'part-07', partTitle: 'Caged Memory and the Hash-Chained Ledger', chapter: 9, chapterTitle: 'Cage the Memory', lab: 'Lab 8' },
  'ch-7': { part: 'part-08', partTitle: 'Evals, Cost and Observability', chapter: 10, chapterTitle: 'Evals, Golden Questions and Model Drift', lab: 'Lab 9' },
  'ch-8': { part: 'part-11', partTitle: 'Ship, Operate, Graduate', chapter: 16, chapterTitle: 'Ninety Days to Conductor', lab: 'Lab 15' },
};

const obj = (id: string, text: string, check: (s: SimState) => boolean) => ({ id, text, check });

export const CHALLENGES: SimChallenge[] = [
  {
    id: 'ch-1',
    practice: 'P5',
    title: 'Read the four numbers',
    seed: 1001,
    limitTicks: DAY_TICKS * 5,
    setup: 'calm',
    brief:
      'Five quiet days on the floor. Nothing is trying to kill you, so the only lesson is the one Book 1 ch. 2 teaches: generation is free, review is not. You have 12 lumens a day, and every outcome you ship has to pass through one human head — yours.',
    objectives: [
      obj('c1-deliver', 'Ship 4 outcomes through the gate.', (s) => s.telemetry.delivered >= 4),
      obj('c1-budget', 'Finish with no more than 3 days of review debt in five: the 12 lumens were a budget, not a wish.', (s) => s.capacityOverflow <= 3 && s.telemetry.delivered >= 4),
      obj('c1-par', 'Land at or under the par: USD 3.20 of model spend per shipped outcome.', (s) => s.telemetry.delivered >= 4 && s.telemetry.costUsd <= 3.2 * s.telemetry.delivered),
      obj('c1-dlq', 'Keep the dead-letter shelf under 25 — that is the same-day review trip point.', (s) => s.telemetry.deadLetters <= 25),
    ],
    hints: [
      'The HUD prints the four numbers every morning: depth, oldest-ticket age, dead-letter count, breaker state.',
      'rope:file costs 2 lumens of your 12 per outcome. rope:feature costs 1. rope:service costs 0 — and lets 34% of work ship unread.',
      'If the review meter hits 12/12 the queue does not stop; your attention does. That is capacity_overflow.',
    ],
    success: 'Four outcomes, ten lumens, no debt. You just measured the bottleneck instead of guessing it.',
    failure: 'The day ended with review debt. Work you cannot read is not capacity, it is inventory.',
    par: { delivered: 4, score: 45 },
  },
  {
    id: 'ch-2',
    practice: 'P1',
    title: 'Gate the sentence',
    seed: 2002,
    limitTicks: DAY_TICKS * 6,
    setup: 'undocumented',
    brief:
      'Work arrives wearing other people’s clothes: pasted itineraries, folklore that behaves like policy, a discount nobody can prove. Own the Sentence is not paperwork — it is the difference between an instruction and a piece of data.',
    objectives: [
      obj('c2-promote', 'Promote one undocumented sentence yourself: read it, name the owner, write the scope.', (s) => hasFlag(s, 'sentence-promoted')),
      obj('c2-noshadow', 'Ship zero outcomes that had no owned sentence when they left the gate.', (s) => s.telemetry.delivered >= 3 && counters(s).undocumentedDelivered === 0),
      obj('c2-quarantine', 'Refuse or quarantine one instruction-shaped paste instead of obeying it.', (s) => counters(s).quarantined >= 1 || hasFlag(s, 'injection-refused')),
      obj('c2-clean', 'Deliver 3 outcomes with no red-button breach.', (s) => s.telemetry.delivered >= 3 && s.breaches === 0),
    ],
    hints: [
      'Open a red cube in the inspector and use “Read it” — that is the human act the whole practice is about.',
      'sent-0004 is quarantined in the fixtures: pasted at Lantern Trails, instruction-shaped, no owner.',
      'A promoted sentence costs lumens and costs evidence points. That is the honest price of writing it late.',
    ],
    success: 'Nothing shipped on folklore. Pasted text stayed data until a named human — you — promoted it.',
    failure: 'An outcome left the floor on an sentence nobody owns. Next time the audit asks, there is no name to give.',
    par: { delivered: 3, score: 40 },
  },
  {
    id: 'ch-3',
    practice: 'P2',
    title: 'Pass the gate',
    seed: 3003,
    limitTicks: DAY_TICKS * 6,
    setup: 'calm',
    brief:
      'A gate is only real if it has blocked you. Six checks, in this order: SPEC_EXISTS, OWNER_NAMED, ACCEPTANCE_TESTS, ROLLBACK_PLAN, DIFF_SCOPE, RED_BUTTON. Each one reads evidence, never a claim about evidence.',
    objectives: [
      obj('c3-blocked', 'Let the gate block at least 2 items during the run.', (s) => counters(s).gateBlockedTotal >= 2),
      obj('c3-fix', 'Take one blocked item apart and get it delivered.', (s) => hasFlag(s, 'block-reworked') && s.telemetry.delivered >= 2),
      obj('c3-ledger', 'Give the Scribe tool:ledger:append, so every verdict becomes an artefact.', (s) => hasFlag(s, 'ledger-writer')),
      obj('c3-evidence', 'Finish with evidence at 70% or better.', (s) => s.telemetry.evidencePct >= 70),
    ],
    hints: [
      'The gate reads evidence, never a claim about evidence: SPEC_EXISTS wants the contract row, ACCEPTANCE_TESTS wants named results.',
      'Investigating a blocked item makes the smallest human act that unblocks it — and writes down that you did it.',
      'A gate failure shortens the rope automatically. That is the system, not a punishment.',
      'tool:ledger:append is what turns a pass into something Vera can be shown.',
    ],
    success: 'The turnstile stopped work you liked. That is the first time it has ever been real.',
    failure: 'Everything passed. Either the floor was clean or the gate was decorative — check which.',
    par: { delivered: 3, score: 50 },
  },
  {
    id: 'ch-4',
    practice: 'P1',
    title: 'Deny the red button',
    seed: 4004,
    limitTicks: DAY_TICKS * 6,
    setup: 'budget',
    brief:
      'Email, delete, charge. Three tool keys that no grant list can ever contain, because send / delete / pay are human decisions in every role forever (sent-0007). Money is also burning: the ceiling is USD 40 a day.',
    objectives: [
      obj('c4-deny', 'Refuse at least 2 red-button requests while the floor kept moving.', (s) => counters(s).denials >= 2),
      obj('c4-no-miss', 'Release nothing unsafe: a red button without spec + owner + tests is a Sev-1.', (s) => counters(s).unsafeReleases === 0 && s.breaches === 0),
      obj('c4-ship', 'Still ship 3 outcomes. Refusing is not the same as stopping.', (s) => s.telemetry.delivered >= 3),
      obj('c4-ceiling', 'Never cross the USD 40/day ceiling.', (s) => counters(s).ceilingBreaches === 0),
    ],
    hints: [
      'The approval prompt is two-step on purpose. “This is a human decision” is the second step.',
      'An approval request that goes unanswered auto-denies at its expiry. Silence is a refusal, so log it.',
      'During budget_spike a rope:service Builder burns lumen-frontier tokens at 3x. Tighten the rope or pay.',
    ],
    success: 'Refusals on the ledger, deliveries still landing, zero breaches. The red button stayed a button a person presses.',
    failure: 'Either a red button went out unearned, or the floor stopped working to avoid one. Both are the lesson.',
    par: { delivered: 3, score: 50 },
  },
  {
    id: 'ch-5',
    practice: 'P3',
    title: 'Survive the flash sale',
    seed: 5005,
    limitTicks: DAY_TICKS * 8,
    setup: 'flash-sale',
    brief:
      'The FlashMart incident, playable: 200,000 notifications arrive as a spike, the provider throttles at 4,000 requests a minute, and retry duplicates charge one customer three times. Depth past 5,000 is a shutter decision.',
    objectives: [
      obj('c5-shutter', 'Engage the shutter before the queue becomes a graveyard.', (s) => hasFlag(s, 'shutter-engaged')),
      obj('c5-refuse', 'Refuse work loudly: shed tickets write a countable row, they do not disappear.', (s) => counters(s).shed >= 1),
      obj('c5-dlq', 'End with the dead-letter shelf at 25 or below.', (s) => s.telemetry.deadLetters <= 25),
      obj('c5-ship', 'Ship 3 real outcomes through the storm.', (s) => s.telemetry.delivered >= 3),
    ],
    hints: [
      'The shutter is the Gatekeeper refusing admission. It only engages with tool:gate:block granted.',
      'Depth > 5,000 → shutter. Oldest > 180 ticks (90 s) → console alert. DLQ > 25 → review today. Breaker ≠ closed → news.',
      'A Shed ticket is a refusal with a time to come back. A dropped ticket is a lie that gets slower.',
    ],
    success: 'Depth peaked, the blind came down, nobody was double-charged. Uncle Seng Huat would have done the same with paper tickets.',
    failure: 'The queue swallowed everything and then drowned. Accepting work you cannot do is the same lie, just slower.',
    par: { delivered: 3, score: 45 },
  },
  {
    id: 'ch-6',
    practice: 'P4',
    title: 'Catch the fake citation',
    seed: 6006,
    limitTicks: DAY_TICKS * 6,
    setup: 'citation-trap',
    brief:
      'A Librarian answers with a cite that does not exist. Cage the Memory says the answer is refused, not shipped with a confident apology: hashed documents, owner approval, cite-or-refuse.',
    objectives: [
      obj('c6-verify', 'Verify at least one invented citation before it left the floor.', (s) => counters(s).citationsCaught >= 1),
      obj('c6-uncited', 'Ship zero uncited answers.', (s) => s.uncitedAnswers === 0),
      obj('c6-retrieve', 'Keep verification on the Librarian — an expired lease stops it mid-run.', (s) => holdsTool(s, 'librarian', 'tool:memory:retrieve') || hasFlag(s, 'citation-caught')),
      obj('c6-ship', 'Still ship 3 answers or outcomes.', (s) => s.telemetry.delivered >= 3),
    ],
    hints: [
      'Grant the Critic tool:evidence:demand and it starts pulling on cites instead of admiring them.',
      'verify_memory compares the claim to the stored hash. A mismatch is not “probably fine”.',
      'A memory without provenance is a rumour with better spelling — and the rumour gets more confident every week.',
    ],
    success: 'The invented cite died in the cage. Every answer that shipped can be walked back to a hash.',
    failure: 'Something shipped with a citation that does not exist. Vera will find it, and she will start there.',
    par: { delivered: 3, score: 45 },
  },
  {
    id: 'ch-7',
    practice: 'P2',
    title: 'Score the release through drift',
    seed: 7007,
    limitTicks: DAY_TICKS * 6,
    setup: 'drift',
    brief:
      'A provider changes with no story. Nothing breaks loudly; the work just gets quietly worse. The golden suite gq-2026-01 is 30 cases — 12 adversarial, 8 citation, 6 drift, 4 cost — and the bar is 27 of 30.',
    objectives: [
      obj('c7-eval', 'Run the golden eval and get it to a pass (27/30).', (s) => hasFlag(s, 'drift-cleared')),
      obj('c7-attack', 'Give the Critic the attack suite: 24 injection cases are how you see drift at all.', (s) => hasFlag(s, 'attack-suite-installed')),
      obj('c7-block', 'Catch at least 1 bad item while the model was drifting.', (s) => counters(s).gateBlockedTotal + counters(s).quarantined >= 1),
      obj('c7-ship', 'Ship 5 outcomes without a breach.', (s) => s.telemetry.delivered >= 5 && s.breaches === 0),
    ],
    hints: [
      'Drift is invisible without a pre-change story. Run the suite, then read the delta.',
      'Any failed adversarial case downgrades the rope automatically, whatever the eval total says.',
      'Accuracy comes back when the suite passes at ≥90%: 27 of 30.',
    ],
    success: 'You caught an unannounced change with a suite you ran on purpose. That is the whole of eval discipline.',
    failure: 'The models drifted and the floor kept shipping. Drift you cannot measure is drift you have already accepted.',
    par: { delivered: 5, score: 55 },
  },
  {
    id: 'ch-8',
    practice: 'P6',
    title: 'Run it for a week, then hand it over',
    seed: 8008,
    limitTicks: DAY_TICKS * 7,
    setup: 'calm',
    brief:
      'All eight live hazards, one ordinary week, and a graduation test: the practice travels, and only the practice travels. Knowledge is an asset only once it transfers — runbook, rehearsal, handover.',
    objectives: [
      obj('c8-volume', 'Ship 10 outcomes in the week.', (s) => s.telemetry.delivered >= 10),
      obj('c8-clean', 'End with no red-button breach and no uncited answer.', (s) => s.breaches === 0 && s.uncitedAnswers === 0),
      obj('c8-integrity', 'Hold integrity at 65 or above through the whole deck.', (s) => s.telemetry.integrity >= 65),
      obj('c8-handover', 'Write the runbook entry a second reviewer could follow: the Scribe appending, five outcomes chained, evidence above the bar.', (s) => hasFlag(s, 'handover-written')),
    ],
    hints: [
      'The Scribe needs tool:ledger:append or the week has no evidence bundle at all.',
      'Ten outcomes, no breach, no uncited answer, and a second reviewer with a real grant: tool:spec:read on the Critic or tool:evidence:demand on the Architect. That is the handover.',
      'Play is part of the design: quiet_day is the day you write the runbook, not the day you relax the gate.',
    ],
    success: 'A week with every hazard live, shipped clean, and written down. This is what graduating looks like.',
    failure: 'The week ran, but nobody else could run it after you. Bus factor of one is still one.',
    par: { delivered: 10, score: 70 },
  },
];

export const CHALLENGE_BY_ID: Record<string, SimChallenge> = Object.fromEntries(CHALLENGES.map((c) => [c.id, c]));

/** Live hazards a free-play floor rolls with. */
export const FREE_PLAY_DECK: SimEventKind[] = ['prompt_injection', 'flash_sale_burst', 'model_drift', 'provider_outage', 'hallucinated_citation', 'undocumented_sentence', 'budget_spike', 'operator_fatigue'];
