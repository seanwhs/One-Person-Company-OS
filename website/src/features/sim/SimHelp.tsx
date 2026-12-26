import * as React from 'react';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogBody, DialogContent } from '@/components/ui/dialog';
import { EVENT_LIBRARY, GATE_CHECKS, RED_BUTTON_TOOLS, SIM_TUNING } from '@/lib/sim/contracts';
import { ANCHORS, CANONICAL_SENTENCES, GROUND_RULES, SIX_ROLES } from '@/lib/ecosystem';
import { DAY_TICKS, EVENT_DURATION, GATE_CHECK_META, ITEM_VISUAL_META, ITEM_VISUAL_ORDER, ROPE_EFFECTS, TOOL_LEASE_TICKS } from '@/lib/sim/data';

/** The rules of the game, in the same words the book uses. Opened from the header, never as a chain. */
export function SimHelp({ open, onClose }: { open: boolean; onClose(): void }): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent side="right" className="w-[min(40rem,94vw)]" title="How the Lumen Grid works" description="Six stations, one human, twelve lumens a day, three buttons nobody may press.">
        <DialogBody className="space-y-5 text-sm leading-relaxed">
          <section>
            <h3 className="display mb-1 text-base">What you are doing</h3>
            <p>
              You are Kai Chen. Work arrives as glowing cubes at the intake chute. Six stations build it, argue about it, gate it, remember it and write it down. Only one of those stations is a
              person, and that person has {SIM_TUNING.reviewCap} lumens of review in a day <span className="font-mono text-xs">(1 day = {DAY_TICKS} ticks; 1 lumen ≈ 10 minutes of one human&rsquo;s review)</span>. Everything in this sim is arithmetic about
              that one sentence.
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px]">
              <li>A cube moves station → station on its own while the floor is running.</li>
              <li>You change the floor with three levers: the rope on each station, the tools you lease to it, and your own attention.</li>
              <li>When the gate blocks something, only you can move it: read it, supply the evidence by hand, or send it back.</li>
              <li>send, delete and pay never leave the human desk. No switch exists for them, on purpose.</li>
            </ul>
          </section>

          <section>
            <h3 className="display mb-1 text-base">The four numbers</h3>
            <p className="text-[13px] text-muted-foreground">Part 06: a one-person company has about four numbers&rsquo; worth of attention per day. These are the four.</p>
            <table className="mt-2 w-full border-collapse text-[13px]">
              <thead className="bg-muted/60">
                <tr>
                  <th className="border px-2 py-1.5 text-left">number</th>
                  <th className="border px-2 py-1.5 text-left">what it means here</th>
                  <th className="border px-2 py-1.5 text-left">trip point</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border px-2 py-1.5 font-mono">depth</td>
                  <td className="border px-2 py-1.5">promises made and not kept (queue items + admitted batches)</td>
                  <td className="border px-2 py-1.5">over {SIM_TUNING.depthShedLimit.toLocaleString('en-US')} → the shutter must engage</td>
                </tr>
                <tr>
                  <td className="border px-2 py-1.5 font-mono">oldest age</td>
                  <td className="border px-2 py-1.5">how long the oldest waiting ticket has been waiting</td>
                  <td className="border px-2 py-1.5">
                    over {SIM_TUNING.oldestAlertTicks} ticks ({(SIM_TUNING.oldestAlertTicks * SIM_TUNING.stepMs) / 1000}s) → console alert
                  </td>
                </tr>
                <tr>
                  <td className="border px-2 py-1.5 font-mono">dead-letters</td>
                  <td className="border px-2 py-1.5">work parked for a human, with a reason attached</td>
                  <td className="border px-2 py-1.5">over {SIM_TUNING.dlqReviewAlert} → review the same day</td>
                </tr>
                <tr>
                  <td className="border px-2 py-1.5 font-mono">breaker</td>
                  <td className="border px-2 py-1.5">what the workers currently believe about the provider</td>
                  <td className="border px-2 py-1.5">
                    trips after {SIM_TUNING.breakerTripFailures} failures, cools {SIM_TUNING.breakerCoolTicks} ticks ({(SIM_TUNING.breakerCoolTicks * SIM_TUNING.stepMs) / 1000}s), probes with 1 ticket
                  </td>
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-[13px]">
              A <span className="font-semibold">shed</span> is a refusal with a reason and a Retry-After, written as a countable row. A <span className="font-semibold">drop</span> is a lie that gets
              slower. The shutter only comes down if the Gatekeeper is allowed to block (<span className="font-mono text-xs">tool:gate:block</span>): depth past {SIM_TUNING.depthShedLimit.toLocaleString('en-US')} with no grant means nobody may say no.
            </p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">The gate — six checks, in this order</h3>
            <ol className="space-y-1.5 text-[13px]">
              {GATE_CHECKS.map((check, i) => {
                const meta = GATE_CHECK_META[check];
                return (
                  <li key={check} className="rounded-md border bg-card/60 px-2.5 py-1.5">
                    <span className="font-mono text-[11px] font-bold">
                      {i + 1}. {meta.literal}
                    </span>{' '}
                    <Badge variant="outline" size="sm">
                      {meta.level}
                    </Badge>
                    <p className="text-muted-foreground">
                      {meta.title}. Reads {meta.reads}. <span className="italic">{meta.plain}</span>
                    </p>
                  </li>
                );
              })}
            </ol>
            <p className="mt-2 text-[13px] text-muted-foreground">
              The gate reads evidence, never a claim about evidence. A blocking failure turns the cube red and parks it; you get it moving again by being the human, which costs lumens and, if you
              supply the artefact late, evidence points.
            </p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">The red button rule</h3>
            <p className="text-[13px]">
              {RED_BUTTON_TOOLS.map((k) => (
                <span key={k} className="mr-1 inline-block rounded border border-destructive/40 bg-destructive/10 px-1.5 py-0.5 font-mono text-[11px] text-destructive">
                  {k.replace('tool:', '')}
                </span>
              ))}
              are human decisions, in every role, on every team, forever. A red-button request that reaches your desk is answered twice: once to open it, once to say <span className="font-semibold">&ldquo;this is a
              human decision&rdquo;</span>. Releasing one on an item without contract + owner + test result is a Sev-1: 100 points and a line in the log that stays there.
            </p>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              {GROUND_RULES[1]?.body}
            </p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">Scoring</h3>
            <pre className="overflow-x-auto rounded-md border bg-[#101820] p-3 font-mono text-[12px] leading-relaxed text-white/90">{`score = outcomes_delivered*10
      − red_button_breaches*100
      − uncited_answers*15
      − dead_letters_abandoned*8
      − capacity_overflow*5

A ≥ 85   B ≥ 60   C ≥ 38   D ≥ 16   else F`}</pre>
            <p className="mt-2 text-[13px] text-muted-foreground">
              The weights are the argument: one breach outweighs ten outcomes. That is not a game balance decision, it is the ratio between a bad afternoon and a company that has to explain itself.
            </p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">The rope</h3>
            <table className="mt-1 w-full border-collapse text-[13px]">
              <thead className="bg-muted/60">
                <tr>
                  <th className="border px-2 py-1.5 text-left">level</th>
                  <th className="border px-2 py-1.5 text-left">review cost</th>
                  <th className="border px-2 py-1.5 text-left">accuracy</th>
                  <th className="border px-2 py-1.5 text-left">ships unread</th>
                </tr>
              </thead>
              <tbody>
                {(['rope:file', 'rope:feature', 'rope:service'] as const).map((level) => (
                  <tr key={level}>
                    <td className="border px-2 py-1.5 font-mono">{level}</td>
                    <td className="border px-2 py-1.5">{ROPE_EFFECTS[level].reviewLumens} lumens/outcome</td>
                    <td className="border px-2 py-1.5">{ROPE_EFFECTS[level].accuracyDelta >= 0 ? '+' : ''}{(ROPE_EFFECTS[level].accuracyDelta * 100).toFixed(0)}%</td>
                    <td className="border px-2 py-1.5">{(ROPE_EFFECTS[level].skipRisk * 100).toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {GROUND_RULES[2]?.body} A grant is a lease of {TOOL_LEASE_TICKS / DAY_TICKS} shophouse days ({TOOL_LEASE_TICKS} ticks); when it expires the station visibly loses the capability.
            </p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">Money</h3>
            <ul className="list-disc space-y-1 pl-5 text-[13px]">
              <li>
                Ceiling: <span className="font-semibold">${SIM_TUNING.dailyBudgetUsd} a day</span> (<span className="font-mono text-xs">LUMEN_MAX_SPEND_USD_PER_DAY=40</span>). Past it, new agent spend is
                refused at the door, not quietly dropped.
              </li>
              <li>
                Par: <span className="font-semibold">${SIM_TUNING.targetCostPerOutcomeUsd}</span> and ≤ 25 minutes of human time per shipped, gate-passed outcome — {SIM_TUNING.targetLumensPerOutcome} lumens at most.
              </li>
              <li>Sample prices per 1M tokens (illustrative, exactly as the books quote them): lumen-frontier in 2.50 / out 10.00 · lumen-fast in 0.30 / out 1.20 · lumen-local in 0.00 / out 0.00, about 0.02 electricity.</li>
            </ul>
          </section>

          <section>
            <h3 className="display mb-1 text-base">Hazards on the deck</h3>
            <ul className="space-y-1 text-[13px]">
              {(Object.keys(EVENT_DURATION) as (keyof typeof EVENT_DURATION)[]).map((kind) => (
                <li key={kind}>
                  <span className="font-semibold">{kind.replace(/_/g, ' ')}</span> · {EVENT_DURATION[kind]} ticks — <span className="text-muted-foreground">{EVENT_LIBRARY[kind].detail}</span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="display mb-1 text-base">Reading the floor</h3>
            <ul className="grid gap-1 text-[13px] sm:grid-cols-2">
              {ITEM_VISUAL_ORDER.map((key) => (
                <li key={key} className="flex items-center gap-2 rounded border bg-card/60 px-2 py-1">
                  <span className="inline-block size-3 rounded-[3px]" style={{ background: ITEM_VISUAL_META[key].color }} aria-hidden />
                  <span className="font-mono text-[11px]">{ITEM_VISUAL_META[key].icon}</span>
                  <span className="font-semibold">{ITEM_VISUAL_META[key].label}</span>
                  <span className="ml-auto text-[11px] text-muted-foreground">{ITEM_VISUAL_META[key].shape}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] text-muted-foreground">Colour never carries a state alone: each state has its own solid shape, an icon in the legend, and a word in every table.</p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">Determinism, and why it matters here</h3>
            <p className="text-[13px]">
              The engine is mulberry32 over a seed the panel prints, with one tick every {SIM_TUNING.stepMs} ms and no clock reads and no Math.random anywhere in it. Same seed plus same actions equals
              the same trace, which is the only reason a debrief is worth reading: you can rerun the Tuesday you lost, change one decision, and watch the difference.
            </p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">Keys</h3>
            <ul className="grid gap-1 font-mono text-[12px] sm:grid-cols-2">
              <li>space — play / pause</li>
              <li>s — one tick</li>
              <li>r — reset the run</li>
              <li>1 … 8 — start a challenge</li>
              <li>h — this sheet</li>
              <li>esc — close a sheet</li>
            </ul>
          </section>

          <section>
            <h3 className="display mb-1 text-base">The bench</h3>
            <ul className="space-y-1 text-[13px]">
              {SIX_ROLES.map((r) => (
                <li key={r.key} className="flex items-start gap-2">
                  <span className="mt-1 inline-block size-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
                  <span>
                    <span className="font-semibold">{r.name}</span> <span className="font-mono text-[11px] text-muted-foreground">{r.id} · {r.kind}</span>
                    <span className="block text-muted-foreground">{r.job} May never: {r.mayNever.join(', ')}.</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] italic text-muted-foreground">{ANCHORS[1]}</p>
          </section>

          <section>
            <h3 className="display mb-1 text-base">The seven sentences in play</h3>
            <ul className="space-y-1 font-mono text-[12px]">
              {CANONICAL_SENTENCES.map((s) => (
                <li key={s.id}>
                  {s.id} <span className="text-muted-foreground">{s.slug}</span> · {s.owner || 'no owner'} ·{' '}
                  <Badge variant={s.status === 'approved' ? 'success' : s.status === 'quarantined' ? 'danger' : 'warn'} size="sm">
                    {s.status}
                  </Badge>
                </li>
              ))}
            </ul>
          </section>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
