import * as React from 'react';
import { BookOpen, ClipboardCopy, RotateCcw, ScrollText, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent } from '@/components/ui/dialog';
import { Meter } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { PRACTICE_BY_ID, SIX_PRACTICES } from '@/lib/ecosystem';
import { SIM_TUNING } from '@/lib/sim/contracts';
import { computeScore, costPerOutcome, evaluateObjectives, lumensPerOutcome, stageSummary } from '@/lib/sim/engine';
import { CHALLENGE_BY_ID, CHALLENGE_REFS, ITEM_VISUAL_META, ITEM_VISUAL_ORDER, type GridState, type ItemVisual } from '@/lib/sim/data';
import { ApprovalPrompt } from './ControlsPanel';
import type { SimGame } from './useSim';

/**
 * The debrief. A run teaches or it was a waste of a Tuesday: score breakdown, the practice that
 * failed and the evidence that says so, the two numbers you were supposed to be reading, the exact
 * tutorial part / book chapter / lab where the machinery is built for real, and the replay button
 * that runs the same seed again.
 */

interface Failure {
  practice: string;
  why: string;
}

function diagnose(s: GridState): Failure[] {
  const out: Failure[] = [];
  if (s.items.some((i) => i.sentenceId === '' && i.stage !== 'done') || s.flags['injection-seen'] === true) {
    out.push({ practice: 'P1', why: 'Work moved on sentences nobody owned, or instruction-shaped text got read as truth. Own the Sentence is the cheapest practice and the first one to collapse.' });
  }
  if (s.breaches > 0 || s.counters.unsafeReleases > 0) {
    out.push({ practice: 'P1', why: 'A red button moved without contract, owner and test result behind it. Least privilege means the default answer is no.' });
  }
  if (s.counters.gateBlockedTotal === 0 && s.counters.delivered > 3) {
    out.push({ practice: 'P2', why: `Nothing was blocked in ${s.counters.delivered} deliveries. A gate that has never stopped you is a turnstile with the arm taped up.` });
  }
  if (s.telemetry.deadLetters > SIM_TUNING.dlqReviewAlert || s.telemetry.queueDepth > SIM_TUNING.depthShedLimit || s.backlog > SIM_TUNING.depthShedLimit) {
    out.push({ practice: 'P3', why: 'The queue grew past the point where a promise can be kept, and shelved work stayed shelved. Remember the queue means reading the shelf.' });
  }
  if (s.uncitedAnswers > 0) {
    out.push({ practice: 'P4', why: `${s.uncitedAnswers} answers left the floor on a citation nobody could produce. A memory without provenance is a rumour with better spelling.` });
  }
  if (s.capacityOverflow > 1 || (s.counters.delivered > 0 && lumensPerOutcome(s) > SIM_TUNING.targetLumensPerOutcome)) {
    out.push({ practice: 'P5', why: `${s.capacityOverflow} rounds of review debt at ${lumensPerOutcome(s)} lumens per outcome against a par of ${SIM_TUNING.targetLumensPerOutcome}. Review capacity, not generation capacity, was the bottleneck.` });
  }
  if (!s.flags['handover-written']) {
    out.push({ practice: 'P6', why: 'None of it ended up written where a second human could run it. Bus factor of one is still one.' });
  }
  return out;
}

const STAGE_VISUAL: Record<string, ItemVisual> = {
  intake: 'queued',
  build: 'building',
  critique: 'reviewing',
  gate: 'gated',
  approve: 'approval',
  deliver: 'gated',
  blocked: 'blocked',
  dead_letter: 'dead_letter',
  done: 'delivered',
};

export function Debrief({ game, open, onClose }: { game: SimGame; open: boolean; onClose(): void }): React.JSX.Element {
  const state: GridState = game.state;
  const result = computeScore(state);
  const challengeId = state.activeChallengeId;
  const challenge = challengeId ? CHALLENGE_BY_ID[challengeId] : undefined;
  const objectives = evaluateObjectives(state, challengeId);
  const passed = objectives.length > 0 && objectives.every((o) => o.done);
  const ref = challengeId ? CHALLENGE_REFS[challengeId] : undefined;
  const failures = diagnose(state);
  const perStage = stageSummary(state.items);
  const [copied, setCopied] = React.useState(false);

  const traceJson = React.useMemo(() => {
    let s: GridState = state;
    void s;
    return JSON.stringify(
      {
        seed: state.seed,
        challenge: challengeId,
        ticks: state.tick,
        actions: game.trace.map((a) => a.type),
        telemetry: state.telemetry,
      },
      null,
      2,
    );
  }, [state, challengeId, game.trace]);

  const headline = state.message;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        title={challenge ? `Debrief — ${challenge.id}: ${challenge.title}` : 'Debrief — free play'}
        description={state.endReason ?? headline}
      >
        <DialogBody className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <div
              className={cn(
                'flex size-16 shrink-0 items-center justify-center rounded-lg border-2 font-display text-4xl font-bold',
                result.grade === 'A' ? 'border-success text-success' : result.grade === 'F' ? 'border-destructive text-destructive' : 'border-warn text-warn',
              )}
            >
              {result.grade}
            </div>
            <div>
              <div className="font-mono text-2xl font-bold tabular-nums">{result.score}</div>
              <div className="text-xs text-muted-foreground">
                score · {state.counters.delivered} outcomes · day {state.day} · seed {state.seed}
              </div>
            </div>
            <div className="ml-auto text-right text-xs">
              <div className="font-mono text-sm tabular-nums">{costPerOutcome(state)} USD / outcome</div>
              <div className="font-mono text-sm tabular-nums">{lumensPerOutcome(state)} lumens / outcome</div>
              <div className="text-muted-foreground">
                par ${SIM_TUNING.targetCostPerOutcomeUsd} · {SIM_TUNING.targetLumensPerOutcome}
              </div>
            </div>
          </div>

          {challenge ? (
            <p className={cn('rounded-md border px-3 py-2 text-sm', passed ? 'border-success/50 bg-success/10' : 'border-warn/50 bg-warn/10')}>
              <span className="font-semibold">{passed ? 'Challenge passed. ' : 'Challenge not passed. '}</span>
              {passed ? challenge.success : challenge.failure}
            </p>
          ) : null}

          <p className="text-sm italic text-muted-foreground">{result.diagnosis}</p>

          <section>
            <h3 className="display mb-1.5 text-base">Where the score went</h3>
            <ul className="space-y-1">
              {result.breakdown.map((row) => (
                <li key={row.label} className="flex items-start gap-3 rounded-md border bg-background/60 px-2.5 py-1.5">
                  <span className={cn('w-16 shrink-0 text-right font-mono text-sm font-bold tabular-nums', row.value > 0 ? 'text-success' : row.value < 0 ? 'text-destructive' : 'text-muted-foreground')}>
                    {row.value > 0 ? `+${row.value}` : row.value}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{row.label}</span>
                    <span className="block text-[11px] text-muted-foreground">{row.note}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          {objectives.length > 0 ? (
            <section>
              <h3 className="display mb-1.5 text-base">Objectives</h3>
              <ul className="space-y-1 text-sm">
                {objectives.map((o) => (
                  <li key={o.id} className={cn('flex items-start gap-2', o.done ? 'text-success' : 'text-muted-foreground')}>
                    <span aria-hidden>{o.done ? '✓' : '○'}</span>
                    <span>{o.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section>
            <h3 className="display mb-1.5 text-base">Which practice failed, and why</h3>
            {failures.length === 0 ? (
              <p className="text-sm text-success">No practice collapsed on the evidence in this run. Tighten a rope and raise the deck — the floor gets honest quickly.</p>
            ) : (
              <ul className="space-y-1.5">
                {failures.map((f) => {
                  const p = SIX_PRACTICES.find((x) => x.id === f.practice) ?? PRACTICE_BY_ID[f.practice];
                  return (
                    <li key={`${f.practice}-${f.why.slice(0, 12)}`} className="rounded-md border-l-4 border-terracotta bg-card/70 px-3 py-2">
                      <span className="text-sm font-semibold">
                        {p?.id} {p?.name}
                      </span>
                      <span className="block text-[13px] text-muted-foreground">{f.why}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-md border bg-background/60 p-3">
              <span className="rule-label text-muted-foreground">the rail, as it stood</span>
              <ul className="mt-1.5 space-y-1 text-xs">
                {perStage.length === 0 ? <li className="text-muted-foreground">Nothing left on the floor.</li> : null}
                {perStage.map((row) => {
                  const visual = STAGE_VISUAL[row.stage] ?? 'queued';
                  const meta = ITEM_VISUAL_META[visual];
                  return (
                    <li key={row.stage} className="flex items-center gap-2">
                      <span className="inline-block size-2.5 rounded-[2px]" style={{ background: meta.color }} aria-hidden />
                      <span className="font-mono">
                        {meta.icon} {meta.label}
                      </span>
                      <span className="ml-auto font-mono font-bold tabular-nums">{row.count}</span>
                    </li>
                  );
                })}
                <li className="flex items-center gap-2 border-t pt-1">
                  <span className="text-muted-foreground">queued behind the floor</span>
                  <span className="ml-auto font-mono font-bold tabular-nums">{state.backlog.toLocaleString('en-US')}</span>
                </li>
              </ul>
            </div>
            <div className="space-y-2 rounded-md border bg-background/60 p-3">
              <span className="rule-label text-muted-foreground">what to read next</span>
              {ref ? (
                <ul className="space-y-1 text-[13px]">
                  <li>
                    <BookOpen className="mr-1 inline size-3.5" aria-hidden />
                    <a className="font-semibold text-primary underline" href={`#/tutorials/${ref.part}`} onClick={onClose}>
                      Tutorial {ref.part.replace('part-', 'Part ')} — {ref.partTitle}
                    </a>
                  </li>
                  <li>
                    <ScrollText className="mr-1 inline size-3.5" aria-hidden />
                    <a className="font-semibold text-primary underline" href={`#/books/main/${BOOK_FILE(challengeId)}`} onClick={onClose}>
                      Book 1 ch. {ref.chapter} — {ref.chapterTitle}
                    </a>
                  </li>
                  <li>
                    <Wrench className="mr-1 inline size-3.5" aria-hidden />
                    <a className="font-semibold text-primary underline" href="#/workbook" onClick={onClose}>
                      Workbook {ref.lab}
                    </a>
                  </li>
                </ul>
              ) : (
                <p className="text-[13px] text-muted-foreground">Free play. When a tile surprises you, the tutorial series builds that machinery part by part.</p>
              )}
              <Meter value={state.telemetry.evidencePct} label="evidence in the bundle" tone={state.telemetry.evidencePct >= 85 ? 'success' : 'warn'} />
              <Meter value={state.integrity} label="integrity (what Vera sees first)" tone={state.integrity >= 80 ? 'secondary' : 'warn'} />
            </div>
          </section>

          {state.pendingApproval ? (
            <div className="rounded-md border border-dashed p-3">
              <span className="rule-label text-muted-foreground">still waiting on a human</span>
              <div className="mt-2">
                <ApprovalPrompt game={game} compact />
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button
              size="sm"
              onClick={() => {
                if (challengeId) game.startChallenge(challengeId);
                else game.reset();
                onClose();
              }}
            >
              <RotateCcw />
              Run again with seed {state.seed}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(traceJson).then(
                    () => setCopied(true),
                    () => setCopied(false),
                  );
                }
              }}
            >
              <ClipboardCopy />
              {copied ? 'Trace copied' : 'Copy run trace'}
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Back to the floor
            </Button>
            <Badge variant="outline" className="ml-auto self-center">
              {ITEM_VISUAL_ORDER.length} cube states · {state.log.length} log lines kept
            </Badge>
          </div>
          <p className="text-[11px] text-muted-foreground">
            The trace is the action list plus the final telemetry: paste it next to a fresh session, hit run again, and the same Tuesday happens again — until you change one decision.
          </p>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

const CH_FILE: Record<string, string> = {
  'ch-1': '02-the-lumen-unit-and-review-capacity.md',
  'ch-2': '05-own-the-sentence-owned-sentence-contracts.md',
  'ch-3': '06-conduct-the-vibe-deterministic-gates.md',
  'ch-4': '07-least-privilege-tool-registry-and-red-buttons.md',
  'ch-5': '08-remember-the-queue-idempotency-under-pressure.md',
  'ch-6': '09-cage-the-memory-hashes-citations-ledger.md',
  'ch-7': '10-evals-golden-questions-and-model-drift.md',
  'ch-8': '16-the-90-day-conductor-plan.md',
};

function BOOK_FILE(id: string | null): string {
  return CH_FILE[id ?? 'ch-1'] ?? CH_FILE['ch-1'];
}
