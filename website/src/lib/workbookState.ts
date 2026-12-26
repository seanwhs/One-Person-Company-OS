import * as React from 'react';
import { completionSummary, progressActions, readProgress, useProgress, type ProgressState } from '@/lib/progress';
import type { ChecklistGroup, WorksheetPanel } from '@/lib/reader';

/**
 * The workbook's own state layer, kept in `lib/` so both the reader rail and the lab console speak
 * the same keys against the single progress store:
 *
 * - worksheet answers → `fields['wb:panel:<file>#panel-<n>']`
 * - lab ticks         → `labs['wb:<Lab N>']` (or `labs['wb:<file>#<heading-slug>']` for a checklist
 *   whose heading is not a numbered lab)
 *
 * `exportWorkbookJson` is the receipt the workbook keeps asking for: what you ticked, what you
 * wrote, and the score computed from it, as a file you can commit or mail to whoever audits you.
 */

export interface LabDoc {
  file: string;
  title: string;
  section: string;
  number: number;
  minutes: number;
  panels: WorksheetPanel[];
  checklists: ChecklistGroup[];
  headings: string[];
  present: boolean;
}

export const panelFieldKey = (panel: WorksheetPanel): string => `wb:panel:${panel.id}`;
export const labStoreKey = (group: ChecklistGroup): string => `wb:${group.id}`;

export interface LabScorePart {
  label: string;
  value: number;
  hint: string;
}

export interface LabScore {
  total: number;
  band: string;
  bandNote: string;
  parts: LabScorePart[];
  doneItems: number;
  totalItems: number;
  filledPanels: number;
  totalPanels: number;
  programme: number;
}

export function computeLabScore(state: ProgressState, docs: LabDoc[]): LabScore {
  let doneItems = 0;
  let totalItems = 0;
  let filledPanels = 0;
  let totalPanels = 0;
  for (const d of docs) {
    for (const g of d.checklists) {
      const ticked = state.labs[labStoreKey(g)] ?? [];
      totalItems += g.items.length;
      doneItems += g.items.filter((i) => ticked.includes(i.text)).length;
    }
    for (const p of d.panels) {
      totalPanels += 1;
      const value = state.fields[panelFieldKey(p)];
      if (value && value.trim() && value.trim() !== p.body.trim()) filledPanels += 1;
    }
  }

  const reads = docs.map((d) => state.readPct[`book:${d.file}`] ?? 0);
  const readAvg = reads.length ? reads.reduce((a, b) => a + b, 0) / reads.length : 0;
  const challenges = Math.min(100, (state.simChallenges.length / 8) * 100);

  const itemsPct = totalItems ? (doneItems / totalItems) * 100 : 0;
  const panelsPct = totalPanels ? (filledPanels / totalPanels) * 100 : 0;

  const parts: LabScorePart[] = [
    { label: 'Lab items ticked', value: Math.round(itemsPct), hint: totalItems ? `${doneItems} of ${totalItems} items` : 'no checklists synced yet' },
    { label: 'Worksheets written', value: Math.round(panelsPct), hint: totalPanels ? `${filledPanels} of ${totalPanels} panels differ from the printed copy` : 'no panels synced yet' },
    { label: 'Phases read', value: Math.round(readAvg), hint: 'average scroll through the workbook files' },
    { label: 'Sim challenges cleared', value: Math.round(challenges), hint: `${state.simChallenges.length} of 8 Lumen Grid challenges` },
  ];

  const total = Math.round(itemsPct * 0.4 + panelsPct * 0.35 + readAvg * 0.15 + challenges * 0.1);
  const band = total >= 85 ? 'Conductor' : total >= 65 ? 'Operator' : total >= 40 ? 'Builder' : total >= 1 ? 'Apprentice' : 'Not started';
  const bandNote = {
    Conductor: 'Every lab ticked, the worksheets in your own words, evidence exported. Hand it to a second reviewer.',
    Operator: 'You ran the drills and can show outputs. Close the loops a named reviewer would ask about.',
    Builder: 'Mechanical parts done. The failure-mode labs — injection, fire drill, dead-letters — are the ones that change behaviour.',
    Apprentice: 'You started. Do the next lab before the next chapter, not after it.',
    'Not started': 'Nothing stored yet. Lab 0 is a baseline audit of what you own today; it takes twenty minutes.',
  }[band];

  return {
    total,
    band,
    bandNote,
    parts,
    doneItems,
    totalItems,
    filledPanels,
    totalPanels,
    programme: completionSummary(state).total,
  };
}

export function useLabData(docs: LabDoc[]): LabScore {
  const state = useProgress();
  return React.useMemo(() => computeLabScore(state, docs), [state, docs]);
}

export function readProgressSnapshot(): ProgressState {
  return readProgress();
}

/** Scoped reset: drop only the workbook's own namespace from the shared store. */
export function importProgress(current: ProgressState, options: { clearWorkbook?: boolean; clearReading?: boolean }): void {
  const next: ProgressState = {
    ...current,
    labs: options.clearWorkbook ? Object.fromEntries(Object.entries(current.labs).filter(([k]) => !k.startsWith('wb:'))) : { ...current.labs },
    fields: options.clearWorkbook ? Object.fromEntries(Object.entries(current.fields).filter(([k]) => !k.startsWith('wb:'))) : { ...current.fields },
  };
  progressActions.importState(next);
}

export function exportWorkbookJson(docs: LabDoc[]): string {
  const state = readProgress();
  const payload = {
    schema: 'lumen-workbook@1',
    exportedAt: new Date().toISOString(),
    edition: 'Draft Edition',
    author: 'Sean Wong',
    score: computeLabScore(state, docs),
    labs: docs.flatMap((d) =>
      d.checklists.map((g) => {
        const ticked = state.labs[labStoreKey(g)] ?? [];
        return {
          lab: g.id,
          heading: g.heading,
          file: d.file,
          items: g.items.map((i) => ({ item: i.text, done: ticked.includes(i.text), alsoCheckedInBook: i.preDone })),
        };
      }),
    ),
    worksheets: docs.flatMap((d) =>
      d.panels.map((p) => ({
        id: p.id,
        title: p.title,
        file: d.file,
        printed: p.body,
        answer: state.fields[panelFieldKey(p)] ?? '',
        filled: Boolean(state.fields[panelFieldKey(p)] && state.fields[panelFieldKey(p)] !== p.body),
      })),
    ),
    reading: docs.map((d) => ({ file: d.file, pct: state.readPct[`book:${d.file}`] ?? 0 })),
    simChallenges: state.simChallenges,
    simBest: state.simBest,
    badges: state.badges,
  };
  return JSON.stringify(payload, null, 2);
}

/** Which canonical labs the answer-keys chapter actually resolves, from its own headings. */
export function answerKeyLabs(headings: string[]): Set<string> {
  const set = new Set<string>();
  for (const h of headings) {
    const m = /Lab\s+(\d{1,2})/i.exec(h);
    if (m?.[1]) set.add(`Lab ${Number(m[1])}`);
  }
  return set;
}
