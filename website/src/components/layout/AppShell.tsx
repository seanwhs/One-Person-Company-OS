import * as React from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { BookOpen, Boxes, CheckSquare, CloudUpload, Home, Library, Menu, Moon, Sun, Users2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Meter } from '@/components/ui/tabs';
import { NAV } from '@/types/contracts';
import { cn } from '@/lib/cn';
import { completionSummary, useProgress } from '@/lib/progress';
import { currentTheme, setTheme } from '@/lib/theme';

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  '/': Home,
  '/books': BookOpen,
  '/tutorials': Boxes,
  '/workbook': CheckSquare,
  '/sim': Boxes,
  '/library': Library,
  '/upload': CloudUpload,
  '/about': Users2,
};

interface ShellProps {
  onOpenSearch: () => void;
  children: React.ReactNode;
}

export function AppShell({ onOpenSearch, children }: ShellProps) {
  const [mobileNav, setMobileNav] = React.useState(false);
  const location = useLocation();
  const progress = useProgress();
  const summary = completionSummary(progress);
  const theme = currentTheme();

  React.useEffect(() => setMobileNav(false), [location.pathname]);

  const navItems = NAV.map((item) => {
    const Icon = ICONS[item.to] ?? Home;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.to === '/'}
        className={({ isActive }) =>
          cn(
            'group flex items-start gap-3 rounded-md px-3 py-2 text-sm transition-colors',
            isActive ? 'bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )
        }
      >
        <Icon className="mt-0.5 size-4 shrink-0" />
        <span className="leading-tight">
          <span className="block">{item.label}</span>
          <span className="block text-[11px] font-normal text-muted-foreground/80">{item.hint}</span>
        </span>
      </NavLink>
    );
  });

  return (
    <div className="relative min-h-dvh">
      <div className="pointer-events-none fixed inset-0 -z-10 bg-grain opacity-[.5] mix-blend-multiply dark:mix-blend-normal" aria-hidden />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur-md">
        <div className="flex h-16 items-center gap-3 px-4 lg:px-6">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setMobileNav((v) => !v)}
            aria-expanded={mobileNav}
            aria-label={mobileNav ? 'Close navigation' : 'Open navigation'}
          >
            {mobileNav ? <X /> : <Menu />}
          </Button>

          <Link to="/" className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-md bg-terracotta font-display text-lg font-bold text-shophouse-cream shadow-paper">
              L
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate font-display text-[15px] font-semibold">The One-Person Company OS</span>
              <span className="block truncate text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                Lumen Learning Portal
              </span>
            </span>
          </Link>

          <Badge variant="outline" className="ml-1 hidden md:inline-flex">
            Draft Edition
          </Badge>

          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="subtle"
              size="sm"
              onClick={onOpenSearch}
              className="w-44 justify-between px-3 font-normal text-muted-foreground xl:w-64"
              aria-label="Search the ecosystem"
            >
              <span className="truncate">Search everything…</span>
              <span className="flex items-center gap-1 font-mono text-[10px]">
                <kbd className="rounded border bg-background px-1">⌘</kbd>
                <kbd className="rounded border bg-background px-1">K</kbd>
              </span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={theme === 'dark' ? 'Switch to light Shophouse theme' : 'Switch to dark Shophouse theme'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? <Sun /> : <Moon />}
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1680px] gap-0 px-0 lg:px-6">
        <aside className="sticky top-16 hidden h-[calc(100dvh-4rem)] w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r px-4 py-6 lg:flex">
          <nav aria-label="Primary" className="space-y-1">
            {navItems}
          </nav>
          <div className="mt-auto rounded-lg border bg-card/70 p-4">
            <p className="rule-label text-muted-foreground">Your conductor track</p>
            <p className="mt-1 font-display text-2xl">{summary.total}%</p>
            <Meter value={summary.total} className="mt-2" label="programme" tone="secondary" />
            <ul className="mt-3 space-y-1 text-[11px] text-muted-foreground">
              {summary.parts.map((p) => (
                <li key={p.label} className="flex justify-between gap-2">
                  <span>{p.label}</span>
                  <span className="font-mono tabular-nums">{p.value}%</span>
                </li>
              ))}
            </ul>
            <Link to="/workbook" className="mt-3 inline-block text-xs font-semibold text-primary hover:underline">
              Open the workbook →
            </Link>
          </div>
        </aside>

        {mobileNav ? (
          <div className="fixed inset-x-0 top-16 z-30 border-b bg-background p-4 shadow-lift lg:hidden">
            <nav aria-label="Primary mobile" className="grid grid-cols-2 gap-2">
              {navItems}
            </nav>
          </div>
        ) : null}

        <main id="main" className="min-w-0 flex-1 px-4 pb-24 pt-6 lg:px-8">
          {children}
        </main>
      </div>

      <footer className="border-t bg-card/40 px-4 py-8 lg:px-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 text-sm text-muted-foreground md:flex-row md:items-center md:justify-between">
          <p>
            <span className="font-semibold text-foreground">The One-Person Company OS</span> — Draft Edition · Sean Wong ·
            Singapore. Six practices, twelve tutorials, one grid you are allowed to break.
          </p>
          <p className="flex flex-wrap items-center gap-3 text-xs">
            <Link className="hover:text-foreground" to="/about">Method &amp; artwork credits</Link>
            <span aria-hidden>·</span>
            <Link className="hover:text-foreground" to="/library">Library</Link>
            <span aria-hidden>·</span>
            <span className="font-mono">MIT (code) · CC BY-NC-SA 4.0 (prose)</span>
          </p>
        </div>
      </footer>
    </div>
  );
}
