# Chapter 2 — The Lumen: One Unit of Work You Can Actually Verify

Farah keeps the books for three shops on the same street, and every Friday she puts one sheet on the counter. It is not a profit-and-loss statement; it is everything that left the shop that week, each with a number beside it. Meridian Studio's sheet arrived in November with a column Kai Chen had never built: minutes a human actually spent agreeing that a thing was correct. He argued with the numbers, which is what people do with receipts. Farah let him finish, then said the sentence that renamed his business — he was not short of hours for making things, he was short of hours for deciding things. Kai wrote the number at the top of next week's sheet and started pricing work in it instead of in story points. The number was twelve. The unit under it was a lumen: work small enough that ten minutes of one focused person settles whether it is true.

> **Do not count output. Count what you can verify.**

Figure 2-1 is an ordinary day drawn as a budget.

![The lumen pyramid: twelve lumens a day split across skim-and-trust work, routine gate reading, second-opinion reviews and human red-button decisions.](../assets/figures/fig-02-lumen-pyramid.png)

## The Four Questions

### What it is

A **lumen** is the smallest unit of work one human can review in ten minutes and know whether it is true. Three parts carry the weight. *Ten minutes* is a budget, not a wish: a change needing more is not one unit. *Know whether it is true* means you can point at evidence — a test that failed and now passes, a diff inside a declared scope, a screenshot of the rendered page — rather than nod at a summary. *One human* matters because a unit priced in committee time is one nobody alone can pay for.

The **ten-minute audit** is the acceptance test of the unit: hand the change to a reviewer with a timer, and if they cannot tell you whether it is true within ten minutes, the unit is too big. The **review budget** is how many lumens you can honestly spend in a day, and Lumen's default is **12**, split **8 committed** to planned work and **4 reserved** for fires. Lowercase *lumen* is the unit; capital-L **Lumen** is the console from chapter 4.

### Why it matters

Every familiar unit of software work measures the thing that got cheap. Story points, output tokens and merged pull requests all count *production*, which is now nearly free, and none of them tell you whether a Tuesday is survivable. A unit of *verification* is the only measure that predicts the failure you will actually have.

It also kills the mega-ticket. A work item claiming twenty lumens is several promises wearing one coat, which is why the schema refuses to store it. And a shared unit turns judgement into arithmetic you can plan with: how much sits in the queue, what fits by Friday, what a second reviewer would add, what must be cut. You cannot negotiate with a vague shortage; you can negotiate with a number and a receipt.

### When to use it — and when not to

Price work in lumens whenever a human must certify it before it touches a customer: merges, refunds, published pages, sent mail, schema changes, a claim repeated to a client. That is most of what an AI-native company does.

Three exclusions. Do not use it to measure your worth; it is a capacity gauge and a person is not a gauge. Do not use it where the cost is machine time rather than human reading — a nightly re-index is one lumen whether it takes ninety seconds or nine hours, because nothing in it must be *understood* before it runs. And never inflate the unit to make a bad week look neutral: the moment an eight-hour investigation is recorded as “3 lumens” because nobody wants to write the truth, the ledger is theatre, and theatre closes on you during an incident.

### How it works in practice

Count at the front, not the back. Every work item carries `size_lumens` when it is created — before any agent starts — and the number comes from one question: how long will it take a person to decide this is true, reading the diff *and* the evidence? Three rules then keep the number honest. Anything estimated above 4 lumens is a split candidate. Nothing larger than 9 lumens can be reviewed in one sitting, because of the **90-minute review ceiling**: no uninterrupted review block longer than ninety minutes, since after that you are not reviewing, you are agreeing. A 12-lumen day is therefore at least two sittings by construction, and there is never a single 12-lumen block in the calendar. When the committed eight are spent, the queue waits; it does not borrow from the reserve.

## A promise, not a metaphor

A unit exists only if it is enforced somewhere other than your mood. People price work by confidence, and confidence is expensive on a good day and free on a bad one. In Lumen the unit is a column with a constraint that explains itself, so the number is argued with before the work starts; `Listing 2-1` is that column.

::: listing file="app/drizzle/0002_work_and_runs.sql" lang="sql" caption="Listing 2-1. The work_item table prices a promise in lumens and refuses to let one ticket claim more than a day."
-- ---------- work_item ----------
-- `size_lumens` prices the item in human review minutes÷10 (1 lumen ≈ 10 focused
-- review minutes; daily budget 12 — spec §13.1), and the CHECK caps it at 12: a
-- "20-lumen item" is several promises wearing one ticket.
-- Both sentence_id and role_id are nullable: a queued item may not be assigned
-- yet — but Part 04's gates refuse to let it LEAVE the queue in that state.
CREATE TABLE IF NOT EXISTS work_item (
  id          text PRIMARY KEY,                          -- wi-####
  lumen_key   text NOT NULL UNIQUE,                      -- stable human handle, e.g. 'badge-feature'
  title       text NOT NULL,
  sentence_id text REFERENCES sentence(id) ON DELETE RESTRICT,
  role_id     text REFERENCES role(id) ON DELETE RESTRICT,
  size_lumens integer NOT NULL,
  status      text NOT NULL DEFAULT 'queued',
  created_at  timestamptz NOT NULL DEFAULT now(),
  claimed_at  timestamptz,
  finished_at timestamptz,
  CONSTRAINT work_item_status_check
    CHECK (status IN ('queued', 'claimed', 'running', 'gated', 'blocked', 'done', 'failed')),
  CONSTRAINT work_item_size_check CHECK (size_lumens BETWEEN 1 AND 12)
);
:::

Two details matter more than they look. `CHECK (size_lumens BETWEEN 1 AND 12)` means the *database* rejects a ticket bigger than a person's day, so over-claiming becomes a validation error instead of a slow discovery at the eleventh hour. A constraint is worth more than a convention here, because conventions are negotiated by the one person under pressure, and that person is you.

The second detail is that `sentence_id` is nullable in the schema but not in the law: the gates in chapter 6 refuse to let an item leave the queue without one. Reviewable work is meaningless without the claim it is supposed to confirm, so the size of the review and the identity of the promise travel together.

## A day, priced

The pyramid stacks the twelve the way a calm day spends them. Memorise the shape: it shows where the minutes go when nothing is on fire, and a day with no line for reading verdicts still spends them, taken from dinner.

Table 2-1. The default twelve, as drawn in Figure 2-1.

| Layer | Lumens | What you are doing |
|---|---|---|
| Skim-and-trust | 3.0 | log lines, a cost entry, the four queue vitals |
| Routine gate reading | 4.5 | reading verdicts: SPEC, owner, tests, rollback |
| Second-opinion review | 3.0 | the Critic's packet plus your judgement on one diff |
| Red-button decisions | 1.5 | send, delete, pay: a human holding the pen |

Figure 2-2 is Farah's version of the same arithmetic — a lantern, a receipt, and a cat with no opinion about either. A lumen is a *receipt* for attention, and a receipt you did not write is a bill you pay later.

![A lantern, a receipt and a cat: one lumen is one receipt for ten minutes of a human's certainty.](../assets/cartoons/lumen-receipt.png)

::: callout title="Where the reserve belongs" type="tip"
Book the four reserve lumens as a named block — “fires, and only fires” — and refuse to plan committed work inside it. An unbooked reserve is gone by eleven, and the incident then arrives with nothing set aside.
:::

## The worked example: 16 of 20

Here is a Tuesday priced honestly, using seeded items you can look up in `data/fixtures/work-items.json`. Intake was 20 lumens of finished-looking work against a day holding 12 lumens of review, and Kai told himself he had cleared 16 of the 20. Table 2-2 is what that claim was made of.

Table 2-2. Twenty lumens in, twelve affordable, sixteen “cleared”.

| Item | Lu | Min | How it was cleared | State |
|---|---|---|---|---|
| `wi-0001` badge on the profile | 3 | 22 min | diff read, screenshot checked | verified |
| `wi-0002` dark-mode contrast | 2 | 14 min | diff read | verified |
| `wi-0003` email-engine rewrite | 6 | 9 min | summary skimmed, merged on confidence | **not verified** |
| `wi-0005` refund settlement check | 4 | 34 min | diff and refusal paths read | verified |
| `wi-0009` red-button denial events | 2 | 18 min | diff and ledger write read | verified |
| `wi-0010` Lantern Trails audit | 1 | 5 min | quarantine checked, nothing merged | verified |
| `wi-0011` ledger verify verb | 2 | 16 min | diff read | verified |
| Total | 20 | 118 | 14 read, 2 counted from a partial read | budget 12 |

Read the arithmetic before the story. Kai spent 118 focused minutes, which is 12 lumens of capacity: the eight committed and all four reserved, exactly as configured. Fourteen lumens were genuinely read. The other two came from `wi-0003`, where he opened the badge files, understood those, and let himself count 2 of its 6 lumens as cleared — the ordinary fiction of partial credit on a bundled item, since nobody wants to write “six lumens, unread” on a board the client might see. And 2 lumens of a 6-lumen diff read in 9 minutes is not verification; it is recognition wearing a verifier's coat. So “16 of 20” fails in two places at once: the reserve was spent to reach it, and the record now contains a number nobody can defend. When the gate eventually blocked that item on `DIFF_SCOPE` — twenty-three files touched, recorded as ledger entry `led-0003` by the Gatekeeper seat `rol-4` — the cause was not a model mistake. It was six lumens offered to somebody who had four free minutes and no evidence packet.

![A cat buried under a stack of plates: a queue that grew faster than one human's attention.](../assets/cartoons/review-overload.png)

Figure 2-3 is that arithmetic from the kitchen's side. Nothing in it is broken; nothing in it is *read*. A review-overloaded queue never announces itself, because every item in it looks complete.

::: callout title="Borrowing the reserve is borrowing at night rates" type="danger"
Every lumen taken from the reserve is a lumen that cannot be spent when something breaks. Borrow twice in a week and you are no longer running a buffer, you are running an unfunded promise about your own attention.
:::

## Converting the clock into lumens

Once attention is a unit you can hold, calendar numbers translate into something much harder to argue with in a meeting. The conversion is deliberately unflattering: an eleven-hour working day holds sixty-six lumens of theoretical capacity, and you spend twelve of them well only if you are rested and honest about what you read.

Table 2-3. Time, in lumens.

| Clock span | Lumens | What it means for one person |
|---|---|---|
| 10 min | 1 | one unit: the whole scale of the ten-minute audit |
| 60 min | 6 | half a day's budget, inside one sitting |
| 90 min | 9 | the ceiling: the largest honest block |
| 4 hours | 24 | a morning of nothing but reading somebody else's work |
| 8 hours | 48 | more review than a week of honest capacity |
| 24 hours | 144 | what “I'll work all weekend” really prices to |

## The target per outcome

Review is not the only budget, and the two are linked: an item that needs six lumens of reading usually needed a longer, costlier chain of attempts. The simulator keeps the numbers in one object, `Listing 2-2`.

::: listing file="website/src/lib/sim/contracts.ts" lang="ts" caption="Listing 2-2. The simulator's tuning numbers: the same budget the game makes you spend."
export const SIM_TUNING = {
  stepMs: 500,
  reviewCap: 12,
  depthShedLimit: 5000,
  oldestAlertTicks: 180,
  dlqReviewAlert: 25,
  breakerTripFailures: 3,
  breakerCoolTicks: 60,
  maxAttempts: 5,
  targetCostPerOutcomeUsd: 3.2,
  targetLumensPerOutcome: 1.6,
  dailyBudgetUsd: 40,
  arrivalBasePerTick: 0.42,
} as const;
:::

Two lines carry the argument. `targetLumensPerOutcome: 1.6` is the human reading cost of a *delivered* thing, which is why 12 lumens a day supports roughly seven or eight outcomes and never forty. `targetCostPerOutcomeUsd: 3.2` is the money ceiling for the same event, enforced the way attention is — read from the environment, checked before the call, throwing so the call never happens, and `Listing 2-3` is that door.

::: listing file="app/src/cost/ceiling.ts" lang="ts" caption="Listing 2-3. Where the daily money ceiling is read and clamped, before any call is made."
/** Read the ceiling: explicit override > env > §13.1 default of $40/day. */
export function ceilingFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env['LUMEN_MAX_SPEND_USD_PER_DAY'];
  if (raw === undefined || raw.trim() === '') return DEFAULT_DAILY_CEILING_USD;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      `LUMEN_MAX_SPEND_USD_PER_DAY must be a positive number of USD; got "${raw}".`,
      400,
      { value: raw },
    );
  }
  return parsed;
}
:::

Quote §13.1 to a client and you have the standard in one sentence: a shipped, gate-passed feature costs at most **USD 3.20** in model spend and **25 minutes** of human time. Twenty-five minutes is 2.5 lumens. Notice what that does to Table 2-2: six of seven items met the target, and `wi-0003` failed it in the *opposite* direction, because you cannot review six lumens in nine minutes and call it a pass.

::: callout title="Rope is a review budget in a costume" type="warning"
Widening a seat's rope moves work from the machine to your attention, and only if you actually read the samples. The sim is blunt about it: at the widest rope, work ships 34 percent more often *unread*. That is not autonomy, it is deferred review with interest.
:::

## Sizing work so the number holds

**Split on the review, not the writing.** One badge, one test that proves it renders, one screenshot: 2 lumens. Add a component library because the badge looked lonely and you have a 6-lumen item whose diff is an architecture decision smuggled inside a CSS decision. `DIFF_SCOPE` says the same thing from the other side: a diff above a gate's file limit warns, and the reason printed names the unit — split it, a lumen is ten minutes of review.

**Price the evidence, not the effort.** Two hours of digging is not a review cost; what you read at the end is a diff, a transcript and a verdict, and that fits in 2 lumens even when the digging took three days.

**Never bundle an irreversible step with a reviewable one.** A refund patch plus a live refund is two items, because the second is a 1.5-lumen human decision at the top of Figure 2-1 and the first deserves its own reading. Bundling them is how a person ends up approving money in the same ten minutes they spent approving CSS.

**Cap the ladder at 12.** The schema will not accept more, and the comment states why. When something genuinely needs 20, it is a project with several items, and a project deserves a spec rather than a bigger box.

## What the unit buys

A lumen is not paperwork; it is the stick you measure four decisions with. It sizes a work item, because an item you cannot read in one sitting is two promises. It sets rope length, because a seat whose output needs more than ten minutes has been given reach you cannot supervise. It shapes incident response, because the four reserved lumens are what you spend when something breaks at night. And it makes plans honest, because “we can ship four features next week” is a claim about lumens whether or not anybody says the word. Count this way and the line *generation is free, review is not* becomes arithmetic rather than a slogan, which is why the unit comes before the roles, the architecture, the contracts and the gates.

## Common failure modes

1. **Symptom:** every job is 2 lumens and the queue never shrinks. **Cause:** inflation in the flattering direction — real 5-lumen work recorded as 2. **Fix:** re-time five reviews with a kitchen timer and use the measured mean.
2. **Symptom:** you read diffs at midnight. **Cause:** committed work was planned past 8 lumens and the reserve went by eleven. **Fix:** cap committed work at 8 and keep the 4 blocked in a calendar.
3. **Symptom:** one big item everybody avoids. **Cause:** a 20-lumen promise that is four items in a coat. **Fix:** split at the review boundary; each half gets its own evidence.
4. **Symptom:** green tests, no belief. **Cause:** time went into the summary instead of the artefacts. **Fix:** require the run, the diff stat and the screenshot before the verdict.
5. **Symptom:** the day's total is always exactly 12. **Cause:** the unit became a timesheet. **Fix:** price the backlog too — a budget met while the queue grows was miscounted.

## Deep Dive & Reference

The trade-off is precision against ceremony. A unit measured to the minute turns review into paperwork, and paperwork is ignored; a unit measured in buckets invites inflation. Ten minutes sits deliberately between the two: coarse enough that nobody argues about twelve versus fourteen minutes, fine enough that 12 a day looks visibly tiny beside forty generated changes. If ten minutes does not fit how you read, change your *sitting size* rather than the unit — the 90-minute ceiling, the 4-lumen reserve and the 12-lumen cap are what protect you, and the 10-minute base is a convention that makes the other three add up. The second trade-off is against the familiar units: story points estimate effort, which is no longer scarce; merged-PR counts reward production; dollar cost is real but blind to comprehension. A lumen measures the only asset a team of one truly has, which is whether you can still certify what your company is doing.

Table 2-4. Reference sizes, so an estimate takes seconds rather than a negotiation.

| Work | Lumens | Evidence that must arrive with it |
|---|---|---|
| Copy or style fix | 1 | diff, plus a screenshot where visual |
| One component, one test | 2–3 | diff, test run, screenshot |
| Behaviour change inside one contract | 4–5 | diff, named acceptance tests, rollback rehearsal |
| Cross-file change, one feature | 6–8 | diff, full suite, a reason the scope is honest |
| Anything at 9 or above | split it | a spec, several items, several receipts |
| Send, delete, pay | 1–2 | a human, an approval row, a ledger entry |

## Do This Before the Next Chapter

1. Re-price your backlog in lumens and total it. If the sum exceeds your next seven days of budget, cut it to size today, in writing, instead of discovering the overflow on Wednesday.
2. Set a 90-minute timer and do one real review inside it. When it rings, write down what you still could not determine: that list is the honest size of the item.
3. Split one item you know is too big, and give both halves their own evidence line — what will you look at to decide each is true?
4. Book the 4-lumen reserve on next week's calendar as “fires, and only fires”, and refuse to plan committed work inside it.
5. Compute last week's lumens per shipped outcome and compare it to 1.6; write both numbers side by side where you will see them every morning.

::: callout title="Key Concept" type="key"
- A lumen is one unit of work a single human can review in ten minutes and know whether it is true, judged by evidence rather than by a summary that sounds fine.
- Count what you can verify: 12 lumens a day, 8 committed and 4 reserved, and the reserve is the design rather than the slack.
- The 90-minute review ceiling and the 12-lumen item cap together mean no honest review fits in one sitting and no honest ticket exceeds one day.
- Clearing 16 of 20 lumens by skimming the largest item fails twice: it overspends the reserve and records a claim nobody can defend.
- Targets keep the unit useful: 1.6 lumens and USD 3.20 per delivered outcome, and 25 minutes of human time per shipped, gate-passed feature.
:::
