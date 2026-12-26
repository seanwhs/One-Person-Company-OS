import {
  COST_TARGET_USD_PER_OUTCOME,
  DEFAULT_DAILY_CEILING_USD,
  MODEL_PRICES,
  dayKey,
  type CostEntryRecord,
  type CostStore,
  roundUsd,
} from './meter.js';
import { checkCeiling, ceilingFromEnv, type CeilingCheck } from './ceiling.js';

/**
 * The table that ends every chapter-11 conversation.
 *
 * "What are we spending?" dies in vibes; "what does one shipped, gate-passed outcome
 * cost, per outcome, last 7 days, against a $3.20 target and a $40/day ceiling" gets a
 * decision. This module renders that decision — `costReport()` for the machine
 * (`lumen cost report --json`), `renderCostReport()` for the human and the terminal
 * (and the same numbers fig-11 prints in Book 1 ch. 11 — they must not drift, §13).
 *
 * Report shape, in words: the day's total and ceiling status; every run-less entry is
 * shown too because untagged spend is the leak people actually have; then the §13.1
 * price table so a reader can recheck any line by hand; then per-outcome rows sorted
 * most-expensive first, each with its model mix (the diagnosis word lives there:
 * "frontier 100%" means route the work down) and a verdict against the target.
 */

export interface CostReportRow {
  outcomeKey: string;
  usd: number;
  formattedUsd: string;
  tokensIn: number;
  tokensOut: number;
  entries: number;
  models: string[];
  frontierShare: number;
  withinTarget: boolean;
  verdict: 'under target' | 'OVER TARGET';
}

export interface CostReport {
  generatedAt: string;
  day: string;
  windowDays: number;
  ceiling: CeilingCheck;
  dailyTotals: Array<{ day: string; usd: number }>;
  untaggedUsd: number;
  prices: typeof MODEL_PRICES;
  targetUsdPerOutcome: number;
  outcomes: CostReportRow[];
  totalUsd: number;
  topLeak: { outcomeKey: string; usd: number; suggestion: string } | null;
}

function fmtUsd(value: number): string {
  return `USD ${value.toFixed(2).padStart(5)}`;
}

/**
 * Assemble the report from the store. `windowDays` counts UTC days inclusive of today;
 * rows aggregate by `outcome_key`, and each row keeps the model mix so the report says
 * *why* the number is what it is, not merely that it is.
 */
export async function costReport(
  db: CostStore,
  windowDays: number = 7,
  options: { ceiling?: number; now?: () => Date } = {},
): Promise<CostReport> {
  const now = options.now ? options.now() : db.now();
  const toDay = dayKey(now.toISOString());
  const fromDay = dayKey(new Date(now.getTime() - (windowDays - 1) * 86_400_000).toISOString());
  const entries = await db.listCostEntries();
  const inWindow = entries.filter((e) => dayKey(e.at) >= fromDay && dayKey(e.at) <= toDay);

  const dailyTotals = new Map<string, number>();
  for (const e of inWindow) {
    dailyTotals.set(dayKey(e.at), roundUsd((dailyTotals.get(dayKey(e.at)) ?? 0) + e.usd));
  }

  let untaggedUsd = 0;
  const rows = new Map<string, CostReportRow & { usdRaw: number }>();
  for (const e of inWindow) {
    if (!e.outcomeKey) {
      untaggedUsd = roundUsd(untaggedUsd + e.usd);
      continue;
    }
    const row =
      rows.get(e.outcomeKey) ??
      {
        outcomeKey: e.outcomeKey,
        usd: 0,
        usdRaw: 0,
        formattedUsd: '',
        tokensIn: 0,
        tokensOut: 0,
        entries: 0,
        models: [],
        frontierShare: 0,
        withinTarget: true,
        verdict: 'under target' as const,
      };
    row.usdRaw += e.usd;
    row.tokensIn += e.tokensIn;
    row.tokensOut += e.tokensOut;
    row.entries += 1;
    if (!row.models.includes(e.model)) row.models.push(e.model);
    rows.set(e.outcomeKey, row);
  }

  const outcomes: CostReportRow[] = [...rows.values()]
    .map((r) => {
      const usd = roundUsd(r.usdRaw);
      const frontierTokens = inWindow
        .filter((e) => e.outcomeKey === r.outcomeKey && e.model === 'lumen-frontier')
        .reduce((s, e) => s + e.tokensIn + e.tokensOut, 0);
      const allTokens = r.tokensIn + r.tokensOut;
      const share = allTokens === 0 ? 0 : Math.round((frontierTokens / allTokens) * 100) / 100;
      return {
        outcomeKey: r.outcomeKey,
        usd,
        formattedUsd: fmtUsd(usd),
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        entries: r.entries,
        models: [...r.models].sort(),
        frontierShare: share,
        withinTarget: usd <= COST_TARGET_USD_PER_OUTCOME,
        verdict: usd <= COST_TARGET_USD_PER_OUTCOME ? ('under target' as const) : ('OVER TARGET' as const),
      };
    })
    .sort((a, b) => b.usd - a.usd || a.outcomeKey.localeCompare(b.outcomeKey));

  const ceiling = await checkCeiling(db, { ceiling: options.ceiling ?? ceilingFromEnvSafe() });
  const totalUsd = roundUsd(outcomes.reduce((s, r) => s + r.usd, 0) + untaggedUsd);
  const top = outcomes[0];
  const topLeak =
    top && !top.withinTarget
      ? {
          outcomeKey: top.outcomeKey,
          usd: top.usd,
          suggestion:
            top.frontierShare >= 0.5
              ? `route ${top.outcomeKey} from lumen-frontier to lumen-fast for draft passes; keep frontier for the final gate only`
              : `inspect retry counts and prompt sizes for ${top.outcomeKey}; the money is in volume, not model choice`,
        }
      : null;

  return {
    generatedAt: now.toISOString(),
    day: toDay,
    windowDays,
    ceiling,
    dailyTotals: [...dailyTotals.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, usd]) => ({ day, usd })),
    untaggedUsd,
    prices: MODEL_PRICES,
    targetUsdPerOutcome: COST_TARGET_USD_PER_OUTCOME,
    outcomes,
    totalUsd,
    topLeak,
  };
}

function ceilingFromEnvSafe(): number | undefined {
  try {
    return ceilingFromEnv();
  } catch {
    return DEFAULT_DAILY_CEILING_USD;
  }
}

/** The terminal table — what `lumen cost report` prints without `--json`. */
export function renderCostReport(report: CostReport): string {
  const lines: string[] = [];
  lines.push(`Cost report — ${report.day} (window ${report.windowDays} day(s), UTC)`);
  lines.push(
    `ceiling: ${report.ceiling.reached ? 'REACHED' : 'ok'}  spent ${fmtUsd(report.ceiling.spentUsd)} of ${fmtUsd(report.ceiling.ceilingUsd)}  remaining ${fmtUsd(report.ceiling.remainingUsd)}`,
  );
  lines.push('');
  lines.push('| outcome                       | USD    | target   | tokens in/out      | model mix                | verdict      |');
  lines.push('|-------------------------------|--------|----------|--------------------|--------------------------|--------------|');
  for (const row of report.outcomes) {
    const cells = [
      row.outcomeKey.padEnd(28),
      row.usd.toFixed(2).padStart(5),
      COST_TARGET_USD_PER_OUTCOME.toFixed(2).padStart(7),
      `${row.tokensIn.toLocaleString('en-US')}/${row.tokensOut.toLocaleString('en-US')}`.padEnd(19),
      row.models.join('+').padEnd(25),
      row.verdict.padEnd(13),
    ];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push('');
  lines.push(`untagged spend: ${fmtUsd(report.untaggedUsd)}   window total: ${fmtUsd(report.totalUsd)}`);
  if (report.untaggedUsd > 0) {
    lines.push('note: untagged spend has no outcome_key — tag it or delete the caller that made it.');
  }
  if (report.topLeak) {
    lines.push(`fix first: ${report.topLeak.outcomeKey} at ${fmtUsd(report.topLeak.usd)} — ${report.topLeak.suggestion}`);
  } else {
    lines.push('fix first: nothing over target. Keep the boring week.');
  }
  lines.push('');
  lines.push('prices (§13.1, sample data):');
  for (const [model, price] of Object.entries(report.prices)) {
    lines.push(
      `  ${model.padEnd(15)} in ${price.inputUsdPerMillion.toFixed(2)} / out ${price.outputUsdPerMillion.toFixed(2)} per 1M${price.electricityUsdPerMillion !== undefined ? ` + electricity est. ${price.electricityUsdPerMillion.toFixed(2)}/1M` : ''}`,
    );
  }
  return lines.join('\n');
}

/** Keep the record type import honest for consumers that re-type JSON payloads. */
export type { CostEntryRecord };
