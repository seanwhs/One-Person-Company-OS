import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/cn';

const badge = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.08em]',
  {
    variants: {
      variant: {
        default: 'border-primary/30 bg-primary/10 text-primary',
        secondary: 'border-secondary/30 bg-secondary/10 text-secondary',
        outline: 'border-border bg-transparent text-muted-foreground',
        success: 'border-success/30 bg-success/12 text-success',
        warn: 'border-warn/40 bg-warn/15 text-warn',
        danger: 'border-destructive/30 bg-destructive/12 text-destructive',
        ink: 'border-foreground/20 bg-foreground/8 text-foreground',
      },
      size: { sm: 'px-2 py-0 text-[10px]', default: 'px-2.5 py-0.5 text-[11px]' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badge> {}

export function Badge({ className, variant, size, ...props }: BadgeProps) {
  return <span className={cn(badge({ variant, size }), className)} {...props} />;
}

const DOT: Record<string, string> = {
  default: 'bg-primary',
  secondary: 'bg-secondary',
  outline: 'bg-muted-foreground',
  success: 'bg-success',
  warn: 'bg-warn',
  danger: 'bg-destructive',
  ink: 'bg-foreground',
};

export function StatusDot({ variant = 'default', pulse = false, label }: { variant?: keyof typeof DOT; pulse?: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" title={label}>
      <span className={cn('h-2 w-2 rounded-full', DOT[variant], pulse && 'animate-pulse-ring')} aria-hidden />
      {label}
    </span>
  );
}
