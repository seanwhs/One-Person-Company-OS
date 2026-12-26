import * as React from 'react';
import { Ban, Check, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent } from '@/components/ui/dialog';
import { Meter } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { Separator } from '@/components/ui/input';
import { SIM_TUNING } from '@/lib/sim/contracts';
import { ROLE_BY_KEY, TOOL_REGISTRY } from '@/lib/ecosystem';
import { TUTORIAL_BY_ID } from '@/lib/tutorials';
import type { RoleKey } from '@/types/contracts';
import { DAY_TICKS, ITEM_VISUAL_META, ROPE_EFFECTS, type GridState } from '@/lib/sim/data';
import { stageSummary } from '@/lib/sim/engine';
import type { SimGame } from './useSim';

/**
 * The station inspector: the six roles as the book defines them, what the station is holding,
 * the rope it runs on, and a jump straight to the tutorial part that implements it.
 */
export function StationInspector({ game, role, onClose }: { game: SimGame; role: RoleKey | null; onClose(): void }): React.JSX.Element {
  const state: GridState = game.state;
  const station = role ? state.stations.find((s) => s.role === role) : undefined;
  const def = role ? ROLE_BY_KEY[role] : undefined;
  const partId = role === 'architect' || role === 'builder' ? 'part-05' : role === 'critic' ? 'part-08' : role === 'gatekeeper' ? 'part-04' : role === 'librarian' ? 'part-07' : 'part-07';
  const part = TUTORIAL_BY_ID[partId];
  const held = station ? state.items.filter((i) => i.heldBy === station.role && i.stage !== 'done') : [];
  const tally = station ? stageSummary(state.items.filter((i) => i.heldBy === station.role)) : [];
  return (
    <Dialog open={station !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        side="right"
        className="w-[min(34rem,94vw)]"
        title={station ? `${station.label} — ${station.role}` : 'Station'}
        description="What this bench may do, what it may never do, and what it is holding right now."
      >
        {station && def ? (
          <DialogBody className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={def.kind === 'human' ? 'default' : 'ink'}>{def.kind === 'human' ? 'this is a person' : 'agent'}</Badge>
              <Badge variant="outline">{station.rope}</Badge>
              <span className="font-mono text-[11px] text-muted-foreground">{def.id}</span>
            </div>
            <p className="text-sm">{def.job}</p>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-md border bg-background/60 p-2.5">
                <span className="rule-label text-success">
                  <Check className="mr-1 inline size-3" aria-hidden />
                  may
                </span>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {def.may.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-md border bg-destructive/10 p-2.5">
                <span className="rule-label text-destructive">
                  <Ban className="mr-1 inline size-3" aria-hidden />
                  may never
                </span>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {def.mayNever.map((m) => (
                    <li key={m} className="font-semibold">
                      {m}
                    </li>
                  ))}
                </ul>
                <p className="mt-1.5 text-[11px] text-muted-foreground">fired when: {def.firedWhen}</p>
              </div>
            </div>

            <Meter value={station.accuracy * 100} label="accuracy (drift lowers it, tight rope lifts it a little)" tone={station.accuracy >= 0.85 ? 'success' : station.accuracy >= 0.75 ? 'warn' : 'danger'} />
            <Meter value={station.loadRatio * 50} label={`load ${held.length} waiting · capacity ${station.capacity}`} tone={station.loadRatio > 1 ? 'danger' : 'secondary'} />

            <div>
              <span className="rule-label text-muted-foreground">rope in play</span>
              <p className="mt-1 text-xs text-muted-foreground">
                {ROPE_EFFECTS[station.rope].reviewLumens} review lumens per reviewed outcome · {(ROPE_EFFECTS[station.rope].skipRisk * 100).toFixed(0)}% ships unread ·{' '}
                {station.rope === 'rope:file' ? 'a gate failure here shortens the rope automatically' : 'auto-shortening is watching'}
              </p>
            </div>

            <div>
              <span className="rule-label text-muted-foreground">grants held</span>
              <ul className="mt-1 space-y-1">
                {station.tools.length === 0 ? <li className="text-xs text-muted-foreground">None. Least privilege starts at no.</li> : null}
                {station.tools.map((tool) => {
                  const until = state.leases[`${station.role}|${tool}`];
                  const rd = TOOL_REGISTRY.find((t) => t.key === tool);
                  return (
                    <li key={tool} className="flex items-center gap-2 text-xs">
                      <ShieldCheck className="size-3.5 text-success" aria-hidden />
                      <span className="font-mono">{tool}</span>
                      <span className="text-muted-foreground">{rd?.display}</span>
                      {until === undefined ? (
                        <Badge variant="outline" size="sm">
                          standing
                        </Badge>
                      ) : (
                        <Badge variant={until - state.tick < DAY_TICKS ? 'warn' : 'outline'} size="sm">
                          {Math.max(0, until - state.tick)} ticks left
                        </Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            <Separator label={`holding ${held.length}`} />
            <ul className="space-y-1">
              {tally.map((row) => (
                <li key={row.stage} className="flex items-center gap-2 text-xs">
                  <span className={cn('inline-block size-2.5 rounded-[2px]')} style={{ background: ITEM_VISUAL_META[row.stage === 'build' ? 'building' : row.stage === 'critique' ? 'reviewing' : row.stage === 'gate' ? 'gated' : 'queued'].color }} aria-hidden />
                  <span className="font-mono">{row.stage}</span>
                  <span className="text-muted-foreground">{row.count}</span>
                  <span className="truncate font-mono text-[10px] text-muted-foreground">{row.ids.slice(0, 4).join(' ')}</span>
                </li>
              ))}
              {held.length === 0 && tally.length === 0 ? <li className="text-xs text-muted-foreground">Nothing in this hand right now.</li> : null}
            </ul>

            {part ? (
              <div className="rounded-md border border-dashed bg-muted/40 p-2.5 text-xs">
                <span className="rule-label text-muted-foreground">where this is built for real</span>
                <p className="mt-1">
                  <a href={`#/tutorials/${part.id}`} onClick={onClose} className="font-semibold text-primary underline">
                    {part.title}
                  </a>{' '}
                  — {part.summary.slice(0, 120)}…
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Bench, grants and ropes: Part 05. Numbers quoted here: {SIM_TUNING.reviewCap} lumens/day, {SIM_TUNING.targetLumensPerOutcome} per outcome, {SIM_TUNING.dailyBudgetUsd} USD/day ceiling.
                </p>
              </div>
            ) : null}

            <div className="flex gap-2 border-t pt-3">
              <Button size="sm" variant="outline" onClick={onClose}>
                Close
              </Button>
            </div>
          </DialogBody>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
