# Chapter 14 — The Micro-Team: When to Hire, and When Not To

The backlog had a shape Kai Chen recognised: forty-two items, three clients, one reviewer. His instinct said *hire a builder*, and the pitch was respectable — a second pair of hands, diffs doubled. Mei Tan read it and asked one question — *how many lumens can she review per day?* — and the honest answer was that hands double *candidates*, and candidates were not the shortage; **certified** work was. What changed Meridian's week was not a builder but half a person: Priya Ong, back from the Lantern Trails contract, three hours a Thursday with a checklist and a veto, reviewing diffs she had no power to write. The queue still filled. The shelf of things Kai had *only recognised* stopped growing, because now the shelf had a witness — and Farah says a witness and a receipt are one object from two sides.

> **Half a person with a written scope beats three people with a shared inbox.**

Figure 14-1 shows where this chapter puts its seams: the gates, sitting between the seats instead of in meetings, each with a price ceiling.

![Where the gates sit between seats, and what each boundary is allowed to cost.](../assets/figures/fig-14-gate-boundaries.png)

## The Four Questions

### What it is

A **micro-team** is the configuration this book optimises: one accountable human architect, a fraction of a second human paid to *review*, and six digital seats whose boundaries are written rather than argued. The **2.5-person shape** is the arithmetic: you are 1.0, every certified lumen a loan of judgement; the second human is deliberately **0.5**, a scheduled reviewer with a written scope; the bench is five bodies with *zero* review capacity, because a robot cannot certify its own robot. The chapter's other objects: **hire-order**, the **handover artefact**, and **rope for humans** — the graded leash designed for agents, reused for newcomers, because the failure shapes are identical.

### Why it matters

The standard growth story inverts under cheap generation. A second *builder* doubles candidates into the same one pair of eyes — chapter 1's bottleneck — and adds meetings where it adds nothing. A second *reviewer* with written boundaries raises the number the business actually sells: **certified throughput**. Two humans with a §3 budget review roughly **20 lumens a day** (twelve plus a disciplined part-day) against twelve solo — but only if the boundaries are written; otherwise you doubled opinions, not certification. And *not* hiring stays a real option: for most of this plan's first year, the right move is the empty chair.

### When to use it — and when not to

Act at the pressure points the 30/60/90 plan surfaces: Day 90's named second reviewer, a rope change you cannot personally sample, a client too important to lose to your inbox. Do not act on volume alone — verify the backlog is a *review* backlog, and try the empty chair one more quarter. Do not hire a specialist for a system you cannot describe; that is buying folklore with a salary. And never run this chapter against unwritten contracts: a newcomer inherits folklore faster than you did, with no memory of which rules were lies.

### How it works in practice

In sequence: measure certified lumens for two weeks (chapter 1's audit); hire the **review pair**, scoped in writing before the first hour; convert meetings into gates, so the seam between the humans is the same substance as the seam around each seat; package the system as a handover artefact — runbook, evidence, rehearsal; then run the newcomer's rope on evidence, with the same shortenings. Six sections below in exactly that order.

## What to hire first: eyes, not hands

Table 14-1 runs the two candidate hires against the numbers this book keeps. It is deliberately unfair to the builder, because the builder's cause is the one people actually plead.

Table 14-1. Hire first: the reviewer against the second builder, one ordinary week.

| Dimension | Second **builder** | Second **reviewer** (0.5 person) |
|---|---|---|
| What it multiplies | Candidates per day | Certified lumens per day (12 → ~20, if scoped) |
| What it leaves untouched | You, the only reader | Nothing — exactly what is scarce |
| Cost of a bad week | A bigger pile of unread diffs | A short queue of sampled diffs |
| Gate interaction | More merges need your key | The key gets a second owner |
| Fails as | A pricier bottleneck | A rubber stamp, if scope is unwritten |

The reviewer is also the only hire that composes with chapter 13: during an open incident *you* are unavailable by design, and a second pair of eyes keeps the reserve's pulse. The sim's *Scale to two* challenge makes you spend this choice: hand a second station the rope and watch whether evidence — not enthusiasm — lengthens it.

## The 2.5-person shape

![Two humans and a long table of patient robots: the shape that survives without becoming a firm.](../assets/cartoons/micro-team.png)

Figure 14-2 is the shape itself: one architect, half a reviewer, a long table of seats that produce but never certify. Your half-person is not "part-time because cheap". It is **a full attention held deliberately open, on a schedule, with one job**: read the diffs and the verdicts, and say no in writing. The written scope of Meridian's half-person, in Priya's case, was three lines; it fit on the contract because it said exactly one thing per line.

![The capacity band of two and a half humans, with demand pushing at the edges.](../assets/figures/fig-15-micro-team.png)

Figure 14-3 sets that shape against demand: a capacity band of about two and a half humans with the bench's apparent five bodies sitting *below* the band — production without certification — while customer demand pushes at both edges of every week.

The discipline lives in the decimal point. A 1.0 second reviewer, all-in, hired the way scale pitches it, is at peak risk of becoming a **copy of you**: same shortcuts, same title-only merges, twice the confidence, exactly the same unreviewed shelf. A 0.5 reviewer with a written veto keeps the disagreement that chapter 3 built the Builder-and-Critic pair for — the bench needs dissent, and so does the org chart above it. This is also the honest reason the ratio stays fractional long: the practice of this book measures a human by what they refuse, and refusals need slack.

::: callout title="Do not hire for the pitch" type="danger"
"Zero humans in the loop, infinite velocity" is a product, not a plan. When someone sells you velocity measured in *merged commits* — every Damian Koh-shaped conversation in this book — they are selling your review bottleneck for parts. Ask which numbers move: certified-per-week, incident count, audit coverage. If no one will say, your candidate is a bottleneck wearing a suit.
:::

## Gates as boundaries instead of meetings

A regular sync, viewed honestly, is a *distributed gate*: many humans, at one calendar slot, verbally asserting evidence that already exists in rows. The move for a growing company is to invert it — keep the rows, drop the assertions. Listing 14-1 is the shape a row keeps: the durable `GateRun`, its verdict algebra in typed fields. A newcomer reads one, learns the company's whole argument, and does not need to attend Tuesday to object to anything.

::: listing file="app/src/gate/engine.ts" lang="ts" caption="Listing 14-1. The GateRun object: a decision record complete enough to replace a meeting, down to a per-check tally and pointers to the evidence it read."
/** The durable record of one gate execution (maps onto spec §5 `gate_run`, see `gateRunRows`). */
export interface GateRun {
  /** `gtr-` + 8 hex of the run fingerprint: same inputs, same id. */
  id: string;
  gate_key: string;
  work_item_id: string;
  verdict: GateVerdict;
  /** True means this run may stop a merge. It is derived, never asserted by the caller. */
  blocking: boolean;
  on_fail: "block" | "warn-only" | "block-and-page";
  checks: GateCheckResult[];
  /** Flattened, in check order: what a human reads first. */
  reasons: string[];
  /** Flattened, de-duplicated, in check order: the pointers behind those reasons. */
  evidence: string[];
  /** sha256 of the spec bytes — which gate version decided this. */
  spec_hash: string;
  ran_at: string;
  /** Counts, so a dashboard never has to re-derive them from prose. */
  tally: { pass: number; fail: number; warn: number };
}
:::

The bench's boundaries run the same way, and the pattern is data you can hand to anyone. Listing 14-2, `seedGrants` in `app/src/agents/bench.ts`, gives every agent seat a named granter, reasons in words, and expiry dates — ninety days for a read-and-verify tool — while *explicitly* leaving write, merge and deploy off the table, "a decision, not an omission". A human newcomer inherits the same registry; meetings inherit nothing durable, which is why onboarding a third human feels like re-litigating the second one's scope.

::: listing file="app/src/agents/bench.ts" lang="ts" caption="Listing 14-2. The bench's default grants as one method: granter, reason, and 90-day expiry on every tool an agent gets, and the written choice to grant nothing more."
  /**
   * Least-privilege defaults for the bench: read-only and test-running tools for every agent seat,
   * and nothing else. Explicitly *not* granting write/merge/deploy is a decision, not an omission.
   */
  private seedGrants(): void {
    const now = new Date("2026-01-05T00:00:00.000Z");
    const rows = this.env.store.snapshot();
    let seq = 100;
    for (const role of this.roles) {
      if (role.kind !== "agent") continue;
      for (const key of BENCH_SAFE_TOOLS.filter((k) => listTools().some((t) => t.key === k))) {
        if (rows.some((g) => g.roleId === role.id && g.toolKey === key)) continue;
        seq += 1;
        void this.env.store.add({
          id: `grt-${String(seq).padStart(4, "0")}`,
          roleId: role.id,
          toolKey: key,
          grantedBy: "Kai Chen",
          grantedAt: now.toISOString(),
          // 90 days: these three are read-and-verify tools, the same rhythm as the 90-day plan.
          expiresAt: new Date(now.getTime() + 90 * 86_400_000).toISOString(),
          reason: "bench default: read code, run tests, produce a diff (Part 05 least-privilege set)",
        });
      }
      // The Architect is a human seat: it holds no grants at all, because it presses buttons.
      // RED_BUTTON_KEYS are never in this list, and grantTool() would refuse them anyway.
    }
  }
:::

::: callout title="Write the reviewer's three lines before the job ad" type="tip"
A scope that fits on a contract: *reads diffs in the named rail; may block any merge whose evidence it cannot follow; refuses on these three named conditions.* If you cannot write your candidate's veto in three sentences on paper, you are hiring a mood, not a boundary.
:::

![The critic, illustrated: two opinions in one long room, and the value is the disagreement.](../assets/cartoons/review-overload.png)

Figure 14-4 is the warning: a second reviewer with no boundaries does not relieve the cat under the plates — it hands it more. Reviews multiply, agreements get cheaper, and the *certified* number stays exactly where it was.

## When NOT to hire

The empty chair is a real configuration. You need a reviewer when **sampled-review evidence has gone stale** — no signature you stand behind this week — not when output is high. You need hands when the **gate blocks a class you can foresee** — a whole second domain's diff scope — not merely when the queue is long. Chapter 16 graduates the rest-and-redundancy problem instead of hiring for it. And at any size you never need: someone to approve output the agent already greenlit (the Critic's *three agreements* fired condition applies to meat too), a coordinator for seats that talk in ids, or a reviewer of sentiment. The one test: **can you write the scope of their no?** If not, the hire is noise with a payroll line.

## Handover as a designed artefact

Handover is not a document written at the end; it is packaging built *from the first commit*. The package has three parts because the three fail independently.

**The runbook** — the ordered commands that reproduce reality, from `npx tsx src/cli.ts db migrate` to `lumen ledger export`, each with its output's *shape*. It lives where execution can be checked, not in a slide.

**The evidence** — the artefacts that keep its claims honest: gate runs, the `gq-2026-01` suite (thirty cases, bar **27/30**), the audit bundle. Whoever inherits the system inherits its receipts; a system that cannot be checked in a room without you *is* you, on loan, and the loan terms are called outages.

**The rehearsal** — proof the first two were enough: the newcomer drives the system end to end, alone, while you watch. It is Table 13-2's drill 6 with a person instead of a queue. A handover without rehearsal is *paper*; a rehearsal without written scope is *theatre*; only the trio counts, and its output is one ledger line naming the person, the system, and the date it worked.

![A verdict-shaped leash: the human version of the rope, loosened by evidence and tightened by failure.](../assets/cartoons/gate-checkpoint.png)

This is why the rope transfers to humans cleanly, and Listing 14-3 is where — `decideRopeChange`, which no seat escapes regardless of substrate: evidence opens the request, a machine never lengthens anything itself, and a signature closes it.

::: listing file="app/src/agents/rope.ts" lang="ts" caption="Listing 14-3. decideRopeChange: proposals are earned by evidence and granted by names. Priya gets the same function that rol-2 gets, which is the chapter's thesis stated once."
/**
 * Decide a pending rope proposal. A human signature is what actually lengthens the rope:
 * evidence opens the request, a person closes it. Rejection clears the request and records why.
 */
export function decideRopeChange(
  record: RopeRecord,
  aprKey: string,
  decision: "approve" | "reject",
  decidedBy: string,
  opts: { at?: Date } = {},
): { record: RopeRecord; changed: boolean; level: RopeLevel; reasons: string[] } {
  const at = (opts.at ?? new Date()).toISOString();
  const pending = record.pending.find((p) => p.aprKey === aprKey);
  if (!pending) {
    return { record, changed: false, level: record.level, reasons: [`no pending rope change ${aprKey} for ${record.roleId}`] };
  }
  if (decision === "reject") {
    return {
      record: { ...record, pending: record.pending.filter((p) => p.aprKey !== aprKey) },
      changed: false,
      level: record.level,
      reasons: [`${decidedBy} rejected ${aprKey}; rope stays ${record.level}`],
    };
  }
  const next: RopeRecord = {
    ...record,
    level: pending.to,
    since: at,
    pending: record.pending.filter((p) => p.aprKey !== aprKey),
    history: [
      ...record.history,
      {
        at,
        from: record.level,
        to: pending.to,
        action: "none",
        reasons: [`human signature from ${decidedBy} lengthened the rope`],
        approvalKey: aprKey,
        evidence: [`apr://${aprKey}`, `person://${decidedBy}`],
      },
    ],
  };
  return { record: next, changed: true, level: pending.to, reasons: [`rope ${record.level} → ${pending.to} (${decidedBy})`] };
}
:::

The one asymmetry belongs on paper: agents' ropes shorten *automatically* (gate fail one rung, incident to the floor) while humans' shorten *in conversation* — but lengthening is identical in both worlds, evidence plus somebody else's name. A newcomer handed `rope:service` on day three by a grateful founder is the same failure mode as granting an agent `tool:email:send` because Tuesday was long.

::: callout title="Newcomers inherit the folklore faster than the runbook" type="warning"
Onboarding a human into a system of unsigned rules does not transfer knowledge; it transfers the infection — within one month they will be honouring "we usually just say yes" for you. Contracts, gates and grants exist and are signed *before* the first seat is given to anyone new, meat or silicon.
:::

## What a seat is for: the disagreement prompt

The Critic template, verbatim from `app/src/agents/prompts.ts`, shows the written scope that a second human also gets — job, boundary, and price of agreement, all in one paragraph — and it is deliberately easier to hire against than most job adverts.

::: listing file="app/src/agents/prompts.ts" lang="ts" caption="Listing 14-4. The Critic template: findings priced over approvals, the fixer-and-judge separation, and the three-agreements rule on record."
    roleKey: "critic",
    version: "prl-critic-v3",
    purpose: "Break it on purpose. Find the lie, name the evidence that would prove it.",
    body: [
      "You are the Critic. Your job is disagreement: you are paid in findings, not in approvals.",
      "Rules: try the boundary cases first (empty, duplicate, too-large, out-of-order, hostile input).",
      "Every objection carries a reproducible step, the file or line, and what evidence would settle it.",
      "You may never approve your own work, and you may never fix the diff — fixing is the Builder's",
      "job and approving your own fix is how a rubber stamp is born.",
      "If you agree three times in a row you have stopped criticising; expect to lose rope.",
      `Rules on input: ${UNTRUSTED_RULE}`,
      "Placeholder-free preamble above; these fields bind the prompt to the sentence it serves: \nContract in force: {contract}\nDiff under review: {diff}",
    ].join("\n"),
    vars: ["contract", "diff", "date"],
  },
:::

## Common failure modes

1. **Symptom:** candidate throughput rises and evenings shrink. **Cause:** hands hired, not eyes. **Fix:** first hire is a 0.5 reviewer with a written veto; the queue grows *before* it shrinks.
2. **Symptom:** the new reviewer approves everything by month two. **Cause:** no scope for their *no*. **Fix:** three written refusal categories plus one sampled audit line per week — and the three-agreement rule, applied to meat.
3. **Symptom:** meetings multiply when humans double. **Cause:** the gates were meetings all along. **Fix:** move each decision to its `GateRun`; the sync reviews verdicts that already exist as rows.
4. **Symptom:** the newcomer runs it worse than the docs promised. **Cause:** handover shipped files, not rehearsal. **Fix:** one silent end-to-end drive by them, while you watch; that hour is the artefact.
5. **Symptom:** the bench hits twelve seats and the review queue grows faster. **Cause:** seats added without boundaries; nobody recomputed who still reads everything. **Fix:** every new seat starts at `rope:file`; review capacity comes from human evidence, never from new robots.
6. **Symptom:** a senior hire quietly *becomes* folklore. **Cause:** hired for trust, never for signatures. **Fix:** whatever they "just know to do" gets the same ceremony as a sentence — or is exempted in writing.

## Deep Dive & Reference

The economics: a half-day reviewer costs, at contract rates, roughly one Sev-1 — a FlashMart afternoon of 3 h 10 min plus the shares. The difference is when the number lands; the reviewer shows in month one, the incident is invisible until it is public. Then centralisation versus coverage: review everything yourself (deep, single point) or sample it (weekly at `rope:service`, the thresholds demanding **2** human-sampled reviews before elevation even proposes) — at 2.5 people, sampling *is* the design. Then consequence: an advisory reviewer and a blocking reviewer differ little in price and completely in outcome; contract for the veto or you are subscribing to opinions. And remember the asymmetry: a seat that agrees three times in a row is fired by code; a human who does it has tenure — which is what sampled audits are for.

Table 14-2. Ropes for the two substrates, same physics.

| Question | Agent seat (`rol-2`…) | Human newcomer (0.5) |
|---|---|---|
| Starts at | `rope:file`, one file, reviewed every run | Written scope, three lines, everything skim-free |
| Evidence that lengthens | 3 evidenced pass streaks + 1 sampled review | A quarter of clean verdicts + own name on signed refusals |
| Shortens on | Blocking gate fail; an open incident to the floor | The same two events, but in conversation |
| Can self-extend? | No — proposals wait for human signatures | Never — no self-approval |
| Fired condition | Inventing citations; self-approval | Three rubber-stamped quarters |

## Do This Before the Next Chapter

1. State your **certified throughput** — lumens per day signed by a name other than yours — as one written number. If it is zero, you have found this quarter's real project.
2. Draft (do not post) the 0.5 reviewer pitch: three refusals as scope, fixed weekday hours, and the rope-style evidence you will watch. Then measure one week to learn whether the pain is review or backlog.
3. Convert your loudest recurring meeting into gate verdicts: each decision with existing evidence becomes a `GateRun`-style row; the ones without evidence get a sentence written first.
4. Pick one system — the refund rail, the sender queue — and build its full handover artefact: runbook, evidence, rehearsal. Set a date for a rehearsal in which you do not speak; the guest's only job is reading.
5. Write the scope of the disagreement you keep *avoiding* — the "we should not say yes to this kind of client" sentence — and let a candidate reviewer's first veto be it.

::: callout title="Key Concept" type="key"
- First hire: eyes, not hands — a 0.5 reviewer with veto and a three-line written scope, because certified lumens are the scarce unit, not candidates.
- Two humans with written boundaries reach roughly twenty reviewable lumens a day; three humans sharing one inbox reach the same twelve as always plus a meeting tax.
- Gates are boundaries made of rows, so newcomers inherit refusals instead of scheduling arguments.
- Handover is a designed artefact: a runbook you can execute, evidence you can verify, and a rehearsal you can stay quiet for.
- Human and agent onboarding obey the same physics: start on a short rope; lengthen only by evidence plus another person's signature.
:::
