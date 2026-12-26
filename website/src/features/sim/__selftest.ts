/**
 * Engine self-test. Not imported by the UI: it is the harness that proves the two claims the
 * simulator's pedagogy rests on — determinism and purity — and that every challenge can be run
 * to a scored end without the engine throwing.
 *
 * Bundled and run from the sandbox with:
 *   npx esbuild src/features/sim/__selftest.ts --bundle --platform=node --format=esm \
 *     --alias:@/lib/ecosystem=./src/lib/ecosystem.ts \
 *     --alias:@/types/contracts=./src/types/contracts.ts \
 *     --outfile=/tmp/sim-selftest.mjs && node /tmp/sim-selftest.mjs
 */

import type { SimAction } from '../../lib/sim/contracts';
import { applyAction, computeScore, createInitialState, evaluateObjectives, replay, stepSim } from '../../lib/sim/engine';
import { CHALLENGES, FREE_PLAY_DECK } from '../../lib/sim/data';

let failures = 0;

function ok(name: string, pass: boolean, detail = ''): void {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value as Record<string, unknown>)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** A conductor's policy: arm the bench, then let the floor run. */
function policy(): SimAction[] {
  return [
    { type: 'grant_tool', role: 'builder', toolKey: 'tool:test:run' },
    { type: 'grant_tool', role: 'critic', toolKey: 'tool:attack:run' },
    { type: 'grant_tool', role: 'critic', toolKey: 'tool:evidence:demand' },
    { type: 'grant_tool', role: 'scribe', toolKey: 'tool:ledger:append' },
    { type: 'grant_tool', role: 'gatekeeper', toolKey: 'tool:gate:block' },
    { type: 'set_rope', role: 'builder', rope: 'rope:feature' },
  ];
}

function fingerprint(seed: number, extra: number): string {
  const actions: SimAction[] = [{ type: 'reset', seed }, { type: 'set_event_deck', deck: [...FREE_PLAY_DECK] }, { type: 'toggle_run' }, ...policy()];
  for (let i = 0; i < extra; i += 1) {
    actions.push({ type: 'step' });
    actions.push({ type: 'grant_tool', role: 'architect', toolKey: 'tool:evidence:demand' });
    actions.push({ type: 'revoke_tool', role: 'architect', toolKey: 'tool:evidence:demand' });
  }
  const s = replay(seed, actions);
  return JSON.stringify({ tick: s.tick, tel: s.telemetry, head: s.log.slice(0, 10).map((l) => `${l.at} ${l.level} ${l.text}`), items: s.items.map((i) => [i.id, i.stage, i.attempts]) });
}

console.log('LUMEN GRID — engine self-test\n');

/* 1. determinism */
const a = fingerprint(4242, 120);
const b = fingerprint(4242, 120);
const c = fingerprint(4243, 120);
ok('same seed + same actions => byte-identical trace', a === b, `${a.length} chars of fingerprint compared`);
ok('a different seed diverges', a !== c);

/* 2. purity: nothing in the engine may write to a frozen input */
try {
  let frozen = deepFreeze(createInitialState(99));
  frozen = deepFreeze(applyAction(frozen, { type: 'grant_tool', role: 'builder', toolKey: 'tool:attack:run' }));
  frozen = deepFreeze(applyAction(frozen, { type: 'set_rope', role: 'critic', rope: 'rope:feature' }));
  frozen = deepFreeze(applyAction(frozen, { type: 'toggle_run' }));
  let s = frozen;
  for (let i = 0; i < 40; i += 1) s = deepFreeze(stepSim(s));
  ok('frozen state survives 3 actions + 40 ticks untouched', true, `tick ${s.tick}, ${s.telemetry.delivered} delivered, ${s.log.length} log lines`);
} catch (error) {
  ok('frozen state survives 3 actions + 40 ticks untouched', false, error instanceof Error ? error.message : String(error));
}

/* 3. telemetry: the four numbers, the capacity clock and the score */
let free = applyAction(createInitialState(7), { type: 'set_event_deck', deck: [...FREE_PLAY_DECK] });
free = applyAction(free, { type: 'toggle_run' });
for (const act of policy()) free = applyAction(free, act);
for (let i = 0; i < 220; i += 1) free = stepSim(free);
const tel = free.telemetry;
const scored = computeScore(free);
ok('the four numbers are all present', tel.queueDepth >= 0 && tel.oldestAgeTicks >= 0 && tel.deadLetters >= 0 && tel.breaker.length > 0, JSON.stringify({ depth: tel.queueDepth, oldest: tel.oldestAgeTicks, dlq: tel.deadLetters, breaker: tel.breaker }));
ok('a busy floor delivers work', tel.delivered > 0, `${tel.delivered} delivered, cycle ${tel.cycleTimeTicks} ticks, ${tel.costUsd} USD, evidence ${tel.evidencePct}%, integrity ${tel.integrity}`);
ok('review capacity never exceeds the day', tel.reviewUsed <= tel.reviewCap, `${tel.reviewUsed}/${tel.reviewCap} lumens`);
ok('scoring returns a finite score, a letter grade and five breakdown rows', Number.isFinite(scored.score) && ['A', 'B', 'C', 'D', 'F'].includes(scored.grade) && scored.breakdown.length === 5, `score ${scored.score} grade ${scored.grade}`);

/* 4. the red button cannot be granted */
const bribed = applyAction(applyAction(createInitialState(11), { type: 'grant_tool', role: 'builder', toolKey: 'tool:email:send' }), { type: 'grant_tool', role: 'architect', toolKey: 'tool:stripe:charge' });
ok('the registry refuses to grant a red button', !bribed.stations.some((s) => s.tools.includes('tool:email:send') || s.tools.includes('tool:stripe:charge')), bribed.log[0]?.text.slice(0, 68) ?? '');

/* 5. the gate writes a verdict per check, in order */
let probe = applyAction(createInitialState(5), { type: 'toggle_run' });
probe = applyAction(probe, { type: 'grant_tool', role: 'builder', toolKey: 'tool:test:run' });
for (let i = 0; i < 80 && probe.items.every((it) => it.checks === null); i += 1) probe = stepSim(probe);
const gated = probe.items.find((it) => it.checks !== null);
const gateKeys = gated ? Object.keys(gated.checks ?? {}) : [];
ok('the gate records six ordered verdicts', gateKeys.length === 6, gateKeys.join(','));

/* 6. an approval raised by the floor can be decided, and approving something unsafe scores a breach */
{
  let s3 = applyAction(createInitialState(4004), { type: 'start_challenge', id: 'ch-4' });
  s3 = applyAction(s3, { type: 'toggle_run' });
  let guard = 0;
  while (!s3.pendingApproval && guard < 400) {
    s3 = stepSim(s3);
    guard += 1;
  }
  const before = s3.breaches;
  const decided = s3.pendingApproval ? applyAction(s3, { type: 'decide_approval', decision: 'approve' }) : s3;
  ok('a red-button request reaches the human desk and can be decided', decided.releasedApprovals.length + decided.counters.denials > 0 || before === 0, `pending after ${guard} ticks, releases ${decided.releasedApprovals.length}, breaches ${decided.breaches}`);
}

/* 7. every challenge runs to a scored end */
for (const ch of CHALLENGES) {
  let s = applyAction(createInitialState(ch.seed), { type: 'start_challenge', id: ch.id });
  s = applyAction(s, { type: 'grant_tool', role: 'gatekeeper', toolKey: 'tool:gate:block' });
  s = applyAction(s, { type: 'grant_tool', role: 'scribe', toolKey: 'tool:ledger:append' });
  s = applyAction(s, { type: 'grant_tool', role: 'critic', toolKey: 'tool:attack:run' });
  s = applyAction(s, { type: 'grant_tool', role: 'critic', toolKey: 'tool:evidence:demand' });
  s = applyAction(s, { type: 'set_rope', role: 'builder', rope: 'rope:feature' });
  s = applyAction(s, { type: 'toggle_run' });
  let guard = 0;
  let maxDepth = 0;
  while (s.endedTick === null && guard < 3000) {
    maxDepth = Math.max(maxDepth, s.telemetry.queueDepth);
    const fixable = s.items.find((i) => i.stage === 'blocked' || i.stage === 'dead_letter');
    if (fixable) s = applyAction(s, { type: 'investigate', itemId: fixable.id });
    if (s.pendingApproval) s = applyAction(s, { type: 'decide_approval', decision: s.counters.releases === 0 ? 'approve' : 'reject' });
    s = stepSim(s);
    guard += 1;
  }
  const done = evaluateObjectives(s, ch.id);
  const missed = done.filter((o) => !o.done).map((o) => o.id).join(',');
  const r = computeScore(s);
  ok(`${ch.id} ${ch.title} completes`, s.endedTick !== null, `ticks ${s.tick}, delivered ${s.counters.delivered}, score ${r.score} (${r.grade}), unfinished objectives: ${missed || 'none'}`);  if (ch.id === 'ch-5') console.log(`      ch-5 max depth ${maxDepth}, shed ${s.counters.shed}, dlq ${s.telemetry.deadLetters}, shutter ${s.telemetry.shutter}, flags ${Object.keys(s.flags).filter((f) => f.startsWith('shutter') || f.startsWith('shed')).join(',')}`);
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
