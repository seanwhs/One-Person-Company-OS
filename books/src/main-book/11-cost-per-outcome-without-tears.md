# Chapter 11 — Cost per Outcome, Without Tears

The printout came across on a Friday, because Farah has been bringing numbers to arguments since before any of them had a console. Seven outcomes for the week, fourteen billed calls, and a window total of USD 10.75 — cheap by any standard, and the reason Kai nearly skipped reading it. Farah made him read it. One outcome, `refund-macro-rework`, was USD 8.55 of that ten dollars and change: eighty percent of the week's money, on a model mix of `lumen-frontier` alone, against a target of USD 3.20 per outcome. The other six came in at 0.56, 0.86, 0.33, 0.18, 0.09 and 0.20. Then she asked the question that turned a billing conversation into an engineering one. *Why is there a second one?* The rework existed because a gate-passed diff had been merged in nine minutes by a person who had read two files of six lumens — chapter 2's fiction of partial credit — and had to be redone properly once a customer found it. The spend was honest, dated, and traceable to a run id. It was also, in the only way the number means anything, the price of a review that did not happen.

> **Cost is an easy problem. Review debt is the silent one.**

Figure 11-1 is that week as the report renders it: one bar per outcome, and the target line drawn across them.

![Cost per outcome for a sample week, seven bars against the USD 3.20 target line, with the over-target bar named.](../assets/figures/fig-11-cost-per-outcome.png)

## The Four Questions

### What it is

**Cost per outcome** is the total money spent producing one thing the company keeps — a shipped feature, a settled refund, a published runbook, a contained incident — rather than the money spent per token, per call, or per model. Three pieces hold it. The table `cost_entry` carries one row per billed call: `cst-####`, `at`, `role_id`, `run_id`, `provider`, `model`, `tokens_in`, `tokens_out`, `usd`, and — the field that makes the whole practice work — `outcome_key`. `app/src/cost/meter.ts` turns tokens into dollars from one price table, `MODEL_PRICES`, and rolls entries up by day or by outcome. `app/src/cost/ceiling.ts` enforces a daily limit, default **USD 40** (`LUMEN_MAX_SPEND_USD_PER_DAY=40`), throwing `SPEND_CEILING_REACHED` so the call never happens.

### Why it matters

Because tokens are an input and outcomes are what a company sells, and a number that cannot be attached to a deliverable cannot be argued about usefully. Spend per token tells you a model is expensive; spend per outcome tells you *this* outcome was expensive, and lets you ask whether it was the model, the routing, the retries, or the work being done twice. That last clause is why the metric earns its place in a one-person company at all: **cost is a lagging indicator of review debt**. When a change is accepted without being read, the money shows up later as the rework — plus retries, plus the extra passes a confused implementation needs. A leak you can see is a leak you can decide about, and a bill is the cheapest possible witness.

The ceiling matters for a blunter reason. A runaway loop on a frontier model is a four-figure afternoon, and a person who is asleep cannot notice. Refusing a call you cannot afford is not stinginess, it is the same instinct as locking the door.

### When to use it — and when not to

Meter every billed call, at the adapter, before anything else, and tag every one with the outcome it serves — or with nothing at all, which is visible as `untaggedUsd` and is a finding rather than a gap. Read the weekly report on a fixed day, and read the ceiling before any batch job starts. Cost is also the honest tiebreaker between two architectures: a plan that answers in `lumen-fast` and escalates on demand usually beats one that always asks the frontier.

Do not optimise spend ahead of correctness; a cheap wrong answer has an excellent cost per outcome and a terrible cost per customer. Do not compare outcomes across companies, since an outcome is whatever you decide to name — a refund and a release are different sizes of thing. And do not build a finance system: eleven fields on a row and one aggregation are enough until an accountant asks otherwise, at which point Farah's advice is cheaper than new software.

### How it works in practice

Every completion passes through the provider factory, which wraps the client so usage accrues at the adapter whether or not the caller remembered to bill it. `recordUsage(db, entry)` prices the call and inserts `cst-####`. `lumen cost report` prints ceiling state, one row per outcome with its model mix and a verdict against the target, untagged spend, and a `fix first:` line naming the largest leak; `--json` yields the same object, and `GET /api/v1/cost/daily` and `GET /api/v1/cost/outcomes?windowDays=` are the wire forms. `lumen cost ceiling --enforce` reads the day, compares against the ceiling, and exits 1 on a policy block. The reading order is fixed: **total, then the worst outcome, then its model mix, then whether it was second attempt at the same job.**

## What you are actually buying

Listing 11-1 is the entire pricing knowledge of the system, quoted from §13.1 exactly — and the reason it is one frozen object is that a price known in two places is a price that will be wrong in one of them.

::: listing file="app/src/cost/meter.ts" lang="ts" caption="Listing 11-1. The price table, the per-outcome target, and the daily ceiling default: three constants that every cost decision reads."
/** Per-1M-token prices in USD. */
export interface ModelPrice {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  /** For local models: est. electricity per 1M tokens handled, spec §13.1. */
  electricityUsdPerMillion?: number;
}

/** The §13.1 table verbatim. Change a vendor quote here; nothing else knows prices. */
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze({
  'lumen-frontier': { inputUsdPerMillion: 2.5, outputUsdPerMillion: 10.0 },
  'lumen-fast': { inputUsdPerMillion: 0.3, outputUsdPerMillion: 1.2 },
  'lumen-local': { inputUsdPerMillion: 0.0, outputUsdPerMillion: 0.0, electricityUsdPerMillion: 0.02 },
});

/** ECOSYSTEM-SPEC §13.1: target spend per shipped, gate-passed outcome. */
export const COST_TARGET_USD_PER_OUTCOME = 3.2;

/** ECOSYSTEM-SPEC §13.1: default daily ceiling (`LUMEN_MAX_SPEND_USD_PER_DAY=40`). */
export const DEFAULT_DAILY_CEILING_USD = 40;
:::

The arithmetic in Listing 11-2 is short enough to do at a whiteboard, which is the point: (tokens ÷ 1M) × price, input and output separately, plus an electricity estimate handled per million tokens on a local run.

::: listing file="app/src/cost/meter.ts" lang="ts" caption="Listing 11-2. Refusing to bill an unknown model, and the pure arithmetic from tokens to dollars, including the local electricity estimate."
export function priceFor(model: string): ModelPrice {
  const price = MODEL_PRICES[model];
  if (!price) {
    throw new AppError(
      ErrorCodes.VALIDATION_FAILED,
      `No §13.1 price row for model "${model}". Add it to MODEL_PRICES deliberately — never bill an unknown number by guessing zero.`,
      400,
      { model, known: Object.keys(MODEL_PRICES) },
    );
  }
  return price;
}

/** Pure arithmetic: tokens → USD at the §13.1 table (incl. local electricity estimate). */
export function usdForTokens(model: string, tokensIn: number, tokensOut: number): number {
  if (!Number.isFinite(tokensIn) || !Number.isFinite(tokensOut) || tokensIn < 0 || tokensOut < 0) {
    throw new RangeError('token counts must be finite and non-negative');
  }
  const price = priceFor(model);
  const billed =
    (tokensIn / 1_000_000) * price.inputUsdPerMillion +
    (tokensOut / 1_000_000) * price.outputUsdPerMillion;
  const power = price.electricityUsdPerMillion === undefined
    ? 0
    : ((tokensIn + tokensOut) / 1_000_000) * price.electricityUsdPerMillion;
  return roundUsd(billed + power);
}
:::

Three worked numbers from the test suite, so the model is in your hands: 1,800,000 input and 400,000 output tokens on `lumen-frontier` is USD 8.50 — 4.50 in, 4.00 out. That same shape at 2,000,000 and 800,000 is USD 13.00, which is already four times the per-outcome target in a single call. The same second request on `lumen-fast` would be USD 1.56, and on `lumen-local` it would be about USD 0.06 of electricity. Note what `priceFor` does instead of defaulting: it refuses, naming the known models. An unpriced model billed at zero is a report lying kindly.

![A coin jar, a rice measure, and an hourglass beside a cautious robot: three units for one question — money, food, time.](../assets/cartoons/cost-meter.png)

Figure 11-2 is the unit problem made visible. A token count is a coin jar; an outcome is the meal.

## The ladder you climb deliberately

Providers in Lumen are one seam with three engines. `fake` is scripted and the default with no `LUMEN_PROVIDER_BASE_URL`, so a fresh clone runs the whole suite with no account and no network. `local` is Ollama on loopback at `http://localhost:11434/v1`, with `qwen3:8b` as `lumen-local`, priced at 0.00 in and out plus an electricity estimate — which is the engine Weni Arifin runs a working practice on, and the reason "we cannot afford it" is usually "we have not routed anything yet". `remote` is any OpenAI-compatible host, guarded by the SSRF policy that matches the configured base URL and nothing else.

The ladder is a routing policy rather than a preference: try `local` for extraction, classification, summarisation and rewrite work; fall to `fast` when quality is not there; climb to `frontier` for the one judgement that is worth money — a design decision, a subtle diff, a customer sentence with legal weight. Each rung up should be a *decision recorded on the run*, not a default, because a system that always climbs has a price and no policy. Two rungs down carries a real cost too: a cheap model that mis-cites produces an outcome you will pay for twice, which is why chapter 10's suite is consulted before a routing change rather than after.

## The ceiling is a wall, not a warning

Listing 11-3 is the door, and it opens in one direction only: a human raising it on purpose.

::: listing file="app/src/cost/ceiling.ts" lang="ts" caption="Listing 11-3. Reading the ceiling from the environment, defaulting to USD 40 a day, and throwing before the expensive call instead of apologising after it."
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

/**
 * The one check (§13.4's `assertCeiling(total, ceiling)`), pure, so tests and callers who
 * already have the number can share it: throws when `total >= ceiling`. `details` carries
 * both numbers — the console prints them into the red chip, the CLI prints them to stderr.
 */
export function assertCeiling(total: number, ceiling: number, day?: string): void {
  if (!Number.isFinite(total) || !Number.isFinite(ceiling)) {
    throw new RangeError('assertCeiling needs finite totals');
  }
  if (total >= ceiling) {
    throw new AppError(
      ErrorCodes.SPEND_CEILING_REACHED,
      `Daily spend USD ${total.toFixed(2)} has reached the ceiling USD ${ceiling.toFixed(2)}${day ? ` on ${day}` : ''}. No more billable calls today — cheap models, fewer retries, or a human raises the ceiling.`,
      429,
      { total_usd: round2(total), ceiling_usd: round2(ceiling), day: day ?? null },
    );
  }
}
:::

`assertCeiling` fires at `total >= ceiling`, with a message that names both numbers and offers the three legal responses: cheap models, fewer retries, or a human raising the ceiling. Days roll at 00:00 UTC everywhere in this module, so there is exactly one clock to argue with and no "whose midnight?" ticket at 07:00 local. The behaviour worth choosing deliberately is the failure: a ceiling that *warns* is a budget, and a ceiling that *throws* is a control. Lumen chooses the throw, HTTP 429, exit code 1, because a warning at 01:00 is read by nobody and the call has already happened by the time anybody reacts. A raised ceiling must be an action with a name on it — an approval, not an environment variable somebody edited.

## The sample week, in full

The fourteen rows below are sample data generated for this book, and they are the same rows `app/tests/cost.test.ts` asserts against, so the figure, the report and the test all describe one week.

::: listing file="app/src/commands/cost.ts" lang="ts" caption="Listing 11-4. A week of cost entries as the reference implementation ships them: one outcome deliberately over target, so the leak is visible in the report rather than narrated."
function demoWeekRows(): CostEntryRecord[] {
  return [
    { id: 'cst-9001', at: '2026-01-08T01:40:00.000Z', roleId: 'rol-2', runId: 'run-0101', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 420000, tokensOut: 96000, usd: 0.2412, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9002', at: '2026-01-08T01:58:00.000Z', roleId: 'rol-3', runId: 'run-0102', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 300000, tokensOut: 36000, usd: 0.1332, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9003', at: '2026-01-08T02:10:00.000Z', roleId: 'rol-1', runId: 'run-0103', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 36000, tokensOut: 9000, usd: 0.18, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9004', at: '2026-01-08T02:14:00.000Z', roleId: 'rol-6', runId: 'run-0104', provider: 'ollama', model: 'lumen-local', tokensIn: 60000, tokensOut: 8000, usd: 0.00136, outcomeKey: 'feature-badge-v2' },
    { id: 'cst-9005', at: '2026-01-08T03:05:00.000Z', roleId: 'rol-1', runId: 'run-0141', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 180000, tokensOut: 40000, usd: 0.85, outcomeKey: 'incident-postmortem' },
    { id: 'cst-9006', at: '2026-01-08T03:09:00.000Z', roleId: 'rol-6', runId: 'run-0142', provider: 'ollama', model: 'lumen-local', tokensIn: 300000, tokensOut: 150000, usd: 0.009, outcomeKey: 'incident-postmortem' },
    { id: 'cst-9007', at: '2026-01-08T04:20:00.000Z', roleId: 'rol-2', runId: 'run-0161', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 1400000, tokensOut: 220000, usd: 5.7, outcomeKey: 'refund-macro-rework' },
    { id: 'cst-9008', at: '2026-01-08T04:41:00.000Z', roleId: 'rol-3', runId: 'run-0162', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 900000, tokensOut: 60000, usd: 2.85, outcomeKey: 'refund-macro-rework' },
    { id: 'cst-9009', at: '2026-01-08T05:02:00.000Z', roleId: 'rol-2', runId: 'run-0181', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 600000, tokensOut: 120000, usd: 0.324, outcomeKey: 'queue-runbook' },
    { id: 'cst-9010', at: '2026-01-08T05:04:00.000Z', roleId: 'rol-6', runId: 'run-0182', provider: 'ollama', model: 'lumen-local', tokensIn: 120000, tokensOut: 30000, usd: 0.003, outcomeKey: 'queue-runbook' },
    { id: 'cst-9011', at: '2026-01-08T06:12:00.000Z', roleId: 'rol-2', runId: 'run-0201', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 240000, tokensOut: 54000, usd: 0.1368, outcomeKey: 'citation-gate-tests' },
    { id: 'cst-9012', at: '2026-01-08T06:15:00.000Z', roleId: 'rol-1', runId: 'run-0202', provider: 'openai-compatible', model: 'lumen-frontier', tokensIn: 8000, tokensOut: 2000, usd: 0.04, outcomeKey: 'citation-gate-tests' },
    { id: 'cst-9013', at: '2026-01-08T07:01:00.000Z', roleId: 'rol-5', runId: 'run-0221', provider: 'openai-compatible', model: 'lumen-fast', tokensIn: 96000, tokensOut: 48000, usd: 0.0864, outcomeKey: 'weekly-newsletter-draft' },
    { id: 'cst-9014', at: '2026-01-08T07:30:00.000Z', roleId: 'rol-5', runId: 'run-0241', provider: 'fake-test', model: 'lumen-fast', tokensIn: 300000, tokensOut: 90000, usd: 0.198, outcomeKey: 'eval-gq-2026-01' },
  ];
}
:::

Table 11-1. Those fourteen entries rolled up per outcome, with the target applied.

| Outcome | USD | Model mix | Against 3.20 |
|---|---|---|---|
| `refund-macro-rework` | 8.55 | frontier | **OVER TARGET** |
| `incident-postmortem` | 0.86 | frontier + local | under |
| `feature-badge-v2` | 0.56 | fast + frontier + local | under |
| `queue-runbook` | 0.33 | fast + local | under |
| `eval-gq-2026-01` | 0.20 | fast | under |
| `citation-gate-tests` | 0.18 | fast + frontier | under |
| `weekly-newsletter-draft` | 0.09 | fast | under |

The diagnosis is in the mix column, not the total. `refund-macro-rework` is two frontier calls with 2.3 million input tokens between them, and the report's `fix first:` line says exactly that: route this outcome from `lumen-frontier` to `lumen-fast`. Six outcomes met the target for an aggregate near USD 2.20, so the week is not expensive; the week is *one outcome*. That is what per-outcome accounting buys you — a sentence you can act on instead of an invoice you can only feel.

![A boy, a paper boat and a calm sea, with a dinosaur keeping watch: rest is budgeted, not earned at the end.](../assets/cartoons/release-the-boy.png)

## Cost is a lagging indicator of review debt

Figure 11-3 belongs here rather than in chapter 2 because the connection runs both ways. Review capacity is the resource cost reports actually measure: a company that reads twelve lumens a day carefully buys fewer reworks, and a company that pretends to have read thirty buys them. Three signatures distinguish review debt from a genuine price problem, and all three are visible in a weekly report. A cost that appears as a *second* entry under the same `outcome_key` weeks later is rework. A model mix of frontier-only on work a cheaper rung handles is routing. A large `untaggedUsd` is not a spend problem at all — it is bookkeeping, and it means some caller can no longer say what its money bought.

::: callout title="The weekly ritual, in twelve minutes" type="tip"
Pick a fixed slot, and keep it short enough that you keep it. Read window total, worst outcome, its model mix, untagged spend, ceiling headroom, and the count of outcomes that were second attempts. Write one action. Do not change the thresholds in the same sitting as the reading.
:::

::: callout title="Cheapest is not the same as cheapest-per-outcome" type="warning"
Routing everything down a rung is a decision with a delayed invoice: the model fails quietly, the customer notices, and the fix lands in the next window. Keep the suite (chapter 10) in front of any routing change, and read the category table, not just the money column.
:::

::: callout title="Do not let an agent raise its own budget" type="danger"
A seat that can widen its own ceiling has no ceiling: the retry path, the summariser that needs a bigger window, and the batch job that needs one more hour all look like exceptions. The raise is a human action on a named day, with a reason, recorded in the ledger.
:::

::: panel title="Set your own three numbers"
- [ ] Name eight outcomes your company delivered last month, in words a customer would recognise.
- [ ] Attach an estimated cost to each, and mark which were a second attempt at the same job.
- [ ] Write your price table in one place, per one million tokens, including electricity for local runs.
- [ ] Set a daily ceiling you could survive one bad afternoon behind, and decide who may raise it.
- [ ] Choose the day and the twelve minutes for the weekly read, and put the five numbers at the top of the note.
:::

## Common failure modes

1. **Symptom:** a surprise invoice. **Cause:** spend measured monthly, in aggregate, by vendor. **Fix:** per-run `cost_entry` rows, a daily total, a ceiling that throws, and a weekly report with the four numbers read together.
2. **Symptom:** the bill went up and nobody can say which feature caused it. **Cause:** calls without `outcome_key`. **Fix:** tag at the call site, and surface `untaggedUsd` as a finding.
3. **Symptom:** every outcome reports frontier-only cost, and the local box sits idle. **Cause:** one default model for all work. **Fix:** the ladder — local, fast, frontier — with a recorded reason for each rung up.
4. **Symptom:** cost per outcome falls while complaints rise. **Cause:** cheaper models plus a suite nobody runs; you optimised the meter, not the work. **Fix:** read cost beside the eval score and the dead-letter count, never alone.
5. **Symptom:** the ceiling was raised three times this month and never examined. **Cause:** warnings that resolve themselves by fiat. **Fix:** the raise carries a named human and a reason; three raises is a capacity finding, not a budget line.
6. **Symptom:** a retry loop burning a ceiling during an outage. **Cause:** cost without the queue's own valves. **Fix:** the breaker, the ladder and `max_attempts = 5` are cost controls as much as reliability controls.

## Deep Dive & Reference

**Fidelity against overhead.** One row per billed call is honest and cheap; a row per token is honest, expensive, and unreadable. `roundUsd` keeps six decimals so sums do not drift, and the report prints two — the precision lives in the table, the readability in the print. **Ceiling too high against ceiling too low.** A wall nobody can work behind gets routed around, and routed-around spend is untagged spend; a wall set far above normal use throws once a quarter and teaches nobody anything. Set it near observed practice with headroom for one bad day — the default USD 40 against roughly USD 11 weeks like the sample — then tune it after reading, never during. **Local against rented.** A local model's marginal cost is electricity at an estimate, but the box, its updates and its slower tokens are real costs in another currency: latency and capital. Weni's zero-dollar practice is not free, it is *prepaid*, and the honest comparison is per outcome over a month rather than per call over an hour.

Table 11-2. Prices and limits as §13.1 states them.

| Model | Input per 1M | Output per 1M | Notes |
|---|---|---|---|
| `lumen-frontier` | USD 2.50 | USD 10.00 | design judgement, subtle diffs, customer sentences |
| `lumen-fast` | USD 0.30 | USD 1.20 | the default workhorse |
| `lumen-local` | USD 0.00 | USD 0.00 | est. USD 0.02 electricity per 1M; Ollama `qwen3:8b` |

Table 11-3. Fields, codes, commands and thresholds.

| Item | Value |
|---|---|
| `cost_entry` | `cst-####` · `at` · `role_id` · `run_id` · `provider` · `model` · `tokens_in` · `tokens_out` · `usd` · `outcome_key` |
| Target | ≤ **USD 3.20** and ≤ 25 minutes of human time per shipped, gate-passed outcome; median budget 1.6 lumens |
| Ceiling | **USD 40 per day** default · UTC day roll · `SPEND_CEILING_REACHED` at HTTP 429 · CLI exit 1 |
| Env | `LUMEN_MAX_SPEND_USD_PER_DAY` · `LUMEN_PROVIDER_BASE_URL` · `LUMEN_PROVIDER_API_KEY` · `LUMEN_MODEL` · `LUMEN_LOCAL_MODEL` · `LUMEN_DATA_DIR` |
| Functions | `recordUsage` · `dailyTotal` · `costPerOutcome` · `assertCeiling` · `checkCeiling` · `costReport` |
| Surfaces | `lumen cost report` · `lumen cost ceiling` · `GET /api/v1/cost/daily?from=&to=` · `GET /api/v1/cost/outcomes?windowDays=` |

## Do This Before the Next Chapter

1. Decide what an outcome is in your company and list the last eight of them. If you cannot name eight deliverables your customers or your business kept, the metric has nothing to attach to.
2. Attach a number to each of those eight — your best estimate is fine for a first week — and mark the ones that were a second attempt at the same job.
3. Write your price table in one place, with the units per one million tokens, and add the rule that an unpriced model raises rather than bills zero.
4. Set a daily ceiling you could live with during one bad afternoon, then make a call that trips it deliberately and read what the refusal says. Fix the message if it needs a manual.
5. Book the twelve-minute weekly read in your calendar, with the five numbers written at the top of the note, and one action at the bottom. Then keep it through one boring week, which is the week that trains the habit.

::: callout title="Key Concept" type="key"
- Bill per outcome, not per token: an `outcome_key` on every cost row is what turns an invoice into a diagnosis of one specific piece of work.
- The arithmetic stays trivial on purpose — tokens over one million times a published price, held in one table, with unknown models refused rather than guess-priced at zero.
- Route on a ladder you chose: local, then fast, then frontier, with the reason for each rung up recorded and the suite consulted before any rung is moved.
- A ceiling is a control, so it throws. The three legal responses to reaching it are a cheaper model, fewer retries, or a named human raising it with a reason.
- A rising cost line is usually a review you skipped arriving as rework, so read cost beside eval scores, dead-letters and lumens — never alone, never as the only number on the wall.
:::
