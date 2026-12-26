import * as React from 'react';
import { AlertTriangle, CheckCircle2, Copy, Info, RefreshCw, FileWarning } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { copyText, REBUILD_COMMAND } from '@/lib/reader';
import './reader.css';

/**
 * Loading, empty and error surfaces. The rule the portal follows everywhere: a file that is not on
 * disk yet is reported as what it is, with the exact command that produces it — never a spinner that
 * spins forever, never invented filler text.
 */

export function CommandText({ command, className }: { command: string; className?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-2 rounded border bg-background/80 px-2 py-1 font-mono text-[11.5px] text-foreground',
        className,
      )}
    >
      <span className="truncate" title={command}>
        {command}
      </span>
      <button
        type="button"
        aria-label={`Copy command: ${command}`}
        className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        onClick={() => {
          void copyText(command).then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <CheckCircle2 className="size-3.5 text-secondary" /> : <Copy className="size-3.5" />}
      </button>
    </span>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
  action,
  className,
}: {
  tone?: 'info' | 'warn' | 'danger' | 'ok';
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const Icon = tone === 'danger' ? AlertTriangle : tone === 'warn' ? FileWarning : tone === 'ok' ? CheckCircle2 : Info;
  const toneClass = {
    info: 'border-l-accent bg-card/70',
    warn: 'border-l-accent bg-amber-500/5',
    danger: 'border-l-primary bg-destructive/5',
    ok: 'border-l-secondary bg-secondary/5',
  }[tone];
  return (
    <div className={cn('rounded-md border border-l-4 p-4', toneClass, className)} role={tone === 'danger' ? 'alert' : 'note'}>
      <p className="flex items-center gap-2 font-semibold">
        <Icon className="size-4 shrink-0 opacity-80" aria-hidden />
        {title}
      </p>
      {children ? <div className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-3 flex flex-wrap items-center gap-2">{action}</div> : null}
    </div>
  );
}

/** The canonical "this content is not in the bundle yet" state, naming the rebuild command. */
export function MissingContent({
  what,
  where,
  hint,
  onRetry,
  retrying = false,
  className,
}: {
  what: string;
  where: string;
  hint?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('panel-quiet flex flex-col gap-4 p-6 md:flex-row md:items-start md:justify-between', className)}>
      <div className="max-w-xl">
        <p className="rule-label text-primary">Not in the bundle yet</p>
        <h3 className="display mt-1 text-xl leading-snug">{what}</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          The portal reads the files the repository ships, from <code className="font-mono text-[12px]">{where}</code>. Nothing was
          found there, so nothing is being invented here.
        </p>
        {hint ? <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{hint}</p> : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="rule-label text-[10px] text-muted-foreground">Rebuild with</span>
          <CommandText command={REBUILD_COMMAND} />
          <span className="text-[11px] text-muted-foreground">then reload this page.</span>
        </div>
      </div>
      {onRetry ? (
        <Button variant="outline" onClick={onRetry} disabled={retrying} className="shrink-0">
          <RefreshCw className={retrying ? 'animate-spin' : undefined} />
          {retrying ? 'Checking…' : 'Check again'}
        </Button>
      ) : null}
    </div>
  );
}

export function ReaderSkeleton({ lines = 9 }: { lines?: number }) {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <Skeleton className="h-3 w-28" />
      <Skeleton className="h-10 w-3/5" />
      <Skeleton className="h-4 w-2/5" />
      <div className="mt-8 rounded-lg border bg-card/50 p-6">
        <div className="space-y-3">
          {Array.from({ length: lines }, (_, i) => (
            <Skeleton key={i} className={cn('h-3', i % 4 === 3 ? 'w-2/5' : i % 3 === 0 ? 'w-full' : 'w-11/12')} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function CardsSkeleton({ count = 6, height = 'h-44' }: { count?: number; height?: string }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-live="polite">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className={cn('rounded-lg', height)} />
      ))}
    </div>
  );
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-live="polite">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-md" />
      ))}
    </div>
  );
}
