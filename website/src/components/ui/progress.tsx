import * as ProgressPrimitive from '@radix-ui/react-progress';
import { cn } from '@/lib/cn';

export function ProgressBar({
  value,
  max = 100,
  label,
  tone = 'primary',
  className,
  hint,
}: {
  value: number;
  max?: number;
  label?: string;
  tone?: 'primary' | 'secondary' | 'warn' | 'danger' | 'success';
  className?: string;
  hint?: string;
}) {
  const pct = max === 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100));
  const bar = { primary: 'bg-primary', secondary: 'bg-secondary', warn: 'bg-warn', danger: 'bg-destructive', success: 'bg-success' }[tone];
  return (
    <div className={cn('space-y-1', className)}>
      {label ? (
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-mono tabular-nums">{hint ?? `${Math.round(pct)}%`}</span>
        </div>
      ) : null}
      <ProgressPrimitive.Root
        value={pct}
        aria-label={label ?? 'progress'}
        aria-valuetext={hint}
        className="h-2 w-full overflow-hidden rounded-full bg-foreground/10"
      >
        <ProgressPrimitive.Indicator className={cn('h-full rounded-full transition-[width] duration-500', bar)} style={{ width: `${pct}%` }} />
      </ProgressPrimitive.Root>
    </div>
  );
}

export function ProgressRing({ value, size = 44, stroke = 4, label }: { value: number; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label ?? `${Math.round(pct)}% complete`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.14} strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c - (c * pct) / 100}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: 'stroke-dashoffset .5s ease' }}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" fontSize={size / 4} fontWeight={700}>
        {Math.round(pct)}
      </text>
    </svg>
  );
}
