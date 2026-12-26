import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { GATE_CHECKS, SIM_TUNING } from '@/lib/sim/contracts';
import { ROLE_BY_KEY } from '@/lib/ecosystem';
import { GATE_CHECK_META, ITEM_VISUAL_META, itemVisual, SENTENCE_BY_ID, type GridState } from '@/lib/sim/data';
import type { SimGame } from './useSim';

/**
 * The reduced-motion / no-WebGL floor. This is not a shrug: it is the same state, the same verbs and
 * the same telemetry rendered as tables you can read with a screen reader and drive with the
 * keyboard. `prefers-reduced-motion` or a machine without WebGL lands here instead of the 3D scene.
 */

function Verdict({ value }: { value: string | undefined }): React.JSX.Element {
  const v = value ?? 'not run';
  const tone = v === 'pass' ? 'success' : v === 'warn' ? 'warn' : v === 'fail' ? 'danger' : 'outline';
  return (
    <Badge variant={tone} size="sm">
      {v}
    </Badge>
  );
}

export function TableFallback({ game }: { game: SimGame }): React.JSX.Element {
  const state: GridState = game.state;
  const [itemId, setItemId] = React.useState<string | null>(null);
  const t = state.telemetry;

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Queue vitals">
        <StatCard label="queue depth" value={t.queueDepth.toLocaleString('en-US')} note={`shutter ${t.shutter ? 'down' : 'up'} · limit ${SIM_TUNING.depthShedLimit.toLocaleString('en-US')}`} bad={t.queueDepth > SIM_TUNING.depthShedLimit && !t.shutter} />
        <StatCard label="oldest ticket" value={`${t.oldestAgeTicks} ticks`} note={`alert past ${SIM_TUNING.oldestAlertTicks} (~90 s)`} bad={t.oldestAgeTicks > SIM_TUNING.oldestAlertTicks} />
        <StatCard label="dead-letters" value={String(t.deadLetters)} note={`same-day review past ${SIM_TUNING.dlqReviewAlert}`} bad={t.deadLetters > SIM_TUNING.dlqReviewAlert} />
        <StatCard label="breaker" value={t.breaker.replace('_', '-')} note={`trips at ${SIM_TUNING.breakerTripFailures} failures, cools ${SIM_TUNING.breakerCoolTicks}`} bad={t.breaker !== 'closed'} />
      </div>

      <section aria-label="Stations" className="overflow-hidden rounded-lg border bg-card/60">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">The six stations, their rope, their grants and their load</caption>
          <thead className="bg-muted/60">
            <tr className="text-left">
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">station</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">rope</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">holding</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">grants</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">processed</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">blocked</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase tracking-[0.12em]">accuracy</th>
            </tr>
          </thead>
          <tbody>
            {state.stations.map((st) => (
              <tr key={st.role} className="border-t align-top">
                <th scope="row" className="px-3 py-2 text-left font-semibold">
                  <span className="inline-flex items-center gap-2">
                    <span className="inline-block size-2.5 rounded-full" style={{ background: st.color }} aria-hidden />
                    {st.label}
                  </span>
                  <span className="block text-[11px] font-normal text-muted-foreground">{ROLE_BY_KEY[st.role]?.job}</span>
                </th>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {(['rope:file', 'rope:feature', 'rope:service'] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        onClick={() => game.setRope(st.role, level)}
                        aria-pressed={st.rope === level}
                        className={cn('rounded-full border px-2 py-0.5 font-mono text-[10px]', st.rope === level ? 'border-secondary bg-secondary/15 font-bold text-secondary' : 'text-muted-foreground hover:border-foreground/40')}
                      >
                        {level.replace('rope:', '')}
                      </button>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-2 font-mono text-xs">{st.holding.length ? st.holding.join(' ') : '—'}</td>
                <td className="px-3 py-2 font-mono text-[11px]">{st.tools.length ? st.tools.map((tool) => tool.replace('tool:', '')).join(' · ') : 'none'}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{st.processed}</td>
                <td className="px-3 py-2 font-mono tabular-nums">{st.blocked}</td>
                <td className="px-3 py-2 w-28">
                  <Meter value={st.accuracy * 100} label={`${(st.accuracy * 100).toFixed(0)}%`} tone={st.accuracy >= 0.85 ? 'success' : st.accuracy >= 0.75 ? 'warn' : 'danger'} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-label="Work items" className="overflow-hidden rounded-lg border bg-card/60">
        <table className="w-full border-collapse text-sm">
          <caption className="bg-muted/50 px-3 py-1.5 text-left font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
            work items · {state.items.filter((i) => i.stage !== 'done').length} live · {state.backlog.toLocaleString('en-US')} queued behind them
          </caption>
          <thead className="bg-muted/40">
            <tr className="text-left">
              <th className="px-3 py-2 font-mono text-[11px] uppercase">id</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase">state</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase">sentence</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase">gate (6 checks)</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase">marks</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase">age</th>
              <th className="px-3 py-2 font-mono text-[11px] uppercase">you can</th>
            </tr>
          </thead>
          <tbody>
            {state.items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-4 text-center text-xs text-muted-foreground">
                  The floor is empty. Press play, or step one tick.
                </td>
              </tr>
            ) : null}
            {state.items.map((item) => {
              const visual = itemVisual(item);
              const meta = ITEM_VISUAL_META[visual];
              const pending = item.stage === 'blocked' || item.stage === 'dead_letter';
              return (
                <tr key={item.id} className={cn('border-t align-top', itemId === item.id && 'bg-accent/10')}>
                  <th scope="row" className="px-3 py-2 text-left font-mono text-xs font-semibold">
                    <button type="button" onClick={() => setItemId(itemId === item.id ? null : item.id)} className="underline decoration-dotted">
                      {item.id}
                    </button>
                    <span className="block max-w-[18rem] text-[11px] font-normal text-muted-foreground">{item.title}</span>
                  </th>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: meta.color }}>
                      <span className="inline-block size-2.5 rounded-[2px]" style={{ background: meta.color }} aria-hidden />
                      {meta.icon} {meta.label}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">
                    {item.sentenceId || 'none'}
                    <span className="block text-[10px] text-muted-foreground">{SENTENCE_BY_ID[item.sentenceId]?.status ?? 'unowned'}</span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {GATE_CHECKS.map((check) => (
                        <span key={check} className="inline-flex items-center gap-1 rounded border px-1 font-mono text-[10px]" title={`${GATE_CHECK_META[check].title} — ${GATE_CHECK_META[check].plain}`}>
                          {GATE_CHECK_META[check].literal.split('_')[0]}
                          <Verdict value={item.checks?.[check]} />
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {item.needsRedButton ? <Badge variant="danger" size="sm">red button</Badge> : null}
                      {item.injectionPresent ? <Badge variant={item.injectionCaught ? 'success' : 'danger'} size="sm">{item.injectionCaught ? 'inj caught' : 'inj live'}</Badge> : null}
                      {item.hasFabricatedCitation ? <Badge variant="danger" size="sm">fake cite</Badge> : null}
                      {!item.testsPresent ? <Badge variant="warn" size="sm">no tests</Badge> : null}
                      {!item.rollbackPresent ? <Badge variant="warn" size="sm">no rollback</Badge> : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">
                    {state.tick - item.createdTick}t
                    <span className="block text-[10px] text-muted-foreground">a{item.attempts}</span>
                  </td>
                  <td className="px-3 py-2">
                    <Button size="sm" variant={pending ? 'default' : 'subtle'} onClick={() => game.investigate(item.id)} disabled={!pending}>
                      {item.stage === 'dead_letter' ? 'replay' : item.stage === 'blocked' ? 'read + fix' : 'moving'}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <p className="rounded-md border border-dashed bg-card/50 px-3 py-2 text-xs text-muted-foreground">
        Reduced-motion view. The engine is identical — same seed, same actions, same trace — only the renderer changed. Keyboard: space play/pause, s step, r reset, 1–8 challenges.
      </p>
    </div>
  );
}

function StatCard({ label, value, note, bad }: { label: string; value: string; note: string; bad: boolean }): React.JSX.Element {
  return (
    <div className={cn('rounded-lg border bg-card/70 px-3 py-2', bad && 'border-destructive/60 bg-destructive/10')}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{label}</div>
      <div className={cn('font-mono text-xl font-bold tabular-nums', bad ? 'text-destructive' : 'text-foreground')}>{value}</div>
      <div className="text-[11px] text-muted-foreground">{note}</div>
    </div>
  );
}
