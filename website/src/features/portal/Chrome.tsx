import * as React from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/cn';
import './reader.css';

/**
 * The shared editorial furniture of the portal: the masthead every page opens with, the section
 * rule that divides it, small typographic parts (eyebrow, rule label, keyboard hint) and the
 * accent words for the six practices. Nothing here fetches or stores anything.
 */

export type Accent = 'terracotta' | 'jade' | 'ochre' | 'blue' | 'plum' | 'ink';

export const ACCENT_TEXT: Record<Accent, string> = {
  terracotta: 'text-primary',
  jade: 'text-secondary',
  ochre: 'text-accent',
  blue: 'text-[#2D5D8E] dark:text-[#8ab6dd]',
  plum: 'text-[#5B3A6B] dark:text-[#c0a3cf]',
  ink: 'text-foreground',
};

export const ACCENT_BORDER: Record<Accent, string> = {
  terracotta: 'border-l-primary',
  jade: 'border-l-secondary',
  ochre: 'border-l-accent',
  blue: 'border-l-[#2D5D8E]',
  plum: 'border-l-[#5B3A6B]',
  ink: 'border-l-foreground/60',
};

export function Eyebrow({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <p className={cn('eyebrow', className)}>{children}</p>;
}

export function RuleLabel({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return <span className={cn('rule-label text-muted-foreground', className)}>{children}</span>;
}

export function Kbd({ children }: React.PropsWithChildren) {
  return (
    <kbd className="rounded border bg-background px-1 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
      {children}
    </kbd>
  );
}

/** The masthead: kicker, display title, standfirst, a meta row and an optional side block. */
export function PageIntro({
  kicker,
  title,
  standfirst,
  meta,
  aside,
  className,
}: {
  kicker: string;
  title: React.ReactNode;
  standfirst?: React.ReactNode;
  meta?: React.ReactNode;
  aside?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('mb-10 border-b pb-8', className)}>
      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="lg:col-span-7 xl:col-span-8">
          <Eyebrow>{kicker}</Eyebrow>
          <h1 className="display mt-2 text-[clamp(2rem,4.4vw,3.25rem)] leading-[1.04] text-balance">{title}</h1>
          {standfirst ? <p className="mt-4 max-w-2xl text-[1.05rem] leading-relaxed text-muted-foreground">{standfirst}</p> : null}
          {meta ? <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">{meta}</div> : null}
        </div>
        {aside ? <div className="lg:col-span-5 xl:col-span-4">{aside}</div> : null}
      </div>
    </header>
  );
}

export function SectionHead({
  index,
  eyebrow,
  title,
  note,
  action,
  id,
  className,
}: {
  index?: string;
  eyebrow?: string;
  title: string;
  note?: React.ReactNode;
  action?: React.ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <header id={id} className={cn('mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b pb-3', className)}>
      <div className="max-w-2xl">
        {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
        <h2 className={cn('display mt-1 text-[1.55rem] leading-tight md:text-[1.8rem]', id ? 'scroll-mt-28' : '')}>
          {index ? <span className="mr-3 inline-block font-mono text-[0.8rem] tabular-nums text-primary">{index}</span> : null}
          {title}
        </h2>
        {note ? <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{note}</p> : null}
      </div>
      {action ? <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 pb-1">{action}</div> : null}
    </header>
  );
}

/** A row of numbers: label above, figure in display type, auto-fitting columns. */
export function StatStrip({ items, minColumn = '9rem' }: { items: { label: string; value: string; hint?: string }[]; minColumn?: string }) {
  return (
    <dl
      className="grid gap-px overflow-hidden rounded-lg border bg-border"
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${minColumn}, 1fr))` }}
    >
      {items.map((s) => (
        <div key={s.label} className="bg-card/80 px-4 py-3">
          <dt className="rule-label text-[10px] text-muted-foreground">{s.label}</dt>
          <dd className="display mt-1 text-2xl leading-none tabular-nums">{s.value}</dd>
          {s.hint ? <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{s.hint}</p> : null}
        </div>
      ))}
    </dl>
  );
}

export function InlineLink({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) {
  return (
    <Link to={to} className={cn('font-semibold text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary', className)}>
      {children}
    </Link>
  );
}

export function AnchorQuote({ children, className }: React.PropsWithChildren<{ className?: string }>) {
  return (
    <p className={cn('display border-l-4 border-accent bg-card/60 px-4 py-3 text-[1.15rem] leading-snug italic', className)} role="note">
      “{children}”
    </p>
  );
}
