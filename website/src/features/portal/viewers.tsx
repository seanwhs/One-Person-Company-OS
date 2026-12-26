import * as React from 'react';
import { BookText, Download, ExternalLink, Feather, FileText, Images, Play, Video as VideoIcon, Wand2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/input';
import { MarkdownArticle } from '@/components/reader/MarkdownArticle';
import { fetchText } from '@/lib/content';
import { formatBytes, getBlob, type LibraryItem } from '@/lib/library';
import { resolveAsset, useActiveHeading } from '@/lib/reader';
import { coverFor } from '@/lib/catalogue';
import { Eyebrow, Kbd } from './Chrome';
import { Notice } from './States';
import './reader.css';

/**
 * The viewers behind the library catalogue. Everything a reader uploads is either a blob inside
 * IndexedDB (so it works with no network at all), a text body stored in the manifest, or a URL.
 * Each viewer states which it is, offers download/open, and never pretends to play something it
 * cannot — an external video link is a link, not a broken player.
 */

export function useBlobUrl(id: string | null): { url: string | null; state: 'idle' | 'loading' | 'ready' | 'missing' } {
  const [url, setUrl] = React.useState<string | null>(null);
  const [state, setState] = React.useState<'idle' | 'loading' | 'ready' | 'missing'>('idle');

  React.useEffect(() => {
    if (!id) {
      setUrl(null);
      setState('idle');
      return;
    }
    let revoked: string | null = null;
    let alive = true;
    setState('loading');
    void getBlob(id).then((blob) => {
      if (!alive) return;
      if (!blob) {
        setState('missing');
        return;
      }
      revoked = URL.createObjectURL(blob);
      setUrl(revoked);
      setState('ready');
    });
    return () => {
      alive = false;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [id]);

  return { url, state };
}

/** A page image inside a comic: blob id, bundled asset path, or absolute URL. */
export function isDirectSrc(page: string): boolean {
  return /^(https?:|\.|\/|content\/|assets\/|library\/)/.test(page);
}

export function usePageSrc(page: string | undefined): { url: string | null; state: 'idle' | 'loading' | 'ready' | 'missing' } {
  const direct = page && isDirectSrc(page) ? resolveAsset(page) : null;
  const blob = useBlobUrl(page && !isDirectSrc(page) ? page : null);
  if (direct) return { url: direct, state: 'ready' };
  return blob;
}

export const CATEGORY_ICON: Record<LibraryItem['category'], React.ComponentType<{ className?: string }>> = {
  book: BookText,
  doc: FileText,
  comic: Images,
  video: VideoIcon,
  story: Feather,
};

export function CoverThumb({ item, className = 'aspect-[4/3]' }: { item: LibraryItem; className?: string }) {
  const { url, state } = usePageSrc(coverFor(item) ?? undefined);

  const Icon = CATEGORY_ICON[item.category];
  if (state === 'ready' && url) {
    return (
      <div className={`relative overflow-hidden rounded-md border bg-card ${className}`}>
        <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
      </div>
    );
  }
  return (
    <div className={`cover-strip relative grid place-items-center overflow-hidden rounded-md border bg-muted/40 ${className}`} aria-hidden>
      {state === 'loading' ? <Skeleton className="absolute inset-0 rounded-none" /> : null}
      <span className="flex flex-col items-center gap-1 text-muted-foreground">
        <Icon className="size-6" />
        <span className="rule-label text-[9px]">{item.category}</span>
      </span>
    </div>
  );
}

export function ComicViewer({ item }: { item: LibraryItem }) {
  const pages = item.pages?.length ? item.pages : [item.id];
  const [index, setIndex] = React.useState(0);
  const [turn, setTurn] = React.useState<'next' | 'prev' | null>(null);
  const current = pages[index];
  const { url, state } = usePageSrc(current);

  const goTo = React.useCallback((target: number) => {
    setIndex((i) => {
      const next = Math.min(pages.length - 1, Math.max(0, target));
      setTurn(next >= i ? 'next' : 'prev');
      return next;
    });
  }, [pages.length]);
  const step = React.useCallback((dir: 1 | -1) => goTo(index + dir), [goTo, index]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'Home') goTo(0);
      else if (e.key === 'End') goTo(pages.length - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, goTo, pages.length]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <Eyebrow>
          Page {index + 1} of {pages.length}
        </Eyebrow>
        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => step(-1)} disabled={index === 0} aria-label="Previous page">
            ← Prev
          </Button>
          <Button variant="outline" size="sm" onClick={() => step(1)} disabled={index >= pages.length - 1} aria-label="Next page">
            Next →
          </Button>
        </div>
      </div>

      <figure className="figure-frame relative grid min-h-64 place-items-center overflow-hidden bg-shophouse-paper/60 p-2">
        {state === 'loading' ? <Skeleton className="h-64 w-full" /> : null}
        {state === 'missing' ? (
          <Notice tone="warn" title="This page is not in IndexedDB">
            <p>
              The manifest lists a page called <code className="font-mono">{current}</code> but the file itself was not carried over. Restore it
              by importing the manifest JSON that includes files, or re-upload the page.
            </p>
          </Notice>
        ) : null}
        {state === 'ready' && url ? (
          <img key={url} src={url} alt={`${item.title} — page ${index + 1}`} className="comic-page max-h-[62vh] w-auto max-w-full rounded-sm object-contain" data-turn={turn ?? undefined} />
        ) : null}
      </figure>

      <p className="text-[11.5px] text-muted-foreground">
        <Kbd>←</Kbd> <Kbd>→</Kbd> turn pages · <Kbd>Home</Kbd> <Kbd>End</Kbd> first and last
      </p>

      {pages.length > 1 ? (
        <ol className="reader-rail flex gap-2 overflow-x-auto pb-2" aria-label="Filmstrip">
          {pages.map((p, i) => (
            <li key={`${p}-${i}`}>
              <button
                type="button"
                onClick={() => {
                  setTurn(i > index ? 'next' : 'prev');
                  setIndex(i);
                }}
                aria-label={`Go to page ${i + 1}`}
                aria-current={i === index}
                className={`cover-frame block h-20 w-16 overflow-hidden rounded bg-card transition-transform ${i === index ? 'scale-105 outline-2 outline-offset-2 outline-[var(--terracotta)]' : 'opacity-75 hover:opacity-100'}`}
              >
                <Filmthumb page={p} />
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

function Filmthumb({ page }: { page: string }) {
  const { url, state } = usePageSrc(page);
  if (state === 'ready' && url) return <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />;
  return <span className="grid h-full place-items-center text-[9px] text-muted-foreground">{state === 'loading' ? '…' : '—'}</span>;
}

export function VideoViewer({ item }: { item: LibraryItem }) {
  const directFile = item.storage === 'idb' || /\.(mp4|webm|ogv|ogg|mov)(\?|$)/i.test(item.url ?? '');
  const { url: blobUrl, state } = useBlobUrl(item.storage === 'idb' ? item.id : null);
  const src = item.storage === 'idb' ? blobUrl : item.url;

  if (!directFile && item.url) {
    return (
      <div className="space-y-3">
        <div className="panel-quiet flex flex-col items-start gap-3 p-5">
          <p className="flex items-center gap-2 font-semibold">
            <Play className="size-4" aria-hidden /> A linked video, not a file
          </p>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            This entry points at an external page. GitHub Pages will not embed every host, so the portal gives you the link instead of a
            grey rectangle. The title, tags and summary still live in your catalogue.
          </p>
          <Button asChild size="sm">
            <a href={item.url} target="_blank" rel="noreferrer noopener">
              <ExternalLink />
              Open the link
            </a>
          </Button>
          <p className="break-all font-mono text-[11px] text-muted-foreground">{item.url}</p>
        </div>
        {item.text ? <MarkdownArticle markdown={item.text} assetRewriter={resolveAsset} /> : null}
      </div>
    );
  }

  if (state === 'loading') return <Skeleton className="aspect-video w-full rounded-lg" />;
  if (!src) {
    return (
      <Notice tone="warn" title="The video file is not in this browser">
        <p>
          Its metadata is in the catalogue, but the blob lives in IndexedDB on the machine that uploaded it. Import the manifest JSON
          exported <em>with files</em>, or upload the video again from the uploader.
        </p>
      </Notice>
    );
  }
  return (
    <video
      src={src}
      controls
      playsInline
      preload="metadata"
      className="max-h-[62vh] w-full rounded-lg border bg-black"
      aria-label={item.title}
    />
  );
}

/** Markdown/plain-text reader for library items (docs, stories, pasted text). */
export function TextItemViewer({ item, className }: { item: LibraryItem; className?: string }) {
  const [text, setText] = React.useState<string | null>(item.text ?? null);
  const [state, setState] = React.useState<'loading' | 'ready' | 'missing'>(item.text ? 'ready' : item.url ? 'loading' : 'missing');
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const active = useActiveHeading(bodyRef);

  React.useEffect(() => {
    if (item.text) {
      setText(item.text);
      setState('ready');
      return;
    }
    if (!item.url) {
      setText(null);
      setState('missing');
      return;
    }
    let alive = true;
    setState('loading');
    void fetchText(resolveAsset(item.url)).then((body) => {
      if (!alive) return;
      setText(body);
      setState(body ? 'ready' : 'missing');
    });
    return () => {
      alive = false;
    };
  }, [item.id, item.text, item.url]);

  if (state === 'loading') {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    );
  }
  if (state === 'missing' || !text) {
    return (
      <Notice tone="warn" title="Nothing to read in this entry">
        <p>
          <code className="font-mono">{item.fileName ?? item.url ?? item.id}</code> has no text body and no fetchable URL. For .docx or .pdf the
          portal offers download and open rather than a converter.
        </p>
      </Notice>
    );
  }

  const isPlain = /\.(txt|csv|log|json|ya?ml|toml)$/i.test(item.fileName ?? item.url ?? '') || item.mime === 'text/plain';
  return (
    <div ref={bodyRef} className={className}>
      {isPlain ? (
        <pre className="reader-rail max-h-[62vh] overflow-auto rounded-lg border bg-background/80 p-4 font-mono text-[12px] leading-relaxed">{text}</pre>
      ) : (
        <MarkdownArticle markdown={text} assetRewriter={resolveAsset} />
      )}
      {active ? <span className="sr-only" aria-live="polite">Current section: {active}</span> : null}
    </div>
  );
}

/** .docx / .pdf and any other binary: get it out of IndexedDB and hand it to the OS. */
export function FileItemViewer({ item }: { item: LibraryItem }) {
  const { url, state } = useBlobUrl(item.storage === 'idb' ? item.id : null);
  const href = item.storage === 'idb' ? url : resolveAsset(item.url ?? '');
  const name = item.fileName ?? item.title;

  if (item.storage === 'idb' && state === 'loading') return <Skeleton className="h-32 rounded-lg" />;

  return (
    <div className="panel-quiet flex flex-col gap-4 p-5">
      <p className="flex flex-wrap items-center gap-2">
        <Badge variant="ink">{item.mime ?? 'file'}</Badge>
        <span className="font-mono text-[12px]">{formatBytes(item.sizeBytes ?? 0)}</span>
        <span className="break-all text-[12px] text-muted-foreground">{name}</span>
      </p>
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        The portal stores the file itself, so it can be opened or downloaded with no network and no converter. Word and spreadsheet files are
        not rendered in the browser — this is deliberate, because a wrong rendering of a manuscript is worse than a download.
      </p>
      <div className="flex flex-wrap gap-2">
        {href ? (
          <>
            <Button asChild size="sm">
              <a href={href} download={name} aria-label={`Download ${name}`}>
                <Download />
                Download
              </a>
            </Button>
            <Button asChild size="sm" variant="outline">
              <a href={href} target="_blank" rel="noreferrer noopener" aria-label={`Open ${name} in a new tab`}>
                <ExternalLink />
                Open in a new tab
              </a>
            </Button>
          </>
        ) : (
          <Badge variant="warn">file bytes not present in this browser</Badge>
        )}
        {item.storage === 'url' ? <span className="self-center font-mono text-[11px] text-muted-foreground">{item.url}</span> : null}
      </div>
      {item.summary ? (
        <p className="border-t pt-3 text-[13px] leading-relaxed">
          <Wand2 className="mr-1 inline size-3.5 text-accent" aria-hidden />
          {item.summary}
        </p>
      ) : null}
    </div>
  );
}

export function ItemViewer({ item }: { item: LibraryItem }) {
  if (item.category === 'comic') return <ComicViewer item={item} />;
  if (item.category === 'video') return <VideoViewer item={item} />;
  if (item.category === 'book' || (item.storage === 'idb' && !/^(text|image|video)\//.test(item.mime ?? ''))) return <FileItemViewer item={item} />;
  return <TextItemViewer item={item} />;
}
