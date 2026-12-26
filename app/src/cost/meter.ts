import { AppError, ErrorCodes } from '../errors.js';

/**
 * Every dollar the agents spend, counted at one place, at the §13.1 prices.
 *
 * Jargon, plainly: a *token* is the small text chunk models read and write (~4 Latin
 * characters); providers bill per 1M tokens in and out. A *cost meter* turns each agent
 * run's token counts into USD the moment it finishes, so money becomes a number you can
 * watch during the day instead of a shock on the invoice at the end of it. Damian Koh
 * sells "velocity"; the meter is what shows velocity was $9 an outcome.
 *
 * Prices (ECOSYSTEM-SPEC §13.1 — sample data, quote exactly, adjust in one place):
 *   lumen-frontier  $2.50 in / $10.00 out per 1M tokens
 *   lumen-fast      $0.30 in / $1.20 out per 1M tokens
 *   lumen-local     $0.00 / $0.00 (Ollama qwen3:8b), est. $0.02 electricity per 1M tokens
 *
 * The meter is honest about its own limits: unknown models raise `VALIDATION_FAILED`
 * rather than silently billing $0, and totals are rounded only at the last step so
 * `dailyTotal` matches what `recordUsage` stored, cent for cent.
 */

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

export interface UsageInput {
  /** ISO-8601 UTC; default: store's clock now. */
  at?: string;
  /** `rol-#` that spent it (§13.2). */
  roleId?: string;
  /** `run-####` this usage belongs to, when there is one. */
  runId?: string;
  /** `openai-compatible`, `ollama`, `fake-test`, ... */
  provider: string;
  /** Key of MODEL_PRICES. */
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** The outcome this spend served: `feature-badge-v2`, `incident-postmortem`, ... */
  outcomeKey?: string;
}

/** One row of `cost_entry` (§5), camelCased. */
export interface CostEntryRecord {
  /** `cst-0001` (§4.3 prefix). */
  id: string;
  at: string;
  roleId: string | null;
  runId: string | null;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** USD, computed from §13.1 prices at record time; 6-dp precision kept. */
  usd: number;
  outcomeKey: string | null;
}

/** Data port; `fake.ts` style: tests and the CLI-memory engine implement this in a Map. */
export interface CostStore {
  now(): Date;
  /** Optional identity source; the default is the process-local `newCostId()` (see below). */
  nextId?(): string | Promise<string>;
  addCostEntry(entry: CostEntryRecord): Promise<void>;
  listCostEntries(): Promise<CostEntryRecord[]>;
}

/** Money, quantised — one rounding rule for the whole module. */
export function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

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

let costSerial = 0;

/** `cst-0001`, `cst-0002`, … (test-visible counter, mirrors newTicketId's trick). */
export function newCostId(): string {
  costSerial = (costSerial + 1) % 10000;
  return `cst-${String(costSerial).padStart(4, '0')}`;
}

/** The numeric tail of a `cst-####` id; 0 for anything that is not one. Used to continue a book. */
export function costIdSerial(id: string): number {
  const tail = id.slice(id.lastIndexOf('-') + 1);
  const n = Number(tail);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Format a serial back into the §4.3 shape, staying inside the four-digit field. */
export function costIdForSerial(serial: number): string {
  const wrapped = ((Math.max(1, Math.trunc(serial)) - 1) % 10000) + 1;
  return `cst-${String(wrapped).padStart(4, '0')}`;
}

/**
 * Record one usage event and return the money it cost. This is the ONLY sanctioned way
 * spend enters Lumen; routes and commands call it, and it computes USD itself so no
 * caller can "estimate" a number into evidence.
 */
export async function recordUsage(db: CostStore, entry: UsageInput): Promise<CostEntryRecord> {
  const at = entry.at ?? db.now().toISOString();
  const record: CostEntryRecord = {
    id: db.nextId ? await db.nextId() : newCostId(),
    at,
    roleId: entry.roleId ?? null,
    runId: entry.runId ?? null,
    provider: entry.provider,
    model: entry.model,
    tokensIn: entry.tokensIn,
    tokensOut: entry.tokensOut,
    usd: usdForTokens(entry.model, entry.tokensIn, entry.tokensOut),
    outcomeKey: entry.outcomeKey ?? null,
  };
  await db.addCostEntry(record);
  return record;
}

/** UTC day key (`YYYY-MM-DD`) for an ISO timestamp. Day maths is always UTC in Lumen. */
export function dayKey(at: string): string {
  return at.slice(0, 10);
}

/** `YYYY-MM-DD` for the store's "now", UTC. */
export function todayKey(db: CostStore): string {
  return dayKey(db.now().toISOString());
}

/** Sum of `usd` recorded on one UTC day. `day` = `YYYY-MM-DD`. */
export async function dailyTotal(db: CostStore, day: string): Promise<number> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new RangeError(`dailyTotal: day must be YYYY-MM-DD, got "${day}"`);
  }
  const entries = await db.listCostEntries();
  return roundUsd(entries.filter((e) => dayKey(e.at) === day).reduce((sum, e) => sum + e.usd, 0));
}

export interface OutcomeCost {
  outcomeKey: string;
  usd: number;
  tokensIn: number;
  tokensOut: number;
  entries: number;
  /** Models used, sorted; the mix is the diagnosis ("100 % frontier" = fixable). */
  models: string[];
  /** Spend-only roll-up excludes usage with no outcome tag so nothing double-counts. */
  withinTarget: boolean;
}

/**
 * Cost per outcome over the trailing `windowDays` — the number that decides whether the
 * practice is working (Book 1 ch. 11). Outcomes are keyed by `outcome_key` on each entry;
 * untaged spend is reported separately, never lost.
 */
export async function costPerOutcome(
  db: CostStore,
  windowDays: number,
  options: { now?: () => Date } = {},
): Promise<{ windowDays: number; fromDay: string; toDay: string; outcomes: OutcomeCost[]; untaggedUsd: number; totalUsd: number }> {
  if (!Number.isFinite(windowDays) || windowDays <= 0) {
    throw new RangeError('windowDays must be > 0');
  }
  const now = options.now ? options.now() : db.now();
  const fromMs = now.getTime() - (windowDays - 1) * 86_400_000;
  const fromDay = dayKey(new Date(fromMs).toISOString());
  const toDay = dayKey(now.toISOString());
  const entries = await db.listCostEntries();
  const inWindow = entries.filter((e) => {
    const d = dayKey(e.at);
    return d >= fromDay && d <= toDay;
  });

  const byOutcome = new Map<string, OutcomeCost>();
  let untaggedUsd = 0;
  for (const e of inWindow) {
    if (!e.outcomeKey) {
      untaggedUsd = roundUsd(untaggedUsd + e.usd);
      continue;
    }
    const row =
      byOutcome.get(e.outcomeKey) ??
      { outcomeKey: e.outcomeKey, usd: 0, tokensIn: 0, tokensOut: 0, entries: 0, models: [], withinTarget: true };
    row.usd = roundUsd(row.usd + e.usd);
    row.tokensIn += e.tokensIn;
    row.tokensOut += e.tokensOut;
    row.entries += 1;
    if (!row.models.includes(e.model)) row.models.push(e.model);
    byOutcome.set(e.outcomeKey, row);
  }
  const outcomes = [...byOutcome.values()]
    .map((r) => ({ ...r, models: [...r.models].sort(), withinTarget: r.usd <= COST_TARGET_USD_PER_OUTCOME }))
    .sort((a, b) => b.usd - a.usd || a.outcomeKey.localeCompare(b.outcomeKey));
  const totalUsd = roundUsd(outcomes.reduce((s, r) => s + r.usd, 0) + untaggedUsd);
  return { windowDays, fromDay, toDay, outcomes, untaggedUsd, totalUsd };
}

/** The in-memory engine: tests, `--engine memory` CLI demos, the portal's offline mode. */
export function createInMemoryCostStore(clock?: () => Date): CostStore & { entries: CostEntryRecord[] } {
  const entries: CostEntryRecord[] = [];
  return {
    entries,
    now: clock ?? (() => new Date()),
    // Identity continues from the highest id this store already holds, so two stores in one
    // process never claim the same `cst-####` and a test's ids are reproducible.
    nextId(): string {
      const highest = entries.reduce((max, e) => Math.max(max, costIdSerial(e.id)), 0);
      return costIdForSerial(highest + 1);
    },
    async addCostEntry(entry): Promise<void> {
      entries.push({ ...entry });
    },
    async listCostEntries(): Promise<CostEntryRecord[]> {
      return entries.map((e) => ({ ...e }));
    },
  };
}
