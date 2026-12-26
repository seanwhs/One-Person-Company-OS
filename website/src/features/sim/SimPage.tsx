import * as React from 'react';
import { Boxes, Eye, Keyboard, Layers, Play, RotateCcw, Table2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Separator } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { SIM_TUNING } from '@/lib/sim/contracts';
import { ANCHORS, CANONICAL_SENTENCES, ECOSYSTEM_STATS, GROUND_RULES, SIX_PRACTICES, SIX_ROLES } from '@/lib/ecosystem';
import { CHALLENGES, DAY_TICKS, type GridState } from '@/lib/sim/data';
import type { RoleKey } from '@/types/contracts';
import { ChallengePanel } from './ChallengePanel';
import { ControlsPanel, ApprovalPrompt } from './ControlsPanel';
import { Debrief } from './Debrief';
import { Grid } from './Grid';
import { AttentionRail, Hud, LogRail } from './Hud';
import { ItemInspector } from './ItemInspector';
import { StationInspector } from './StationInspector';
import { SimHelp } from './SimHelp';
import { TableFallback } from './TableFallback';
import { useSimGame, useSimShortcuts } from './useSim';

const DEFAULT_SEED = 4037;

/** WebGL is optional; the conductor is not. */
function useRenderMode(): { mode: 'grid' | 'table'; setMode: (next: 'grid' | 'table') => void; reason: string } {
  const support = React.useMemo(() => {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      return gl !== null;
    } catch {
      return false;
    }
  }, []);
  const reduced = React.useMemo(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );
  const fallback = !support || reduced;
  const [mode, setMode] = React.useState<'grid' | 'table'>(fallback ? 'table' : 'grid');
  const reason = !support ? 'No WebGL on this machine, so the floor renders as its own data table. Same engine, same verbs.' : reduced ? 'You asked for reduced motion, so the 3D floor is replaced by the table view. Same engine, same numbers.' : '3D floor available';
  return { mode, setMode, reason };
}

function Briefing({ onStart }: { onStart(): void }): React.JSX.Element {
  return (
    <div className="space-y-6 animate-fade-up">
      <section className="panel hairline-grid relative overflow-hidden p-6">
        <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <span className="eyebrow">Lumen Grid — the One-Person Company Simulator</span>
            <h2 className="display mt-1 text-3xl leading-tight sm:text-4xl">Twelve lumens a day. Three buttons you may never press.</h2>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
              This is the shophouse floor from Book 1, running as a game. Six agent stations, one human (you), work arriving as glowing cubes. Nothing here is a metaphor you have to interpret: the ropes,
              grants, gates, breakers, dead-letter shelf and review budget use the same numbers and the same names as the chapters and the reference implementation, and the whole thing is deterministic —
              the same seed plus the same decisions produces the same trace.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button size="lg" onClick={onStart}>
                <Play />
                Enter the floor
              </Button>
              <Button size="lg" variant="outline" asChild>
                <a href="#/tutorials/part-04">Read Part 04 first</a>
              </Button>
              <Tip content="Pick any challenge on the left when you get in; ch-1 is the one to start with.">
                <Badge variant="secondary">{ECOSYSTEM_STATS.challenges} guided challenges</Badge>
              </Tip>
            </div>
          </div>
          <ul className="grid grid-cols-2 gap-2 self-start">
            {[
              { k: 'review capacity', v: `${SIM_TUNING.reviewCap} lumens/day`, n: '8 committed, 4 reserved for incidents' },
              { k: 'shed the queue at', v: SIM_TUNING.depthShedLimit.toLocaleString('en-US'), n: 'depth past this → shutter' },
              { k: 'oldest ticket alert', v: `${SIM_TUNING.oldestAlertTicks} ticks`, n: '≈ 90 seconds of sim time' },
              { k: 'dead-letter review', v: `> ${SIM_TUNING.dlqReviewAlert}`, n: 'same day, by a human' },
              { k: 'breaker', v: `${SIM_TUNING.breakerTripFailures} fails / ${SIM_TUNING.breakerCoolTicks} ticks`, n: 'trips, cools ~30 s, probes once' },
              { k: 'cost ceiling', v: `$${SIM_TUNING.dailyBudgetUsd}/day`, n: `$${SIM_TUNING.targetCostPerOutcomeUsd} and ${SIM_TUNING.targetLumensPerOutcome} lumens per outcome` },
            ].map((s) => (
              <li key={s.k} className="rounded-lg border bg-background/70 px-3 py-2">
                <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{s.k}</span>
                <span className="block font-mono text-base font-bold tabular-nums">{s.v}</span>
                <span className="block text-[11px] leading-snug text-muted-foreground">{s.n}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <Separator label="why each challenge exists" />
        <ol className="mt-3 grid gap-2 md:grid-cols-2">
          {CHALLENGES.map((ch, i) => {
            const practice = SIX_PRACTICES.find((p) => p.id === ch.practice);
            const line = ANCHORS[i % ANCHORS.length];
            return (
              <li key={ch.id} className="rounded-lg border bg-card/60 p-3">
                <div className="flex items-baseline gap-2">
                  <span className="font-mono text-[11px] font-bold text-primary">{ch.id}</span>
                  <span className="display text-[15px]">{ch.title}</span>
                  <Badge variant="secondary" size="sm" className="ml-auto">
                    {practice?.name}
                  </Badge>
                </div>
                <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
                  <span className="font-semibold text-foreground">Because:</span> {ONE_LINES[ch.id]}
                </p>
                <p className="mt-1 font-display text-[12px] italic text-accent">&ldquo;{line}&rdquo;</p>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <div className="panel p-4">
          <span className="eyebrow">the bench you are running</span>
          <ul className="mt-2 space-y-1.5">
            {SIX_ROLES.map((r) => (
              <li key={r.key} className="flex items-start gap-2 text-[13px]">
                <span className="mt-1 inline-block size-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
                <span>
                  <span className="font-semibold">{r.name}</span>
                  <span className="ml-1 font-mono text-[10px] text-muted-foreground">{r.id} · {r.kind === 'human' ? 'a person' : 'agent'}</span>
                  <span className="block text-[11px] leading-snug text-muted-foreground">{r.job}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="panel p-4">
          <span className="eyebrow">the two rules nothing overrides</span>
          <div className="mt-2 space-y-2 text-[13px]">
            {GROUND_RULES.slice(0, 2).map((g) => (
              <p key={g.label}>
                <span className="font-semibold">{g.label}.</span> <span className="text-muted-foreground">{g.body}</span>
              </p>
            ))}
            <p className="text-muted-foreground">
              One tick is {SIM_TUNING.stepMs} ms of simulated floor time and a shophouse day is {DAY_TICKS} ticks. Speed 1×/2×/4× changes only how fast you watch it.
            </p>
          </div>
        </div>
        <div className="panel p-4">
          <span className="eyebrow">the seven sentences in play</span>
          <ul className="mt-2 space-y-1 font-mono text-[11px]">
            {CANONICAL_SENTENCES.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-1">
                <span className="font-semibold">{s.id}</span>
                <span className="text-muted-foreground">{s.slug}</span>
                <Badge variant={s.status === 'approved' ? 'success' : s.status === 'quarantined' ? 'danger' : 'warn'} size="sm">
                  {s.status}
                </Badge>
                <span className="w-full text-[10px] text-muted-foreground">{s.owner || 'no owner'} · {s.note}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

const ONE_LINES: Record<string, string> = {
  'ch-1': 'Review capacity, not generation capacity, is the bottleneck — and this chapter is where Kai learns he is the constraint.',
  'ch-2': 'Pasted text is data until a named human promotes it; the discount nobody could prove cost Auntie Lim a month of Saturdays.',
  'ch-3': "A gate is only real if it has blocked you, and Mei's six checks are the difference between speed and velocity.",
  'ch-4': 'send, delete and pay stay human in every role forever, which is the sentence that stops the FlashMart refund twice-charged.',
  'ch-5': 'Never cook the same order twice: depth, oldest age, dead-letters and breaker state are the only four numbers a queue needs.',
  'ch-6': 'A memory without provenance is a rumour with better spelling, and an invented citation is the rumour with a footnote.',
  'ch-7': 'Cost is an easy problem; the silent one is confident wrong work produced at speed after a provider changed without a story.',
  'ch-8': 'The practice travels, and only the practice travels — which is what a named second reviewer and a runbook are for.',
};

export default function SimPage(): React.JSX.Element {
  const game = useSimGame(DEFAULT_SEED);
  const { mode, setMode, reason } = useRenderMode();
  const [help, setHelp] = React.useState(false);
  const [debriefOpen, setDebriefOpen] = React.useState(false);
  const [selectedItem, setSelectedItem] = React.useState<string | null>(null);
  const [selectedStation, setSelectedStation] = React.useState<RoleKey | null>(null);
  const [seedText, setSeedText] = React.useState(String(DEFAULT_SEED));
  const state: GridState = game.state;

  React.useEffect(() => {
    if (state.endedTick !== null) setDebriefOpen(true);
  }, [state.endedTick]);

  const shortcuts = React.useMemo(
    () => ({
      ' ': game.toggleRun,
      s: game.step,
      r: () => {
        game.reset();
        setDebriefOpen(false);
      },
      h: () => setHelp(true),
      ...Object.fromEntries(CHALLENGES.map((ch, i) => [String(i + 1), () => game.startChallenge(ch.id)])),
    }),
    [game],
  );
  useSimShortcuts(shortcuts);

  if (game.phase === 'brief') {
    return (
      <div className="space-y-6 pb-10">
        <PageHeader mode={mode} setMode={setMode} reason={reason} onHelp={() => setHelp(true)} game={game} seedText={seedText} setSeedText={setSeedText} />
        <Briefing onStart={() => { game.play(); }} />
        <SimHelp open={help} onClose={() => setHelp(false)} />
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-10">
      <PageHeader mode={mode} setMode={setMode} reason={reason} onHelp={() => setHelp(true)} game={game} seedText={seedText} setSeedText={setSeedText} />

      {state.pendingApproval || state.activeChallengeId ? <ApprovalPrompt game={game} /> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(14rem,18rem)_minmax(0,1.9fr)_minmax(19rem,23rem)]">
        <div className="order-3 xl:order-1">
          <ChallengePanel game={game} />
        </div>

        <div className="order-1 space-y-3 xl:order-2">
          <div className="h-[clamp(22rem,50vh,36rem)]">
            {mode === 'grid' ? (
              <Grid
                store={game.store}
                running={state.running}
                selectedItemId={selectedItem}
                selectedStation={selectedStation}
                onSelectItem={setSelectedItem}
                onSelectStation={setSelectedStation}
              />
            ) : (
              <div className="h-full overflow-auto rounded-lg border bg-card/40 p-3">
                <TableFallback game={game} />
              </div>
            )}
          </div>
          <AttentionRail game={game} onInspect={(id) => setSelectedItem(id)} />
          <div className="h-52">
            <LogRail game={game} />
          </div>
        </div>

        <div className="order-2 space-y-4 xl:order-3">
          <Hud game={game} />
          <Separator label="the conductor's panel" />
          <ControlsPanel game={game} onInspect={(role) => setSelectedStation(role)} />
        </div>
      </div>

      <ItemInspector game={game} itemId={selectedItem} onClose={() => setSelectedItem(null)} />
      <StationInspector game={game} role={selectedStation} onClose={() => setSelectedStation(null)} />
      <SimHelp open={help} onClose={() => setHelp(false)} />
      <Debrief game={game} open={debriefOpen && state.endedTick !== null} onClose={() => setDebriefOpen(false)} />
    </div>
  );
}

function PageHeader({
  mode,
  setMode,
  reason,
  onHelp,
  game,
  seedText,
  setSeedText,
}: {
  mode: 'grid' | 'table';
  setMode(next: 'grid' | 'table'): void;
  reason: string;
  onHelp(): void;
  game: ReturnType<typeof useSimGame>;
  seedText: string;
  setSeedText(next: string): void;
}): React.JSX.Element {
  const state = game.state;
  return (
    <header className="sticky top-0 z-20 -mx-4 mb-1 border-b bg-background/90 px-4 py-3 backdrop-blur md:mx-0 md:rounded-lg md:border md:px-4 md:shadow-paper">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0">
          <span className="eyebrow">the lumen grid</span>
          <h1 className="display flex items-center gap-2 text-xl leading-tight">
            <Boxes className="size-5 text-primary" aria-hidden />
            3D one-person-company simulator
          </h1>
        </div>
        <div className="ml-auto flex flex-wrap items-end gap-2">
          <Field label="seed" htmlFor="sim-seed" className="w-32" hint="same seed = same trace">
            <Input
              id="sim-seed"
              inputMode="numeric"
              value={seedText}
              onChange={(e) => setSeedText(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
              onBlur={() => {
                const n = Number(seedText);
                if (Number.isFinite(n)) game.setSeed(n);
              }}
              className="font-mono text-xs"
            />
          </Field>
          <div className="flex gap-1">
            <Button size="sm" variant="subtle" onClick={() => game.reset()} title="Reset (r)">
              <RotateCcw />
              Reset
            </Button>
            <Button size="sm" variant="subtle" onClick={onHelp} title="Rules (h)">
              <Keyboard />
              Rules
            </Button>
            {state.endedTick !== null ? (
              <Button size="sm" variant="outline" onClick={() => game.act({ type: 'reset', seed: state.seed })}>
                <Layers />
                New run
              </Button>
            ) : null}
          </div>
          <div className="inline-flex overflow-hidden rounded-md border" role="group" aria-label="Renderer">
            <button
              type="button"
              onClick={() => setMode('grid')}
              disabled={reason !== '3D floor available'}
              aria-pressed={mode === 'grid'}
              className={cn('inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold transition-colors', mode === 'grid' ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-muted')}
            >
              <Eye />
              3D floor
            </button>
            <button
              type="button"
              onClick={() => setMode('table')}
              aria-pressed={mode === 'table'}
              className={cn('inline-flex items-center gap-1 border-l px-2.5 py-1.5 text-xs font-semibold transition-colors', mode === 'table' ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-muted')}
            >
              <Table2 />
              Table
            </button>
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <Badge variant="outline" size="sm">
          {state.activeChallengeId ?? 'free play'}
        </Badge>
        <Badge variant="outline" size="sm">
          seed {state.seed}
        </Badge>
        <span>{reason}.</span>
        <span className="font-mono">
          tick {state.tick} · day {state.day} · {state.running ? 'running' : 'paused'}
        </span>
      </div>
    </header>
  );
}
