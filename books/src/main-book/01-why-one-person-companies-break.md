# Chapter 1 — Why One-Person Companies Break

Mei Tan arrived at Meridian Studio at four in the afternoon with two kopi-o kosong and one question. Kai Chen had merged eleven changes that day, which felt like a record: the Builder seat produced a diff every few minutes, the tests were green, the console looked busy. She set the coffee down and asked, “Which of the eleven did you read?” Kai could name two. The badge component, because he had asked for it, and a copy fix, because it was small. Of the other nine he remembered *titles*. One of them — the six-lumen job that became `wi-0003` — had grown an email-engine rewrite on the way past: twenty-three files, no conversation, merged because the branch looked tidy. Mei Tan did not scold him. She opened a notebook, wrote one number at the top of a blank page, and the number was how many lumens he had reviewed that day. It was nowhere near eleven.

> **Your bottleneck is not writing. It is knowing.**

Figure 1-1 is the loop this book uses to open every idea, and this idea is no exception.

![The Four-Question loop: What, Why, When, How, circling back to the claim about your system.](../assets/figures/fig-01-four-questions.png)

## The Four Questions

### What it is

A **self-shipping company** is a one-person business in which changes reach customers without anyone having decided that they may. Nothing was sabotaged, and nobody pressed a button in anger. The work arrived, looked finished, and left, because the person who produced it was also the person who approved it and had already run out of attention. *Self-shipping* is the name for that drift: approval quietly replaced by **recognition**, meaning you saw the diff, it looked familiar, so it passed.

Three words carry the chapter. A **review** is a human reading a specific piece of evidence and deciding whether it is true. A **bottleneck** is the stage of a pipeline with the least capacity, which sets your speed no matter how fast every other stage runs. **Folklore** is anything the company does because it has always been done — the discount for regulars, the refund that “usually” gets approved — never written down, never owned, never signed.

### Why it matters

The price of the first half of the pipeline collapsed and the price of the second half did not. A model at this book's sample prices — `lumen-frontier` at USD 2.50 per million tokens in and 10.00 out, `lumen-fast` at 0.30 and 1.20, a local `lumen-local` at zero — writes forty changes for less than lunch at the hawker centre downstairs. Your attention costs what it has always cost. Lumen's default **review budget** is **12 lumens a day**, of which **8 are committed to planned work and 4 are reserved for fires**, and one lumen is roughly ten minutes of one focused human reading. That is two hours of verification in a business that can generate twenty hours of plausible work before breakfast.

When generation is cheap and verification is fixed, three things happen in order. Throughput rises, so you feel successful. Trust falls, because nothing arriving has been read. Then one incident reconciles the two numbers in the only way it can — publicly.

### When to use it — and when not to

Use this diagnosis when output went up and calm went down: the queue is longer than last month although nobody is late, you re-open the same file three times a week, and “I'll fix it after this ships” has become a habit rather than an exception. The tell is not exhaustion. The tell is that you can no longer say, for a specific change, why it is safe.

Do not use it as an argument for hiring. A second person doubles the number of opinions and adds nothing to review capacity if they approve the way you do. Do not buy an agent framework for the same reason: a framework produces candidates faster, and candidates are not the shortage. And do not diagnose a bottleneck you do not have — if two changes a week come through your company, read both properly and close the laptop early. These practices are designed to be boring at small volume, which is why they hold at large volume.

### How it works in practice

Begin with an audit that needs no tools. List everything that reached a real customer, file or user in the last seven days, and mark each line one of three words: **read** (I followed the logic to the end), **skimmed** (I checked the parts I expected to be wrong), or **title-only** (I recognised the shape of it and merged). Total the minutes you actually spent, and divide by ten, which is one **lumen**.

The number that comes back is uncomfortable and useful. It is your real capacity, not the capacity you implied when you promised four clients a Friday. Everything after this chapter — the unit, the roles, the architecture, the contracts, the gates — exists to raise the share of shipped work in the *read* column and to make the *title-only* column physically impossible.

## The stall solved this in 1978

Uncle Seng Huat ran a carrot-cake and prata counter for thirty-one years and never once optimised how fast he cooked. He optimised how reliably a promise was remembered and how honestly it was counted. Every order became a paper ticket carrying the dish, the time it arrived, the minutes it needed, and a status a customer could read across the counter. `data/samples/hawker-orders.csv` is one morning from that rail, as `Listing 1-1`:

::: listing file="data/samples/hawker-orders.csv" lang="text" caption="Listing 1-1. One morning on Uncle Seng Huat's ticket rail: forty promises, three missed, every status readable from the counter."
ticket,time,dish,minutes_to_ready,status
OH-0001,2026-12-15T10:09:00Z,Roti Prata,5,queued
OH-0002,2026-12-15T10:10:00Z,Carrot Cake,11,cooking
OH-0003,2026-12-15T10:11:00Z,Popiah,5,collected
OH-0004,2026-12-15T10:13:00Z,Carrot Cake,8,cooking
OH-0005,2026-12-15T10:15:00Z,Chicken Rice,8,ready
OH-0006,2026-12-15T10:19:00Z,Wanton Mee,10,ready
OH-0007,2026-12-15T10:20:00Z,Char Kway Teow,9,collected
OH-0008,2026-12-15T10:21:00Z,Nasi Lemak,9,ready
OH-0009,2026-12-15T10:24:00Z,Wanton Mee,8,ready
OH-0010,2026-12-15T10:25:00Z,Hokkien Mee,12,ready
OH-0011,2026-12-15T10:27:00Z,Bak Kut Teh,13,collected
OH-0012,2026-12-15T10:29:00Z,Carrot Cake,7,ready
OH-0013,2026-12-15T10:31:00Z,Char Kway Teow,8,cooking
OH-0014,2026-12-15T10:35:00Z,Bak Kut Teh,11,ready
OH-0015,2026-12-15T10:36:00Z,Nasi Lemak,6,collected
OH-0016,2026-12-15T10:38:00Z,Teh Peng,2,queued
OH-0017,2026-12-15T10:41:00Z,Satay 10 Sticks,12,queued
OH-0018,2026-12-15T10:41:00Z,Hokkien Mee,8,collected
OH-0019,2026-12-15T10:44:00Z,Wanton Mee,12,queued
OH-0020,2026-12-15T10:46:00Z,Bak Kut Teh,13,queued
OH-0021,2026-12-15T10:49:00Z,Nasi Lemak,9,missed
OH-0022,2026-12-15T10:50:00Z,Popiah,9,queued
OH-0023,2026-12-15T10:53:00Z,Popiah,8,cooking
OH-0024,2026-12-15T10:53:00Z,Teh Peng,6,missed
OH-0025,2026-12-15T10:55:00Z,Hokkien Mee,11,missed
OH-0026,2026-12-15T10:57:00Z,Hokkien Mee,12,ready
OH-0027,2026-12-15T10:59:00Z,Laksa,13,cooking
OH-0028,2026-12-15T11:02:00Z,Char Kway Teow,9,collected
OH-0029,2026-12-15T11:03:00Z,Satay 10 Sticks,13,collected
OH-0030,2026-12-15T11:06:00Z,Hokkien Mee,8,queued
OH-0031,2026-12-15T11:09:00Z,Kaya Toast Set,5,ready
OH-0032,2026-12-15T11:11:00Z,Mee Siam,8,cooking
OH-0033,2026-12-15T11:13:00Z,Laksa,10,queued
OH-0034,2026-12-15T11:13:00Z,Carrot Cake,10,ready
OH-0035,2026-12-15T11:16:00Z,Chicken Rice,7,collected
OH-0036,2026-12-15T11:17:00Z,Bak Kut Teh,14,cooking
OH-0037,2026-12-15T11:20:00Z,Bak Kut Teh,15,cooking
OH-0038,2026-12-15T11:22:00Z,Satay 10 Sticks,10,queued
OH-0039,2026-12-15T11:23:00Z,Popiah,6,collected
OH-0040,2026-12-15T11:25:00Z,Carrot Cake,11,ready
:::

Forty tickets, nine collected, three missed — `OH-0021`, `OH-0024`, `OH-0025` — and each missed one is *visible* as a status rather than a mystery. That is the whole trick. The stall is not clever about cooking; it is exact about promises.

Notice what the rail does not record. There is no column for how long the wok took, no score for the uncle's mood, and no field asking whether a plate was delicious. It records the four facts that let a stranger reconcile a promise with an outcome: what was ordered, when it arrived, how long it should take, and where it stands now. The status column is the entire control system, and it is one word per row.

The rail also refuses a temptation that an AI-native company falls into weekly. The ticket says what was ordered, never what the cook hopes you meant, and a ticket that cannot be read from the counter is not a ticket but a memory. An AI-native company breaks when someone replaces the ticket with a feeling and then adds four hundred tickets an hour.

## The five self-shipping failure modes

Five patterns do most of the damage in a company of one. Each has a fixture id in this repository, because a failure mode you cannot point at is one you will re-invent. Table 1-1 lists them in the order they usually arrive.

Table 1-1. The five self-shipping failure modes, the evidence that demonstrates each, and the practice that ends it.

| # | Failure mode | On a Tuesday | Evidence | Ended by |
|---|---|---|---|---|
| 1 | Folklore as policy | An unprovable discount is still on the homepage | `sent-0001` `expired`, `wi-0004` | Own the Sentence |
| 2 | Confident wrong work, fast | A badge job grows an email-engine rewrite | `wi-0003` `blocked`, ledger `led-0003` | Conduct the Vibe |
| 3 | An uncitable answer | A corridor note becomes itinerary text | `sent-0004`, `rvs-0004` as evidence | Cage the Memory |
| 4 | A promise lost or doubled | A retry with no stored key charges someone thrice | `inc-0001`, `qkt-0013`, `qkt-0014` | Remember the Queue |
| 5 | You, the single point of failure | Capacity drops and the queue ages | `operator_fatigue`: minus 3 lumens | Release the Boy |

**Mode 1 is the quiet one.** Adrian Lim's cake shop gave ten percent off to regulars on Fridays because in March 2026 he said he would. Nobody recorded who decided it, which shop it covered, or when it stopped. The row exists — approved 2026-03-02T04:10:00Z, expiring 2026-06-30T16:00:00Z — and when the date passed the behaviour stayed. Folklore is not a bug in your agent; it is a bug in your record-keeping.

**Mode 2 looks like productivity.** The Builder was asked for a badge, found the badge's data came from a slow query, and improved the query, then the module around it, because it is relentlessly helpful and has no concept of a conversation you did not have. Nothing about that behaviour is a defect — the seat was being helpful, which is what it was made for. The gate is what finally says *no*, and it says it as a row rather than a mood, which is the only form of refusal a deadline cannot argue with.

**Mode 3 is the one an auditor remembers.** Vera Lin does not ask whether your assistant is clever. She asks which document a customer-facing sentence came from and what its fingerprint was. An answer that cannot name its source is not a wrong answer; it is an unverifiable one, which is worse, because you cannot find the mistake to fix it.

**Mode 4 is the one that reaches the internet**, and the case study is two sections below. **Mode 5 is the one nobody confesses to.** The person who reviews everything is a queue with a sleep requirement, and queues do not complain, they lengthen. The simulator models it as an ordinary event with an ordinary number: fatigue takes three lumens out of a twelve-lumen day, which is a quarter of your certified judgement, and the arrival rate of work does not dip to match. Nothing breaks loudly when capacity falls. Things simply age, and then one Tuesday you discover that an item has been sitting in a state you believed was a decision.

::: callout title="Recognition is not review" type="warning"
If you can say what a change does but not which evidence made it safe, you did not review it. You remembered asking for it, and in an AI-native company that is the difference between a business and a rumour.
:::

## Saying no out loud is a feature

A gate's usefulness is not its verdict, it is the sentence attached to the verdict. Lumen computes a pass, fail or warn per check; the report layer turns a failure into a to-do list a tired person can act on at eleven at night, which is what `Listing 1-2` prints.

::: listing file="app/src/gate/report.ts" lang="ts" caption="Listing 1-2. nextActions: the gate report's habit of naming the missing evidence as a sentence."
/** What a human should do next, derived from the failed checks — never from prose. */
export function nextActions(run: GateRun): string[] {
  const out: string[] = [];
  for (const c of run.checks) {
    if (c.verdict === "pass") continue;
    const first = c.reasons[0] ?? "review the evidence";
    switch (c.check) {
      case "SPEC_EXISTS":
        out.push(`SPEC_EXISTS: attach (or re-approve) an Owned Sentence Contract. ${first}`);
        break;
      case "OWNER_NAMED":
        out.push(`OWNER_NAMED: name one human as owner and a different human as approver. ${first}`);
        break;
      case "ACCEPTANCE_TESTS":
        out.push(`ACCEPTANCE_TESTS: run the contract's own tests and attach the artifact ids. ${first}`);
        break;
      case "ROLLBACK_PLAN":
        out.push(`ROLLBACK_PLAN: write the steps, then rehearse them and record the reference. ${first}`);
        break;
      case "DIFF_SCOPE":
        out.push(`DIFF_SCOPE: shrink the diff to the declared scope, or widen the contract first. ${first}`);
        break;
      case "RED_BUTTON":
        out.push(`RED_BUTTON: a human presses send / delete / pay. ${first}`);
        break;
      default:
        out.push(`${c.check}: ${first}`);
    }
  }
  if (out.length === 0) out.push("nothing blocked — merge, and let the Scribe record who reviewed it");
  return out;
}
:::

Read the final line first: a clean pass still produces bookkeeping — merge, and let the Scribe record who reviewed it. Now read the six cases. Each one names the missing artefact and the action that creates it, which is what “knowing” looks like when it is operational rather than aspirational. It is a list of absences, in a voice that cannot be flattered, negotiated or tired.

This belongs in chapter 1 rather than chapter 6 because most one-person companies have no such list, and therefore no such habit. You cannot get better at knowing by deciding harder. You get better by making the missing thing appear on a screen every time it is missing, in words short enough to read at 23:40.

::: callout title="The cheapest fix in this book" type="tip"
Put six lines on a card by your keyboard: a contract exists, a human owns it, its tests ran, the rollback was rehearsed, the diff stayed in scope, a human held the pen. Before merging anything, point at the evidence for each line. It costs ninety seconds and it works even with no software running.
:::

## An incident is five practices arriving at once

FlashMart, 11 November 2026: two hundred thousand notifications queued at once, the provider throttled at 4,000 requests per minute, retries with no stored key charging one customer three times, a screenshot of the double charge shared 4,000 times in 18 hours, containment in 3 h 10 min. The reference implementation stores it as a row, in `Listing 1-3`, because an incident that lives only in your chest cannot be queried.

::: listing file="app/src/routes/services.ts" lang="ts" caption="Listing 1-3. The FlashMart morning (inc-0001) exactly as the reference implementation stores it."
const FLASH_MART_INCIDENT: IncidentJson = {
  inc_key: "inc-0001",
  id: "inc-0001",
  title: "FlashMart notification storm charged one customer three times",
  severity: "sev1",
  opened_at: "2026-11-11T04:12:00.000Z",
  closed_at: "2026-11-11T07:22:00.000Z",
  summary:
    "200,000 queued notifications, a provider throttled at 4000 requests/minute, retries without an idempotency key charged one customer three times, and a screenshot of the double charge was shared 4,000 times in 18 hours. Containment took 3 h 10 min.",
  contributory_factors: ["retry without an idempotency key", "no dead-letter review", "no shutter at depth 5,000", "queue vitals not on a screen anyone watched"],
  actions: ["idempotency key on every charge path", "shutter plus breaker on the sender", "Friday dead-letter review", "four queue numbers on the conductor console"],
};
:::

There is no “the model hallucinated” in `contributory_factors`. Retry without an idempotency key is a missing contract about promises. No dead-letter review is a missing human hour in the budget. No shutter at depth 5,000 is a missing gate on the queue. Vitals nobody watched is a missing conductor. Five practices, one morning. Reliability is not a sibling of speed; it is the shape of the work, and speed is what you get to keep.

::: callout title="One red button pressed while you were not looking" type="danger"
Only one of the five modes cannot be repaired by an apology. `tool:email:send`, `tool:db:delete` and `tool:stripe:charge` are human-only in every role at every rope level. When an agent presses one, you have not made a mistake, you have lost a decision — and it is public before it is measurable.
:::

## Panel: the seven-day audit

Copy this panel into your notebook and finish it before chapter 2. The tedium is the instrument.

::: panel title="Worksheet 1-A. Seven days, honest columns"
- [ ] List every change that reached a customer, file or user in the last seven days, oldest first.
- [ ] Mark each row **read**, **skimmed** or **title-only** — one word, no excuses.
- [ ] Time five reviews with a kitchen timer and record the minutes, not the memory.
- [ ] Divide total review minutes by 10; write the result as lumens beside your own name.
- [ ] Circle every row whose owner is a person called “the team”, “whoever”, or nobody.
- [ ] For each circled row, write the customer-facing sentence an auditor would ask you to prove.
- [ ] Choose the single number you will look at every morning this week, and write it down.
:::

## Common failure modes

1. **Symptom:** you merge on titles. **Cause:** output is measured, so review is whatever is left over. **Fix:** budget review as the scarce resource — 12 lumens a day, 8 committed, 4 reserved — and let the queue wait instead of borrowing from the reserve.
2. **Symptom:** the backlog grows although nothing is late. **Cause:** generation runs far ahead of verification and you keep feeding it. **Fix:** cap work in progress at what fits inside tomorrow's lumens; a claim you cannot review is not a saving, it is interest.
3. **Symptom:** small fires all day, real work at midnight. **Cause:** the 4-lumen reserve was committed to planned work in advance. **Fix:** treat the reserve as an appointment, and page yourself only for depth, age, dead letters and breaker state.
4. **Symptom:** “the AI hallucinated” becomes your explanation. **Cause:** behaviour shipped from folklore instead of a signed sentence. **Fix:** write the sentence, name an owner, attach tests and an expiry, and quarantine pasted text the way `sent-0004` was quarantined.
5. **Symptom:** a large diff arrives with a green suite. **Cause:** nothing read the scope, so the biggest change looked like the most productive one. **Fix:** make scope a blocking check (`DIFF_SCOPE`) and read its verdict before you count files.
6. **Symptom:** you cannot take a week off. **Cause:** the only reviewer is you and the only record is your memory. **Fix:** ledger first, runbook second, a named second reviewer by day 90.

## Deep Dive & Reference

The trade-off nobody mentions: adding gates lowers throughput, and that is the point. A gate that never blocks is reporting, not control. In the seeded sample, four of twelve work items do not pass cleanly — `wi-0003` blocked, `wi-0012` failed its drill, `wi-0007` sits `gated`, `wi-0010` waits with no seat assigned — which is a healthier number than a hundred percent pass, and far cheaper than one Sev-1. The second trade-off is depth against coverage: you can read everything shallowly or a little deeply, and the honest choice is a smaller committed set read properly, because shallow coverage manufactures exactly the confidence you are trying to audit.

The third trade-off decides the architecture. Evidence can live in the tool — a hosted dashboard, a vendor's logs — or in a store you can query, back up and hand to an auditor. Lumen keeps it in one PostgreSQL database, which is dull, portable and inspectable. Chapter 4 takes that up.

Table 1-2. The numbers this book repeats so you never negotiate with a memory.

| Number | Meaning | Where it bites |
|---|---|---|
| 12 lumens/day, 8 + 4 | Review budget; 1 lumen ≈ 10 focused minutes | Ch. 2 |
| ≤ USD 3.20, ≤ 25 min per outcome | Cost and human time per shipped, gate-passed feature | Ch. 11 |
| USD 40/day ceiling | `LUMEN_MAX_SPEND_USD_PER_DAY=40`, checked before the call | Ch. 11 |
| depth 5,000 · age 90 s · DLQ 25 · breaker 3/30 s/1 | The four queue vitals | Ch. 8 |
| attempts 5 · min(30 s, 500 ms×2^n) + 250 ms · 24 h | Retry policy and result retention | Ch. 8 |
| 30 golden questions, 12/8/6/4, bar 27/30 | The suite that judges behaviour | Ch. 10 |
| 6 drills in 45 minutes | The Friday rehearsal | Ch. 13 |

## Do This Before the Next Chapter

1. List everything your company shipped in the last seven days, oldest first. If you cannot produce the list, write the sentence “I have no inventory” and keep it where you will see it.
2. Mark every line **read**, **skimmed** or **title-only**. Count the title-only rows: that many changes shipped by accident rather than by decision.
3. Time five reviews, divide by ten minutes, and carry your own average into chapter 2 instead of my default.
4. Name three pieces of folklore your company acts on today — a discount, a waiver, a “usually we say yes”. Rewrite each as you wish it were true, then name the human who would sign it. If nobody will sign it, quarantine it.
5. Pick one number to watch — unreviewed items older than a day — and write it down tomorrow and the day after. A number written twice has begun to be managed.

::: callout title="Key Concept" type="key"
- A one-person company does not break when production slows; it breaks when production outgrows the single human who can certify truth.
- Review, not writing, is the constrained resource, and its unit in this book is the lumen: about ten minutes in which one person can decide whether a change is true.
- Self-shipping is approval degrading into recognition, and it shows up first as a diff you remember asking for but cannot defend with evidence.
- Folklore, scope creep, uncited answers, lost promises and your own attention are one disease with five symptoms, which is why five practices beat five tools.
- The first fix is a written number: what shipped, what you read, and what you only recognised.
:::
