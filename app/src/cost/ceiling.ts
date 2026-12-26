import { AppError, ErrorCodes } from '../errors.js';
import { DEFAULT_DAILY_CEILING_USD, type CostStore, dailyTotal, todayKey } from './meter.js';

/**
 * The ceiling is the seatbelt, not the speedometer.
 *
 * `meter.ts` answers "what did we spend?" — this file answers the only question that
 * prevents an invoice-shaped incident: "are we allowed to spend the *next* dollar?"
 * Kai's rule from the book: a spend limit nobody can enforce is a wish. So the number in
 * `.env` (`LUMEN_MAX_SPEND_USD_PER_DAY=40`, §13.1 default USD **40/day**) is checked at a
 * *seam*, in one function, before every billable call: when the day's recorded total has
 * reached the ceiling, `assertCeiling` throws `SPEND_CEILING_REACHED` (§4 error contract,
 * HTTP 429) and the caller does not make the call at all.
 *
 * Two properties worth naming for the dummies:
 *  - **Fail closed.** The throw happens before the provider request, not after the
 *    provider already billed us. Enforcing after the fact is an apology, not a ceiling.
 *  - **Boringly UTC.** Days roll at 00:00 UTC in this whole module; one clock to argue
 *    with, no "whose midnight?" incident tickets at 07:00 local.
 */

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

/** Read-side convenience: the day's total plus the ceiling verdict in one object. */
export interface CeilingCheck {
  day: string;
  spentUsd: number;
  ceilingUsd: number;
  remainingUsd: number;
  reached: boolean;
}

/** Ask nothing, check everything: `lumen cost ceiling`. Does NOT throw; reports. */
export async function checkCeiling(db: CostStore, options: { ceiling?: number } = {}): Promise<CeilingCheck> {
  const ceiling = options.ceiling ?? ceilingFromEnv();
  const day = todayKey(db);
  const spent = await dailyTotal(db, day);
  return {
    day,
    spentUsd: round2(spent),
    ceilingUsd: round2(ceiling),
    remainingUsd: round2(Math.max(0, ceiling - spent)),
    reached: spent >= ceiling,
  };
}

/** Throw-shape used on the billable hot path: `await guardSpend(store)` before any call. */
export async function guardSpend(db: CostStore, options: { ceiling?: number } = {}): Promise<CeilingCheck> {
  const status = await checkCeiling(db, options);
  assertCeiling(status.spentUsd, status.ceilingUsd, status.day);
  return status;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
