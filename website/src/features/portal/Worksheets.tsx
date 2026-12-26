import * as React from 'react';
import { Check, RotateCcw, Save, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { ProgressRing } from '@/components/ui/progress';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import { progressActions, useProgress } from '@/lib/progress';
import type { ChecklistGroup, WorksheetPanel } from '@/lib/reader';
import { labStoreKey, panelFieldKey } from '@/lib/workbookState';
import './reader.css';

/**
 * The interactive half of the workbook. Book 2 is written with `::: panel` worksheets and
 * `- [ ]` lab items (spec §8); this turns those same constructs into fields and checkboxes in
 * IndexedDB-free localStorage, keyed so the reader rail, the lab console and the home dashboard
 * all read one store. Keys: `wb:panel:<file>#panel-<n>` for text, `wb:<lab id>` for checklists.
 */

export function PanelEditor({ panel }: { panel: WorksheetPanel }) {
  const progress = useProgress();
  const saved = progress.fields[panelFieldKey(panel)];
  const initial = saved ?? panel.body;
  const [value, setValue] = React.useState(initial);
  const [dirty, setDirty] = React.useState(false);
  const [savedAt, setSavedAt] = React.useState(false);

  // Keep the field in step with the store when another surface writes the same key.
  React.useEffect(() => {
    if (!dirty) setValue(saved ?? panel.body);
  }, [saved, panel.body, dirty]);

  React.useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => {
      progressActions.setField(panelFieldKey(panel), value);
      setDirty(false);
      setSavedAt(true);
      window.setTimeout(() => setSavedAt(false), 1200);
    }, 420);
    return () => window.clearTimeout(t);
  }, [value, dirty]);

  const blank = value.trim().length === 0;
  const untouched = value === panel.body;
  const rows = Math.max(5, Math.min(14, panel.body.split('\n').length + 2));

  return (
    <div className="rounded-md border bg-card/70">
      <div className="flex items-start justify-between gap-2 border-b bg-muted/40 px-3 py-2">
        <p className="flex min-w-0 items-center gap-2">
          <SquarePen className="size-3.5 shrink-0 text-accent" aria-hidden />
          <span className="rule-label truncate text-[10.5px]" title={panel.title}>
            {panel.title}
          </span>
        </p>
        <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground">
          {savedAt ? (
            <span className="save-blip flex items-center gap-1 text-secondary">
              <Check className="size-3" /> saved
            </span>
          ) : dirty ? (
            <span className="flex items-center gap-1">
              <Save className="size-3" /> typing…
            </span>
          ) : (
            `${value.length} chars`
          )}
        </span>
      </div>
      <Textarea
        value={value}
        rows={rows}
        aria-label={`Worksheet answer: ${panel.title}`}
        onChange={(e) => {
          setValue(e.target.value);
          setDirty(true);
        }}
        onBlur={() => {
          if (dirty) {
            progressActions.setField(panelFieldKey(panel), value);
            setDirty(false);
          }
        }}
        className="min-h-24 rounded-none border-0 bg-transparent text-[12.5px] leading-relaxed shadow-none focus-visible:ring-0"
      />
      <div className="flex items-center justify-between gap-2 border-t px-3 py-1.5 text-[10.5px] text-muted-foreground">
        <span aria-live="polite">{dirty ? 'Autosaving…' : blank ? 'Blank — the panel is yours to fill' : 'Stored on this device'}</span>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-[10.5px] font-normal"
          disabled={untouched}
          onClick={() => {
            setValue(panel.body);
            setDirty(false);
            progressActions.setField(panelFieldKey(panel), panel.body);
          }}
        >
          <RotateCcw className="size-3" />
          Restore the printed panel
        </Button>
      </div>
    </div>
  );
}

export function LabChecklist({ group, tone = 'jade' }: { group: ChecklistGroup; tone?: 'jade' | 'terracotta' | 'ochre' }) {
  const progress = useProgress();
  const done = progress.labs[labStoreKey(group)] ?? [];
  const total = group.items.length;
  const checked = group.items.filter((i) => done.includes(i.text)).length;
  const value = total ? Math.round((checked / total) * 100) : 0;
  const toneClass = { jade: 'text-secondary', terracotta: 'text-primary', ochre: 'text-accent' }[tone];

  return (
    <div className="rounded-md border bg-card/70">
      <div className="flex items-center justify-between gap-3 border-b px-3 py-2">
        <div className="min-w-0">
          <p className={cn('rule-label truncate text-[10.5px]', toneClass)} title={group.heading}>
            {group.label}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            {checked}/{total} ticked
          </p>
        </div>
        <span className={cn('shrink-0', toneClass)}>
          <ProgressRing value={value} size={38} stroke={3.5} label={`${group.label} ${value}% complete`} />
        </span>
      </div>
      <ul className="divide-y">
        {group.items.map((item) => {
          const id = `${labStoreKey(group)}::${item.text}`;
          const isDone = done.includes(item.text);
          return (
            <li key={id}>
              <label htmlFor={id} className="flex cursor-pointer items-start gap-2.5 px-3 py-2 text-[12.5px] leading-snug transition-colors hover:bg-muted/60">
                <input
                  id={id}
                  type="checkbox"
                  checked={isDone}
                  onChange={() => progressActions.toggleChecklistItem(labStoreKey(group), item.text)}
                  className="mt-0.5 size-3.5 shrink-0 accent-[var(--terracotta)]"
                />
                <span className={cn(isDone ? 'text-muted-foreground line-through decoration-muted-foreground/50' : 'text-foreground')}>
                  {item.text}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function ChecklistSummary({ groups }: { groups: ChecklistGroup[] }) {
  const progress = useProgress();
  const totals = groups.reduce(
    (acc, g) => {
      const done = progress.labs[labStoreKey(g)] ?? [];
      const checked = g.items.filter((i) => done.includes(i.text)).length;
      return { done: acc.done + checked, total: acc.total + g.items.length, groups: acc.groups + 1 };
    },
    { done: 0, total: 0, groups: 0 },
  );
  return (
    <Tip content={`${totals.done} of ${totals.total} lab items ticked across ${totals.groups} checklists in this file`}>
      <span className="inline-flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
        <span className={cn('tabular-nums', totals.done === totals.total && totals.total > 0 ? 'text-secondary' : '')}>
          {totals.done}/{totals.total}
        </span>
        items
      </span>
    </Tip>
  );
}

export function panelIsFilled(panel: WorksheetPanel, fields: Record<string, string>): boolean {
  const value = fields[panelFieldKey(panel)];
  return Boolean(value && value.trim() && value.trim() !== panel.body.trim());
}
