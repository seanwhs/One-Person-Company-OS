import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { SIM_TUNING, type SimAction, type SimEventKind } from '@/lib/sim/contracts';
import type { RoleKey, RopeLevel } from '@/types/contracts';
import { applyAction, computeScore, createInitialState, evaluateObjectives, objectivesMet } from '@/lib/sim/engine';
import { CHALLENGES, CHALLENGE_BY_ID, FREE_PLAY_DECK, type GridState } from '@/lib/sim/data';
import { progressActions, readProgress, type BadgeId } from '@/lib/progress';

/**
 * The React side of the simulation: an external store plus a tick loop.
 *
 * Deliberate design:
 *  - The engine state lives OUTSIDE React. The whole floor does not re-render because a cube moved;
 *    panels subscribe to the slices they print, and the 3D scene reads `getState()` inside
 *    `useFrame`, so a tick costs one notification and a handful of matrix writes.
 *  - The clock is `setInterval` on `SIM_TUNING.stepMs / speed`. Pausing stops the SIM, not just the
 *    drawing, and a hidden tab pauses automatically.
 *  - Every mutation goes through `applyAction`, so the action list is the run's source of truth and
 *    `replay(seed, actions)` can reproduce it.
 */

export type SimSpeed = 1 | 2 | 4;
export type SimPhase = 'brief' | 'play' | 'debrief';

export interface SimStore {
  getState(): GridState;
  subscribe(listener: () => void): () => void;
  dispatch(action: SimAction): void;
}

export function createSimStore(seed: number): SimStore {
  let state = createInitialState(seed);
  const listeners = new Set<() => void>();
  const emit = (): void => {
    for (const listener of listeners) listener();
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatch(action) {
      const next = applyAction(state, action);
      if (next === state) return;
      state = next;
      emit();
    },
  };
}

/** Whole-state subscription: cheap enough for panels that print most of it. */
export function useSimSnapshot(store: SimStore): GridState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

/** Narrow subscription: re-render only when the selected slice changes identity. */
export function useSimSelector<T>(store: SimStore, select: (s: GridState) => T): T {
  const cached = useRef<{ state: GridState; value: T } | null>(null);
  const getSnapshot = useCallback((): T => {
    const state = store.getState();
    const previous = cached.current;
    if (previous && previous.state === state) return previous.value;
    const value = select(state);
    cached.current = { state, value };
    return value;
  }, [store, select]);
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export interface SimGame {
  store: SimStore;
  state: GridState;
  speed: SimSpeed;
  setSpeed(next: SimSpeed): void;
  phase: SimPhase;
  setPhase(next: SimPhase): void;
  seed: number;
  setSeed(value: number): void;
  act(action: SimAction): void;
  play(): void;
  pause(): void;
  toggleRun(): void;
  step(): void;
  reset(): void;
  startChallenge(id: string): void;
  freePlay(): void;
  setRope(role: RoleKey, rope: RopeLevel): void;
  setTool(role: RoleKey, tool: string, on: boolean): void;
  decide(decision: 'approve' | 'reject'): void;
  investigate(itemId: string): void;
  setDeck(deck: SimEventKind[]): void;
  trace: SimAction[];
  objectives: { id: string; text: string; done: boolean }[];
  objectivesAllDone: boolean;
  completed: string[];
  best: Record<string, number>;
}

const FLAG_BADGES: { flag: string; badge: BadgeId }[] = [
  { flag: 'gate-blocked', badge: 'first-gate-block' },
  { flag: 'injection-refused', badge: 'injection-refused' },
  { flag: 'dlq-cleared', badge: 'dlq-cleared' },
  { flag: 'rope-tightened', badge: 'rope-tightened' },
  { flag: 'evidence-bundle', badge: 'evidence-bundle' },
  { flag: 'handover-written', badge: 'teach-one-person' },
];

export function useSimGame(initialSeed: number): SimGame {
  const [seedInput, setSeedInput] = React.useState(initialSeed);
  const store = useMemo(() => createSimStore(initialSeed), [initialSeed]);
  const state = useSimSnapshot(store);
  const [speed, setSpeed] = React.useState<SimSpeed>(1);
  const [phase, setPhase] = React.useState<SimPhase>('brief');
  const trace = useRef<SimAction[]>([]);
  const awarded = useRef<Set<string>>(new Set());

  const act = useCallback(
    (action: SimAction): void => {
      trace.current = [...trace.current.slice(-4000), action];
      store.dispatch(action);
    },
    [store],
  );

  // the tick clock: pause stops the simulation itself, not only the rendering
  useEffect(() => {
    if (!state.running) return;
    const id = window.setInterval(() => store.dispatch({ type: 'step' }), Math.max(80, SIM_TUNING.stepMs / speed));
    return () => window.clearInterval(id);
  }, [store, state.running, speed]);

  // a hidden tab does not get to spend the conductor's day
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.hidden && store.getState().running) store.dispatch({ type: 'toggle_run' });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [store]);

  // progress store: best scores, completions, badges
  useEffect(() => {
    for (const { flag, badge } of FLAG_BADGES) {
      if (state.flags[flag] && !awarded.current.has(badge)) {
        awarded.current.add(badge);
        progressActions.awardBadge(badge);
      }
    }
  }, [state.flags]);

  const objectives = useMemo(() => evaluateObjectives(state, state.activeChallengeId), [state]);
  const allDone = objectives.length > 0 && objectives.every((o) => o.done);

  useEffect(() => {
    if (state.endedTick === null || !state.activeChallengeId) return;
    const id = state.activeChallengeId;
    const score = computeScore(state).score;
    if (objectivesMet(state)) progressActions.completeChallenge(id, score);
    setPhase('debrief');
  }, [state, objectives]);

  const completed = readProgress().simChallenges;
  const best = readProgress().simBest;
  const challenge = state.activeChallengeId ? CHALLENGE_BY_ID[state.activeChallengeId] : undefined;

  return useMemo<SimGame>(
    () => ({
      store,
      state,
      speed,
      setSpeed,
      phase,
      setPhase,
      seed: state.seed,
      setSeed: (value: number) => {
        const clean = Number.isFinite(value) ? Math.abs(Math.floor(value)) % 100000 : state.seed;
        setSeedInput(clean);
        act({ type: 'reset', seed: clean });
      },
      act,
      play: () => {
        if (!state.running) act({ type: 'toggle_run' });
        setPhase((p) => (p === 'brief' ? 'play' : p));
      },
      pause: () => {
        if (state.running) act({ type: 'toggle_run' });
      },
      toggleRun: () => {
        act({ type: 'toggle_run' });
        if (phase === 'brief') setPhase('play');
      },
      step: () => {
        act({ type: 'step' });
        if (phase === 'brief') setPhase('play');
      },
      reset: () => act({ type: 'reset', seed: seedInput }),
      startChallenge: (id: string) => {
        act({ type: 'start_challenge', id });
        setPhase('play');
      },
      freePlay: () => {
        act({ type: 'end_challenge' });
        act({ type: 'set_event_deck', deck: [...FREE_PLAY_DECK] });
        setPhase('play');
      },
      setRope: (role, rope) => act({ type: 'set_rope', role, rope }),
      setTool: (role, tool, on) => act({ type: on ? 'grant_tool' : 'revoke_tool', role, toolKey: tool }),
      decide: (decision) => act({ type: 'decide_approval', decision }),
      investigate: (itemId: string) => act({ type: 'investigate', itemId }),
      setDeck: (deck) => act({ type: 'set_event_deck', deck }),
      trace: trace.current,
      objectives,
      objectivesAllDone: allDone,
      completed,
      best,
    }),
    [store, state, speed, phase, seedInput, act, objectives, allDone, completed, best, challenge],
  );
}

export function useSimShortcuts(handlers: Record<string, (() => void) | undefined>): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const handler = handlers[key];
      if (!handler) return;
      event.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlers]);
}

export { CHALLENGES };
