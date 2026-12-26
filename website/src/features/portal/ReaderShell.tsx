import * as React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CaseLower, List, Minus, Plus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Tip } from '@/components/ui/tooltip';
import { cn } from '@/lib/cn';
import type { Measure } from '@/lib/reader';
import { Kbd } from './Chrome';
import './reader.css';

/**
 * The chrome every long-form surface in the portal shares: a sticky toolbar and progress rule,
 * a left rail that collapses into a drawer under `lg`, the article column at the reader's chosen
 * measure, and an optional right rail (worksheets, step tracker, outline) that drops below the
 * article on narrow screens instead of disappearing.
 */

export interface ReaderShellProps {
  /** breadcrumb, last item is the current page */
  trail: { label: string; to?: string }[];
  railTitle: string;
  rail: React.ReactNode;
  aside?: React.ReactNode | null;
  toolbarLeft?: React.ReactNode;
  toolbarRight?: React.ReactNode;
  /** 0..100 through the article, painted on the rule under the toolbar */
  progressPct: number;
  scale: number;
  measure: Measure;
  prev?: { label: string; to: string } | null;
  next?: { label: string; to: string } | null;
  status?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function ReaderShell({
  trail,
  railTitle,
  rail,
  aside,
  toolbarLeft,
  toolbarRight,
  progressPct,
  scale,
  measure,
  prev,
  next,
  status,
  footer,
  children,
}: ReaderShellProps) {
  const crumbs = (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
        {trail.map((item, i) => {
          const isLast = i === trail.length - 1;
          return (
            <li key={`${item.label}-${i}`} className="flex items-center gap-1.5">
              {item.to && !isLast ? (
                <Link to={item.to} className="rule-label transition-colors hover:text-primary">
                  {item.label}
                </Link>
              ) : (
                <span className={cn('rule-label truncate max-w-[46vw]', isLast && 'text-foreground')} aria-current={isLast ? 'page' : undefined}>
                  {item.label}
                </span>
              )}
              {!isLast ? <span aria-hidden>/</span> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );

  return (
    <div className="reader-surface" data-measure={measure} style={{ ['--rs' as string]: String(scale) }}>
      <div className="sticky top-16 z-30 -mx-4 border-b bg-background/92 backdrop-blur-md lg:-mx-8 lg:px-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="subtle" size="sm" className="shrink-0 lg:hidden" aria-label={`Open ${railTitle}`}>
                <List />
                Contents
              </Button>
            </DialogTrigger>
            <DialogContent title={railTitle} side="left" className="w-[min(23rem,90vw)]">
              <DialogBody className="max-h-[calc(100dvh-8rem)] overflow-y-auto">{rail}</DialogBody>
            </DialogContent>
          </Dialog>
          <span className="min-w-0 flex-1 basis-40">{crumbs}</span>
          <div className="ml-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            {toolbarLeft}
            {toolbarRight}
          </div>
        </div>
        {status ? <div className="flex flex-wrap items-center gap-2 px-4 pb-2 lg:px-6">{status}</div> : null}
        <div className="h-[2px] w-full bg-foreground/10" role="presentation">
          <div className="progress-rule" style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }} role="progressbar" aria-label="Reading progress" aria-valuenow={Math.round(progressPct)} aria-valuemin={0} aria-valuemax={100} />
        </div>
      </div>

      <div className="grid gap-x-10 gap-y-8 pt-6 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_18rem]">
        <aside className="reader-rail hidden max-h-[calc(100dvh-9rem)] overflow-y-auto pb-10 lg:block lg:sticky lg:top-[7.5rem]" aria-label={railTitle}>
          {rail}
        </aside>

        <div className="reader-body min-w-0">
          {children}
          <ReaderStepNav prev={prev} next={next} />
          {footer}
        </div>

        {aside ? (
          <div className="reader-rail min-w-0 space-y-4 xl:sticky xl:top-[7.5rem] xl:max-h-[calc(100dvh-9rem)] xl:overflow-y-auto xl:pb-10">
            {aside}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ReaderStepNav({ prev, next }: { prev?: { label: string; to: string } | null; next?: { label: string; to: string } | null }) {
  if (!prev && !next) return null;
  return (
    <nav aria-label="Chapter navigation" className="mt-12 grid gap-3 border-t pt-6 [grid-template-columns:repeat(auto-fit,minmax(0,1fr))]">
      {prev ? (
        <Link
          to={prev.to}
          className="group flex min-w-0 items-center gap-3 overflow-hidden rounded-lg border bg-card/60 p-4 transition-colors hover:border-primary/60 hover:bg-card"
        >
          <ArrowLeft className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5 group-hover:text-primary" />
          <span className="min-w-0">
            <span className="rule-label block text-[10px] text-muted-foreground">Previous · [</span>
            <span className="display block truncate text-[0.98rem]">{prev.label}</span>
          </span>
        </Link>
      ) : (
        <span aria-hidden />
      )}
      {next ? (
        <Link
          to={next.to}
          className="group flex min-w-0 items-center justify-end gap-3 overflow-hidden rounded-lg border bg-card/60 p-4 text-right transition-colors hover:border-primary/60 hover:bg-card"
        >
          <span className="min-w-0">
            <span className="rule-label block text-[10px] text-muted-foreground">Next · ]</span>
            <span className="display block truncate text-[0.98rem]">{next.label}</span>
          </span>
          <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
        </Link>
      ) : null}
    </nav>
  );
}

export function RailGroup({ title, action, children, className }: React.PropsWithChildren<{ title: string; action?: React.ReactNode; className?: string }>) {
  return (
    <section className={cn('mb-6', className)}>
      <div className="mb-2 flex items-baseline justify-between gap-2 border-b pb-1.5">
        <h2 className="rule-label text-[10px] text-muted-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function RailLink({
  to,
  onClick,
  title,
  meta,
  active = false,
  leading,
  trailing,
  indent = false,
}: {
  to?: string;
  onClick?: () => void;
  title: string;
  meta?: React.ReactNode;
  active?: boolean;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  indent?: boolean;
}) {
  const className = cn(
    'rail-item flex w-full items-start gap-2 rounded-md border border-transparent px-2 py-1.5 text-left text-[12.5px] leading-snug',
    indent ? 'ml-2 pl-3 border-l' : '',
    active ? '' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
  );
  const inner = (
    <>
      {leading ? <span className="mt-0.5 shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block">{title}</span>
        {meta ? <span className="mt-0.5 block font-mono text-[10px] normal-case tracking-normal opacity-80">{meta}</span> : null}
      </span>
      {trailing ? <span className="mt-0.5 shrink-0">{trailing}</span> : null}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={className} aria-current={active ? 'true' : undefined}>
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={className} aria-current={active ? 'true' : undefined}>
      {inner}
    </button>
  );
}

export interface PrefsControlsProps {
  fontIndex: number;
  steps: number;
  scale: number;
  measure: Measure;
  onBump: (dir: 1 | -1) => void;
  onMeasure: (m: Measure) => void;
  onReset: () => void;
}

/** Text-size and line-measure controls, persisted by the page that owns them. */
export function PrefsControls({ fontIndex, steps, scale, measure, onBump, onMeasure, onReset }: PrefsControlsProps) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-0.5 rounded-md border bg-card/70 px-1 py-0.5" role="group" aria-label="Text size">
        <Tip content="Smaller text (also Ctrl/⌘ -)">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => onBump(-1)}
            disabled={fontIndex <= 0}
            aria-label="Decrease text size"
          >
            <Minus className="size-3.5" />
          </Button>
        </Tip>
        <span className="min-w-9 text-center font-mono text-[10px] tabular-nums text-muted-foreground" aria-live="polite">
          {Math.round(scale * 100)}%
        </span>
        <Tip content="Larger text (also Ctrl/⌘ +)">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            onClick={() => onBump(1)}
            disabled={fontIndex >= steps - 1}
            aria-label="Increase text size"
          >
            <Plus className="size-3.5" />
          </Button>
        </Tip>
      </div>
      <div className="flex items-center gap-0.5 rounded-md border bg-card/70 p-0.5" role="group" aria-label="Line measure">
        {(['column', 'reading', 'wide'] as Measure[]).map((m) => (
          <Tip key={m} content={`${m === 'column' ? 'Narrow' : m === 'reading' ? 'Book-width' : 'Wide'} measure`}>
            <Button
              variant={measure === m ? 'secondary' : 'ghost'}
              size="sm"
              className={cn('h-7 px-2 font-mono text-[10px] uppercase', measure === m && 'text-secondary-foreground')}
              onClick={() => onMeasure(m)}
              aria-pressed={measure === m}
              aria-label={`${m} measure`}
            >
              <CaseLower className="size-3.5" />
              {m === 'column' ? 'S' : m === 'reading' ? 'M' : 'L'}
            </Button>
          </Tip>
        ))}
      </div>
      <Tip content="Reset reading settings">
        <Button variant="ghost" size="icon" className="size-8" onClick={onReset} aria-label="Reset reading settings">
          <RotateCcw className="size-3.5" />
        </Button>
      </Tip>
      <span className="hidden items-center gap-1 text-[10px] text-muted-foreground xl:flex">
        <Kbd>[</Kbd>
        <Kbd>]</Kbd>
        move
      </span>
    </div>
  );
}
