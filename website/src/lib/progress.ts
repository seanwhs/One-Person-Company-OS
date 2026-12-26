import { useSyncExternalStore } from 'react';

/**
 * One tiny localStorage store for every progress surface in the portal:
 * tutorial steps, workbook checklists and worksheet fields, reading position per chapter,
 * badges, and completed Lumen Grid challenges. Keeping it in one place means the home
 * dashboard, the reader rails and the simulator all agree about what you have done.
 */

const KEY = 'lumen.portal.progress.v1';

export type BadgeId =
  | 'first-gate-block'
  | 'injection-refused'
  | 'dlq-cleared'
  | 'rope-tightened'
  | 'evidence-bundle'
  | 'teach-one-person';

export const BADGES: Record<BadgeId, { title: string; note: string; icon: string }> = {
  'first-gate-block': { title: 'The Gate Is Real', note: 'You let a gate block something you wanted to ship.', icon: 'shield' },
  'injection-refused': { title: 'Read, Not Obeyed', note: 'You refused an instruction-shaped paste.', icon: 'ban' },
  'dlq-cleared': { title: 'Keeper of Promises', note: 'You cleared a dead-letter with reasons, not a retry storm.', icon: 'inbox' },
  'rope-tightened': { title: 'Honest Rope', note: 'You shortened an agent’s rope on evidence.', icon: 'gauge' },
  'evidence-bundle': { title: 'Audit Ready', note: 'You produced the bundle before anyone asked.', icon: 'file-check' },
  'teach-one-person': { title: 'The Practice Travels', note: 'You handed a runbook to a named human.', icon: 'users' },
};

export interface ProgressState {
  steps: Record<string, boolean>;
  labs: Record<string, string[]>;
  fields: Record<string, string>;
  readPct: Record<string, number>;
  simChallenges: string[];
  simBest: Record<string, number>;
  badges: string[];
  startedAt: string | null;
  lastSeenAt: string | null;
}

const EMPTY: ProgressState = {
  steps: {},
  labs: {},
  fields: {},
  readPct: {},
  simChallenges: [],
  simBest: {},
  badges: [],
  startedAt: null,
  lastSeenAt: null,
};

function load(): ProgressState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return EMPTY;
    return { ...EMPTY, ...(parsed as Partial<ProgressState>) };
  } catch {
    return EMPTY;
  }
}

let state: ProgressState = load();
const listeners = new Set<() => void>();

function emit(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* quota or private mode: progress lives for the session */
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useProgress(): ProgressState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/** Non-hook accessor for the simulator loop and event handlers. */
export function readProgress(): ProgressState {
  return state;
}

export const progressActions = {
  toggleStep(id: string): void {
    state = { ...state, steps: { ...state.steps, [id]: !state.steps[id] } };
    emit();
  },
  setStep(id: string, done: boolean): void {
    if (!!state.steps[id] === done) return;
    state = { ...state, steps: { ...state.steps, [id]: done } };
    emit();
  },
  toggleChecklistItem(labId: string, item: string): void {
    const current = state.labs[labId] ?? [];
    const next = current.includes(item) ? current.filter((i) => i !== item) : [...current, item];
    state = { ...state, labs: { ...state.labs, [labId]: next } };
    emit();
  },
  setField(key: string, value: string): void {
    state = { ...state, fields: { ...state.fields, [key]: value } };
    emit();
  },
  setReadPct(pageId: string, pct: number): void {
    state = { ...state, readPct: { ...state.readPct, [pageId]: Math.max(0, Math.min(100, Math.round(pct))) } };
    emit();
  },
  completeChallenge(id: string, score: number): void {
    const best = Math.max(state.simBest[id] ?? -9999, score);
    state = {
      ...state,
      simBest: { ...state.simBest, [id]: best },
      simChallenges: state.simChallenges.includes(id) ? state.simChallenges : [...state.simChallenges, id],
    };
    emit();
  },
  awardBadge(id: BadgeId): void {
    if (state.badges.includes(id)) return;
    state = { ...state, badges: [...state.badges, id] };
    emit();
  },
  reset(): void {
    state = EMPTY;
    emit();
  },
  importState(next: ProgressState): void {
    state = { ...EMPTY, ...next };
    emit();
  },
  markSeen(): void {
    const now = new Date().toISOString();
    state = { ...state, startedAt: state.startedAt ?? now, lastSeenAt: now };
    emit();
  },
};

export function stepsDone(prefix: string, ids: string[]): number {
  return ids.filter((id) => state.steps[`${prefix}:${id}`]).length;
}

export function pct(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

/** Overall programme completion: tutorials + labs + challenges + reading, weighted evenly. */
export function completionSummary(s: ProgressState): { total: number; parts: { label: string; value: number; hint: string }[] } {
  const stepCount = Object.values(s.steps).filter(Boolean).length;
  const labCount = Object.values(s.labs).reduce((a, list) => a + list.length, 0);
  const readVals = Object.values(s.readPct);
  const readAvg = readVals.length ? readVals.reduce((a, b) => a + b, 0) / readVals.length : 0;
  const parts = [
    { label: 'Tutorial steps', value: pct(stepCount, 78), hint: `${stepCount} of ~78 steps checked` },
    { label: 'Workbook items', value: pct(labCount, 96), hint: `${labCount} of ~96 checklist items` },
    { label: 'Challenges', value: pct(s.simChallenges.length, 8), hint: `${s.simChallenges.length} of 8 sim challenges` },
    { label: 'Reading', value: Math.round(readAvg), hint: 'average chapter progress' },
  ];
  return { total: Math.round(parts.reduce((a, p) => a + p.value, 0) / parts.length), parts };
}
