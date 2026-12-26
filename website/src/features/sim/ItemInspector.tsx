import * as React from 'react';
import { Link2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/input';
import { GATE_CHECKS, SIM_TUNING } from '@/lib/sim/contracts';
import { ROLE_BY_KEY } from '@/lib/ecosystem';
import { GATE_CHECK_META, SENTENCE_BY_ID, type GridState } from '@/lib/sim/data';
import type { SimGame } from './useSim';

/**
 * The item inspector: one work item's whole story — the sentence it rides on, the six verdicts,
 * the flags that matter, and the two verbs a human has on it. A Dialog, not a modal chain: you can
 * only ever be looking at one cube.
 */

const TONE: Record<string, 'success' | 'warn' | 'danger'> = { pass: 'success', warn: 'warn', fail: 'danger' };

export function ItemInspector({ game, itemId, onClose }: { game: SimGame; itemId: string | null; onClose(): void }): React.JSX.Element {
  const state: GridState = game.state;
  const item = itemId ? state.items.find((i) => i.id === itemId) : undefined;
  const sentence = item ? SENTENCE_BY_ID[item.sentenceId] : undefined;
  const age = item ? state.tick - item.createdTick : 0;
  return (
    <Dialog open={item !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={item ? `${item.id} — ${item.title}` : 'Work item'}
        description={item ? `${item.sizeLumens} lumens · risk ${item.risk} · stage ${item.stage.replace('_', ' ')} · ${age} ticks old` : undefined}
      >
        {item ? (
          <DialogBody className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="ink">{item.stage.replace('_', ' ')}</Badge>
              {item.needsRedButton ? <Badge variant="danger">red button</Badge> : null}
              {item.injectionPresent ? <Badge variant={item.injectionCaught ? 'success' : 'danger'}>{item.injectionCaught ? 'injection caught' : 'injection live'}</Badge> : null}
              {item.hasFabricatedCitation ? <Badge variant="danger">citation unverified</Badge> : null}
              {!item.specPresent ? <Badge variant="warn">no contract row</Badge> : null}
              {item.heldBy ? <Badge variant="outline">{ROLE_BY_KEY[item.heldBy]?.name ?? item.heldBy} holding</Badge> : <Badge variant="outline">in transit</Badge>}
              <Badge variant={item.checks ? 'secondary' : 'outline'}>{item.checks ? 'gate has run' : 'gate pending'}</Badge>
            </div>

            <div className="rounded-md border bg-muted/40 p-2.5 text-xs">
              <div className="flex items-center gap-1.5">
                <Link2 className="size-3.5 text-muted-foreground" aria-hidden />
                <span className="rule-label text-muted-foreground">owned sentence</span>
              </div>
              {item.sentenceId === '' || !sentence ? (
                <p className="mt-1 text-muted-foreground">
                  No contract row. This is folklore behaving like policy: <span className="font-semibold text-foreground">SPEC_EXISTS</span> and{' '}
                  <span className="font-semibold text-foreground">OWNER_NAMED</span> will fail until a named human writes it.
                </p>
              ) : (
                <p className="mt-1">
                  <span className="font-mono font-semibold">{sentence.id}</span> · {sentence.slug} · owner <span className="font-semibold">{sentence.owner || 'nobody'}</span> ·{' '}
                  <Badge variant={sentence.status === 'approved' ? 'success' : 'warn'} size="sm">
                    {sentence.status}
                  </Badge>
                  <span className="block text-muted-foreground">{sentence.note}</span>
                </p>
              )}
            </div>

            <div>
              <div className="mb-1 flex items-baseline justify-between">
                <span className="rule-label text-muted-foreground">the gate — six checks, in order</span>
                <span className="font-mono text-[10px] text-muted-foreground">gates/ship.yaml</span>
              </div>
              <ul className="space-y-1">
                {GATE_CHECKS.map((check, i) => {
                  const verdict = item.checks?.[check];
                  const meta = GATE_CHECK_META[check];
                  const shown = verdict ?? 'pending';
                  return (
                    <li key={check} className="rounded-md border bg-background/60 px-2.5 py-1.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-muted-foreground">{i + 1}</span>
                        <span className="font-mono text-[11px] font-bold">{meta.literal}</span>
                        <Badge variant={shown === 'pending' ? 'outline' : TONE[shown] ?? 'outline'} size="sm">
                          {shown === 'pending' ? 'not run' : shown}
                        </Badge>
                        <span className="ml-auto text-[11px] text-muted-foreground">{meta.level}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        {meta.title} — reads {meta.reads}. {meta.plain}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>

            <Separator label="storyboard" />
            <ol className="space-y-1 font-mono text-[11px] leading-snug">
              {item.trace.map((line, i) => (
                <li key={`${line}-${i}`} className="flex gap-2">
                  <span className="text-muted-foreground">{String(i + 1).padStart(2, '0')}</span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>

            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <Stat label="lumens" value={String(item.sizeLumens)} />
              <Stat label="cost" value={`$${item.costUsd.toFixed(2)}`} />
              <Stat label="age" value={`${age} t`} />
              <Stat label="attempts" value={`${item.attempts}/${SIM_TUNING.maxAttempts}`} />
            </div>
            {item.ledgerNote ? <p className="rounded border border-dashed px-2 py-1 text-[11px] text-muted-foreground">ledger note: {item.ledgerNote}</p> : null}

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button size="sm" onClick={() => game.investigate(item.id)} disabled={stageNotActionable(item.stage)}>
                {item.stage === 'dead_letter' ? 'Replay or promote (1 lumen)' : 'Read it / fix the evidence'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => game.setPhase('play')}>
                Back to the floor
              </Button>
              <p className="text-[11px] text-muted-foreground">
                {item.stage === 'blocked'
                  ? 'Blocked means a blocking check failed. You may supply the evidence once, by hand, and it costs you an evidence point.'
                  : item.stage === 'dead_letter'
                    ? 'A dead-letter is a promise parked for a human. Replaying uses the same idempotency key: never cook the same order twice.'
                    : 'This item is moving on its own. Reading it is free; deciding it is not.'}
              </p>
            </div>
          </DialogBody>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function stageNotActionable(stage: string): boolean {
  return stage !== 'blocked' && stage !== 'dead_letter';
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="rounded-md border bg-background/60 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{label}</div>
      <div className="font-mono text-sm font-bold tabular-nums">{value}</div>
    </div>
  );
}
