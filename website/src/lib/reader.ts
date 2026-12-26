import * as React from 'react';
import { ASSET_BASE, CONTENT_BASE, fetchText } from '@/lib/content';
import { progressActions, readProgress } from '@/lib/progress';

/**
 * Machinery the reading surfaces need but `lib/content.ts` deliberately does not carry:
 * a typed reader for `content/manifest.json`, the persisted reading preferences, the
 * scroll/IntersectionObserver hooks behind the progress bar and the active-section rail,
 * the parsers that turn a book's `::: panel` worksheets and `- [ ]` checklist items into
 * interactive state, and the figure gate that shows a designed notice instead of a broken
 * image when a figure file has not been generated yet.
 *
 * Nothing here invents content: every function either reads a file the repository ships, or
 * returns null and lets the caller show the rebuild command.
 */

/* ------------------------------------------------------------------ manifest */

export interface ManifestHeading {
  level: number;
  text: string;
  slug: string;
}

export interface ManifestChapter {
  file: string;
  title: string;
  minutes: number;
  words: number;
  outline: ManifestHeading[];
}

export interface ManifestBook {
  id: string;
  srcDir: string;
  docx: string;
  chapters: ManifestChapter[];
  words: number;
}

export interface ManifestTutorial {
  id: string;
  file: string;
  title: string;
  words: number;
  codeLines: number;
  minutes: number;
  outline: ManifestHeading[];
}

export interface ManifestDoc {
  id: string;
  file: string;
  title: string;
  words: number;
  outline: ManifestHeading[];
}

export interface ContentCounts {
  books: number;
  chapters: number;
  tutorials: number;
  docs: number;
  figures: number;
  cartoons: number;
  words: number;
}

export interface ContentManifest {
  schema: string;
  generatedAt: string;
  counts: ContentCounts;
  books: ManifestBook[];
  tutorials: ManifestTutorial[];
  docs: ManifestDoc[];
  copied: number;
}

export type LoadState = 'loading' | 'ready' | 'missing';

export const REBUILD_COMMAND = 'node scripts/sync-content.mjs';

function looksLikeManifest(value: unknown): value is ContentManifest {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<ContentManifest>;
  return Array.isArray(v.books) && Array.isArray(v.tutorials) && typeof v.counts === 'object' && v.counts !== null;
}

let manifestMemo: Promise<ContentManifest | null> | null = null;

export function loadManifest(force = false): Promise<ContentManifest | null> {
  if (manifestMemo && !force) return manifestMemo;
  manifestMemo = (async () => {
    try {
      const url = `${CONTENT_BASE}/manifest.json${force ? `?r=${Date.now()}` : ''}`;
      const res = await fetch(url, { cache: force ? 'no-store' : 'force-cache' });
      if (!res.ok) return null;
      const parsed: unknown = await res.json();
      return looksLikeManifest(parsed) ? parsed : null;
    } catch {
      return null;
    }
  })();
  return manifestMemo;
}

export function useManifest(): { manifest: ContentManifest | null; state: LoadState; reload: () => void } {
  const [manifest, setManifest] = React.useState<ContentManifest | null>(null);
  const [state, setState] = React.useState<LoadState>('loading');
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setState('loading');
    void loadManifest(nonce > 0).then((m) => {
      if (cancelled) return;
      setManifest(m);
      setState(m ? 'ready' : 'missing');
    });
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  return { manifest, state, reload: () => setNonce((n) => n + 1) };
}

export function manifestBook(m: ContentManifest | null, id: string): ManifestBook | undefined {
  return m?.books.find((b) => b.id === id);
}

export function manifestChapter(m: ContentManifest | null, bookId: string, file: string): ManifestChapter | undefined {
  return manifestBook(m, bookId)?.chapters.find((c) => c.file === file);
}

export function manifestTutorial(m: ContentManifest | null, partId: string): ManifestTutorial | undefined {
  return m?.tutorials.find((t) => t.id === partId);
}

export function manifestDoc(m: ContentManifest | null, file: string): ManifestDoc | undefined {
  return m?.docs.find((d) => d.file === file);
}

/* ------------------------------------------------------------------- fetching */

export function useMarkdown(url: string | null): { text: string | null; state: LoadState; reload: () => void } {
  const [text, setText] = React.useState<string | null>(null);
  const [state, setState] = React.useState<LoadState>('loading');
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    if (!url) {
      setText(null);
      setState('missing');
      return;
    }
    let cancelled = false;
    setState('loading');
    void fetchText(nonce > 0 ? `${url}?r=${Date.now()}` : url).then((body) => {
      if (cancelled) return;
      const usable = isMarkup(body) ? null : body;
      setText(usable);
      setState(usable ? 'ready' : 'missing');
    });
    return () => {
      cancelled = true;
    };
  }, [url, nonce]);

  return { text, state, reload: () => setNonce((n) => n + 1) };
}

/**
 * A dev server that falls back to index.html hands us markup when a file is absent. Treat that as
 * missing rather than rendering a document type as a paragraph — GitHub Pages answers 404, so this
 * only ever fires in development or behind a rewrite.
 */
function isMarkup(body: string | null): boolean {
  if (!body) return true;
  const head = body.slice(0, 400).replace(/^\s+/, '').toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

/**
 * Reads only the head of a file. The tutorial parts are large, and the index page needs a
 * three-line banner from each of them; streaming and cancelling keeps the index light.
 */
const prefixMemo = new Map<string, string | null>();

export async function fetchPrefix(url: string, maxBytes = 3072): Promise<string | null> {
  const hit = prefixMemo.get(url);
  if (hit !== undefined) return hit;
  let value: string | null = null;
  try {
    const res = await fetch(url, { cache: 'force-cache' });
    const ctype = res.headers.get('content-type') ?? '';
    if (res.ok && !ctype.includes('html') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      while (text.length < maxBytes) {
        const next = await reader.read();
        if (next.done) break;
        text += decoder.decode(next.value, { stream: true });
      }
      await reader.cancel().catch(() => undefined);
      value = text.slice(0, maxBytes);
    } else if (res.ok) {
      value = (await res.text()).slice(0, maxBytes);
    }
  } catch {
    value = null;
  }
  prefixMemo.set(url, value);
  return value;
}

/** HEAD probe used for the optional artefacts (.docx, generated figures). */
const probeMemo = new Map<string, boolean>();

export async function assetReady(url: string): Promise<boolean> {
  const hit = probeMemo.get(url);
  if (hit !== undefined) return hit;
  let ok = false;
  try {
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    ok = res.ok;
  } catch {
    ok = false;
  }
  probeMemo.set(url, ok);
  return ok;
}

const readyMemo = new Map<string, Promise<boolean>>();

export function probeAsset(url: string): Promise<boolean> {
  const pending = readyMemo.get(url);
  if (pending) return pending;
  const p = assetReady(url);
  readyMemo.set(url, p);
  return p;
}

export function useProbedAssets(urls: string[]): { ready: Record<string, boolean>; state: LoadState } {
  const key = urls.join('|');
  const [ready, setReady] = React.useState<Record<string, boolean>>({});
  const [state, setState] = React.useState<LoadState>('loading');

  React.useEffect(() => {
    const list = key ? key.split('|') : [];
    if (!list.length) {
      setReady({});
      setState('ready');
      return;
    }
    let cancelled = false;
    setState('loading');
    void Promise.all(list.map(async (u) => [u, await probeAsset(u)] as const)).then((pairs) => {
      if (cancelled) return;
      setReady(Object.fromEntries(pairs));
      setState('ready');
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return { ready, state };
}

/* --------------------------------------------------------------------- assets */

/** `../assets/figures/fig-04.png` → the portal-served URL, tolerating either spelling. */
export function resolveAsset(src: string): string {
  const clean = src.trim().replace(/^(\.\/)+/, '').replace(/^(\.\.\/)+/, '');
  const rest = clean.startsWith('assets/') ? clean.slice('assets/'.length) : clean;
  return `${ASSET_BASE}/${rest}`;
}

export interface FigureRef {
  caption: string;
  raw: string;
  url: string;
}

const FIGURE_RE = /!\[([^\]]*)\]\(([^)\s]+)\)(?:\{[^}]*\})?/g;

/**
 * Book markdown carries an attribute suffix on figures (`![Caption.](../assets/…png){figure}`,
 * spec §8). CommonMark has no use for it and react-markdown would print it, so it comes off here.
 */
export function stripFigureAttrs(md: string): string {
  return md.replace(/(!\[[^\]]*\]\([^)\s]+\))\{[^{}]*\}/g, '$1');
}

export function extractFigures(md: string): FigureRef[] {
  const out: FigureRef[] = [];
  for (const m of md.matchAll(FIGURE_RE)) {
    const raw = m[2];
    if (!raw) continue;
    out.push({ caption: m[1] ?? '', raw, url: resolveAsset(raw) });
  }
  return out;
}

/**
 * A figure the repository has not generated yet must never render as a broken image icon.
 * Missing files are swapped for a captioned notice that names the exact rebuild commands.
 */
export async function softenMissingFigures(input: string): Promise<{ markdown: string; missing: FigureRef[] }> {
  const md = stripFigureAttrs(input);
  const figures = extractFigures(md);
  if (!figures.length) return { markdown: md, missing: [] };
  const checks = await Promise.all(figures.map((f) => probeAsset(f.url)));
  const missing = figures.filter((_, i) => !checks[i]);
  if (!missing.length) return { markdown: md, missing: [] };
  const missingRaw = new Set(missing.map((f) => f.raw));
  const markdown = md.replace(FIGURE_RE, (whole, caption: string, path: string) => {
    if (!missingRaw.has(path)) return whole;
    const name = path.split('/').pop() ?? path;
    return [
      `::: callout title="Figure pending" type=warning`,
      `**${caption || name}**`,
      ``,
      `The diagram \`${name}\` is not in \`public/assets/\` yet. Build it with \`python3 tools/make-figures.py\`, then \`${REBUILD_COMMAND}\` from \`website/\`.`,
      `:::`,
    ].join('\n');
  });
  return { markdown, missing };
}

export function useFigureGate(md: string | null): { markdown: string; missing: FigureRef[]; state: LoadState } {
  const [result, setResult] = React.useState<{ markdown: string; missing: FigureRef[] }>({ markdown: '', missing: [] });
  const [state, setState] = React.useState<LoadState>('loading');
  const key = md ?? '';

  React.useEffect(() => {
    if (!key) {
      setResult({ markdown: '', missing: [] });
      setState('ready');
      return;
    }
    let cancelled = false;
    setState('loading');
    void softenMissingFigures(key).then((r) => {
      if (cancelled) return;
      setResult(r);
      setState('ready');
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return { markdown: result.markdown, missing: result.missing, state };
}

/* ------------------------------------------------------------- text structures */

/** Same slug the renderer uses, so rail links land on real DOM ids. */
export function headingAnchor(text: string, prefix = 'h'): string {
  const slug = text
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${prefix}-${slug || 'section'}`;
}

export interface StepRef {
  /** `3.1` */
  num: string;
  /** the verb phrase after the em dash */
  title: string;
  heading: string;
  id: string;
}

const STEP_RE = /^##\s+Step\s+(\d+(?:\.\d+)?)\s*[—–-]\s*(.+?)\s*$/;

/** `## Step N.M — Verb phrase` (spec §10), used for the tutorial step tracker. */
export function extractSteps(md: string): StepRef[] {
  const rows: StepRef[] = [];
  for (const line of md.split(/\r?\n/)) {
    const m = STEP_RE.exec(line.trimEnd());
    if (!m?.[1] || !m[2]) continue;
    rows.push({ num: m[1], title: m[2], heading: `Step ${m[1]} — ${m[2]}`, id: headingAnchor(`Step ${m[1]} — ${m[2]}`) });
  }
  return rows;
}

export interface BannerStatus {
  completed: string;
  active: string;
  next: string;
}

const BANNER_RE = /Status:\s*([^\n]*)/i;

/** `Status: Completed [Part 02] | Active: [Part 03] | Next: [Part 04]` */
export function parseBanner(text: string | null): BannerStatus | null {
  if (!text) return null;
  const line = BANNER_RE.exec(text)?.[1];
  if (!line) return null;
  // `Status: Completed [Part 05] | Active: [Part 06] | Next: [Part 07]` — the colon after the
  // label is optional in the parts, and `[^|]*` keeps one segment from swallowing the next.
  const field = (label: string): string => {
    const m = new RegExp(`${label}\\s*:?\\s*([^|]*)`, 'i').exec(line);
    const chunk = m?.[1] ?? '';
    const bracketed = Array.from(chunk.matchAll(/\[([^\]]*)\]/g))
      .map((b) => b[1]?.trim())
      .filter((v): v is string => Boolean(v));
    if (bracketed.length) return bracketed.join(', ');
    return chunk.replace(/\s+/g, ' ').trim();
  };
  const clean = (v: string): string => (/^none\b/i.test(v) ? 'none' : v);
  const completed = clean(field('Completed'));
  const active = clean(field('Active'));
  const next = clean(field('Next'));
  if (!completed && !active && !next) return null;
  return { completed: completed || '—', active: active || '—', next: next || 'none' };
}

export interface WorksheetPanel {
  /** Stable progress-store key part: `<file>#panel-<n>`. */
  id: string;
  title: string;
  body: string;
}

const DIRECTIVE_ATTR_RE = /title\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/i;

/** Every `::: panel title="…" … :::` worksheet, in document order (spec §8). */
export function extractPanels(md: string, fileKey: string): WorksheetPanel[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const panels: WorksheetPanel[] = [];
  let inFence = '';
  let open: { title: string; body: string[] } | null = null;

  for (const line of lines) {
    if (inFence) {
      if (line.trim().startsWith(inFence)) inFence = '';
      if (open) open.body.push(line);
      continue;
    }
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence?.[1]) {
      inFence = fence[1];
      if (open) open.body.push(line);
      continue;
    }
    const openPanel = /^\s*:::\s*panel\b(.*)$/.exec(line);
    if (openPanel && !open) {
      const attr = DIRECTIVE_ATTR_RE.exec(openPanel[1] ?? '');
      open = { title: (attr?.[1] ?? attr?.[2] ?? attr?.[3] ?? 'Worksheet').trim(), body: [] };
      continue;
    }
    if (open && /^\s*:::\s*$/.test(line)) {
      const n = panels.length;
      panels.push({ id: `${fileKey}#panel-${n}`, title: open.title, body: open.body.join('\n').replace(/^\n+|\n+$/g, '') });
      open = null;
      continue;
    }
    if (open) open.body.push(line);
  }
  return panels;
}

export interface ChecklistGroup {
  /** Progress-store lab key: `Lab 7`, or `<file>#<slug-of-heading>`. */
  id: string;
  label: string;
  heading: string;
  items: { text: string; preDone: boolean }[];
}

const LAB_ID_RE = /\bLab\s+(\d{1,2})\b/i;

/** Every `- [ ]` / `- [x]` item, grouped under the heading it sits beneath. */
export function extractChecklists(md: string, fileKey: string): ChecklistGroup[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const groups: ChecklistGroup[] = [];
  const index = new Map<string, ChecklistGroup>();
  let heading = 'Checklist';
  let inFence = '';

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (inFence) {
      if (line.trim().startsWith(inFence)) inFence = '';
      continue;
    }
    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence?.[1]) {
      inFence = fence[1];
      continue;
    }
    if (/^\s*:::\s*(listing)\b/.test(line)) continue;
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h?.[2]) {
      heading = h[2].replace(/[*_`]/g, '').trim();
      continue;
    }
    const item = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (!item?.[1] || !item[2]) continue;
    const existing = index.get(heading);
    const group = existing ?? { id: groupKey(heading, fileKey), label: labLabel(heading), heading, items: [] as ChecklistGroup['items'] };
    if (!existing) index.set(heading, group);
    group.items.push({ text: item[2].trim(), preDone: item[1].toLowerCase() === 'x' });
    if (!existing) groups.push(group);
  }
  return groups.filter((g) => g.items.length > 0);
}

function labLabel(heading: string): string {
  const m = LAB_ID_RE.exec(heading);
  return m?.[0] ? m[0].replace(/\s+/g, ' ') : heading;
}

function groupKey(heading: string, fileKey: string): string {
  const m = LAB_ID_RE.exec(heading);
  if (m?.[1]) return `Lab ${m[1]}`;
  return `${fileKey}#${headingAnchor(heading, '').replace(/^-|-$/g, '')}`;
}

export interface CommandBlock {
  id: string;
  lang: string;
  code: string;
  /** the `## …` heading the block sits under, when there is one */
  section: string;
}

/** Shell blocks worth copying as a run-list ("run these commands"). */
export function extractCommands(md: string): CommandBlock[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: CommandBlock[] = [];
  let fence = '';
  let section = '';
  let body: string[] = [];

  for (const line of lines) {
    if (fence) {
      if (line.trim().startsWith(fence)) {
        const code = body.join('\n').trim();
        if (code) blocks.push({ id: `cmd-${blocks.length}`, lang: fence.slice(3).trim(), code, section });
        fence = '';
        body = [];
      } else {
        body.push(line);
      }
      continue;
    }
    const h = /^#{1,3}\s+(.+)$/.exec(line);
    if (h?.[1]) section = h[1].replace(/[*_`]/g, '').trim();
    const open = /^\s*```(bash|sh|shell|console|powershell)\b/i.exec(line);
    if (open) fence = '```';
  }
  return blocks;
}

/* -------------------------------------------------------------- reader prefs */

export type Measure = 'column' | 'reading' | 'wide';

export interface ReaderPrefs {
  /** index into FONT_STEPS */
  font: number;
  measure: Measure;
}

export const FONT_STEPS = [0.94, 1, 1.08, 1.18, 1.3] as const;
export const MEASURE_LABEL: Record<Measure, string> = {
  column: 'Narrow measure',
  reading: 'Book measure',
  wide: 'Wide measure',
};

const PREFS_KEY = 'lumen.portal.reader.prefs.v1';
const DEFAULT_PREFS: ReaderPrefs = { font: 1, measure: 'reading' };

function readPrefs(): ReaderPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PREFS;
    const p = parsed as Partial<ReaderPrefs>;
    const font = typeof p.font === 'number' ? Math.min(FONT_STEPS.length - 1, Math.max(0, Math.round(p.font))) : DEFAULT_PREFS.font;
    const measure: Measure = p.measure === 'column' || p.measure === 'wide' ? p.measure : 'reading';
    return { font, measure };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function useReaderPrefs(): {
  prefs: ReaderPrefs;
  scale: number;
  bump: (dir: 1 | -1) => void;
  setMeasure: (m: Measure) => void;
  reset: () => void;
} {
  const [prefs, setPrefs] = React.useState<ReaderPrefs>(() => (typeof window === 'undefined' ? DEFAULT_PREFS : readPrefs()));

  React.useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* private mode: the preference still applies for this session */
    }
  }, [prefs]);

  return {
    prefs,
    scale: FONT_STEPS[prefs.font] ?? 1,
    bump: (dir) => setPrefs((p) => ({ ...p, font: Math.min(FONT_STEPS.length - 1, Math.max(0, p.font + dir)) })),
    setMeasure: (measure) => setPrefs((p) => ({ ...p, measure })),
    reset: () => setPrefs(DEFAULT_PREFS),
  };
}

/* ------------------------------------------------------------------- motion */

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(() => prefersReducedMotion());
  React.useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

export function scrollToHeading(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  if (window.location.hash.includes('#/')) {
    // keep the route hash intact; history.replaceState avoids a router navigation
    const clean = window.location.href.split('#')[0] ?? '';
    window.history.replaceState(null, '', `${clean}${window.location.hash}`);
  }
  el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

/* ------------------------------------------------------ scroll + active section */

interface ScrollTarget {
  current: HTMLElement | null;
}

/** Percent through the given element, 0..100, from document scroll. */
export function useReadingProgress(target: ScrollTarget, onPct?: (pct: number) => void): number {
  const [pct, setPct] = React.useState(0);
  const callback = React.useRef(onPct);
  callback.current = onPct;
  const lastSent = React.useRef(-1);

  React.useEffect(() => {
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      const el = target.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const span = Math.max(1, el.offsetHeight - window.innerHeight * 0.55);
      const value = Math.max(0, Math.min(100, ((window.scrollY - top) / span) * 100));
      const rounded = Math.round(value);
      setPct(rounded);
      if (Math.abs(rounded - lastSent.current) >= 2 || rounded === 100) {
        lastSent.current = rounded;
        callback.current?.(rounded);
      }
    };
    const onScroll = (): void => {
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [target]);

  return pct;
}

/** The heading currently under the top quarter of the viewport, for the in-page outline. */
export function useActiveHeading(container: ScrollTarget): string | null {
  const [active, setActive] = React.useState<string | null>(null);

  React.useEffect(() => {
    const root = container.current;
    if (!root) return;
    const heads = Array.from(root.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id]'));
    if (!heads.length) return;
    if (!('IntersectionObserver' in window)) {
      setActive(heads[0]?.id ?? null);
      return;
    }
    const visible = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.set(entry.target.id, entry.boundingClientRect.top);
          else visible.delete(entry.target.id);
        }
        const ordered = heads.filter((h) => visible.has(h.id)).map((h) => h.id);
        const nextId = ordered[0];
        if (nextId) setActive(nextId);
      },
      { rootMargin: '-88px 0px -68% 0px', threshold: [0, 0.2, 1] },
    );
    for (const h of heads) observer.observe(h);
    return () => observer.disconnect();
  }, [container]);

  return active;
}

/**
 * `[` and `]` walk prev/next, ignored while typing in a field so the workbook's textareas keep
 * their brackets.
 */
export function useBracketKeys(onPrev?: () => void, onNext?: () => void): void {
  React.useEffect(() => {
    if (!onPrev && !onNext) return;
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '[') onPrev?.();
      else if (e.key === ']') onNext?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onPrev, onNext]);
}

/* --------------------------------------------------------- last page + copying */

export const LAST_PAGE_FIELD = 'portal:lastPage';
export const LAST_LABEL_FIELD = 'portal:lastPageLabel';

export function rememberPage(to: string, label: string): void {
  progressActions.setField(LAST_PAGE_FIELD, to);
  progressActions.setField(LAST_LABEL_FIELD, label);
}

export function resumeTarget(): { to: string; label: string } | null {
  const { fields } = readProgress();
  const to = fields[LAST_PAGE_FIELD];
  if (!to) return null;
  return { to, label: fields[LAST_LABEL_FIELD] ?? to };
}

export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

export function useCopy(): { copied: string | null; copy: (value: string, tag?: string) => void } {
  const [copied, setCopied] = React.useState<string | null>(null);
  const copy = React.useCallback((value: string, tag?: string) => {
    void copyText(value).then((ok) => {
      if (!ok) return;
      setCopied(tag ?? value.slice(0, 24));
      window.setTimeout(() => setCopied(null), 1600);
    });
  }, []);
  return { copied, copy };
}

/** Absolute link to a portal route, for "copy link" buttons. */
export function portalHref(path: string): string {
  const clean = path.startsWith('#') ? path.slice(1) : path;
  const base = window.location.href.split('#')[0] ?? '';
  return `${base}#${clean.startsWith('/') ? clean : `/${clean}`}`;
}

/* ------------------------------------------------------------- number helpers */

export function formatNumber(n: number): string {
  return n.toLocaleString('en-SG');
}

export function formatHours(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function relativeDay(iso: string | null): string {
  if (!iso) return 'not yet';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'not yet';
  const days = Math.round((Date.now() - then) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/* --------------------------------------------------------- the reader document */

export interface ReadDocument {
  /** markdown with missing figures already softened */
  body: string;
  missingFigures: FigureRef[];
  steps: StepRef[];
  panels: WorksheetPanel[];
  checklists: ChecklistGroup[];
  commands: CommandBlock[];
  banner: BannerStatus | null;
  words: number;
}

/** One pass over a chapter/part so pages never re-scan the same 4 000-line file. */
export function useReadDocument(md: string | null, fileKey: string): { doc: ReadDocument | null; state: LoadState } {
  const gate = useFigureGate(md);
  const [doc, setDoc] = React.useState<ReadDocument | null>(null);
  const body = gate.markdown;
  const ready = Boolean(md) && gate.state === 'ready' && Boolean(body);

  React.useEffect(() => {
    if (!ready || !md) {
      if (!md) setDoc(null);
      return;
    }
    setDoc({
      body,
      missingFigures: gate.missing,
      steps: extractSteps(body),
      panels: extractPanels(body, fileKey),
      checklists: extractChecklists(body, fileKey),
      commands: extractCommands(body),
      banner: parseBanner(md),
      words: body.split(/\s+/).filter(Boolean).length,
    });
  }, [ready, body, md, fileKey, gate.missing]);

  return { doc, state: md ? gate.state : 'missing' };
}
