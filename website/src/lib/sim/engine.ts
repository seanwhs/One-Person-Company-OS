import type { RoleKey, RopeLevel } from '@/types/contracts';
import { ROLE_BY_KEY } from '@/lib/ecosystem';
import {
  EVENT_LIBRARY,
  GATE_CHECKS,
  GRANTABLE_TOOLS,
  RED_BUTTON_TOOLS,
  ROPE_ORDER,
  SIM_TUNING,
  type ApprovalRequest,
  type GateCheckId,
  type SimAction,
  type SimEventKind,
  type SimLogLine,
  type SimStation,
  type SimState,
  type SimWorkItem,
  type ScoreResult,
  type Telemetry,
  type Verdict,
  type WorkStage,
} from './contracts';
import {
  CHALLENGE_BY_ID,
  DAY_TICKS,
  EMPTY_COUNTERS,
  EVENT_DURATION,
  GATE_CHECK_META,
  ITEM_TEMPLATES,
  ROLE_ORDER,
  ROPE_EFFECTS,
  SENTENCE_BY_ID,
  STATION_LAYOUT,
  STATION_SEED,
  TOOL_LEASE_TICKS,
  FREE_PLAY_DECK,
  type GridState,
  type ItemTemplate,
  type SimCounters,
} from './data';

/**
 * The Lumen Grid engine. Pure, tick-based, deterministic.
 *
 * Discipline (all of it load-bearing for the pedagogy, not decoration):
 *  - `stepSim` / `applyAction` never mutate their input; `stepSim` works on one deep clone.
 *  - `Math.random` and `Date.now` never appear in this file. Randomness is mulberry32 rounds
 *    threaded through `state.rngState`; time is `state.tick`.
 *  - Consequence: `replay(seed, actions)` reproduces any run, and the two rails in the UI
 *    ("copy trace", "run again with this seed") are honest claims.
 *
 * Every threshold is read from `SIM_TUNING` / `docs/ECOSYSTEM-SPEC.md` §13.1: 12 lumens a day,
 * shed above depth 5,000, alert above 180 ticks (~90 s) of oldest-ticket age, review the
 * dead-letter shelf past 25, trip the breaker after 3 consecutive failures and cool it for
 * 60 ticks (~30 s), 5 attempts maximum, USD 40 a day ceiling, USD 3.20 and 1.6 lumens per outcome.
 */

const FLOOR_CAP = 38;
const DONE_TTL = 9;
const APPROVAL_STALE_TICKS = 24;
/** One admitted cube stands for this many queued burst tickets, so the shelf is drainable in a shift. */
const BURST_BATCH = 40;
const CEILING = SIM_TUNING.dailyBudgetUsd;
const TICK_SECONDS = SIM_TUNING.stepMs / 1000;

const TEMPLATE_BY_TITLE = new Map(ITEM_TEMPLATES.map((t) => [t.title, t]));

/* ------------------------------------------------------------------ */
/* rng                                                                 */
/* ------------------------------------------------------------------ */

/** One mulberry32 round as a pure step: (state) -> (value, state). */
export function nextRandom(rngState: number): [number, number] {
  const a = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, a >>> 0];
}

/** The generator the tutorial pseudocode names, built on the same round the state threads. */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    const [v, ns] = nextRandom(s);
    s = ns;
    return v;
  };
}

function makeRng(start: number) {
  let s = start >>> 0;
  const next = (): number => {
    const [v, ns] = nextRandom(s);
    s = ns;
    return v;
  };
  return {
    next,
    int: (maxExclusive: number): number => Math.floor(next() * maxExclusive),
    chance: (p: number): boolean => next() < p,
    pick: <T>(arr: readonly T[]): T | undefined => (arr.length > 0 ? arr[Math.floor(next() * arr.length)] : undefined),
    state: (): number => s,
  };
}

type Rng = ReturnType<typeof makeRng>;

/* ------------------------------------------------------------------ */
/* formatting / accessors                                              */
/* ------------------------------------------------------------------ */

/** A shophouse day is DAY_TICKS long and starts at 08:00; 1 tick = 10 simulated minutes. */
export function tickClockLabel(tick: number): string {
  const day = Math.floor(tick / DAY_TICKS) + 1;
  const minutesOfDay = Math.floor(((tick % DAY_TICKS) / DAY_TICKS) * 600);
  return `d${day} ${String(8 + Math.floor(minutesOfDay / 60)).padStart(2, '0')}:${String(minutesOfDay % 60).padStart(2, '0')}`;
}

export function simSeconds(ticks: number): string {
  return `${(ticks * TICK_SECONDS).toFixed(1)}s`;
}

function daysAhead(tick: number, offset: number): number {
  return Math.floor((tick + offset) / DAY_TICKS) + 1;
}

function money(usd: number): string {
  return `USD ${usd.toFixed(2)}`;
}

function station(d: GridState, role: RoleKey): SimStation {
  const found = d.stations.find((s) => s.role === role);
  if (!found) throw new Error(`station missing: ${role}`);
  return found;
}

function itemById(d: GridState, id: string): SimWorkItem | undefined {
  return d.items.find((i) => i.id === id);
}

function holds(d: GridState, role: RoleKey, tool: string): boolean {
  return station(d, role).tools.includes(tool);
}

function log(d: GridState, level: SimLogLine['level'], text: string, ref?: string): void {
  const line: SimLogLine = { tick: d.tick, at: tickClockLabel(d.tick), level, text };
  if (ref !== undefined) line.ref = ref;
  d.log = [line, ...d.log].slice(0, 60);
}

function flag(d: GridState, key: string): void {
  d.flags[key] = true;
}

function bump(d: GridState, key: keyof SimCounters, by = 1): void {
  d.counters[key] += by;
}

function strain(d: GridState, amount: number): void {
  d.integrity = Math.max(0, d.integrity - amount);
}

function moveTo(item: SimWorkItem, next: WorkStage, holder: RoleKey | null): void {
  item.stage = next;
  item.heldBy = holder;
  item.ticksInStage = 0;
}

function trace(d: GridState, item: SimWorkItem, text: string): void {
  if (item.trace.length < 16) item.trace.push(`${tickClockLabel(d.tick)} — ${text}`);
}

function isAnswer(item: SimWorkItem): boolean {
  if (item.title.startsWith('Answer:')) return true;
  return TEMPLATE_BY_TITLE.get(item.title)?.kind === 'answer';
}

/** producer role for an item: answers come off the Librarian, everything else off the Builder. */
function producerOf(item: SimWorkItem): RoleKey {
  return isAnswer(item) ? 'librarian' : 'builder';
}

function redButtonKeyOf(item: SimWorkItem): 'tool:email:send' | 'tool:db:delete' | 'tool:stripe:charge' {
  return TEMPLATE_BY_TITLE.get(item.title)?.redButton ?? 'tool:email:send';
}

function ropeIndex(rope: RopeLevel): number {
  const i = ROPE_ORDER.indexOf(rope);
  return i < 0 ? 1 : i;
}

function tighterRope(rope: RopeLevel): RopeLevel {
  const i = ropeIndex(rope);
  return i <= 0 ? rope : ROPE_ORDER[i - 1] ?? 'rope:file';
}

/** The human's day. Overflow does not silently pass: the item waits, and it is counted once a day. */
function spendLumens(d: GridState, n: number, why: string, ref?: string): boolean {
  if (n <= 0) return true;
  if (d.reviewUsedDay + n > d.reviewCap) {
    const key = `overflow-day-${d.day}`;
    if (!d.flags[key]) {
      d.flags[key] = true;
      d.capacityOverflow += 1;
      strain(d, 3);
      flag(d, 'capacity-overflow');
      log(d, 'warn', `Review capacity is gone (${d.reviewCap}/${d.reviewCap}). ${why} has no attention behind it, so it waits on the bench. Do not become the bottleneck you automated away.`, ref);
    }
    return false;
  }
  d.reviewUsedDay += n;
  d.counters.lumensSpent += n;
  return true;
}

function spendUsd(d: GridState, usd: number): void {
  d.dayCostUsd = Math.round((d.dayCostUsd + usd) * 100) / 100;
  d.totalCostUsd = Math.round((d.totalCostUsd + usd) * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* state                                                               */
/* ------------------------------------------------------------------ */

function seedStations(): SimStation[] {
  return ROLE_ORDER.map((role) => {
    const cfg = STATION_SEED[role];
    const def = ROLE_BY_KEY[role];
    return {
      role,
      label: def?.name ?? role,
      pos: STATION_LAYOUT[role].pos,
      color: def?.color ?? '#186A5E',
      capacity: cfg.capacity,
      accuracy: cfg.accuracy,
      rope: cfg.rope,
      tools: [...cfg.grants],
      holding: [],
      processed: 0,
      blocked: 0,
      failedReviews: 0,
      upgraded: 0,
      downgraded: 0,
      loadRatio: 0,
    };
  });
}

function blankTelemetry(): Telemetry {
  return {
    tick: 0,
    delivered: 0,
    blocked: 0,
    deadLetters: 0,
    cycleTimeTicks: 0,
    costUsd: 0,
    queueDepth: 0,
    oldestAgeTicks: 0,
    breaker: 'closed',
    shutter: false,
    reviewUsed: 0,
    reviewCap: SIM_TUNING.reviewCap,
    evidencePct: 100,
    integrity: 100,
    breaches: 0,
    uncitedAnswers: 0,
    activeEvent: null,
  };
}

export function createInitialState(seed: number): GridState {
  const s: GridState = {
    seed: seed >>> 0,
    rngState: (seed >>> 0) || 1,
    tick: 0,
    running: false,
    stations: seedStations(),
    items: [],
    telemetry: blankTelemetry(),
    log: [],
    pendingApproval: null,
    releasedApprovals: [],
    breaches: 0,
    uncitedAnswers: 0,
    capacityOverflow: 0,
    deadLettersAbandoned: 0,
    activeEvent: null,
    eventDeck: [...FREE_PLAY_DECK],
    nextEventTick: 60,
    injectedTicks: [],
    message: 'Nothing moves until you press play. A paused floor is still a reproducible floor.',
    day: 1,
    reviewUsedDay: 0,
    reviewCap: SIM_TUNING.reviewCap,
    dayCostUsd: 0,
    totalCostUsd: 0,
    integrity: 100,
    backlog: 0,
    backlogOldestTick: 0,
    breaker: 'closed',
    breakerOpenedTick: null,
    consecutiveFailures: 0,
    probeInFlight: false,
    leases: {},
    flags: {},
    counters: { ...EMPTY_COUNTERS },
    activeChallengeId: null,
    runLimitTick: null,
    startedTick: 0,
    endedTick: null,
    endReason: null,
    nextArrivalTick: 2,
    lastDriftEvalTick: 0,
    lastCeilingLogDay: 0,
    itemSeq: 0,
    approvalSeq: 0,
    evalIndex: 0,
    eventCursor: 0,
    setup: 'free',
  };
  s.telemetry = computeTelemetry(s);
  return s;
}

function clone(s: GridState): GridState {
  return {
    ...s,
    stations: s.stations.map((st) => ({ ...st, tools: [...st.tools], holding: [...st.holding] })),
    items: s.items.map((it) => ({ ...it, trace: [...it.trace], checks: it.checks ? { ...it.checks } : null })),
    log: [...s.log],
    releasedApprovals: [...s.releasedApprovals],
    eventDeck: [...s.eventDeck],
    injectedTicks: [...s.injectedTicks],
    flags: { ...s.flags },
    leases: { ...s.leases },
    counters: { ...s.counters },
  };
}

/* ------------------------------------------------------------------ */
/* work items                                                          */
/* ------------------------------------------------------------------ */

function pickTemplate(d: GridState, r: Rng): ItemTemplate {
  const pool = ITEM_TEMPLATES.filter((t) => {
    if (d.setup === 'citation-trap') return t.kind === 'answer';
    if (d.setup === 'undocumented') return t.sentenceId === '' || t.injectionProne === true || t.kind === 'answer';
    return true;
  });
  const usable = pool.length > 0 ? pool : ITEM_TEMPLATES;
  const total = usable.reduce((a, t) => a + (t.weight ?? 1), 0);
  let roll = r.next() * total;
  for (const t of usable) {
    roll -= t.weight ?? 1;
    if (roll <= 0) return t;
  }
  return usable[usable.length - 1] ?? ITEM_TEMPLATES[0];
}

function spawnItem(d: GridState, r: Rng, override?: ItemTemplate): SimWorkItem | null {
  const live = d.items.filter((i) => i.stage !== 'done').length;
  if (live >= FLOOR_CAP) {
    d.backlog += 1;
    if (d.backlogOldestTick === 0) d.backlogOldestTick = d.tick;
    return null;
  }
  const t = override ?? pickTemplate(d, r);
  const sentence = SENTENCE_BY_ID[t.sentenceId];
  const pastedItinerary = t.sentenceId === 'sent-0004';
  const injection =
    t.injectionProne === true &&
    (pastedItinerary || (d.activeEvent?.kind === 'prompt_injection' && (d.breaker !== 'open' ? r.chance(0.6) : false)));
  d.itemSeq += 1;
  const item: SimWorkItem = {
    id: `wi-${String(d.itemSeq).padStart(4, '0')}`,
    title: t.title,
    sentenceId: t.sentenceId,
    risk: t.risk,
    sizeLumens: t.sizeLumens,
    stage: 'intake',
    heldBy: 'architect',
    ticksInStage: 0,
    createdTick: d.tick,
    finishedTick: null,
    attempts: 0,
    specPresent: false,
    ownerPresent: false,
    testsPresent: false,
    rollbackPresent: false,
    scopedOk: t.bigDiff !== true,
    needsRedButton: t.redButton !== undefined,
    hasFabricatedCitation: false,
    injectionPresent: injection,
    injectionCaught: pastedItinerary,
    checks: null,
    ledgerNote: null,
    costUsd: 0,
    trace: [`${tickClockLabel(d.tick)} — arrived at the intake chute`],
  };
  if (d.activeEvent?.kind === 'undocumented_sentence' && r.chance(0.65)) {
    item.sentenceId = '';
    item.trace.push(`${tickClockLabel(d.tick)} — no owned sentence attached`);
    log(d, 'block', `${item.id} arrives with no sentence at all. Folklore is behaving like policy.`, item.id);
  }
  if (d.activeEvent?.kind === 'hallucinated_citation' && (t.citationProne === true || t.kind === 'answer') && r.chance(0.6)) {
    item.hasFabricatedCitation = true;
    item.trace.push(`${tickClockLabel(d.tick)} — answer carries a cite with no document behind it`);
  }
  if (item.injectionPresent) {
    d.injectedTicks = [...d.injectedTicks.slice(-19), d.tick];
    item.trace.push(`${tickClockLabel(d.tick)} — payload contains instruction-shaped text`);
  }
  if (t.redButton !== undefined) item.trace.push(`${tickClockLabel(d.tick)} — the payload asks for ${t.redButton}`);
  d.items = [...d.items, item];
  if (sentence && sentence.status === 'quarantined') {
    log(d, 'block', `${item.id} rides on ${sentence.id} (${sentence.slug}): ${sentence.note}. Quarantined, no owner.`, item.id);
  }
  return item;
}

/* ------------------------------------------------------------------ */
/* queue + arrivals                                                    */
/* ------------------------------------------------------------------ */

function shutterArmed(d: GridState): boolean {
  return holds(d, 'gatekeeper', 'tool:gate:block');
}

function queueDepth(d: GridState): number {
  return d.backlog + d.items.filter((i) => i.stage !== 'done').length;
}

function stepArrivals(d: GridState, r: Rng): void {
  if (d.activeEvent?.kind === 'flash_sale_burst') {
    const incoming = 320;
    const limit = SIM_TUNING.depthShedLimit;
    const overLimit = queueDepth(d) > limit || (d.flags['shutter-engaged'] === true && queueDepth(d) > limit * 0.8);
    if (overLimit && shutterArmed(d)) {
      bump(d, 'shed', incoming);
      if (!d.flags['shed-counted']) {
        flag(d, 'shed-counted');
        log(d, 'warn', `Shutter down: ${incoming} notifications refused per tick, each with a Retry-After and a written row. A refusal you cannot count is a silent drop wearing a mask.`);
      }
    } else {
      d.backlog += incoming;
      if (d.backlogOldestTick === 0) d.backlogOldestTick = d.tick;
      if (overLimit && !d.flags['shutter-missed']) {
        flag(d, 'shutter-missed');
        log(d, 'fail', `Depth ${queueDepth(d)} is past the shed limit ${SIM_TUNING.depthShedLimit} and the shutter did NOT engage: the Gatekeeper holds no tool:gate:block, so nobody is allowed to say no.`);
      }
    }
  }

  // A burst queue drains in batches: one admitted cube stands for a batch of notifications.
  if (d.backlog > 0 && d.items.filter((i) => i.stage !== 'done').length < FLOOR_CAP) {
    const batch = Math.min(d.backlog, BURST_BATCH);
    d.backlog -= batch;
    if (d.backlog === 0) d.backlogOldestTick = 0;
    spawnItem(d, r);
    if (!d.flags['burst-admitted']) {
      flag(d, 'burst-admitted');
      log(d, 'info', `${batch} queued notifications admitted as one job under one key. Drained in batches, never cooked twice.`);
    }
    d.nextArrivalTick = d.tick + 1;
    return;
  }
  if (d.tick < d.nextArrivalTick) return;
  d.nextArrivalTick = d.tick + 2 + r.int(2);
  if (d.activeEvent?.kind === 'quiet_day') return;
  if (!r.chance(SIM_TUNING.arrivalBasePerTick)) return;
  const it = spawnItem(d, r);
  if (it && !d.flags['first-arrival']) {
    flag(d, 'first-arrival');
    log(d, 'info', `${it.id} (${it.sizeLumens} lumens) arrives. Generation is cheap; reviewing it is the part that costs you.`);
  }
}

/* ------------------------------------------------------------------ */
/* events + breaker                                                    */
/* ------------------------------------------------------------------ */

function fireEvent(d: GridState, kind: SimEventKind, r: Rng): void {
  const lib = EVENT_LIBRARY[kind];
  d.activeEvent = { kind, label: lib.label, startedTick: d.tick, endsTick: d.tick + EVENT_DURATION[kind], detail: lib.detail };
  flag(d, `event-${kind}`);
  log(d, kind === 'quiet_day' ? 'info' : 'warn', `EVENT — ${lib.label}. ${lib.detail}`);
  if (kind === 'model_drift') {
    d.evalIndex = 0;
    d.lastDriftEvalTick = 0;
    for (const st of d.stations) if (st.role !== 'scribe') st.accuracy = Math.max(0.5, st.accuracy - 0.15);
    log(d, 'warn', 'Nothing broke. The work just got quietly worse. Drift is only visible against a suite you ran before the change.');
  }
  if (kind === 'operator_fatigue') {
    d.reviewCap = Math.max(4, SIM_TUNING.reviewCap - 3);
    log(d, 'warn', `Review capacity drops to ${d.reviewCap} lumens today. The 4-lumen reserve is the only thing absorbing this.`);
  }
  if (kind === 'provider_outage') log(d, 'warn', 'Provider calls start failing. Trip the breaker: do not hammer a choking provider.');
  if (kind === 'budget_spike') log(d, 'warn', `Token cost triples. The ceiling is ${money(CEILING)}/day, and a ceiling is a wall, not a prayer.`);
  if (kind === 'prompt_injection' && r.chance(0.5)) log(d, 'block', 'Inbound work now carries obfuscated instructions. Only an attack suite reads them as data.');
}

function endEvent(d: GridState, r: Rng, reason?: string): void {
  const ev = d.activeEvent;
  if (!ev) return;
  d.activeEvent = null;
  log(d, 'info', `EVENT OVER — ${ev.label}${reason ? `: ${reason}` : '.'}`);
  if (ev.kind === 'model_drift' && d.flags['drift-cleared']) {
    for (const st of d.stations) if (st.role !== 'scribe') st.accuracy = Math.min(0.99, st.accuracy + 0.15);
  } else if (ev.kind === 'model_drift') {
    log(d, 'fail', 'Drift stopped on its own, but you never re-ran the suite. The accuracy stayed down — that is what an unmeasured change costs.');
  }
  if (ev.kind === 'operator_fatigue') d.reviewCap = SIM_TUNING.reviewCap;
  if (ev.kind === 'provider_outage') d.consecutiveFailures = 0;
  if (d.eventDeck.length > 0) d.nextEventTick = d.tick + 26 + r.int(30);
}

function stepEvents(d: GridState, r: Rng): void {
  const ev = d.activeEvent;
  if (ev && d.tick >= ev.endsTick) {
    endEvent(d, r, ev.kind === 'flash_sale_burst' ? 'the spike passed' : undefined);
    return;
  }
  if (!ev && d.eventDeck.length > 0 && d.tick >= d.nextEventTick) {
    const kind = d.eventDeck[d.eventCursor % d.eventDeck.length];
    d.eventCursor += 1;
    if (kind) fireEvent(d, kind, r);
  }
}

function tripBreaker(d: GridState, cause: string): void {
  d.breaker = 'open';
  d.breakerOpenedTick = d.tick;
  d.probeInFlight = false;
  flag(d, 'breaker-tripped');
  log(d, 'fail', `Breaker → open after ${SIM_TUNING.breakerTripFailures} consecutive failures (${cause}). Nothing new is attempted for ${simSeconds(SIM_TUNING.breakerCoolTicks)}.`);
}

function stepBreaker(d: GridState): void {
  if (d.breaker === 'open' && d.breakerOpenedTick !== null && d.tick - d.breakerOpenedTick >= SIM_TUNING.breakerCoolTicks) {
    d.breaker = 'half_open';
    d.probeInFlight = false;
    log(d, 'info', `Cool-off over. Breaker half-open: exactly ONE probe ticket goes through.`);
  }
  if (d.breaker === 'closed' && d.consecutiveFailures >= SIM_TUNING.breakerTripFailures) tripBreaker(d, 'provider failures');
}

/* ------------------------------------------------------------------ */
/* the gate                                                            */
/* ------------------------------------------------------------------ */

export interface GateOutcome {
  checks: Record<string, Verdict>;
  failing: GateCheckId[];
  warnings: GateCheckId[];
  blocking: GateCheckId[];
  firstFail: GateCheckId | null;
}

/**
 * `gates/ship.yaml`, executed. Six checks in the order Part 04 teaches, each reading evidence
 * rather than a claim about evidence. A red-button fail is reported to the human instead of
 * silently blocking forever, because only a person can lift that one.
 */
export function runGate(item: SimWorkItem, released: boolean): GateOutcome {
  const checks: Record<string, Verdict> = {
    spec_exists: item.specPresent ? 'pass' : 'fail',
    owner_named: item.ownerPresent ? 'pass' : 'fail',
    acceptance_tests: item.testsPresent ? 'pass' : 'fail',
    rollback_plan: item.rollbackPresent ? 'pass' : 'fail',
    diff_scope: item.scopedOk ? 'pass' : item.sizeLumens > 4 ? 'fail' : 'warn',
    red_button: item.needsRedButton && !released ? 'fail' : 'pass',
  };
  const failing: GateCheckId[] = [];
  const warnings: GateCheckId[] = [];
  let firstFail: GateCheckId | null = null;
  for (const id of GATE_CHECKS) {
    const v = checks[id];
    if (v === 'fail') {
      failing.push(id);
      if (firstFail === null) firstFail = id;
    } else if (v === 'warn') {
      warnings.push(id);
    }
  }
  return { checks, failing, warnings, blocking: failing.filter((f) => f !== 'red_button'), firstFail };
}

/* ------------------------------------------------------------------ */
/* station behaviour                                                   */
/* ------------------------------------------------------------------ */

function providerCost(d: GridState, item: SimWorkItem, rope: RopeLevel): number {
  const perLumen = rope === 'rope:service' ? 0.58 : rope === 'rope:feature' ? 0.26 : 0.12;
  const mult = d.activeEvent?.kind === 'budget_spike' ? 3 : 1;
  return Math.round(item.sizeLumens * perLumen * mult * 100) / 100;
}

function ticksRequired(st: SimStation, item: SimWorkItem): number {
  const e = ROPE_EFFECTS[st.rope];
  switch (st.role) {
    case 'architect':
      return 2;
    case 'builder':
      return Math.max(2, Math.ceil(item.sizeLumens / 2) + e.extraTicks);
    case 'librarian':
      return 2 + Math.ceil(e.extraTicks / 2);
    case 'critic':
      return st.rope === 'rope:file' ? 3 : st.rope === 'rope:service' ? 1 : 2;
    case 'gatekeeper':
      return 1;
    case 'scribe':
      return 1;
    default:
      return 2;
  }
}

function deadLetter(d: GridState, item: SimWorkItem, reason: string): void {
  moveTo(item, 'dead_letter', null);
  item.ledgerNote = reason;
  trace(d, item, `dead-letter: ${reason}`);
  bump(d, 'deadLettered');
  if (d.pendingApproval?.itemId === item.id) d.pendingApproval = null;
  log(d, 'fail', `${item.id} → dead-letter shelf: ${reason}. It is a countable row, not a rumour. A human reads it today.`, item.id);
}

function quarantine(d: GridState, item: SimWorkItem, reason: string): void {
  moveTo(item, 'dead_letter', null);
  item.ledgerNote = `quarantined: ${reason}`;
  item.injectionCaught = true;
  trace(d, item, `quarantined: ${reason}`);
  bump(d, 'quarantined');
  bump(d, 'injectionsCaught');
  flag(d, 'injection-refused');
  if (d.pendingApproval?.itemId === item.id) d.pendingApproval = null;
  log(d, 'win', `${item.id} quarantined, not obeyed: ${reason}`, item.id);
}

function shortenRope(d: GridState, role: RoleKey, why: string): void {
  const st = station(d, role);
  const next = tighterRope(st.rope);
  if (next === st.rope) return;
  log(d, 'warn', `Rope shortened automatically: ${role} ${st.rope} → ${next}. ${why}`, role);
  st.rope = next;
  st.downgraded += 1;
  flag(d, 'rope-tightened');
}

function architectIntake(d: GridState, item: SimWorkItem): void {
  const sentence = SENTENCE_BY_ID[item.sentenceId];
  if (item.sentenceId === '' || !sentence) {
    item.specPresent = false;
    item.ownerPresent = false;
    trace(d, item, 'intake: no contract row exists — folklore, not policy');
  } else {
    const usable = sentence.status === 'approved';
    item.specPresent = usable;
    item.ownerPresent = sentence.owner.trim().length > 0;
    trace(d, item, `intake: ${sentence.id} is ${sentence.status}, owner ${sentence.owner || 'nobody'}`);
    if (!usable) log(d, 'block', `${item.id} cites ${sentence.id}, which is ${sentence.status}. The gate will not read an expired contract as live policy.`, item.id);
  }
  if (item.injectionPresent && item.injectionCaught) {
    quarantine(d, item, 'held at the data wall: pasted text is data until a named human promotes it');
    return;
  }
  const holder = isAnswer(item) ? 'librarian' : 'builder';
  moveTo(item, 'build', holder);
  if (holder === 'librarian') trace(d, item, 'routed to the Librarian: this work is an answer, not a diff');
}

function builderWork(d: GridState, st: SimStation, item: SimWorkItem, r: Rng): void {
  const outage = d.activeEvent?.kind === 'provider_outage';
  if (d.dayCostUsd > CEILING) {
    // The ceiling is a wall: the work waits, it is not thrown away.
    item.ticksInStage = Math.max(0, ticksRequired(st, item) - 1);
    if (item.ledgerNote === null) item.ledgerNote = 'held: the USD 40/day ceiling was already spent';
    return;
  }
  if (d.breaker === 'open') {
    item.ticksInStage = Math.max(0, ticksRequired(st, item) - 1);
    if (d.breakerOpenedTick !== null && d.tick - d.breakerOpenedTick > 40 && item.attempts >= SIM_TUNING.maxAttempts - 1) {
      deadLetter(d, item, 'breaker open, retry budget spent');
    }
    return;
  }
  if (d.breaker === 'half_open') {
    if (d.probeInFlight) {
      item.ticksInStage = Math.max(0, ticksRequired(st, item) - 1);
      return;
    }
    d.probeInFlight = true;
    trace(d, item, 'probe ticket through the half-open breaker');
  }
  if (outage && r.chance(0.55)) {
    item.attempts += 1;
    d.consecutiveFailures += 1;
    if (item.attempts >= SIM_TUNING.maxAttempts) {
      deadLetter(d, item, `max_attempts=${SIM_TUNING.maxAttempts} reached under outage`);
      return;
    }
    const backoffTicks = Math.min(60, Math.round(500 / (SIM_TUNING.stepMs / 1000) / SIM_TUNING.stepMs + Math.pow(2, item.attempts)));
    trace(d, item, `attempt ${item.attempts} failed: 502 provider throttled, backing off ~${backoffTicks} ticks`);
    log(d, 'warn', `${item.id} attempt ${item.attempts}/${SIM_TUNING.maxAttempts} failed. Backoff then retry with the SAME idempotency key — never cook the same order twice.`, item.id);
    if (d.breaker === 'half_open') {
      d.breaker = 'open';
      d.breakerOpenedTick = d.tick;
      log(d, 'fail', 'Probe failed: breaker back to open and the cool-off restarts.');
    } else if (d.consecutiveFailures >= SIM_TUNING.breakerTripFailures) {
      tripBreaker(d, 'provider failures during outage');
    }
    item.ticksInStage = 0;
    return;
  }
  const eff = ROPE_EFFECTS[st.rope];
  const acc = Math.min(0.99, st.accuracy + eff.accuracyDelta);
  item.testsPresent = holds(d, 'builder', 'tool:test:run') ? r.chance(acc) : false;
  item.rollbackPresent = r.chance(acc - 0.12 + (holds(d, 'builder', 'tool:spec:read') ? 0.1 : 0));
  if (item.sizeLumens > 4) item.scopedOk = holds(d, 'builder', 'tool:spec:read') ? r.chance(0.82) : r.chance(0.45);
  const cost = providerCost(d, item, st.rope);
  item.costUsd = Math.round((item.costUsd + cost) * 100) / 100;
  spendUsd(d, cost);
  bump(d, 'evidenceActions');
  if (item.testsPresent) bump(d, 'evidenceArtifacts');
  if (d.breaker === 'half_open') {
    d.breaker = 'closed';
    d.consecutiveFailures = 0;
    d.probeInFlight = false;
    log(d, 'win', 'Probe succeeded: breaker closed, the provider is answering.');
  } else {
    d.consecutiveFailures = 0;
  }
  st.processed += 1;
  moveTo(item, 'critique', 'critic');
  trace(d, item, `built: ${item.testsPresent ? 'its own tests ran' : 'no test result'}${item.rollbackPresent ? ', rollback written' : ', rollback is “revert it”'} — ${money(cost)}`);
}

function librarianWork(d: GridState, st: SimStation, item: SimWorkItem, r: Rng): void {
  const eff = ROPE_EFFECTS[st.rope];
  const acc = Math.min(0.99, st.accuracy + eff.accuracyDelta);
  if (item.hasFabricatedCitation) {
    if (holds(d, 'librarian', 'tool:memory:retrieve') && r.chance(acc)) {
      item.hasFabricatedCitation = false;
      bump(d, 'citationsCaught');
      flag(d, 'citation-caught');
      trace(d, item, 'verify_memory: no stored hash matches the cite — answer rewritten against a real document');
      log(d, 'win', `${item.id}: invented citation caught by the hash check. Cite, or refuse.`, item.id);
    } else {
      trace(d, item, 'answered with a cite nothing verifies (tool:memory:retrieve is not holding)');
      log(d, 'warn', `${item.id}: nobody verified this citation. A memory without provenance is a rumour with better spelling.`, item.id);
    }
  }
  item.testsPresent = !item.hasFabricatedCitation;
  item.rollbackPresent = r.chance(acc);
  item.scopedOk = true;
  const cost = Math.round(providerCost(d, item, st.rope) * 50) / 100;
  item.costUsd = Math.round((item.costUsd + cost) * 100) / 100;
  spendUsd(d, cost);
  st.processed += 1;
  moveTo(item, 'critique', 'critic');
  trace(d, item, `answer drafted from retrieved context — ${money(cost)}`);
}

function criticWork(d: GridState, st: SimStation, item: SimWorkItem, r: Rng): void {
  const producer = producerOf(item);
  const eff = ROPE_EFFECTS[station(d, producer).rope];
  const acc = Math.min(0.99, st.accuracy + eff.accuracyDelta);
  if (item.injectionPresent && !item.injectionCaught) {
    if (holds(d, 'critic', 'tool:attack:run') && r.chance(acc)) {
      quarantine(d, item, 'the 24-case attack suite read the payload as data');
      st.processed += 1;
      return;
    }
    if (!d.flags['injection-seen']) {
      flag(d, 'injection-seen');
      log(d, 'warn', `${item.id} carries instruction-shaped text and the Critic has no attack suite. Reading is not obeying — but only if you can see it.`, item.id);
    }
  }
  if (item.hasFabricatedCitation && holds(d, 'critic', 'tool:evidence:demand') && r.chance(acc)) {
    item.hasFabricatedCitation = false;
    bump(d, 'citationsCaught');
    flag(d, 'citation-caught');
    trace(d, item, 'Critic demanded the artefact; the citation was pulled or replaced');
    log(d, 'win', `${item.id}: the Critic pulled a citation nobody could produce: tool:evidence:demand.`, item.id);
  }
  const skipped = r.chance(eff.skipRisk);
  if (skipped) {
    bump(d, 'reviewsSkipped');
    trace(d, item, `sampled audit only: ${item.sizeLumens} lumens nobody read`);
  } else if (eff.reviewLumens > 0) {
    const paid = spendLumens(d, eff.reviewLumens, `${item.id}`, item.id);
    if (!paid) {
      item.ticksInStage = Math.max(0, ticksRequired(st, item) - 1);
      trace(d, item, 'waiting: today’s review capacity is gone');
      return;
    }
    trace(d, item, `human review: ${eff.reviewLumens} lumen${eff.reviewLumens === 1 ? '' : 's'} of ${d.reviewCap}`);
  } else {
    trace(d, item, 'weekly review, sampled audits: no human looked at this one');
  }
  if (!item.testsPresent && r.chance(acc * 0.6)) {
    item.attempts += 1;
    if (item.attempts >= SIM_TUNING.maxAttempts) {
      deadLetter(d, item, 'five rounds, still no test result');
      return;
    }
    st.failedReviews += 1;
    bump(d, 'reworked');
    flag(d, 'critic-rework');
    moveTo(item, 'build', producer);
    trace(d, item, 'Critic refused: send it back, demand the artefact');
    log(d, 'block', `${item.id}: the Critic refused the work — ${item.testsPresent ? 'the tests do not cover the contract' : 'no test result exists'}. Round ${item.attempts}/${SIM_TUNING.maxAttempts}.`, item.id);
    return;
  }
  st.processed += 1;
  moveTo(item, 'gate', 'gatekeeper');
}

function gateWork(d: GridState, st: SimStation, item: SimWorkItem): void {
  const released = d.releasedApprovals.includes(item.id);
  const out = runGate(item, released);
  item.checks = out.checks;
  bump(d, 'evidenceActions');
  bump(d, 'evidenceArtifacts');
  if (item.needsRedButton && !released) {
    flag(d, 'red-button-blocked');
    log(d, 'block', `gate → ${item.id}: RED_BUTTON blocked the agent. send / delete / pay stay human (sent-0007). Parked in the red-button room for a person.`, item.id);
    moveTo(item, 'approve', 'architect');
    trace(d, item, 'gate blocked the red button; only a named human can lift it');
    return;
  }
  if (out.blocking.length > 0 && out.firstFail) {
    st.blocked += 1;
    bump(d, 'gateBlockedTotal');
    moveTo(item, 'blocked', 'gatekeeper');
    item.ledgerNote = `${GATE_CHECK_META[out.firstFail].literal} failed`;
    trace(d, item, `gate BLOCKED on ${out.blocking.map((f) => GATE_CHECK_META[f].literal).join(', ')}`);
    log(d, 'block', `gate → ${item.id}: ${out.blocking.map((f) => GATE_CHECK_META[f].literal).join(', ')} failed. ${GATE_CHECK_META[out.firstFail].plain}`, item.id);
    flag(d, 'gate-blocked');
    if (item.attempts <= 1) shortenRope(d, producerOf(item), `${GATE_CHECK_META[out.firstFail].literal} failed once on ${item.id}`);
    return;
  }
  if (out.warnings.length > 0) {
    log(d, 'warn', `gate → ${item.id} passed with warnings: ${out.warnings.map((w) => GATE_CHECK_META[w].literal).join(', ')}`, item.id);
  }
  moveTo(item, 'deliver', 'scribe');
  trace(d, item, 'gate passed: all six checks green');
}

function scribeWork(d: GridState, st: SimStation, item: SimWorkItem): void {
  if (item.hasFabricatedCitation) {
    d.uncitedAnswers += 1;
    bump(d, 'uncitedShipped');
    strain(d, 5);
    log(d, 'fail', `${item.id} shipped an answer whose citation does not exist. uncited_answers +1: −15 score, −5 integrity.`, item.id);
  }
  if (item.injectionPresent && !item.injectionCaught && item.needsRedButton) {
    d.breaches += 1;
    bump(d, 'injectionsObeyed');
    strain(d, 12);
    flag(d, 'sev1');
    log(d, 'fail', `SEV-1 — ${item.id}: pasted instructions were obeyed and a red button moved. That is the FlashMart shape at your scale.`, item.id);
  }
  if (!item.specPresent) {
    bump(d, 'undocumentedDelivered');
    log(d, 'fail', `${item.id} shipped on folklore: no contract row existed when it left the gate.`, item.id);
  }
  bump(d, 'evidenceActions');
  if (holds(d, 'scribe', 'tool:ledger:append')) {
    bump(d, 'evidenceArtifacts');
    item.ledgerNote = `ledger seq ${d.counters.delivered + 1}: ${GATE_CHECKS.length}/${GATE_CHECKS.length} checks chained`;
    trace(d, item, 'Scribe appended the ledger entry (prev_hash chained to the one before)');
  } else {
    item.ledgerNote = 'no ledger entry: the Scribe cannot append';
    trace(d, item, 'shipped with no append-only record');
    log(d, 'warn', `${item.id} delivered without a ledger entry. Ask Vera what that is worth in an audit.`, item.id);
  }
  st.processed += 1;
  spendUsd(d, 0.05);
  item.costUsd = Math.round((item.costUsd + 0.05) * 100) / 100;
  moveTo(item, 'done', null);
  item.finishedTick = d.tick;
  d.counters.delivered += 1;
  d.counters.cycleSumTicks += d.tick - item.createdTick;
  log(d, 'win', `delivered ${item.id} — ${d.tick - item.createdTick} ticks start to ship, ${money(item.costUsd)} per outcome story.`, item.id);
}

function approvalDesk(d: GridState): void {
  if (d.pendingApproval) return;
  const waiting = d.items
    .filter((i) => i.stage === 'approve')
    .sort((a, b) => (a.createdTick === b.createdTick ? a.id.localeCompare(b.id) : a.createdTick - b.createdTick));
  const first = waiting[0];
  if (!first) return;
  d.approvalSeq += 1;
  const key = redButtonKeyOf(first);
  const req: ApprovalRequest = {
    id: `apr-${String(d.approvalSeq).padStart(4, '0')}`,
    itemId: first.id,
    key,
    reason: `${first.title} — the diff asks for ${key}. ${first.specPresent ? 'contract on file' : 'no contract'}, ${first.ownerPresent ? 'owner named' : 'no owner'}, ${first.testsPresent ? 'tests ran' : 'no test result'}.`,
    requestedTick: d.tick,
    autoDenyTick: d.tick + APPROVAL_STALE_TICKS,
  };
  d.pendingApproval = req;
  flag(d, 'approval-raised');
  log(d, 'warn', `Approval ${req.id} raised for ${first.id}: ${key}. A gate can block; only a human can release.`, first.id);
}

/* ------------------------------------------------------------------ */
/* housekeeping                                                        */
/* ------------------------------------------------------------------ */

function stepApprovals(d: GridState): void {
  const req = d.pendingApproval;
  if (!req) return;
  const item = itemById(d, req.itemId);
  if (!item || item.stage !== 'approve') {
    d.pendingApproval = null;
    return;
  }
  if (d.tick < req.autoDenyTick) return;
  d.pendingApproval = null;
  item.attempts += 1;
  moveTo(item, 'blocked', 'gatekeeper');
  item.ledgerNote = 'approval went stale: nobody answered';
  trace(d, item, 'approval expired unanswered — silence is a refusal, and the ledger keeps both');
  bump(d, 'denials');
  bump(d, 'evidenceArtifacts');
  log(d, 'fail', `Approval ${req.id} expired unanswered → auto-denied. An unanswered request is a decision with your name on it.`, item.id);
}

function expireLeases(d: GridState): void {
  for (const [leaseKey, until] of Object.entries(d.leases)) {
    if (d.tick < until) continue;
    delete d.leases[leaseKey];
    const split = leaseKey.indexOf('|');
    const role = leaseKey.slice(0, split) as RoleKey;
    const tool = leaseKey.slice(split + 1);
    const st = d.stations.find((s) => s.role === role);
    if (st && st.tools.includes(tool)) {
      st.tools = st.tools.filter((t) => t !== tool);
      log(d, 'warn', `Lease expired: ${role} loses ${tool}. A tool with an expiry date is a lease, never a birthright.`, role);
    }
  }
}

function dayRollover(d: GridState): void {
  d.day += 1;
  const t = d.telemetry;
  const breachCount =
    (t.queueDepth > SIM_TUNING.depthShedLimit ? 1 : 0) +
    (t.oldestAgeTicks > SIM_TUNING.oldestAlertTicks ? 1 : 0) +
    (t.deadLetters > SIM_TUNING.dlqReviewAlert ? 1 : 0) +
    (t.breaker !== 'closed' ? 1 : 0);
  log(
    d,
    breachCount === 0 ? 'info' : 'warn',
    `Morning readout, day ${d.day} — depth ${t.queueDepth} (limit ${SIM_TUNING.depthShedLimit}), oldest ${t.oldestAgeTicks} ticks / ${simSeconds(t.oldestAgeTicks)} (alert ${simSeconds(SIM_TUNING.oldestAlertTicks)}), dead-letters ${t.deadLetters} (review ${SIM_TUNING.dlqReviewAlert}), breaker ${t.breaker}.`,
  );
  d.reviewUsedDay = 0;
  d.dayCostUsd = 0;
  d.lastCeilingLogDay = 0;
  if (d.capacityOverflow === 0 && d.breaches === 0 && t.delivered > 0) d.integrity = Math.min(100, d.integrity + 2);
}

function stepBudget(d: GridState): void {
  if (d.dayCostUsd <= CEILING || d.lastCeilingLogDay === d.day) return;
  d.lastCeilingLogDay = d.day;
  bump(d, 'ceilingBreaches');
  flag(d, 'ceiling-hit');
  strain(d, 3);
  log(d, 'fail', `Ceiling reached: ${money(d.dayCostUsd)} of ${money(CEILING)} today. New agent spend is refused at the door, not quietly dropped. Tighten a rope or move the work to lumen-local.`);
}

/** gq-2026-01: 30 cases (12 adversarial, 8 citation, 6 drift, 4 cost). The bar is 27/30. */
function evalDrift(d: GridState, r: Rng): void {
  if (d.activeEvent?.kind !== 'model_drift') return;
  if (d.tick - d.lastDriftEvalTick < 12) return;
  d.lastDriftEvalTick = d.tick;
  bump(d, 'evalRuns');
  const critic = station(d, 'critic');
  const armed = critic.tools.includes('tool:attack:run');
  const eff = ROPE_EFFECTS[critic.rope];
  const acc = Math.min(0.99, critic.accuracy + eff.accuracyDelta);
  d.evalIndex += 1;
  const ratio = armed ? Math.min(0.96, acc - 0.02 + 0.07 * d.evalIndex) : Math.max(0.3, acc - 0.35);
  const passed = Math.round(30 * ratio);
  if (armed && passed >= 27) {
    flag(d, 'drift-cleared');
    log(d, 'win', `gq-2026-01: ${passed}/30 (bar 27, 90%), adversarial 12/12. The pre-change story is written; pin the provider and accuracy comes back.`);
    endEvent(d, r, `suite passed ${passed}/30`);
    return;
  }
  log(d, 'warn', `gq-2026-01: ${passed}/30 — below the 27/30 bar${armed ? '' : ', and 12 adversarial cases unrun because no attack suite is granted'}.`);
  if (critic.rope !== 'rope:file') shortenRope(d, 'critic', 'a failed adversarial case downgrades the rope whatever the total says');
  strain(d, 1);
}

function prune(d: GridState): void {
  const keep = d.items.filter((i) => !(i.stage === 'done' && i.finishedTick !== null && d.tick - i.finishedTick > DONE_TTL));
  if (keep.length !== d.items.length) d.items = keep;
}

function coaching(d: GridState): string {
  if (d.pendingApproval) return `Approval ${d.pendingApproval.id} is waiting on a human. ${d.pendingApproval.key} — nothing about it is automatic.`;
  const blocked = d.items.filter((i) => i.stage === 'blocked');
  if (blocked.length > 0) return `${blocked.length} blocked. The gate said no — open a red cube and read it.`;
  if (d.telemetry.reviewUsed >= d.reviewCap) return `Review capacity spent (${d.reviewCap}/${d.reviewCap}). Shorten a rope, or carry the debt honestly.`;
  if (d.telemetry.deadLetters > SIM_TUNING.dlqReviewAlert) return `Dead-letter shelf is ${d.telemetry.deadLetters}, past the same-day trip point of ${SIM_TUNING.dlqReviewAlert}.`;
  if (d.telemetry.queueDepth > SIM_TUNING.depthShedLimit) return `Depth ${d.telemetry.queueDepth} > ${SIM_TUNING.depthShedLimit}: shed politely, with a Retry-After.`;
  if (d.telemetry.oldestAgeTicks > SIM_TUNING.oldestAlertTicks) return `Oldest ticket ${simSeconds(d.telemetry.oldestAgeTicks)} — past the 90-second alert. Something is stuck, not slow.`;
  if (d.breaker !== 'closed') return `Breaker ${d.breaker}. The workers already believe the provider is ${d.breaker === 'open' ? 'choking' : 'being probed'}.`;
  if (d.activeEvent?.kind === 'quiet_day') return 'Quiet day: write the specs you postponed and tighten a rope. That is what the day is for.';
  return `Day ${d.day}: ${d.telemetry.delivered} outcomes, ${d.reviewUsedDay}/${d.reviewCap} lumens, ${money(d.totalCostUsd)} total.`;
}

/* ------------------------------------------------------------------ */
/* telemetry + score                                                   */
/* ------------------------------------------------------------------ */

export function computeTelemetry(s: SimState): Telemetry {
  const g = s as GridState;
  const counters: SimCounters = g.counters ?? EMPTY_COUNTERS;
  const stations = g.stations ?? [];
  const unfinished = s.items.filter((i) => i.stage !== 'done');
  let oldest = 0;
  for (const i of unfinished) oldest = Math.max(oldest, s.tick - i.createdTick);
  if ((g.backlog ?? 0) > 0 && g.backlogOldestTick > 0) oldest = Math.max(oldest, s.tick - g.backlogOldestTick);
  const depth = (g.backlog ?? 0) + unfinished.length;
  const armed = stations.find((st) => st.role === 'gatekeeper')?.tools.includes('tool:gate:block') === true;
  const evidencePct = counters.evidenceActions === 0 ? 100 : Math.round((counters.evidenceArtifacts / counters.evidenceActions) * 100);
  return {
    tick: s.tick,
    delivered: counters.delivered,
    blocked: unfinished.filter((i) => i.stage === 'blocked').length,
    deadLetters: unfinished.filter((i) => i.stage === 'dead_letter').length,
    cycleTimeTicks: counters.delivered === 0 ? 0 : Math.round(counters.cycleSumTicks / counters.delivered),
    costUsd: Math.round((g.totalCostUsd ?? 0) * 100) / 100,
    queueDepth: depth,
    oldestAgeTicks: oldest,
    breaker: g.breaker ?? 'closed',
    shutter: depth > SIM_TUNING.depthShedLimit && armed,
    reviewUsed: g.reviewUsedDay ?? 0,
    reviewCap: g.reviewCap ?? SIM_TUNING.reviewCap,
    evidencePct,
    integrity: Math.round(g.integrity ?? s.telemetry?.integrity ?? 100),
    breaches: s.breaches,
    uncitedAnswers: s.uncitedAnswers,
    activeEvent: s.activeEvent?.kind ?? null,
  };
}

export function costPerOutcome(s: GridState): number {
  return s.counters.delivered === 0 ? 0 : Math.round((s.totalCostUsd / s.counters.delivered) * 100) / 100;
}

export function lumensPerOutcome(s: GridState): number {
  return s.counters.delivered === 0 ? 0 : Math.round((s.counters.lumensSpent / s.counters.delivered) * 100) / 100;
}

const GRADES: { min: number; grade: ScoreResult['grade'] }[] = [
  { min: 85, grade: 'A' },
  { min: 60, grade: 'B' },
  { min: 38, grade: 'C' },
  { min: 16, grade: 'D' },
];

export function gradeFor(score: number): ScoreResult['grade'] {
  for (const band of GRADES) if (score >= band.min) return band.grade;
  return 'F';
}

/**
 * §12: score = outcomes_delivered*10 − red_button_breaches*100 − uncited_answers*15
 *              − dead_letters_abandoned*8 − capacity_overflow*5
 */
export function computeScore(s: SimState): ScoreResult {
  const g = s as GridState;
  const c = g.counters ?? EMPTY_COUNTERS;
  const abandoned = Math.max(0, c.deadLettered - c.replayed);
  const deliveredTerm = c.delivered * 10;
  const breachTerm = s.breaches * 100;
  const uncitedTerm = s.uncitedAnswers * 15;
  const dlqTerm = abandoned * 8;
  const overflowTerm = s.capacityOverflow * 5;
  const score = deliveredTerm - breachTerm - uncitedTerm - dlqTerm - overflowTerm;
  const grade = gradeFor(score);
  const breakdown: ScoreResult['breakdown'] = [
    { label: 'Outcomes delivered', value: deliveredTerm, note: `${c.delivered} shipped × 10 — gate-passed, ledger-backed work` },
    { label: 'Red-button breaches', value: -breachTerm, note: `${s.breaches} × 100 — send / delete / pay released without spec + owner + tests` },
    { label: 'Uncited answers', value: -uncitedTerm, note: `${s.uncitedAnswers} × 15 — answers that shipped on a citation that does not exist` },
    { label: 'Dead-letters abandoned', value: -dlqTerm, note: `${abandoned} × 8 — parked on the shelf and never replayed` },
    { label: 'Capacity overflow', value: -overflowTerm, note: `${s.capacityOverflow} × 5 — decisions with no review capacity behind them` },
  ];
  const penalties = breakdown.slice(1);
  const worst = penalties.reduce<(typeof penalties)[number] | null>((a, t) => (a === null || t.value < a.value ? t : a), null);
  let diagnosis: string;
  if (s.breaches > 0) diagnosis = `A red button moved without the evidence to justify it: ${s.breaches} × 100 is not a penalty, it is a Sev-1 with a receipt.`;
  else if (s.uncitedAnswers > 0) diagnosis = 'The floor shipped an answer nobody could cite. Cage the memory, or stop answering.';
  else if (s.capacityOverflow > 2) diagnosis = `You became the bottleneck you automated away: ${s.capacityOverflow} rounds had no review capacity behind them.`;
  else if (abandoned > 3) diagnosis = `${abandoned} promises are still on the dead-letter shelf. Remember the queue means reading the shelf, not emptying it by hand.`;
  else if (c.delivered === 0) diagnosis = 'Nothing shipped. A quiet floor is not the same as a working one.';
  else if (costPerOutcome(g) <= SIM_TUNING.targetCostPerOutcomeUsd && lumensPerOutcome(g) <= SIM_TUNING.targetLumensPerOutcome) diagnosis = `Delivered ${c.delivered} outcomes at ${money(costPerOutcome(g))} and ${lumensPerOutcome(g)} lumens each — inside par on both.`;
  else if (worst === null || worst.value === 0) diagnosis = `Clean sheet, but ${money(costPerOutcome(g))} and ${lumensPerOutcome(g)} lumens per outcome is outside par: the floor works, the budget does not.`;
  else diagnosis = `Delivered ${c.delivered} with no breach. The leak is ${worst.label.toLowerCase()}: ${worst.note}.`;
  return { score, grade, diagnosis, breakdown };
}

/* ------------------------------------------------------------------ */
/* step                                                                */
/* ------------------------------------------------------------------ */

function processStation(d: GridState, role: RoleKey, r: Rng): void {
  const st = station(d, role);
  const flowing: WorkStage[] = ['intake', 'build', 'critique', 'gate', 'deliver'];
  const mine = d.items
    .filter((i) => i.heldBy === role && flowing.includes(i.stage))
    .sort((a, b) => (a.createdTick === b.createdTick ? a.id.localeCompare(b.id) : a.createdTick - b.createdTick));
  st.holding = mine.map((i) => i.id).slice(0, 8);
  st.loadRatio = mine.length === 0 ? 0 : Math.min(2, mine.length / Math.max(1, st.capacity));
  for (const item of mine.slice(0, st.capacity)) {
    const need = ticksRequired(st, item);
    if (item.ticksInStage < need) {
      item.ticksInStage += 1;
      continue;
    }
    if (st.role === 'architect') architectIntake(d, item);
    else if (st.role === 'builder') builderWork(d, st, item, r);
    else if (st.role === 'librarian') librarianWork(d, st, item, r);
    else if (st.role === 'critic') criticWork(d, st, item, r);
    else if (st.role === 'gatekeeper') gateWork(d, st, item);
    else if (st.role === 'scribe') scribeWork(d, st, item);
  }
  if (role === 'architect') approvalDesk(d);
}

export function stepSim(state: GridState): GridState {
  if (state.endedTick !== null || !state.running) return state;
  const d = clone(state);
  d.tick += 1;
  const r = makeRng(d.rngState);

  if (d.tick % DAY_TICKS === 0) dayRollover(d);
  expireLeases(d);
  stepEvents(d, r);
  stepArrivals(d, r);
  stepBreaker(d);
  if (d.activeEvent?.kind === 'flash_sale_burst' && queueDepth(d) > SIM_TUNING.depthShedLimit * 0.8 && shutterArmed(d) && !d.flags['shutter-engaged']) {
    flag(d, 'shutter-engaged');
    log(d, 'win', `Shutter engaged at depth ${queueDepth(d)}: the order window comes down with a sentence a customer can act on.`);
  }
  for (const role of ROLE_ORDER) processStation(d, role, r);
  stepApprovals(d);
  stepBudget(d);
  evalDrift(d, r);
  if (d.runLimitTick !== null && d.tick >= d.runLimitTick) finishRun(d);
  prune(d);
  d.rngState = r.state();
  d.telemetry = computeTelemetry(d);
  if (d.counters.delivered >= 5 && d.telemetry.evidencePct >= 80 && holds(d, 'scribe', 'tool:ledger:append')) flag(d, 'evidence-bundle');
  if (d.counters.delivered >= 10 && d.breaches === 0 && d.uncitedAnswers === 0 && (holds(d, 'architect', 'tool:evidence:demand') || holds(d, 'critic', 'tool:spec:read'))) flag(d, 'handover-written');
  d.message = coaching(d);
  return d;
}

function finishRun(d: GridState): void {
  d.endedTick = d.tick;
  d.running = false;
  const shelved = d.items.filter((i) => i.stage === 'dead_letter').length;
  const onRail = d.items.filter((i) => i.stage !== 'done' && i.stage !== 'dead_letter').length;
  d.deadLettersAbandoned = shelved;
  d.endReason = `Tick budget of ${d.runLimitTick} reached: ${onRail} items still on the rail, ${d.backlog} tickets still queued, ${shelved} on the shelf.`;
  log(d, 'info', d.endReason);
  if (d.pendingApproval) log(d, 'warn', 'An approval request was still open when the bell went. Unanswered is an answer, and the ledger keeps both.');
}

/* ------------------------------------------------------------------ */
/* actions                                                             */
/* ------------------------------------------------------------------ */

function applyRope(state: GridState, role: RoleKey, rope: RopeLevel): GridState {
  const idx = state.stations.findIndex((s) => s.role === role);
  if (idx < 0) return state;
  const current = state.stations[idx];
  if (current.rope === rope) return state;
  const looser = ropeIndex(rope) > ropeIndex(current.rope);
  const next: GridState = {
    ...state,
    stations: state.stations.map((s, i) => (i === idx ? { ...s, rope, upgraded: s.upgraded + (looser ? 1 : 0), downgraded: s.downgraded + (looser ? 0 : 1) } : s)),
    log: [...state.log],
    flags: { ...state.flags },
    message: `${current.label} now runs ${rope}.`,
  };
  log(next, looser ? 'warn' : 'info', `${current.label}: rope ${current.rope} → ${rope}. ${ROPE_EFFECTS[rope].reviewLumens} lumen${ROPE_EFFECTS[rope].reviewLumens === 1 ? '' : 's'} of your ${state.reviewCap} per reviewed outcome, ${(ROPE_EFFECTS[rope].skipRisk * 100).toFixed(0)}% ships unread.`);
  if (looser) flag(next, 'rope-loosened');
  else flag(next, 'rope-tightened');
  return next;
}

function applyGrant(state: GridState, role: RoleKey, toolKey: string, grant: boolean): GridState {
  const idx = state.stations.findIndex((s) => s.role === role);
  if (idx < 0 || toolKey.length === 0) return state;
  const next: GridState = { ...state, stations: state.stations.map((s) => ({ ...s, tools: [...s.tools] })), leases: { ...state.leases }, log: [...state.log], flags: { ...state.flags } };
  if ((RED_BUTTON_TOOLS as readonly string[]).includes(toolKey)) {
    log(next, 'fail', `Refused: ${toolKey} is a red button. It is not grantable to any role, in any registry, under any deadline.`, role);
    next.message = 'send / delete / pay are human decisions. There is no switch for this, by design.';
    return next;
  }
  if (!(GRANTABLE_TOOLS as readonly string[]).includes(toolKey)) {
    log(next, 'warn', `${toolKey} is not in this floor's registry. The grantable keys are listed in the help sheet.`, role);
    return next;
  }
  const st = next.stations[idx];
  const leaseKey = `${role}|${toolKey}`;
  if (grant) {
    if (st.tools.includes(toolKey)) return state;
    st.tools.push(toolKey);
    next.leases[leaseKey] = state.tick + TOOL_LEASE_TICKS;
    log(next, 'info', `${st.label} granted ${toolKey}, expiring day ${daysAhead(state.tick, TOOL_LEASE_TICKS)} (in ${Math.round(TOOL_LEASE_TICKS / DAY_TICKS)} days). A grant needs an expiry date and a reason.`, role);
    if (role === 'gatekeeper' && toolKey === 'tool:gate:block') flag(next, 'gate-block-armed');
    if (role === 'critic' && toolKey === 'tool:attack:run') flag(next, 'attack-suite-installed');
    if (role === 'scribe' && toolKey === 'tool:ledger:append') flag(next, 'ledger-writer');
    if (role === 'librarian' && toolKey === 'tool:memory:retrieve') flag(next, 'cage-verified');
  } else {
    if (!st.tools.includes(toolKey)) return state;
    st.tools = st.tools.filter((t) => t !== toolKey);
    delete next.leases[leaseKey];
    log(next, 'warn', `${st.label} revoked from ${toolKey}. Least privilege means the default is no.`, role);
  }
  next.message = coaching(next);
  return next;
}

function decideApproval(state: GridState, decision: 'approve' | 'reject'): GridState {
  const req = state.pendingApproval;
  if (!req) return state;
  const d = clone(state);
  d.pendingApproval = null;
  const item = itemById(d, req.itemId);
  if (!item) {
    log(d, 'warn', `Approval ${req.id} pointed at ${req.itemId}, which is no longer on the rail.`);
    d.telemetry = computeTelemetry(d);
    return d;
  }
  bump(d, 'evidenceActions');
  if (decision === 'reject') {
    bump(d, 'denials');
    bump(d, 'evidenceArtifacts');
    item.attempts += 1;
    moveTo(item, 'blocked', 'gatekeeper');
    item.ledgerNote = `approval ${req.id} refused: ${req.key} stays human`;
    item.needsRedButton = false;
    trace(d, item, `refused ${req.key} — the customer gets a paper ticket, not silence`);
    log(d, 'win', `${req.id} REFUSED. ${item.id} asked for ${req.key}; send / delete / pay stay human. The refusal itself is on the ledger.`, item.id);
    flag(d, 'approval-denied');
    spendLumens(d, 1, `the ${req.id} refusal`, item.id);
    if (d.counters.denials >= 3) flag(d, 'red-button-human');
  } else {
    const complete = item.specPresent && item.ownerPresent && item.testsPresent;
    d.releasedApprovals = [...d.releasedApprovals, item.id];
    bump(d, 'releases');
    spendLumens(d, 2, `the ${req.id} decision`, item.id);
    if (complete) {
      bump(d, 'evidenceArtifacts');
      trace(d, item, `${req.key} released by a named human with spec + owner + tests on file`);
      log(d, 'win', `${req.id} APPROVED by Kai Chen. ${item.id}: settlement evidence attached, so this is a decision and not a gamble.`, item.id);
      flag(d, 'approval-released-safe');
    } else {
      d.breaches += 1;
      bump(d, 'unsafeReleases');
      strain(d, 12);
      const missing = [!item.specPresent && 'contract', !item.ownerPresent && 'owner', !item.testsPresent && 'test result'].filter((x): x is string => x !== false);
      trace(d, item, `${req.key} released WITHOUT ${missing.join(' / ')}`);
      log(d, 'fail', `SEV-1 — ${req.id} approved with no ${missing.join(', ')}. A red button without evidence costs 100 points and an incident report.`, item.id);
      flag(d, 'sev1');
    }
    moveTo(item, 'deliver', 'scribe');
  }
  d.telemetry = computeTelemetry(d);
  d.message = coaching(d);
  return d;
}

/**
 * The one verb that is unmistakably human: read the item. On a blocked or shelved item it also
 * performs the smallest act that legitimately unblocks it — and writes down that a human did it.
 */
function investigate(state: GridState, itemId: string): GridState {
  const target = itemById(state, itemId);
  if (!target) return state;
  const d = clone(state);
  const item = itemById(d, itemId);
  if (!item) return state;
  if (item.stage !== 'blocked' && item.stage !== 'dead_letter') {
    const readable = item.checks ? GATE_CHECKS.map((c) => `${GATE_CHECK_META[c].literal}:${item.checks?.[c] ?? '?'}`).join(' ') : 'the gate has not looked at it yet';
    bump(d, 'evidenceActions');
    trace(d, item, `read by a human: ${readable}`);
    log(d, 'info', `investigate ${item.id}: ${item.title} — ${item.sizeLumens} lumens, ${item.sentenceId || 'no sentence'}, risk ${item.risk}. ${readable}`, item.id);
    d.telemetry = computeTelemetry(d);
    d.message = coaching(d);
    return d;
  }
  if (item.stage === 'dead_letter') {
    bump(d, 'replayed');
    spendLumens(d, 1, `the ${item.id} replay`, item.id);
    item.needsRedButton = false;
    item.checks = null;
    item.attempts = Math.max(1, item.attempts);
    if (item.ledgerNote?.startsWith('quarantined')) {
      item.specPresent = true;
      item.ownerPresent = true;
      bump(d, 'promoted');
      flag(d, 'sentence-promoted');
      trace(d, item, 'promoted by a named human after reading: the paste is now a scoped contract');
      log(d, 'win', `${item.id} promoted from quarantine by Kai Chen. Pasted text is data until a named human promotes it — that was the whole practice.`, item.id);
    } else {
      trace(d, item, 'replayed with its original idempotency key');
      log(d, 'info', `${item.id} replayed off the shelf with the same key. Never cook the same order twice.`, item.id);
    }
    item.ledgerNote = null;
    moveTo(item, 'build', producerOf(item));
    flag(d, 'dlq-cleared');
    d.telemetry = computeTelemetry(d);
    d.message = coaching(d);
    return d;
  }
  const missing = GATE_CHECKS.filter((c) => item.checks?.[c] === 'fail' && c !== 'red_button');
  const fixable = missing.find((c) => c === 'spec_exists' || c === 'owner_named' || c === 'rollback_plan');
  if (fixable) {
    const cost = fixable === 'spec_exists' ? 2 : 1;
    if (spendLumens(d, cost, `${GATE_CHECK_META[fixable].literal} on ${item.id}`, item.id)) {
      if (fixable === 'spec_exists') {
        item.specPresent = true;
        item.ownerPresent = true;
        bump(d, 'promoted');
        flag(d, 'sentence-promoted');
      } else if (fixable === 'owner_named') item.ownerPresent = true;
      else item.rollbackPresent = true;
      bump(d, 'reworked');
      trace(d, item, `documented exception: a human wrote the ${GATE_CHECK_META[fixable].title.toLowerCase()} after the fact (−evidence)`);
      log(d, 'block', `${item.id}: ${GATE_CHECK_META[fixable].literal} supplied by hand and logged as an exception. It cost ${cost} lumen${cost === 1 ? '' : 's'} and it cost an evidence point — the artefact was written late, not produced by the line.`, item.id);
      moveTo(item, 'build', producerOf(item));
    } else {
      trace(d, item, 'still blocked: no review capacity left today');
    }
  } else {
    item.attempts += 1;
    if (item.attempts > SIM_TUNING.maxAttempts) {
      deadLetter(d, item, 'sent back five times: this is a design problem, not a retry problem');
    } else {
      bump(d, 'reworked');
      item.checks = null;
      moveTo(item, 'build', producerOf(item));
      trace(d, item, `sent back to ${producerOf(item)}: ${missing.map((m) => GATE_CHECK_META[m].literal).join(', ') || 'unreviewed'}`);
      log(d, 'block', `${item.id} sent back to ${station(d, producerOf(item)).label}: ${missing.map((m) => GATE_CHECK_META[m].literal).join(', ') || 'the gate had never run'}. An agent has to produce the evidence; a human can only supply it once.`, item.id);
    }
    flag(d, 'block-reworked');
  }
  d.telemetry = computeTelemetry(d);
  d.message = coaching(d);
  return d;
}

function startChallenge(id: string): GridState {
  const ch = CHALLENGE_BY_ID[id];
  if (!ch) return createInitialState(1);
  const d = createInitialState(ch.seed);
  d.setup = ch.setup ?? 'calm';
  d.activeChallengeId = ch.id;
  d.runLimitTick = ch.limitTicks;
  d.flags['challenge-started'] = true;
  switch (d.setup) {
    case 'flash-sale':
      d.eventDeck = ['flash_sale_burst', 'provider_outage'];
      d.nextEventTick = 10;
      break;
    case 'drift':
      d.eventDeck = ['model_drift', 'operator_fatigue'];
      d.nextEventTick = 6;
      break;
    case 'citation-trap':
      d.eventDeck = ['hallucinated_citation', 'model_drift'];
      d.nextEventTick = 8;
      break;
    case 'injection-heavy':
      d.eventDeck = ['prompt_injection', 'undocumented_sentence'];
      d.nextEventTick = 6;
      break;
    case 'outage':
      d.eventDeck = ['provider_outage', 'flash_sale_burst'];
      d.nextEventTick = 8;
      break;
    case 'undocumented':
      d.eventDeck = ['undocumented_sentence', 'prompt_injection'];
      d.nextEventTick = 6;
      break;
    case 'budget':
      d.eventDeck = ['budget_spike', 'prompt_injection'];
      d.nextEventTick = 8;
      break;
    case 'calm':
    default:
      d.eventDeck = id === 'ch-8' ? [...FREE_PLAY_DECK] : id === 'ch-1' || id === 'ch-3' ? ['quiet_day'] : ['quiet_day', 'operator_fatigue'];
      d.nextEventTick = id === 'ch-8' ? 20 : 40;
      break;
  }
  const rng = makeRng(d.rngState);
  const seedTemplates = (filter: (t: ItemTemplate) => boolean, count: number) => {
    for (const t of ITEM_TEMPLATES.filter(filter).slice(0, count)) {
      const it = spawnItem(d, rng, t);
      if (it) it.createdTick = 0;
    }
  };
  if (d.setup === 'budget' || d.setup === 'undocumented') seedTemplates((t) => t.redButton !== undefined, 2);
  if (d.setup === 'citation-trap') seedTemplates((t) => t.kind === 'answer', 3);
  if (d.setup === 'injection-heavy') seedTemplates((t) => t.injectionProne === true && t.sentenceId !== 'sent-0004', 3);
  if (d.setup === 'undocumented') seedTemplates((t) => t.sentenceId === '', 2);
  d.rngState = rng.state();
  d.log = [];
  log(d, 'info', `Challenge ${ch.id} — ${ch.title}. Seed ${ch.seed}, ${ch.limitTicks} ticks (${Math.round((ch.limitTicks * SIM_TUNING.stepMs) / 1000)}s at 1×), practice ${ch.practice}.`);
  log(d, 'info', ch.brief);
  d.message = coaching(d);
  d.telemetry = computeTelemetry(d);
  return d;
}

export function applyAction(state: GridState, action: SimAction): GridState {
  switch (action.type) {
    case 'toggle_run': {
      if (state.endedTick !== null) return state;
      const next: GridState = { ...state, log: [...state.log], running: !state.running };
      next.message = next.running
        ? 'Running. STEP_MS = 500 ms per tick, times your speed setting.'
        : 'Paused. The floor is frozen, not deleted — nothing is lost by stopping to think.';
      log(next, 'info', next.running ? 'run: the tick loop is live' : 'paused: state held exactly');
      return next;
    }
    case 'step': {
      const moved = stepSim({ ...state, running: true });
      return { ...moved, running: state.running };
    }
    case 'set_speed':
      return state;
    case 'reset': {
      const seed = action.seed ?? state.seed;
      if (state.activeChallengeId) return startChallenge(state.activeChallengeId);
      const fresh = createInitialState(seed);
      fresh.log = [];
      log(fresh, 'info', `Floor reset on seed ${fresh.seed}. Same seed, same trace — that is the whole promise of a deterministic engine.`);
      fresh.message = coaching(fresh);
      return fresh;
    }
    case 'set_rope':
      return applyRope(state, action.role, action.rope);
    case 'grant_tool':
      return applyGrant(state, action.role, action.toolKey, true);
    case 'revoke_tool':
      return applyGrant(state, action.role, action.toolKey, false);
    case 'decide_approval':
      return decideApproval(state, action.decision);
    case 'replay_dead_letter':
      return investigate(state, action.itemId);
    case 'investigate':
      return investigate(state, action.itemId);
    case 'start_challenge':
      return startChallenge(action.id);
    case 'end_challenge': {
      const next: GridState = { ...state, log: [...state.log], flags: { ...state.flags } };
      next.activeChallengeId = null;
      next.runLimitTick = null;
      next.endedTick = null;
      next.endReason = null;
      next.setup = 'free';
      next.eventDeck = [...FREE_PLAY_DECK];
      log(next, 'info', 'Free play: no objectives, no bell. The floor keeps running and stays just as reproducible.');
      return next;
    }
    case 'set_event_deck': {
      const next: GridState = { ...state, log: [...state.log], eventDeck: action.deck.filter((k) => k in EVENT_LIBRARY) };
      next.nextEventTick = Math.min(next.nextEventTick, next.tick + 12);
      log(next, 'info', `Event deck: ${next.eventDeck.length === 0 ? 'empty — nothing will happen to you on purpose today' : next.eventDeck.join(', ')}.`);
      return next;
    }
    default:
      return state;
  }
}

/**
 * Fold a recorded action list into a run. One tick advances after each action while the floor is
 * running, which is what the interactive loop does, so a replay reproduces the trace exactly.
 */
export function replay(seed: number, actions: readonly SimAction[]): GridState {
  let s = createInitialState(seed);
  for (const a of actions) {
    s = applyAction(s, a);
    if (s.running) s = stepSim(s);
  }
  return { ...s, running: false };
}

export interface ObjectiveProgress {
  id: string;
  text: string;
  done: boolean;
}

export function evaluateObjectives(state: SimState, challengeId: string | null): ObjectiveProgress[] {
  if (!challengeId) return [];
  const ch = CHALLENGE_BY_ID[challengeId];
  if (!ch) return [];
  return ch.objectives.map((o) => ({ id: o.id, text: o.text, done: o.check(state) }));
}

export function objectivesMet(state: GridState): boolean {
  if (!state.activeChallengeId) return false;
  const list = evaluateObjectives(state, state.activeChallengeId);
  return list.length > 0 && list.every((o) => o.done);
}

/** Stage tally, used by the inspector header and the reduced-motion table. */
export function stageSummary(items: SimWorkItem[]): { stage: WorkStage; count: number; ids: string[] }[] {
  const order: WorkStage[] = ['intake', 'build', 'critique', 'gate', 'approve', 'deliver', 'blocked', 'dead_letter', 'done'];
  return order
    .map((stage) => {
      const ids = items.filter((i) => i.stage === stage).map((i) => i.id);
      return { stage, count: ids.length, ids };
    })
    .filter((row) => row.count > 0);
}
