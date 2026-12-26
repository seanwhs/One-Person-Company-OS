import * as React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy, FileCode2 } from 'lucide-react';
import 'highlight.js/styles/atom-one-dark.css';
import { cn } from '@/lib/cn';

/**
 * The single renderer used by every long-form surface: Book 1, the Companion Workbook, the
 * twelve tutorials, the reference docs and any `.md` story the reader uploads.
 *
 * The books and tutorials use two constructs plain markdown has no syntax for, because Word
 * needs designed boxes and GitHub needs readable text — and both must render the same words:
 *
 *   ::: callout title="Key Concept" type=tip|warning|danger|key|anchor
 *   prose…
 *   :::
 *
 *   ::: listing file="gates/ship.yaml" lang="yaml" caption="Listing 6-3. The ship gate."
 *   code…
 *   :::
 *
 * `preprocess` turns each into ordinary markdown so nothing unsafe is ever injected:
 * a callout becomes a blockquote whose first text node carries a `[!kind]` marker that
 * `components.blockquote` recognises, and a listing becomes a fenced code block whose exact
 * text is the lookup key for its filename and caption (no HTML rewriting, no rehype-raw).
 */

export type CalloutKind = 'tip' | 'warning' | 'danger' | 'key' | 'anchor' | 'note';

interface ListingMeta {
  file: string;
  lang: string;
  caption: string;
}

const CALLOUT_LABEL: Record<CalloutKind, string> = {
  tip: 'Tip',
  warning: 'Watch out',
  danger: 'This is how it breaks',
  key: 'Key Concept',
  anchor: 'Anchor sentence',
  note: 'Note',
};

export interface PreparedDoc {
  markdown: string;
  listings: Map<string, ListingMeta>;
  outline: { level: 1 | 2 | 3; text: string; id: string }[];
  /** Approximate reading length, from words outside code. */
  words: number;
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const key = m[1];
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    if (key) attrs[key] = value;
  }
  return attrs;
}

export function headingId(text: string, prefix = 'h'): string {
  const slug = text
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${prefix}-${slug || 'section'}`;
}

/** Book/tutorial directives → safe markdown. Fenced code is never inspected. */
export function preprocess(md: string): PreparedDoc {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const listings = new Map<string, ListingMeta>();
  const outline: PreparedDoc['outline'] = [];
  let words = 0;
  let inFence = false;
  let fenceMarker = '';
  let i = 0;

  const prose = (text: string): void => {
    words += text.split(/\s+/).filter(Boolean).length;
  };

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (inFence) {
      out.push(line);
      if (line.trim().startsWith(fenceMarker)) inFence = false;
      i += 1;
      continue;
    }

    const fence = /^\s*(```+|~~~+)/.exec(line);
    if (fence?.[1]) {
      inFence = true;
      fenceMarker = fence[1];
      out.push(line);
      i += 1;
      continue;
    }

    const directive = /^\s*:::\s*(callout|panel|listing|quote)\b(.*)$/.exec(line);
    const kind = directive?.[1];
    if (kind) {
      const attrs = parseAttrs(directive?.[2] ?? '');
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*:::\s*$/.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '');
        i += 1;
      }
      i += 1; // consume the closing :::
      const text = body.join('\n').replace(/^\n+|\n+$/g, '');
      prose(text);

      if (kind === 'listing') {
        const lang = attrs.lang ?? guessLang(attrs.file ?? '');
        const meta: ListingMeta = { file: attrs.file ?? 'snippet', lang, caption: attrs.caption ?? '' };
        listings.set(text, meta);
        out.push('```' + lang, text, '```', '');
        continue;
      }
      if (kind === 'panel') {
        const title = attrs.title ?? 'Worksheet panel';
        out.push(`> ###### ${title}`);
        for (const l of text.split('\n')) out.push(l.trim() ? `> ${l}` : '>');
        out.push('');
        continue;
      }
      const calloutKind = (attrs.type ?? 'note') as CalloutKind;
      const title = attrs.title ?? CALLOUT_LABEL[calloutKind] ?? 'Note';
      if (calloutKind === 'anchor') {
        out.push(`> [!anchor] ${text.replace(/\n+/g, ' ')}`, '');
        continue;
      }
      out.push(`> [!${calloutKind}] **${title}**`);
      for (const l of text.split('\n')) out.push(l.trim() ? `> ${l}` : '>');
      out.push('');
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (heading?.[1] && heading[2]) {
      const level = heading[1].length as 1 | 2 | 3;
      const text = heading[2].replace(/[*_`]/g, '').trim();
      outline.push({ level, text, id: headingId(text) });
      prose(text);
      // Emit an explicit anchor so the reading rail can scroll to exactly this id.
      out.push(`${heading[1]} ${heading[2]}`, `{#${headingId(text)}}`, '');
      i += 1;
      continue;
    }

    prose(line);
    out.push(line);
    i += 1;
  }

  return { markdown: out.join('\n'), listings, outline, words };
}

function guessLang(file: string): string {
  const ext = file.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    mjs: 'javascript',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    sql: 'sql',
    sh: 'bash',
    md: 'markdown',
    dockerfile: 'docker',
    toml: 'toml',
    py: 'python',
  };
  return map[ext] ?? 'text';
}

function CodeFrame({ meta, code, lang }: { meta: ListingMeta; code: string; lang: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the browser refused the clipboard; the text remains selectable */
    }
  };
  return (
    <figure className="code-frame not-prose my-6 overflow-hidden rounded-md border border-ink/50 bg-[#101820] shadow-paper">
      <figcaption className="code-head flex items-center justify-between gap-3 border-b border-white/10 bg-black/30 px-3 py-1.5 font-mono text-[11px] text-white/70">
        <span className="flex min-w-0 items-center gap-2">
          <FileCode2 className="size-3.5 shrink-0 text-ochre" aria-hidden />
          <span className="truncate font-semibold text-white/85">{meta.file}</span>
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider">{lang}</span>
        </span>
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? 'Copied to clipboard' : `Copy ${meta.file}`}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-white/10 hover:text-white"
        >
          {copied ? <Check className="size-3.5 text-jade" /> : <Copy className="size-3.5" />}
          {copied ? 'copied' : 'copy'}
        </button>
      </figcaption>
      <pre className="overflow-x-auto p-4 text-[0.82rem] leading-[1.62] text-white/90">
        <code className={`language-${lang} block`}>{code}</code>
      </pre>
      {meta.caption ? (
        <p className="border-t border-white/10 bg-black/20 px-4 py-2 text-[12px] italic text-white/70">{meta.caption}</p>
      ) : null}
    </figure>
  );
}

const CALLOUT_CLASS: Record<CalloutKind, string> = {
  tip: 'book-callout-tip',
  warning: 'book-callout-warning',
  danger: 'book-callout-caution',
  key: 'book-callout-tip',
  anchor: 'book-callout-note',
  note: 'book-callout-note',
};

function calloutFrom(children: React.ReactNode[]): { kind: CalloutKind; title?: string; rest: React.ReactNode[] } | null {
  // `preprocess` always writes the marker at the head of the blockquote's first paragraph:
  //   > [!key] **Key Concept**          a titled callout, the body follows
  //   > [!anchor] the sentence…         a pull quote, no title
  // react-markdown gives us a <p> whose children are the marker text plus the title element, so the
  // marker is stripped in place and the leading <strong> becomes the caption.
  const arr = React.Children.toArray(children);
  const idx = arr.findIndex((n) => (typeof n === 'string' ? n.trim().length > 0 : React.isValidElement(n) && nodeText(n).trim().length > 0));
  if (idx < 0) return null;
  const target = arr[idx];
  if (target === undefined) return null;
  const flat = typeof target === 'string' ? target : nodeText(target);
  const m = /^\s*\[!(\w+)\]\s*/.exec(flat);
  if (!m) return null;
  const kindRaw = m[1] ?? 'note';
  const kind: CalloutKind = (['tip', 'warning', 'danger', 'key', 'anchor', 'note'] as string[]).includes(kindRaw)
    ? (kindRaw as CalloutKind)
    : 'note';
  const others = arr.filter((_, i) => i !== idx);

  if (typeof target === 'string') {
    const rest0 = target.replace(m[0], '').trim();
    if (kind === 'anchor') return { kind, rest: [rest0, ...others].filter((n) => n !== '') };
    const bold = /^\*\*(.+?)\*\*\s*/.exec(rest0);
    return bold?.[1]
      ? { kind, title: bold[1], rest: [rest0.replace(bold[0], '').trim(), ...others].filter((n) => n !== '') }
      : { kind, title: rest0 || undefined, rest: others };
  }

  const kids = React.Children.toArray((target as React.ReactElement<{ children?: React.ReactNode }>).props.children ?? []);
  const cleaned = kids
    .map((k) => (typeof k === 'string' ? k.replace(/\[!\w+\]\s*/, '') : k))
    .filter((k) => (typeof k === 'string' ? k.trim().length > 0 : true));
  const titleNode = cleaned.find((k) => React.isValidElement(k) && ((k as React.ReactElement).type === 'strong' || (k as React.ReactElement).type === 'b'));
  const title = titleNode ? nodeText(titleNode).trim() : undefined;
  const kept = titleNode && kind !== 'anchor' ? cleaned.filter((k) => k !== titleNode) : cleaned;
  const head = kept.length ? React.cloneElement(target as React.ReactElement, undefined, kept) : null;
  const rest = [head, ...others].filter((n) => n !== null);
  return { kind, title: kind === 'anchor' ? undefined : title, rest };
}

function nodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (React.isValidElement(node)) return nodeText((node.props as { children?: React.ReactNode }).children);
  return '';
}

export interface MarkdownArticleProps {
  markdown: string;
  /** Reading width; the reader control offers narrow/normal/wide. */
  className?: string;
  /** Base path used to rewrite relative image links (`../assets/…`) into site URLs. */
  assetRewriter?: (src: string) => string;
  onHeadings?: (outline: PreparedDoc['outline']) => void;
  showCaptions?: boolean;
}

export function MarkdownArticle({ markdown, className, assetRewriter, onHeadings, showCaptions = true }: MarkdownArticleProps) {
  const doc = React.useMemo(() => preprocess(markdown), [markdown]);
  React.useEffect(() => onHeadings?.(doc.outline), [doc.outline, onHeadings]);

  const components: Components = React.useMemo(
    () => ({
      h1: ({ children, ...p }) => (
        <h1 id={headingId(nodeText(children))} {...p}>
          {children}
        </h1>
      ),
      h2: ({ children, ...p }) => (
        <h2 id={headingId(nodeText(children))} {...p}>
          {children}
        </h2>
      ),
      h3: ({ children, ...p }) => (
        <h3 id={headingId(nodeText(children))} {...p}>
          {children}
        </h3>
      ),
      p: ({ children, ...p }) => {
        // `{#id}` anchors emitted by preprocess render as a stray paragraph: absorb them.
        const text = nodeText(children).trim();
        if (/^\{#/.test(text)) return null;
        return <p {...p}>{children}</p>;
      },
      blockquote: ({ children }) => {
        const arr = React.Children.toArray(children);
        const callout = calloutFrom(arr);
        if (!callout) return <blockquote>{arr}</blockquote>;
        if (callout.kind === 'anchor') {
          return (
            <p className="display my-8 border-l-4 border-accent bg-card/60 px-5 py-4 text-[1.35rem] leading-snug text-foreground italic" role="note">
              “{nodeText(callout.rest).trim()}”
            </p>
          );
        }
        return (
          <aside className={cn('book-callout not-prose rounded-md border-l-4 p-4', CALLOUT_CLASS[callout.kind])} role="note">
            {callout.title ? (
              <p className="rule-label mb-1.5 text-[0.7rem] uppercase tracking-[0.14em] opacity-80">{callout.title}</p>
            ) : null}
            <div className="prose-book">{callout.rest}</div>
          </aside>
        );
      },
      pre: ({ children }) => <>{children}</>,
      code: (props) => {
        const { className: codeClass, children, node: _node, ...rest } = props;
        void _node;
        const raw = String(nodeText(children)).replace(/\n$/, '');
        const meta = doc.listings.get(raw);
        const lang = /language-([\w-]+)/.exec(codeClass ?? '')?.[1] ?? 'text';
        const inline = !codeClass && !meta;
        if (inline) return <code className={codeClass} {...rest}>{children}</code>;
        if (meta) return <CodeFrame meta={meta} code={raw} lang={lang} />;
        return (
          <figure className="code-frame not-prose my-5 overflow-hidden rounded-md border bg-[#101820]">
            <pre className="overflow-x-auto p-4 text-[0.82rem] leading-[1.6] text-white/90">
              <code className={`language-${lang} block`}>{raw}</code>
            </pre>
          </figure>
        );
      },
      img: ({ src, alt }) => (
        <figure className="book-figure not-prose my-6">
          <img
            src={src ? (assetRewriter ? assetRewriter(String(src)) : String(src)) : ''}
            alt={alt ?? ''}
            loading="lazy"
            className="w-full rounded-md border bg-card/70"
          />
          {showCaptions && alt ? <figcaption className="book-figure-caption mt-2 text-[0.84rem] italic text-muted-foreground">{alt}</figcaption> : null}
        </figure>
      ),
      table: ({ children, ...p }) => (
        <div className="not-prose my-6 overflow-x-auto rounded-md border shadow-sm">
          <table className="w-full border-collapse text-[0.92rem]">{children}</table>
          <span className="hidden">{p.role}</span>
        </div>
      ),
      thead: ({ children, ...p }) => (
        <thead className="bg-muted/70" {...p}>
          {children}
        </thead>
      ),
      th: ({ children, ...p }) => (
        <th className="border-b px-3 py-2 text-left align-bottom font-semibold" {...p}>
          {children}
        </th>
      ),
      td: ({ children, ...p }) => (
        <td className="border-b px-3 py-2 align-top" {...p}>
          {children}
        </td>
      ),
      tr: ({ children, ...p }) => (
        <tr className="odd:bg-card/40" {...p}>
          {children}
        </tr>
      ),
      a: ({ href, children, ...p }) => {
        const external = typeof href === 'string' && /^https?:/.test(href);
        return (
          <a
            href={href}
            target={external ? '_blank' : undefined}
            rel={external ? 'noreferrer noopener' : undefined}
            {...p}
          >
            {children}
          </a>
        );
      },
    }),
    [doc.listings, assetRewriter, showCaptions],
  );

  return (
    <article className={cn('prose-book max-w-none', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={components}
      >
        {doc.markdown}
      </ReactMarkdown>
    </article>
  );
}

export function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 220));
}
