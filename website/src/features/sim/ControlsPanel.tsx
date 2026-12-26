import * as React from 'react';
import { ArrowUpRight, Hand, KeyRound, Lock, Radio, Zap } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { EVENT_LIBRARY, GRANTABLE_TOOLS, RED_BUTTON_TOOLS, ROPE_LABEL, SIM_TUNING , type SimEventKind } from '@/lib/sim/contracts';
import { TOOL_REGISTRY } from '@/lib/ecosystem';
import type { RoleKey, RopeLevel } from '@/types/contracts';
import { DAY_TICKS, GATE_CHECK_META, ROPE_EFFECTS, TOOL_LEASE_TICKS, type GridState } from '@/lib/sim/data';
import type { SimGame } from './useSim';

/**
 * Everything the conductor is allowed to touch: three ropes per role (well, one rope per role),
 * leased tool grants with their expiry, the hazard deck, and the red-button desk where a human
 * has to say so out loud.
 */

const ROPE_LEVELS: RopeLevel[] = ['rope:file', 'rope:feature', 'rope:service'];
const DECK: SimEventKind[] = ['prompt_injection', 'flash_sale_burst', 'model_drift', 'provider_outage', 'hallucinated_citation', 'undocumented_sentence', 'budget_spike', 'operator_fatigue', 'quiet_day'];

function displayOf(toolKey: string): string {
  return TOOL_REGISTRY.find((t) => t.key === toolKey)?.display ?? toolKey;
}

function noteOf(toolKey: string): string {
  return TOOL_REGISTRY.find((t) => t.key === toolKey)?.note ?? '';
}

function RopeRadio({ value, label, onChange }: { value: RopeLevel; label: string; onChange(next: RopeLevel): void }): React.JSX.Element {
  const index = ROPE_LEVELS.indexOf(value);
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="rule-label text-muted-foreground">{label}</span>
        <span className="font-mono text-[10px] text-muted-foreground">{index === 0 ? 'tight' : index === 1 ? 'normal' : 'long'}</span>
      </div>
      <div role="radiogroup" aria-label={`${label} autonomy`} className="flex overflow-hidden rounded-md border">
        {ROPE_LEVELS.map((level, i) => {
          const active = level === value;
          return (
            <button
              key={level}
              type="button"
              role="radio"
              aria-checked={active}
              title={ROPE_LABEL[level]}
              onClick={() => onChange(level)}
              className={cn(
                'flex-1 px-1.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] transition-colors',
                i > 0 && 'border-l',
                active ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-muted',
              )}
            >
              {level.replace('rope:', '')}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
        {ROPE_EFFECTS[value].reviewLumens} review lumen{ROPE_EFFECTS[value].reviewLumens === 1 ? '' : 's'} per reviewed outcome · {(ROPE_EFFECTS[value].skipRisk * 100).toFixed(0)}% ships unread ·{' '}
        {ROPE_EFFECTS[value].accuracyDelta >= 0 ? '+' : ''}
        {(ROPE_EFFECTS[value].accuracyDelta * 100).toFixed(0)}% accuracy
      </p>
    </div>
  );
}

function ExpiryReadout({ until, tick }: { until: number | undefined; tick: number }): React.JSX.Element {
  if (until === undefined) return <span className="font-mono text-[10px] text-muted-foreground">standing grant</span>;
  const left = Math.max(0, until - tick);
  const days = left / DAY_TICKS;
  return (
    <span className={cn('font-mono text-[10px]', left === 0 ? 'text-destructive' : days < 1 ? 'text-warn' : 'text-muted-foreground')}>
      {left === 0 ? 'expiring' : `lease: ${days >= 1 ? `${days.toFixed(1)} days` : `${left} ticks`} left`}
    </span>
  );
}

export function ApprovalPrompt({ game, compact = false }: { game: SimGame; compact?: boolean }): React.JSX.Element | null {
  const req = game.state.pendingApproval;
  const [armed, setArmed] = React.useState(false);
  const [ack, setAck] = React.useState(false);
  React.useEffect(() => {
    if (!req) {
      setArmed(false);
      setAck(false);
    }
  }, [req?.id ?? 'none']);
  if (!req) return null;
  const item = game.state.items.find((i) => i.id === req.itemId);
  const staleIn = Math.max(0, req.autoDenyTick - game.state.tick);
  return (
    <div className={cn('rounded-lg border-2 border-terracotta bg-destructive/10 p-3', compact ? 'space-y-2' : 'space-y-2.5')} role="alertdialog" aria-label="Red-button approval request">
      <div className="flex flex-wrap items-center gap-2">
        <Hand className="size-4 text-destructive" aria-hidden />
        <span className="rule-label text-destructive">red button · human decision required</span>
        <Badge variant="danger" size="sm">
          {req.key}
        </Badge>
        <Badge variant="outline" size="sm">
          auto-denies in {staleIn} ticks
        </Badge>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground">{req.id}</span>
      </div>
      <p className="text-sm leading-snug">
        <span className="font-semibold">{item?.title ?? req.itemId}</span> — {req.reason}
      </p>
      <p className="text-[11px] text-muted-foreground">
        The gate already blocked the agent: {GATE_CHECK_META.red_button.plain} Approving releases it with your name on the ledger entry.
      </p>
      {!armed ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => game.decide('reject')}>
            Refuse it
          </Button>
          <Button size="sm" onClick={() => setArmed(true)}>
            <Lock />
            Consider releasing
          </Button>
        </div>
      ) : (
        <div className="space-y-2 rounded-md border border-destructive/40 bg-background/70 p-2.5">
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 size-4 accent-[var(--terracotta)]" />
            <span>
              This is a human decision.
              <span className="block text-[11px] text-muted-foreground">send, delete and pay are human decisions, in every role, on every team, forever (sent-0007).</span>
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => game.decide('reject')}>
              Refuse and log the refusal
            </Button>
            <Button size="sm" variant="danger" disabled={!ack} onClick={() => game.decide('approve')}>
              <Zap />
              Release {req.key.replace('tool:', '')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setArmed(false)}>
              Back
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ControlsPanel({ game, onInspect }: { game: SimGame; onInspect(role: RoleKey): void }): React.JSX.Element {
  const state: GridState = game.state;
  const [role, setRole] = React.useState<RoleKey>('builder');
  const station = state.stations.find((s) => s.role === role);
  const deck = state.eventDeck;

  return (
    <section aria-label="Controls" className="space-y-3">
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Station">
        {state.stations.map((s) => (
          <button
            key={s.role}
            type="button"
            role="tab"
            aria-selected={s.role === role}
            onClick={() => setRole(s.role)}
            className={cn(
              'rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors',
              s.role === role ? 'border-transparent text-background' : 'border-border bg-card text-muted-foreground hover:text-foreground',
            )}
            style={s.role === role ? { background: s.color } : undefined}
          >
            {s.label}
          </button>
        ))}
      </div>

      {station ? (
        <div className="space-y-3 rounded-lg border bg-card/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="display text-base">{station.label}</span>
            <Button size="chip" variant="subtle" onClick={() => onInspect(station.role)}>
              <ArrowUpRight />
              open station sheet
            </Button>
            <Badge variant="ink" size="sm">
              {station.holding.length} holding
            </Badge>
            <Badge variant="outline" size="sm">
              {station.processed} processed
            </Badge>
            <Badge variant={station.blocked > 0 ? 'danger' : 'outline'} size="sm">
              {station.blocked} blocked
            </Badge>
            <Tip content="Accuracy is what the station's judgement is worth. Drift lowers it; a tight rope raises it a little.">
              <Badge variant={station.accuracy >= 0.85 ? 'success' : station.accuracy >= 0.75 ? 'warn' : 'danger'} size="sm">
                {(station.accuracy * 100).toFixed(0)}% accurate
              </Badge>
            </Tip>
            {station.upgraded + station.downgraded > 0 ? (
              <span className="font-mono text-[10px] text-muted-foreground">
                rope moves: +{station.upgraded}/−{station.downgraded}
              </span>
            ) : null}
          </div>
          <RopeRadio label={`${station.label} rope`} value={station.rope} onChange={(next) => game.setRope(station.role, next)} />
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
              <span className="rule-label text-muted-foreground">grants</span>
            </div>
            <ul className="space-y-1.5">
              {GRANTABLE_TOOLS.map((tool) => {
                const held = station.tools.includes(tool);
                return (
                  <li key={tool} className="flex items-start justify-between gap-2 rounded-md border border-transparent bg-background/50 px-2 py-1">
                    <Switch
                      checked={held}
                      onCheckedChange={(on) => game.setTool(station.role, tool, on)}
                      label={displayOf(tool)}
                      hint={noteOf(tool)}
                      className="flex-1"
                    />
                    <div className="flex shrink-0 flex-col items-end gap-0.5 pt-0.5">
                      {held ? <ExpiryReadout until={state.leases[`${station.role}|${tool}`]} tick={state.tick} /> : null}
                      {tool === 'tool:gate:block' && station.role === 'gatekeeper' ? (
                        <Badge variant={held ? 'success' : 'warn'} size="sm">
                          {held ? 'shutter armed' : 'no shutter'}
                        </Badge>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
              Every grant here is a lease of {TOOL_LEASE_TICKS / DAY_TICKS} days. Re-check it before the next morning readout.
            </p>
          </div>
          <div className="rounded-md border border-dashed bg-muted/40 p-2">
            <span className="rule-label text-muted-foreground">never grantable</span>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {RED_BUTTON_TOOLS.map((tool) => (
                <li key={tool}>
                  <Badge variant="danger" size="sm">
                    <Lock className="size-3" aria-hidden />
                    {tool.replace('tool:', '')}
                  </Badge>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[11px] text-muted-foreground">A tool with an expiry date is a lease. These three have no expiry because they have no grantee.</p>
          </div>
        </div>
      ) : null}

      <div className="rounded-lg border bg-card/60 p-3">
        <div className="mb-1.5 flex items-center gap-1.5">
          <Radio className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="rule-label text-muted-foreground">event deck</span>
          <span className="ml-auto font-mono text-[10px] text-muted-foreground">{deck.length}/{DECK.length} live</span>
        </div>
        <div className="grid gap-1">
          {DECK.map((kind) => (
            <Switch
              key={kind}
              checked={deck.includes(kind)}
              onCheckedChange={(on) => game.setDeck(on ? [...deck, kind] : deck.filter((k) => k !== kind))}
              label={EVENT_LIBRARY[kind].label}
              hint={EVENT_LIBRARY[kind].detail}
            />
          ))}
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Order matters: the deck rotates, so whatever is first is what lands next ({Math.max(0, state.nextEventTick - state.tick)} ticks). {SIM_TUNING.stepMs} ms per tick.
        </p>
      </div>
    </section>
  );
}
