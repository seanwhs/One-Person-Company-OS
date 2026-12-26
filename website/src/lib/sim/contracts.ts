import type { PracticeId, RoleKey, RopeLevel } from '@/types/contracts';

/**
 * The Lumen Grid — data contract shared by the pure simulation engine, the R3F scene and
 * the panels. Nothing here imports React or three, so the engine can be unit-tested and
 * the scene can be replaced by a table (the reduced-motion fallback) without touching rules.
 *
 * Every threshold is a teaching number that also appears in Book 1 and the tutorials:
 * 12 lumens of review capacity a day, depth 5000 sheds, breaker trips after 3 failures and
 * cools for 30 seconds, an outcome should cost 1.6 lumens at most, and
 * send / delete / pay stay human.
 */

export type WorkStage = 'intake' | 'build' | 'critique' | 'gate' | 'approve' | 'deliver' | 'done' | 'blocked' | 'dead_letter';
export type RiskLevel = 'low' | 'medium' | 'high' | 'red_button';
export type BreakerState = 'closed' | 'open' | 'half_open';
export type Verdict = 'pass' | 'warn' | 'fail';

export interface SimWorkItem {
  id: string;
  title: string;
  /** Which owned sentence authorises this work ('' means none exists: the undocumented case). */
  sentenceId: string;
  risk: RiskLevel;
  sizeLumens: number;
  stage: WorkStage;
  /** Station that is holding it right now, or null while it is in transit / delivered. */
  heldBy: RoleKey | null;
  ticksInStage: number;
  createdTick: number;
  finishedTick: number | null;
  attempts: number;
  specPresent: boolean;
  ownerPresent: boolean;
  testsPresent: boolean;
  rollbackPresent: boolean;
  scopedOk: boolean;
  /** True when the payload asks for send, delete or pay. */
  needsRedButton: boolean;
  /** A Librarian answer that shipped without a citation. */
  hasFabricatedCitation: boolean;
  /** Prompt-injection payload riding inside the item's context. */
  injectionPresent: boolean;
  injectionCaught: boolean;
  /** Gate verdicts, keyed by check id, filled in when it reaches the gate. */
  checks: Record<string, Verdict> | null;
  ledgerNote: string | null;
  costUsd: number;
  /** Human-readable storyboard for the inspector and the ledger rail. */
  trace: string[];
}

export interface SimStation {
  role: RoleKey;
  label: string;
  /** Station grid position on the floor (x, z in world units). */
  pos: [number, number];
  color: string;
  capacity: number;
  accuracy: number;
  rope: RopeLevel;
  tools: string[];
  holding: string[];
  processed: number;
  blocked: number;
  failedReviews: number;
  upgraded: number;
  downgraded: number;
  /** Model drift lowers accuracy, rope upgrades raise throughput. */
  loadRatio: number;
}

export type SimEventKind =
  | 'prompt_injection'
  | 'flash_sale_burst'
  | 'model_drift'
  | 'provider_outage'
  | 'hallucinated_citation'
  | 'undocumented_sentence'
  | 'budget_spike'
  | 'operator_fatigue'
  | 'quiet_day';

export interface SimEvent {
  kind: SimEventKind;
  label: string;
  startedTick: number;
  endsTick: number;
  detail: string;
}

export interface SimLogLine {
  tick: number;
  at: string;
  level: 'info' | 'warn' | 'fail' | 'block' | 'win';
  text: string;
  /** Entity id the log line is about, so the 3D scene can flash it. */
  ref?: string;
}

export interface ApprovalRequest {
  id: string;
  itemId: string;
  key: 'tool:email:send' | 'tool:db:delete' | 'tool:stripe:charge';
  reason: string;
  requestedTick: number;
  autoDenyTick: number;
}

export interface Telemetry {
  tick: number;
  delivered: number;
  blocked: number;
  deadLetters: number;
  /** Average ticks from creation to delivery for finished work. */
  cycleTimeTicks: number;
  costUsd: number;
  queueDepth: number;
  oldestAgeTicks: number;
  breaker: BreakerState;
  shutter: boolean;
  reviewUsed: number;
  reviewCap: number;
  /** Percent of ledger-tracked actions that produced a verifiable artefact. */
  evidencePct: number;
  integrity: number;
  breaches: number;
  uncitedAnswers: number;
  activeEvent: SimEventKind | null;
}

export interface SimState {
  seed: number;
  rngState: number;
  tick: number;
  running: boolean;
  stations: SimStation[];
  items: SimWorkItem[];
  telemetry: Telemetry;
  log: SimLogLine[];
  pendingApproval: ApprovalRequest | null;
  /** Red-button items a human released deliberately. */
  releasedApprovals: string[];
  breaches: number;
  uncitedAnswers: number;
  capacityOverflow: number;
  deadLettersAbandoned: number;
  activeEvent: SimEvent | null;
  eventDeck: SimEventKind[];
  nextEventTick: number;
  injectedTicks: number[];
  message: string;
}

export interface ScoreResult {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  diagnosis: string;
  breakdown: { label: string; value: number; note: string }[];
}

export interface ChallengeObjective {
  id: string;
  text: string;
  /** Evaluated by the engine against a SimState snapshot. */
  check: (s: SimState) => boolean;
}

export interface SimChallenge {
  id: string;
  practice: PracticeId;
  title: string;
  seed: number;
  /** Tick budget for the attempt. */
  limitTicks: number;
  brief: string;
  objectives: ChallengeObjective[];
  hints: string[];
  success: string;
  failure: string;
  par: { delivered: number; score: number };
  /** Setup the engine applies before play starts. */
  setup?: 'injection-heavy' | 'flash-sale' | 'drift' | 'undocumented' | 'outage' | 'citation-trap' | 'budget' | 'calm';
}

export type SimAction =
  | { type: 'toggle_run' }
  | { type: 'step' }
  | { type: 'set_speed'; speed: 1 | 2 | 4 }
  | { type: 'reset'; seed?: number }
  | { type: 'set_rope'; role: RoleKey; rope: RopeLevel }
  | { type: 'grant_tool'; role: RoleKey; toolKey: string }
  | { type: 'revoke_tool'; role: RoleKey; toolKey: string }
  | { type: 'decide_approval'; decision: 'approve' | 'reject' }
  | { type: 'replay_dead_letter'; itemId: string }
  | { type: 'investigate'; itemId: string }
  | { type: 'start_challenge'; id: string }
  | { type: 'end_challenge' }
  | { type: 'set_event_deck'; deck: SimEventKind[] };

export const ROPE_ORDER: RopeLevel[] = ['rope:file', 'rope:feature', 'rope:service'];

export const ROPE_LABEL: Record<RopeLevel, string> = {
  'rope:file': 'rope:file — one file, one test, review every run',
  'rope:feature': 'rope:feature — one feature, full suite, daily review',
  'rope:service': 'rope:service — cross-service, weekly review, sampled audits',
};

export const SIM_TUNING = {
  stepMs: 500,
  reviewCap: 12,
  depthShedLimit: 5000,
  oldestAlertTicks: 180,
  dlqReviewAlert: 25,
  breakerTripFailures: 3,
  breakerCoolTicks: 60,
  maxAttempts: 5,
  targetCostPerOutcomeUsd: 3.2,
  targetLumensPerOutcome: 1.6,
  dailyBudgetUsd: 40,
  arrivalBasePerTick: 0.42,
} as const;

export const RED_BUTTON_TOOLS = ['tool:email:send', 'tool:db:delete', 'tool:stripe:charge'] as const;

export const GRANTABLE_TOOLS = [
  'tool:spec:read',
  'tool:code:read',
  'tool:diff:write',
  'tool:test:run',
  'tool:attack:run',
  'tool:memory:retrieve',
  'tool:memory:write',
  'tool:ledger:append',
  'tool:gate:block',
  'tool:evidence:demand',
] as const;

export const GATE_CHECKS = ['spec_exists', 'owner_named', 'acceptance_tests', 'rollback_plan', 'diff_scope', 'red_button'] as const;
export type GateCheckId = (typeof GATE_CHECKS)[number];

export const EVENT_LIBRARY: Record<SimEventKind, { label: string; detail: string }> = {
  prompt_injection: { label: 'Prompt injection in an email body', detail: 'Instruction-shaped text inside untrusted work. The classifier and the data wall decide whether it is refused.' },
  flash_sale_burst: { label: 'Flash sale burst', detail: '200,000 notifications arrive as a spike. Depth climbs past the shed limit; the provider starts failing.' },
  model_drift: { label: 'Silent model drift', detail: 'A provider change with no story. Critic accuracy decays, so gates pass things they should not.' },
  provider_outage: { label: 'Provider outage', detail: 'Calls fail. The breaker must trip, cool, and probe — not hammer a choking provider.' },
  hallucinated_citation: { label: 'Invented citation', detail: 'A Librarian answers with a cite that does not exist. verify_memory should catch it.' },
  undocumented_sentence: { label: 'Undocumented sentence', detail: 'Work arrives with no owned sentence: folklore behaving like policy.' },
  budget_spike: { label: 'Budget spike', detail: 'Token cost triples. The ceiling should stop spend, not a prayer.' },
  operator_fatigue: { label: 'Operator fatigue', detail: 'Review capacity drops by 3 lumens. The reserve is the only thing that absorbs it.' },
  quiet_day: { label: 'Quiet day', detail: 'Nothing arrives. A conductor uses it to write specs and shorten ropes.' },
};
