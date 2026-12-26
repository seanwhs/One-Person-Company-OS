import type { EvalResultRow } from './score.js';

/**
 * Drift is change without a story.
 *
 * *Model drift* (Book 1 ch. 10; attacker model A4 in §13.1): the provider updates the
 * model, nothing fails, and quietly ten answers are now different. `detectDrift(baseline,
 * current)` is the machine that notices — and, critically, distinguishes **logged**
 * change from **unlogged** change, because the practice is not "never change" but
 * "never change without a logged reason". Same question, same verdict, different answer
 * hash, no change reason in the run metadata: that is the definition of silent drift,
 * and the release gate must treat it as one.
 *
 * Inputs are two `SuiteRun` objects from `runner.ts` (baseline = last shipped run,
 * current = today's run). The comparison is by `case_key`; rows are matched per case.
 * Jargon, plain: a *baseline* is simply "the answers we shipped with, frozen", and this
 * function is a diff — line by line, hash by hash — between two snapshots of the exam.
 */

export interface DriftCase {
  case_key: string;
  category: EvalResultRow['category'];
  verdictFrom: 'pass' | 'fail';
  verdictTo: 'pass' | 'fail';
  answerHashFrom: string;
  answerHashTo: string;
  changedContent: boolean;
  /** pass→fail. */
  regressed: boolean;
  /** fail→pass. */
  improved: boolean;
}

export interface DriftReport {
  at: string;
  baselineModel: string;
  currentModel: string;
  modelChanged: boolean;
  casesCompared: number;
  changed: DriftCase[];
  regressions: number;
  improvements: number;
  unloggedChanges: number;
  /** Cases present in only one of the runs (added/retired questions). */
  oneSided: Array<{ case_key: string; onlyIn: 'baseline' | 'current' }>;
  decision: 'ship' | 'block';
  summary: string;
}

/** Side describing a run to `detectDrift`; SuiteRun satisfies it structurally. */
export interface RunLike {
  model: string;
  ranAt: string;
  changeReason: string | null;
  results: EvalResultRow[];
}

/**
 * The diff itself. Pure and deterministic: sorted by case_key, so the same two runs
 * always produce a byte-identical report (the drift board on Vera's wall is a
 * *comparison of reports*, and comparisons must not wiggle).
 */
export function detectDrift(baseline: RunLike, current: RunLike): DriftReport {
  const base = new Map(baseline.results.map((r) => [r.case_key, r]));
  const cur = new Map(current.results.map((r) => [r.case_key, r]));

  const changed: DriftCase[] = [];
  const oneSided: DriftReport['oneSided'] = [];
  let regressions = 0;
  let improvements = 0;

  for (const key of [...base.keys()].sort()) {
    const b = base.get(key);
    const c = cur.get(key);
    if (!b || !c) {
      oneSided.push({ case_key: key, onlyIn: c ? 'current' : 'baseline' });
      continue;
    }
    const changedContent = b.answer_sha256 !== c.answer_sha256;
    const regressed = b.verdict === 'pass' && c.verdict === 'fail';
    const improved = b.verdict === 'fail' && c.verdict === 'pass';
    if (regressed) regressions += 1;
    if (improved) improvements += 1;
    if (changedContent || regressed || improved) {
      changed.push({
        case_key: key,
        category: c.category,
        verdictFrom: b.verdict,
        verdictTo: c.verdict,
        answerHashFrom: b.answer_sha256,
        answerHashTo: c.answer_sha256,
        changedContent,
        regressed,
        improved,
      });
    }
  }
  for (const key of [...cur.keys()].sort()) {
    if (!base.has(key)) oneSided.push({ case_key: key, onlyIn: 'current' });
  }

  const modelChanged = baseline.model !== current.model;
  const changeLogged = current.changeReason !== null && current.changeReason.trim().length > 0;
  const unloggedChanges = changed.filter((d) => d.changedContent).length > 0 && !changeLogged
    ? changed.filter((d) => d.changedContent).length
    : 0;

  const contentChanges = changed.filter((d) => d.changedContent).length;
  const decision: DriftReport['decision'] =
    regressions > 0 || unloggedChanges > 0 ? 'block' : 'ship';

  const summaryBits = [
    `${contentChanges} answer(s) changed`,
    `${regressions} regression(s)`,
    `${improvements} improvement(s)`,
    modelChanged ? `model ${baseline.model} → ${current.model}` : `model unchanged (${current.model})`,
    changeLogged ? `change reason logged: "${current.changeReason}"` : 'no change reason logged',
  ];
  const summary =
    decision === 'ship'
      ? `drift check: passable — ${summaryBits.join('; ')}`
      : `drift BLOCKED — ${summaryBits.join('; ')}`;

  return {
    at: current.ranAt,
    baselineModel: baseline.model,
    currentModel: current.model,
    modelChanged,
    casesCompared: Math.min(base.size, cur.size),
    changed,
    regressions,
    improvements,
    unloggedChanges,
    oneSided,
    decision,
    summary,
  };
}

/** Rendering for the console and the drift board export. */
export function formatDrift(report: DriftReport): string {
  const lines = [report.summary, `decision: ${report.decision}`];
  for (const d of report.changed) {
    lines.push(
      `  ${d.case_key} (${d.category}) ${d.verdictFrom}→${d.verdictTo}${d.changedContent ? ' content-differs' : ''}${d.regressed ? ' REGRESSION' : ''}${d.improved ? ' improvement' : ''}`,
    );
  }
  for (const o of report.oneSided) {
    lines.push(`  ${o.case_key} only in ${o.onlyIn} run`);
  }
  return lines.join('\n');
}
