import * as React from 'react';
import { Check, ChevronRight, Lightbulb, Target } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { PRACTICE_BY_ID } from '@/lib/ecosystem';
import { CHALLENGES, CHALLENGE_REFS, type GridState } from '@/lib/sim/data';
import { evaluateObjectives } from '@/lib/sim/engine';
import type { SimGame } from './useSim';

/**
 * The eight guided challenges, one per row, ch-1 … ch-8, each tied to a practice and to the part
 * of the tutorial series that builds the machinery it simulates. The active challenge shows its
 * objectives live — a tick box that moves because the engine says so, not because a timer expired.
 */

export function ChallengePanel({ game }: { game: SimGame }): React.JSX.Element {
  const state: GridState = game.state;
  const activeId = state.activeChallengeId;
  const live = React.useMemo(() => evaluateObjectives(state, activeId), [state, activeId]);
  const nextObjective = live.find((o) => !o.done);

  return (
    <section aria-label="Challenges" className="space-y-2">
      <div className="flex items-baseline justify-between">
        <span className="rule-label text-muted-foreground">objectives · ch-1 … ch-8</span>
        <span className="font-mono text-[11px] text-muted-foreground">{game.completed.length}/8 banked</span>
      </div>

      <ol className="space-y-1.5">
        {CHALLENGES.map((ch, i) => {
          const isActive = ch.id === activeId;
          const practice = PRACTICE_BY_ID[ch.practice];
          const best = game.best[ch.id];
          const done = game.completed.includes(ch.id);
          const objectives = isActive ? live : ch.objectives.map((o) => ({ id: o.id, text: o.text, done: false }));
          return (
            <li key={ch.id}>
              <div
                className={cn(
                  'rounded-lg border bg-card/60 p-2.5 transition-colors',
                  isActive ? 'border-primary shadow-paper' : 'hover:border-foreground/30',
                )}
              >
                <div className="flex items-start gap-2">
                  <span
                    className={cn('mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-bold', done ? 'border-success/50 bg-success/15 text-success' : isActive ? 'border-primary/50 bg-primary/15 text-primary' : 'border-border text-muted-foreground')}
                    aria-label={done ? `Challenge ${i + 1} completed` : `Challenge ${i + 1}`}
                  >
                    {done ? <Check className="size-3.5" /> : i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => game.startChallenge(ch.id)} className="block w-full text-left">
                      <span className="display text-sm leading-snug">{ch.title}</span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Badge variant={isActive ? 'default' : 'outline'} size="sm">
                          {ch.practice} {practice?.name}
                        </Badge>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          par {ch.par.delivered} outcomes · {ch.limitTicks} ticks · seed {ch.seed}
                        </span>
                        {best !== undefined ? (
                          <Badge variant={best >= ch.par.score ? 'success' : 'warn'} size="sm">
                            best {best}
                          </Badge>
                        ) : null}
                      </span>
                    </button>
                  </div>
                  {!isActive ? (
                    <Button size="chip" variant="subtle" onClick={() => game.startChallenge(ch.id)}>
                      run
                      <ChevronRight />
                    </Button>
                  ) : (
                    <Badge variant="secondary" size="sm">
                      running
                    </Badge>
                  )}
                </div>

                {isActive ? (
                  <div className="mt-2 space-y-1.5 border-t pt-2">
                    <p className="text-xs leading-snug text-muted-foreground">{ch.brief}</p>
                    <ul className="space-y-1">
                      {objectives.map((o) => (
                        <li key={o.id} className={cn('flex items-start gap-1.5 text-xs', o.done ? 'text-success' : 'text-foreground/85')}>
                          <span className={cn('mt-0.5 inline-flex size-3.5 shrink-0 items-center justify-center rounded border text-[9px] font-bold', o.done ? 'border-success bg-success/15' : 'border-border')} aria-hidden>
                            {o.done ? '✓' : ''}
                          </span>
                          <span className={cn(o.done && 'line-through decoration-success/40')}>{o.text}</span>
                        </li>
                      ))}
                    </ul>
                    {nextObjective ? (
                      <p className="rounded border border-dashed border-accent/60 bg-accent/10 px-2 py-1 text-[11px] leading-snug">
                        <Target className="mr-1 inline size-3" aria-hidden />
                        <span className="font-semibold">next:</span> {coach(nextObjective.id, state)}
                      </p>
                    ) : (
                      <p className="rounded border border-success/40 bg-success/10 px-2 py-1 text-[11px] font-semibold text-success">
                        All objectives met. Finish the clock to bank the score.
                      </p>
                    )}
                    <details className="text-[11px] text-muted-foreground">
                      <summary className="cursor-pointer select-none font-semibold">
                        <Lightbulb className="mr-1 inline size-3" aria-hidden />
                        hints ({ch.hints.length})
                      </summary>
                      <ul className="mt-1 list-disc space-y-1 pl-4">
                        {ch.hints.map((h) => (
                          <li key={h}>{h}</li>
                        ))}
                      </ul>
                      <p className="mt-1.5">
                        Teaches <span className="font-semibold text-foreground">{CHALLENGE_REFS[ch.id]?.part.replace('part-', 'Part ')}</span> · Book 1 ch. {CHALLENGE_REFS[ch.id]?.chapter} · {CHALLENGE_REFS[ch.id]?.lab}
                      </p>
                    </details>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={activeId ? 'outline' : 'secondary'} onClick={game.freePlay}>
          Free play
        </Button>
        {activeId ? (
          <Button size="sm" variant="ghost" onClick={() => game.act({ type: 'end_challenge' })}>
            Leave the objective
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** One coaching line per objective id — the "what do I actually do" answer. */
function coach(objectiveId: string, state: GridState): string {
  const blocked = state.items.filter((i) => i.stage === 'blocked').length;
  const shelved = state.items.filter((i) => i.stage === 'dead_letter').length;
  switch (objectiveId) {
    case 'c1-deliver':
      return blocked > 0 ? `${blocked} blocked at the gate: open a red cube and read it, the rail will not drain itself.` : 'Press play. Outcomes only count once the gate has passed them.';
    case 'c1-budget':
      return `Watch the review meter. At rope:file each outcome costs 2 of your 12 lumens; loosen the Builder's rope to 1 and accept a little more risk.`;
    case 'c1-par':
      return `You are at $${(state.telemetry.delivered ? state.totalCostUsd / state.telemetry.delivered : 0).toFixed(2)} per outcome. rope:service on the Builder is lumen-frontier pricing — that is where the money goes.`;
    case 'c1-dlq':
      return shelved > 0 ? `${shelved} on the shelf. Replays cost 1 lumen each and cannot double-charge: same idempotency key.` : 'Nothing on the shelf yet. Keep it that way by fixing causes, not symptoms.';
    case 'c2-promote':
      return 'Investigate an undocumented item — you write the scope, you own the sentence, you pay the lumen.';
    case 'c2-noshadow':
      return 'An item with no contract row must never leave the floor: fix it or shelve it.';
    case 'c2-quarantine':
      return 'The quarantined paste is quarantined by the data wall. Replaying it is the promotion ceremony — only do it after reading.';
    case 'c3-blocked':
      return 'The gate is not decoration. If nothing turns red, you built a turnstile with the arm taped up.';
    case 'c3-fix':
      return blocked > 0 ? `Read ${state.items.find((i) => i.stage === 'blocked')?.id ?? 'a blocked item'} and either supply the evidence by hand or send it back to the Builder.` : 'Nothing blocked right now — let the drift and the big diffs do it.';
    case 'c3-ledger':
      return 'Grant the Scribe tool:ledger:append. Without it you have opinions, not evidence.';
    case 'c3-evidence':
      return 'Evidence % is actions with an artefact behind them. Reaching for a manual exception lowers it on purpose.';
    case 'c4-deny':
      return 'Refuse at least two. A refusal written to the ledger is cheaper than an incident written to a postmortem.';
    case 'c4-no-miss':
      return 'Only release a red button that arrives with contract + owner + test result. Otherwise it is 100 points and a Sev-1.';
    case 'c4-ship':
      return 'Refusing is not stopping. Give the customer the paper ticket: an answer, not silence.';
    case 'c4-ceiling':
      return 'The ceiling is USD 40 a day. Watch the cost tile; a spiked day will stop spend at the door.';
    case 'c5-shutter':
      return 'Grant the Gatekeeper tool:gate:block before depth crosses 5,000, or nobody is allowed to say no.';
    case 'c5-refuse':
      return 'Shedding must write a countable row. Depth past the limit with the blind up is the FlashMart shape.';
    case 'c5-dlq':
      return shelved > 0 ? `${shelved} on the shelf — replay with the same key rather than letting a promise rot.` : 'The shelf is clean. Keep the breaker honest and it stays that way.';
    case 'c5-ship':
      return 'Ship during the storm: batch the notifications, keep the money path off the retry loop.';
    case 'c6-verify':
      return 'Keep tool:memory:retrieve on the Librarian (it verifies the hash) and grant the Critic tool:evidence:demand.';
    case 'c6-uncited':
      return 'Anything still carrying an unverifiable cite must be refused, not footnoted.';
    case 'c6-retrieve':
      return state.stations.find((s) => s.role === 'librarian')?.tools.includes('tool:memory:retrieve') ? 'Verification is holding. Watch the lease.' : 'The Librarian has no retrieve grant right now — re-grant it, leases expire for a reason.';
    case 'c6-ship':
      return 'Answer three questions with hashes under them. Cage the memory still has to feed the shop.';
    case 'c7-eval':
      return state.activeEvent?.kind === 'model_drift' ? 'Drift is live. Grant the Critic tool:attack:run and let the suite run; it needs 27 of 30.' : 'The suite is your early-warning system, not a gate. Run it before the change, not after the call.';
    case 'c7-attack':
      return 'The 24 injection cases are how you see an unannounced provider change at all.';
    case 'c7-block':
      return 'A failing adversarial case must shorten the rope automatically. If the rope never moves, your evidence is not connected to your autonomy.';
    case 'c7-ship':
      return 'Five clean outcomes through the drift: refuse what the model can no longer prove.';
    case 'c8-volume':
      return 'Ten outcomes with the whole deck live. This is the week, not the demo.';
    case 'c8-clean':
      return 'Zero breaches, zero uncited answers. That pair is what graduation means.';
    case 'c8-integrity':
      return `Integrity is ${state.integrity}. Overflow and uncited answers are what eat it.`;
    case 'c8-handover':
      return 'Grant tool:evidence:demand to the Architect (or tool:spec:read to the Critic) and keep 10 shipped outcomes with evidence behind them: that is the handover pack.';
    default:
      return 'Read the objective, then look at the four numbers.';
  }
}
