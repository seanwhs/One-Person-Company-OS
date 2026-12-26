import * as React from 'react';
import { AlertTriangle, CircleSlash, Gauge, Hand, Inbox, Pause, Play, ShieldCheck, StepForward, Timer, TrendingDown, Wallet } from 'lucide-react';
import { Badge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/ui/tabs';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { EVENT_LIBRARY, GATE_CHECKS, SIM_TUNING, type SimEventKind } from '@/lib/sim/contracts';
import { computeScore, costPerOutcome, lumensPerOutcome } from '@/lib/sim/engine';
import { GATE_CHECK_META, ITEM_VISUAL_META, itemVisual, type GridState, type ItemVisual } from '@/lib/sim/data';
import type { SimGame, SimSpeed } from './useSim';

/**
 * The HUD. Kai's whiteboard, made literal: the four queue numbers first, then money, then the
 * review clock, then the two things that end careers — breaches and uncited answers.
 * Nothing here is decorative: every tile prints a number the books also print.
 */

const SPEEDS: SimSpeed[] = [1, 2, 4];
const GATE_NAMES = GATE_CHECKS;
const GATE_LITERALS: Record<string, string> = Object.fromEntries(GATE_CHECKS.map((c) => [c, GATE_CHECK_META[c].literal.split('_')[0]]));
const VISUAL_LABELS = ITEM_VISUAL_META;
function itemVisualOf(item: Parameters<typeof itemVisual>[0]): ItemVisual {
  return itemVisual(item);
}

function Tile({
  icon: Icon,
  label,
  value,
  hint,
  tone = 'neutral',
  wide = false,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint: string;
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
  wide?: boolean;
}) {
  const toneClass = { neutral: 'text-foreground', good: 'text-success', warn: 'text-warn', bad: 'text-destructive' }[tone];
  return (
    <div className={cn('rounded-md border bg-background/60 px-2.5 py-2', wide && 'col-span-2')} title={hint}>
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <Icon className="size-3" aria-hidden />
        {label}
      </div>
      <div className={cn('mt-0.5 font-mono text-lg font-bold leading-tight tabular-nums', toneClass)}>{value}</div>
      <div className="text-[10px] leading-tight text-muted-foreground">{hint}</div>
    </div>
  );
}

function EventTicker({ kind }: { kind: SimEventKind | null }): React.JSX.Element {
  if (!kind) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-dashed bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <StatusDot variant="outline" label="No hazard live" />
        The deck is quiet. A quiet day is for writing specs and shortening ropes.
      </div>
    );
  }
  const lib = EVENT_LIBRARY[kind];
  return (
    <div className="rounded-md border border-warn/50 bg-warn/12 px-3 py-2">
      <div className="flex items-center gap-2">
        <AlertTriangle className="size-3.5 text-warn" aria-hidden />
        <span className="rule-label text-warn">live hazard</span>
        <span className="text-sm font-semibold">{lib.label}</span>
      </div>
      <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{lib.detail}</p>
    </div>
  );
}

export function LogRail({ game }: { game: SimGame }): React.JSX.Element {
  const log = game.state.log;
  const levelClass: Record<string, string> = {
    info: 'text-foreground/80',
    warn: 'text-warn',
    fail: 'text-destructive',
    block: 'text-primary',
    win: 'text-success',
  };
  const marker: Record<string, string> = { info: '·', warn: '!', fail: '✕', block: '⊘', win: '✓' };
  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border bg-[#101820] shadow-paper">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5">
        <span className="rule-label text-white/70">ledger rail · newest first</span>
        <span className="font-mono text-[10px] text-white/40">{log.length}/60</span>
      </div>
      <ol className="min-h-0 flex-1 space-y-0.5 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed" aria-live="off">
        {log.length === 0 ? <li className="text-white/40">— nothing yet. press play, or step one tick at a time.</li> : null}
        {log.map((line, i) => (
          <li key={`${line.tick}-${i}`} className={cn('flex gap-2', levelClass[line.level] ?? 'text-white/70')}>
            <span className="shrink-0 text-white/35">{line.at}</span>
            <span className="shrink-0" aria-hidden>
              {marker[line.level] ?? '·'}
            </span>
            <span className="min-w-0 break-words">{line.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Hud({ game }: { game: SimGame }): React.JSX.Element {
  const view = React.useMemo(() => {
    const s: GridState = game.state;
    const result = computeScore(s);
    return { tel: s.telemetry, cost: costPerOutcome(s), lumens: lumensPerOutcome(s), score: result.score, grade: result.grade, day: s.day, dayCost: s.dayCostUsd };
  }, [game.state]);
  const t = view.tel;
  const spare = Math.max(0, t.reviewCap - t.reviewUsed);
  const overParCost = t.delivered > 0 && view.cost > SIM_TUNING.targetCostPerOutcomeUsd;
  const overParLumens = t.delivered > 0 && view.lumens > SIM_TUNING.targetLumensPerOutcome;

  return (
    <section aria-label="Simulation telemetry" className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={t.tick > 0 && game.state.running ? 'secondary' : 'default'} onClick={game.toggleRun} aria-keyshortcuts="Space">
          {game.state.running ? <Pause /> : <Play />}
          {game.state.running ? 'Pause' : 'Play'}
        </Button>
        <Button size="sm" variant="subtle" onClick={game.step} disabled={game.state.running || game.state.endedTick !== null} aria-keyshortcuts="s">
          <StepForward />
          Step
        </Button>
        <div className="inline-flex overflow-hidden rounded-md border" role="group" aria-label="Simulation speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => game.setSpeed(s)}
              aria-pressed={game.speed === s}
              className={cn('px-2.5 py-1 font-mono text-xs font-semibold transition-colors', game.speed === s ? 'bg-primary text-primary-foreground' : 'bg-transparent text-muted-foreground hover:bg-muted')}
            >
              {s}×
            </button>
          ))}
        </div>
        <Tip content={`Each tick is ${SIM_TUNING.stepMs} ms of simulated floor time, divided by your speed. Pausing stops the simulation, not just the drawing.`}>
          <span className="ml-auto font-mono text-[11px] text-muted-foreground">
            tick {t.tick} · day {view.day}
          </span>
        </Tip>
      </div>

      <EventTicker kind={t.activeEvent} />

      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <span className="rule-label text-muted-foreground">the four numbers</span>
          <Tip content="Part 06: depth, oldest-ticket age, dead-letter count, breaker state. A one-person company has about four numbers' worth of attention per day.">
            <span className="font-mono text-[10px] text-muted-foreground">why four?</span>
          </Tip>
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile
            icon={Inbox}
            label="depth"
            value={t.queueDepth.toLocaleString('en-US')}
            hint={`>${SIM_TUNING.depthShedLimit.toLocaleString('en-US')} → shutter ${t.shutter ? 'DOWN' : 'not down'}`}
            tone={t.queueDepth > SIM_TUNING.depthShedLimit ? (t.shutter ? 'warn' : 'bad') : 'neutral'}
          />
          <Tile
            icon={Timer}
            label="oldest age"
            value={`${t.oldestAgeTicks} t`}
            hint={`alert past ${SIM_TUNING.oldestAlertTicks} ticks (~90 s)`}
            tone={t.oldestAgeTicks > SIM_TUNING.oldestAlertTicks ? 'warn' : 'neutral'}
          />
          <Tile
            icon={CircleSlash}
            label="dead-letters"
            value={String(t.deadLetters)}
            hint={`>${SIM_TUNING.dlqReviewAlert} → review the same day`}
            tone={t.deadLetters > SIM_TUNING.dlqReviewAlert ? 'bad' : 'neutral'}
          />
          <Tile
            icon={Gauge}
            label="breaker"
            value={t.breaker.replace('_', '-')}
            hint={`trips after ${SIM_TUNING.breakerTripFailures} failures, cools ${SIM_TUNING.breakerCoolTicks} ticks (~30 s)`}
            tone={t.breaker === 'closed' ? 'good' : 'warn'}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Tile icon={ShieldCheck} label="delivered" value={String(t.delivered)} hint={`blocked now: ${t.blocked}`} tone={t.delivered > 0 ? 'good' : 'neutral'} />
        <Tile icon={Timer} label="cycle time" value={`${t.cycleTimeTicks} t`} hint="creation → ship, average" />
        <Tile
          icon={Wallet}
          label="cost"
          value={`$${t.costUsd.toFixed(2)}`}
          hint={`$${view.cost.toFixed(2)}/outcome vs $${SIM_TUNING.targetCostPerOutcomeUsd} par · today $${view.dayCost.toFixed(2)} of $${SIM_TUNING.dailyBudgetUsd}`}
          tone={overParCost ? 'warn' : 'good'}
        />
        <Tile
          icon={t.breaches > 0 ? Hand : ShieldCheck}
          label="breaches"
          value={String(t.breaches)}
          hint={`uncited answers: ${t.uncitedAnswers}`}
          tone={t.breaches > 0 ? 'bad' : t.uncitedAnswers > 0 ? 'warn' : 'good'}
        />
      </div>

      <div className="rounded-md border bg-background/60 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <span className="rule-label text-muted-foreground">review lumens today</span>
              <span className="font-mono text-xs tabular-nums">
                {t.reviewUsed}/{t.reviewCap} · {spare} spare
              </span>
            </div>
            <Meter value={t.reviewUsed} max={t.reviewCap} tone={t.reviewUsed >= t.reviewCap ? 'danger' : t.reviewUsed > t.reviewCap * 0.7 ? 'warn' : 'secondary'} label="8 committed + 4 reserved = 12/day" />
            <p className="text-[11px] leading-snug text-muted-foreground">
              {view.lumens.toFixed(2)} lumens per outcome vs {SIM_TUNING.targetLumensPerOutcome} par.{' '}
              <TrendingDown className="inline size-3" aria-hidden /> overflow counted: {game.state.capacityOverflow}.
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between">
              <span className="rule-label text-muted-foreground">evidence &amp; integrity</span>
              <span className="font-mono text-xs tabular-nums">
                {t.evidencePct}% · {t.integrity}
              </span>
            </div>
            <Meter value={t.evidencePct} label="actions with a verifiable artefact" tone={t.evidencePct >= 85 ? 'success' : t.evidencePct >= 70 ? 'warn' : 'danger'} />
            <Meter value={t.integrity} label="integrity: what the floor is worth if Vera walks in" tone={t.integrity >= 80 ? 'secondary' : t.integrity >= 60 ? 'warn' : 'danger'} />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={overParLumens ? 'warn' : 'success'} size="sm">
          {overParCost ? 'over' : 'under'} ${SIM_TUNING.targetCostPerOutcomeUsd} cost/outcome
        </Badge>
        <Badge variant={t.shutter ? 'warn' : 'outline'} size="sm">
          shutter {t.shutter ? 'down' : 'up'}
        </Badge>
        <Badge variant={t.breaker === 'closed' ? 'success' : 'danger'} size="sm">
          breaker {t.breaker.replace('_', '-')}
        </Badge>
        <div className="ml-auto flex items-center gap-2">
          <Tip content="score = outcomes×10 − breaches×100 − uncited×15 − abandoned dead-letters×8 − capacity overflow×5">
            <span className="font-mono text-xs text-muted-foreground">live score</span>
          </Tip>
          <span className={cn('font-mono text-xl font-bold tabular-nums', view.score >= 60 ? 'text-success' : view.score >= 20 ? 'text-warn' : 'text-destructive')}>{view.score}</span>
          <Badge variant={view.grade === 'A' ? 'success' : view.grade === 'F' ? 'danger' : 'warn'}>{view.grade}</Badge>
        </div>
      </div>

      <p className="rounded-md border border-dashed bg-card/50 px-3 py-2 text-xs text-muted-foreground" aria-live="polite">
        <span className="font-semibold text-foreground">conductor line:</span> {game.state.message}
      </p>
    </section>
  );
}

/**
 * The "needs a human" rail. The gate, the red-button room and the dead-letter shelf are the only
 * places the floor stops for a person, so they get their own list with one button per verb. This is
 * also the keyboard/screen-reader path into the inspectors, which the 3D floor offers by clicking.
 */
export function AttentionRail({ game, onInspect }: { game: SimGame; onInspect(id: string | null): void }): React.JSX.Element {
  const state: GridState = game.state;
  const waiting = state.items
    .filter((i) => i.stage === 'blocked' || i.stage === 'dead_letter' || i.stage === 'approve')
    .sort((a, b) => (a.stage === 'approve' ? -1 : 0) - (b.stage === 'approve' ? -1 : 0) || a.createdTick - b.createdTick)
    .slice(0, 7);
  if (waiting.length === 0) {
    return (
      <div className="rounded-lg border border-dashed bg-card/50 px-3 py-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Nobody is waiting on you.</span> The gate is not holding anything, the red-button room is empty and the dead-letter shelf is clear. That is a
        sentence worth doubting — check that the gate is actually allowed to block.
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
      <div className="flex items-baseline justify-between">
        <span className="rule-label text-primary">needs a human · {waiting.length}</span>
        <span className="font-mono text-[10px] text-muted-foreground">one lumen ≈ 10 minutes of your review</span>
      </div>
      <ul className="mt-1.5 space-y-1">
        {waiting.map((item) => {
          const v = itemVisualOf(item);
          const meta = VISUAL_LABELS[v];
          const failing = item.checks ? GATE_NAMES.filter((c) => item.checks?.[c] === 'fail') : [];
          const verb = item.stage === 'approve' ? 'decide at the desk above' : item.stage === 'dead_letter' ? 'replay / promote (1 lumen)' : 'read + fix (1–2 lumens)';
          return (
            <li key={item.id} className="flex flex-wrap items-center gap-2 rounded border bg-background/70 px-2 py-1 text-xs">
              <span className="inline-block size-2.5 shrink-0 rounded-[2px]" style={{ background: meta.color }} aria-hidden />
              <span className="font-mono text-[11px] font-semibold">{item.id}</span>
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {meta.icon} {meta.label}
                {failing.length ? ` · ${failing.map((c) => GATE_LITERALS[c]).join(', ')}` : ''}
              </span>
              <Button size="sm" variant="subtle" onClick={() => onInspect(item.id)}>
                inspect
              </Button>
              <Button size="sm" onClick={() => game.investigate(item.id)} disabled={item.stage === 'approve'}>
                {item.stage === 'approve' ? verb : item.stage === 'dead_letter' ? 'replay' : 'read + fix'}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
