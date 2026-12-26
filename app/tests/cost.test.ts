import { describe, expect, it } from 'vitest';
import {
  COST_TARGET_USD_PER_OUTCOME,
  DEFAULT_DAILY_CEILING_USD,
  MODEL_PRICES,
  createInMemoryCostStore,
  dailyTotal,
  dayKey,
  costPerOutcome,
  newCostId,
  priceFor,
  recordUsage,
  usdForTokens,
} from '../src/cost/meter.js';
import { assertCeiling, ceilingFromEnv, checkCeiling, guardSpend } from '../src/cost/ceiling.js';
import { costReport, renderCostReport } from '../src/cost/report.js';
import { DEMO_WEEK, withDemoEntries } from '../src/commands/cost.js';
import { AppError, ErrorCodes } from '../src/errors.js';

/**
 * Money, counted once, at the §13.1 prices (Book 1 ch. 11, fig-11, Lab 10).
 *
 * What this suite pins down is not arithmetic for its own sake — it is the four promises
 * the cost module makes to a one-person company:
 *   1. every dollar comes from a *published* price row, never from a caller's estimate;
 *   2. a day is a UTC day, so "what did we spend on Friday" has one answer;
 *   3. spend is attributable to an outcome, or it is shown as untagged — never lost;
 *   4. the ceiling stops the call BEFORE the provider bills us (fail closed).
 * The demo week in `src/commands/cost.ts` is sample data, and its `usd` fields are
 * re-derived from token counts here, so a hand-edited number fails the suite rather than
 * reaching a chapter, a dashboard, or an invoice.
 */

describe('the §13.1 price table', () => {
  it('carries exactly the canonical prices, quoted verbatim', () => {
    expect(MODEL_PRICES['lumen-frontier']).toEqual({ inputUsdPerMillion: 2.5, outputUsdPerMillion: 10.0 });
    expect(MODEL_PRICES['lumen-fast']).toEqual({ inputUsdPerMillion: 0.3, outputUsdPerMillion: 1.2 });
    expect(MODEL_PRICES['lumen-local']).toEqual({
      inputUsdPerMillion: 0,
      outputUsdPerMillion: 0,
      electricityUsdPerMillion: 0.02,
    });
    expect(COST_TARGET_USD_PER_OUTCOME).toBe(3.2);
    expect(DEFAULT_DAILY_CEILING_USD).toBe(40);
  });

  it('does one millionth of the maths, in the open', () => {
    // 1.8M in × $2.50 + 400k out × $10.00
    expect(usdForTokens('lumen-frontier', 1_800_000, 400_000)).toBe(8.5);
    // 1.2M in × $0.30 + 600k out × $1.20
    expect(usdForTokens('lumen-fast', 1_200_000, 600_000)).toBe(1.08);
    // local is free at the meter and costs electricity: 2M tokens × $0.02 / 1M
    expect(usdForTokens('lumen-local', 1_000_000, 1_000_000)).toBe(0.04);
    expect(usdForTokens('lumen-fast', 0, 0)).toBe(0);
  });

  it('refuses to invent a price for a model it has never been told about', () => {
    let caught: unknown;
    try {
      usdForTokens('lumen-cheap-and-chatty', 10, 10);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe(ErrorCodes.VALIDATION_FAILED);
    expect((caught as AppError).details['known']).toEqual(['lumen-frontier', 'lumen-fast', 'lumen-local']);
    expect(() => priceFor('gpt-whatever')).toThrow(AppError);
  });

  it('rejects impossible token counts instead of printing nonsense money', () => {
    expect(() => usdForTokens('lumen-fast', -1, 0)).toThrow(RangeError);
    expect(() => usdForTokens('lumen-fast', Number.NaN, 0)).toThrow(RangeError);
  });
});

describe('recordUsage: the only door money enters through', () => {
  it('computes usd itself and stamps a cst-#### id', async () => {
    const store = createInMemoryCostStore(() => new Date('2026-01-08T02:00:00.000Z'));
    const record = await recordUsage(store, {
      provider: 'openai-compatible',
      model: 'lumen-fast',
      tokensIn: 420_000,
      tokensOut: 96_000,
      outcomeKey: 'feature-badge-v2',
      roleId: 'rol-2',
      runId: 'run-0101',
    });
    expect(record.id).toMatch(/^cst-\d{4}$/);
    expect(record.usd).toBe(0.2412);
    expect(record.at).toBe('2026-01-08T02:00:00.000Z');
    expect(store.entries).toHaveLength(1);
  });

  it('a caller cannot smuggle a number in, and later mutation cannot rewrite the row', async () => {
    const store = createInMemoryCostStore(() => new Date('2026-01-08T02:00:00.000Z'));
    const record = await recordUsage(store, {
      // `usd` is deliberately absent from UsageInput: money is derived, never declared.
      provider: 'fake-test',
      model: 'lumen-fast',
      tokensIn: 1_000,
      tokensOut: 1_000,
    } as Parameters<typeof recordUsage>[1]);
    record.usd = 9999;
    expect(store.entries[0]?.usd).toBe(0.0015);
    const untagged = store.entries[0];
    expect(untagged?.outcomeKey).toBeNull();
    expect(newCostId()).toMatch(/^cst-\d{4}$/);
  });
});

describe('days are UTC days', () => {
  it('dayKey slices the ISO stamp; totals do not leak across midnight', async () => {
    expect(dayKey('2026-01-08T23:59:59.000Z')).toBe('2026-01-08');
    expect(dayKey('2026-01-09T00:00:01.000Z')).toBe('2026-01-09');
    const store = createInMemoryCostStore();
    await recordUsage(store, { at: '2026-01-08T23:59:00.000Z', provider: 'cli', model: 'lumen-fast', tokensIn: 1_000_000, tokensOut: 0 });
    await recordUsage(store, { at: '2026-01-09T00:01:00.000Z', provider: 'cli', model: 'lumen-fast', tokensIn: 1_000_000, tokensOut: 0 });
    expect(await dailyTotal(store, '2026-01-08')).toBe(0.3);
    expect(await dailyTotal(store, '2026-01-09')).toBe(0.3);
    await expect(dailyTotal(store, '8/1/2026')).rejects.toBeInstanceOf(RangeError);
  });
});

describe('cost per outcome, and the untagged leak', () => {
  it('groups by outcome_key, sorts by money, and reports untagged spend separately', async () => {
    const store = createInMemoryCostStore(() => new Date('2026-01-08T09:00:00.000Z'));
    store.entries.push(...DEMO_WEEK.map((e) => ({ ...e })));
    await recordUsage(store, { provider: 'cli', model: 'lumen-fast', tokensIn: 4_000_000, tokensOut: 0 });
    const result = await costPerOutcome(store, 7);
    expect(result.fromDay).toBe('2026-01-02');
    expect(result.toDay).toBe('2026-01-08');
    expect(result.outcomes[0]?.outcomeKey).toBe('refund-macro-rework');
    expect(result.outcomes[0]?.usd).toBe(8.55);
    expect(result.outcomes[0]?.models).toEqual(['lumen-frontier']);
    expect(result.outcomes[0]?.withinTarget).toBe(false);
    expect(result.untaggedUsd).toBe(1.2);
    expect(result.totalUsd).toBe(11.95296);
    expect(result.outcomes.filter((o) => !o.withinTarget)).toHaveLength(1);
  });

  it('a window that ends before the data excludes it entirely', async () => {
    const store = createInMemoryCostStore(() => new Date('2026-03-01T00:00:00.000Z'));
    store.entries.push({ ...DEMO_WEEK[0]! });
    const result = await costPerOutcome(store, 7);
    expect(result.outcomes).toHaveLength(0);
    expect(result.totalUsd).toBe(0);
    await expect(costPerOutcome(store, 0)).rejects.toBeInstanceOf(RangeError);
  });
});

describe('the ceiling is a seatbelt: it stops the call, not the invoice', () => {
  it('assertCeiling throws exactly at the limit, in the §4 error shape', () => {
    expect(() => assertCeiling(39.99, 40)).not.toThrow();
    let caught: unknown;
    try {
      assertCeiling(40, 40, '2026-01-08');
    } catch (error) {
      caught = error;
    }
    const e = caught as AppError;
    expect(e).toBeInstanceOf(AppError);
    expect(e.code).toBe(ErrorCodes.SPEND_CEILING_REACHED);
    expect(e.status).toBe(429);
    expect(e.isPolicyBlock).toBe(true); // exit 1, not exit 2: the system refused on purpose
    expect(e.details).toEqual({ total_usd: 40, ceiling_usd: 40, day: '2026-01-08' });
    expect(() => assertCeiling(41, 40)).toThrow(/No more billable calls today/);
  });

  it('the ceiling comes from the environment, defaults to $40, and rejects nonsense', () => {
    expect(ceilingFromEnv({})).toBe(40);
    expect(ceilingFromEnv({ LUMEN_MAX_SPEND_USD_PER_DAY: '' })).toBe(40);
    expect(ceilingFromEnv({ LUMEN_MAX_SPEND_USD_PER_DAY: '12.5' })).toBe(12.5);
    expect(() => ceilingFromEnv({ LUMEN_MAX_SPEND_USD_PER_DAY: '0' })).toThrow(AppError);
    expect(() => ceilingFromEnv({ LUMEN_MAX_SPEND_USD_PER_DAY: 'forty' })).toThrow(AppError);
  });

  it('guardSpend blocks the 41st dollar without recording it', async () => {
    const store = createInMemoryCostStore(() => new Date('2026-01-08T09:00:00.000Z'));
    await recordUsage(store, { provider: 'cli', model: 'lumen-fast', tokensIn: 100_000, tokensOut: 10_000 });
    const before = store.entries.length;
    await expect(guardSpend(store, { ceiling: 0.01 })).rejects.toBeInstanceOf(AppError);
    expect(store.entries).toHaveLength(before);
    const status = await checkCeiling(store, { ceiling: 40 });
    expect(status).toEqual({
      day: '2026-01-08',
      spentUsd: 0.04,
      ceilingUsd: 40,
      remainingUsd: 39.96,
      reached: false,
    });
  });
});

describe('the report a human reads (fig-11, and the same numbers in ch. 11)', () => {
  it('prices every demo row from its tokens — nobody hand-typed money into sample data', () => {
    expect(DEMO_WEEK).toHaveLength(14);
    const ids = new Set(DEMO_WEEK.map((e) => e.id));
    expect(ids.size).toBe(14);
    for (const row of DEMO_WEEK) {
      expect(row.usd, row.id).toBe(usdForTokens(row.model, row.tokensIn, row.tokensOut));
      expect(row.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }
  });

  it('totals the week, names the leak first, and prints the suggestion that fixes it', async () => {
    const store = withDemoEntries();
    store.seed(DEMO_WEEK);
    const report = await costReport(store, 7, { ceiling: 40 });
    if (!report.topLeak) throw new Error('the sample week must contain a leak to fix');
    expect(report.day).toBe('2026-01-08');
    expect(report.totalUsd).toBe(10.75296);
    expect(report.untaggedUsd).toBe(0);
    expect(report.outcomes.map((o) => o.outcomeKey)).toEqual([
      'refund-macro-rework',
      'incident-postmortem',
      'feature-badge-v2',
      'queue-runbook',
      'eval-gq-2026-01',
      'citation-gate-tests',
      'weekly-newsletter-draft',
    ]);
    expect(report.ceiling).toEqual({
      day: '2026-01-08',
      spentUsd: 10.75,
      ceilingUsd: 40,
      remainingUsd: 29.25,
      reached: false,
    });
    expect(report.topLeak.outcomeKey).toBe('refund-macro-rework');
    expect(report.topLeak.usd).toBe(8.55);
    expect(report.topLeak.suggestion).toContain('route refund-macro-rework from lumen-frontier');

    const text = renderCostReport(report);
    expect(text).toContain('Cost report — 2026-01-08');
    expect(text).toContain('OVER TARGET');
    expect(text).toContain('fix first: refund-macro-rework');
    expect(text).toContain('lumen-local     in 0.00 / out 0.00 per 1M + electricity est. 0.02/1M');
  });

  it('an empty ledger reports a clean boring week rather than dividing by zero', async () => {
    const store = createInMemoryCostStore(() => new Date('2026-01-08T09:00:00.000Z'));
    const report = await costReport(store, 7, { ceiling: 40 });
    expect(report.outcomes).toEqual([]);
    expect(report.totalUsd).toBe(0);
    expect(report.topLeak).toBeNull();
    expect(renderCostReport(report)).toContain('fix first: nothing over target. Keep the boring week.');
  });
});
