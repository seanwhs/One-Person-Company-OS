import * as React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CloudUpload,
  Download,
  FileJson,
  FileUp,
  FolderInput,
  HardDrive,
  Pencil,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input, Skeleton, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tip } from '@/components/ui/tooltip';
import {
  addItem,
  CATEGORY_META,
  exportManifest,
  formatBytes,
  guessCategory,
  importManifest,
  libraryStats,
  listItems,
  removeItem,
  updateItem,
  type ImportReport,
  type LibraryCategory,
  type LibraryItem,
} from '@/lib/library';
import { LIBRARY_BASE } from '@/lib/content';
import { copyText, formatNumber, probeAsset, relativeDay } from '@/lib/reader';
import { coverFor } from '@/lib/catalogue';
import { Eyebrow, PageIntro, SectionHead, StatStrip } from '@/features/portal/Chrome';
import { MissingContent, Notice } from '@/features/portal/States';
import { CoverThumb } from '@/features/portal/viewers';

/**
 * The uploader. GitHub Pages serves files and cannot receive them, so this page writes into
 * IndexedDB, keeps the metadata in the same store, and hands the whole catalogue out as a JSON
 * manifest a reader can commit to the repository. The instructions panel names the exact paths and
 * git commands, because "upload it" has no meaning on a static host without them.
 */

const MAX_HINT_BYTES = 40 * 1024 * 1024;
const PUBLISHED_MANIFEST = `${LIBRARY_BASE}/library-manifest.json`;

export default function UploadPage() {
  const [params] = useSearchParams();
  const editingId = params.get('item');

  const [items, setItems] = React.useState<LibraryItem[]>([]);
  const [stats, setStats] = React.useState<Awaited<ReturnType<typeof libraryStats>> | null>(null);
  const [quota, setQuota] = React.useState<{ usage: number; quota: number } | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [category, setCategory] = React.useState<LibraryCategory>('doc');
  const [autoCategory, setAutoCategory] = React.useState(true);
  const [files, setFiles] = React.useState<File[]>([]);
  const [title, setTitle] = React.useState('');
  const [tags, setTags] = React.useState('');
  const [summary, setSummary] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: 'ok' | 'warn' | 'danger'; body: string } | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [editing, setEditing] = React.useState<LibraryItem | null>(null);

  const [includeFiles, setIncludeFiles] = React.useState(true);
  const [report, setReport] = React.useState<ImportReport | null>(null);
  const [published, setPublished] = React.useState<boolean | null>(null);

  const refresh = React.useCallback(() => {
    void Promise.all([listItems(), libraryStats()]).then(([list, s]) => {
      setItems(list);
      setStats(s);
      setLoading(false);
    });
    if (navigator.storage?.estimate) {
      void navigator.storage.estimate().then((e) => setQuota({ usage: e.usage ?? 0, quota: e.quota ?? 0 }));
    }
  }, []);

  React.useEffect(() => {
    refresh();
    void probeAsset(PUBLISHED_MANIFEST).then(setPublished);
  }, [refresh]);

  React.useEffect(() => {
    if (!editingId) return;
    const item = items.find((i) => i.id === editingId);
    if (item) loadForEdit(item);
  }, [editingId, items]);

  const acceptFor = (cat: LibraryCategory): string[] =>
    CATEGORY_META[cat].accept
      .split(',')
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean);

  const fileMatches = (file: File, cat: LibraryCategory): boolean => {
    const rules = acceptFor(cat);
    const name = file.name.toLowerCase();
    const type = (file.type || '').toLowerCase();
    return rules.some((r) => (r.startsWith('.') ? name.endsWith(r) : type === r || type.startsWith(`${r.split('/')[0]}/`)));
  };

  const acceptFiles = (incoming: File[]): void => {
    if (!incoming.length) return;
    const guess = guessCategory(incoming[0] ?? new File([], 'x'));
    const first = incoming[0];
    if (autoCategory && first) setCategory(guess);
    const rejects = incoming.filter((f) => !fileMatches(f, autoCategory ? guess : category));
    const keeps = incoming.filter((f) => fileMatches(f, autoCategory ? guess : category));
    setFiles((prev) => [...prev, ...keeps]);
    if (!title && first) setTitle(defaultTitle(first.name));
    setMessage(
      rejects.length
        ? {
            tone: 'warn',
            body: `Accepted ${keeps.length} file(s) as “${CATEGORY_META[autoCategory ? guess : category].label}”. Held back: ${rejects
              .map((r) => r.name)
              .join(', ')} — that kind does not belong in this category.`,
          }
        : keeps.length
          ? { tone: 'ok', body: `${keeps.length} file(s) queued. Comic sets keep the order you see; use the arrows to reorder pages.` }
          : null,
    );
  };

  const canSubmit = files.length > 0 || Boolean(url.trim()) || Boolean(text.trim());

  const submit = async (): Promise<void> => {
    setBusy(true);
    try {
      const parsedTags = tags.split(',').map((t) => t.trim()).filter(Boolean);
      if (editing) {
        await updateItem(editing.id, { title: title || editing.title, tags: parsedTags, summary, url: url || undefined });
        setMessage({ tone: 'ok', body: `Updated “${title || editing.title}”. Files already stored stay where they are.` });
        setEditing(null);
      } else {
        const created = await addItem({
          title,
          category,
          tags: parsedTags,
          summary,
          files,
          url: files.length ? undefined : url.trim() || undefined,
          text: files.length || url.trim() ? undefined : text,
        });
        setMessage({ tone: 'ok', body: `Saved “${created.title}” to this browser. It is in the catalogue now.` });
      }
      setFiles([]);
      setTitle('');
      setTags('');
      setSummary('');
      setUrl('');
      setText('');
      refresh();
    } catch (e) {
      setMessage({ tone: 'danger', body: e instanceof Error ? e.message : 'Storage refused the write.' });
    } finally {
      setBusy(false);
    }
  };

  const doExport = async (withFiles: boolean): Promise<void> => {
    const manifest = await exportManifest({ includeFiles: withFiles });
    const json = JSON.stringify(manifest, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = withFiles ? 'lumen-library-full.json' : 'lumen-library.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(href), 5000);
    setMessage({
      tone: 'ok',
      body: `Exported ${manifest.items.length} entries${withFiles ? ` with ${Object.keys(manifest.files ?? {}).length} files encoded` : ' (metadata only)'} — ${formatNumber(json.length)} bytes of JSON.`,
    });
  };

  const doImport = async (raw: string, mode: 'merge' | 'replace'): Promise<void> => {
    const result = await importManifest(raw, mode);
    setReport(result);
    refresh();
  };

  const totalQueued = files.reduce((s, f) => s + f.size, 0);

  const loadForEdit = (item: LibraryItem): void => {
    setTitle(item.title);
    setTags(item.tags.join(', '));
    setSummary(item.summary);
    setUrl(item.url ?? '');
    setCategory(item.category);
    setAutoCategory(false);
    setEditing(item);
    window.scrollTo({ top: 0, behavior: prefersSmooth() ? 'smooth' : 'auto' });
  };

  return (
    <div className="pb-6">
      <PageIntro
        kicker="Uploader · your content, this device"
        title={
          <>
            Put your own material <span className="text-primary">on the same shelf</span>
          </>
        }
        standfirst="Drag files in, or paste text. Books, docs, comics, videos and stories each get their own rules and their own viewer, and everything is stored locally in IndexedDB — no server, no account, no third party. The manifest buttons are how a personal shelf becomes a public one."
        meta={
          <>
            <span>{items.length} entries in this browser</span>
            <span>{stats ? `${formatNumber(stats.items)} records · ${formatBytes(stats.bytes)}` : 'measuring…'}</span>
            <span>{quota && quota.quota ? `${Math.round((quota.usage / quota.quota) * 1000) / 10}% of the browser's budget used` : 'budget unknown'}</span>
          </>
        }
        aside={
          <div className="panel space-y-3 p-4">
            <Eyebrow>Storage readout</Eyebrow>
            {stats ? (
              <ul className="space-y-1.5">
                {(Object.keys(CATEGORY_META) as LibraryCategory[]).map((c) => (
                  <li key={c} className="flex items-center justify-between gap-3 text-[12px]">
                    <span className="flex items-center gap-2">
                      <span className="inline-block size-2 rounded-full" style={{ background: CATEGORY_DOT[c] }} aria-hidden />
                      {CATEGORY_META[c].label}
                    </span>
                    <span className="font-mono tabular-nums text-muted-foreground">{stats.byCategory[c]}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <Skeleton className="h-20" />
            )}
            {quota ? (
              <div className="border-t pt-2 text-[11.5px] text-muted-foreground">
                <p className="flex items-center gap-1.5">
                  <HardDrive className="size-3.5" aria-hidden /> {formatBytes(quota.usage)} used of {formatBytes(quota.quota)}
                </p>
                <p className="mt-1 font-mono text-[10.5px]">store: lumen-library / items + blobs</p>
              </div>
            ) : null}
            <p className="border-t pt-2 text-[11px] leading-relaxed text-muted-foreground">
              Clearing site data or using a private window deletes uploads. Export before you switch machines.
            </p>
          </div>
        }
      />

      <section aria-labelledby="drop-head" className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <SectionHead id="drop-head" eyebrow="Step one" title="Add the files" />
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              acceptFiles(Array.from(e.dataTransfer.files));
            }}
            className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${dragging ? 'dropzone-active' : 'bg-card/50'}`}
          >
            <CloudUpload className="mx-auto size-8 text-muted-foreground" aria-hidden />
            <p className="display mt-2 text-lg">Drop files here</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Category is guessed from the file — {CATEGORY_META.book.accept} · {CATEGORY_META.doc.accept} · {CATEGORY_META.comic.accept} ·{' '}
              {CATEGORY_META.video.accept}
            </p>
            <label className="mt-4 inline-flex">
              <span className="sr-only">Choose files to upload</span>
              <input
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => {
                  acceptFiles(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
              <span className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border-2 border-foreground/70 px-4 text-sm font-semibold transition-colors hover:bg-foreground hover:text-background">
                <FileUp />
                Pick files
              </span>
            </label>
          </div>

          {files.length ? (
            <ol className="mt-4 space-y-2" aria-label="Queued files">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-md border bg-card/70 px-3 py-2">
                  <span className="w-6 shrink-0 text-center font-mono text-[11px] text-muted-foreground">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">{f.name}</span>
                    <span className="block font-mono text-[10.5px] text-muted-foreground">
                      {formatBytes(f.size)} · {f.type || 'unknown type'} · detected: {CATEGORY_META[guessCategory(f)].label}
                    </span>
                  </span>
                  {category === 'comic' && files.length > 1 ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Move ${f.name} earlier`}
                        disabled={i === 0}
                        onClick={() =>
                          setFiles((prev) => {
                            const next = [...prev];
                            const [moved] = next.splice(i, 1);
                            if (moved) next.splice(Math.max(0, i - 1), 0, moved);
                            return next;
                          })
                        }
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Move ${f.name} later`}
                        disabled={i === files.length - 1}
                        onClick={() =>
                          setFiles((prev) => {
                            const next = [...prev];
                            const [moved] = next.splice(i, 1);
                            if (moved) next.splice(Math.min(prev.length, i + 1), 0, moved);
                            return next;
                          })
                        }
                      >
                        <ArrowDown />
                      </Button>
                    </span>
                  ) : null}
                  <Button variant="ghost" size="icon" className="size-7 text-destructive" aria-label={`Remove ${f.name}`} onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                </li>
              ))}
            </ol>
          ) : null}

          <ul className="mt-3 flex flex-wrap gap-2" aria-label="Category rules">
            {(Object.keys(CATEGORY_META) as LibraryCategory[]).map((c) => (
              <li key={c}>
                <button
                  type="button"
                  onClick={() => {
                    setCategory(c);
                    setAutoCategory(false);
                  }}
                  aria-pressed={category === c}
                  className={`rounded-full border px-3 py-1 text-[11.5px] transition-colors ${
                    category === c ? 'border-primary bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:border-foreground/40'
                  }`}
                >
                  {CATEGORY_META[c].label}
                  <span className="ml-1.5 font-mono text-[9.5px] opacity-70">{CATEGORY_META[c].accept.split(',').length} rules</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11.5px] text-muted-foreground">
            {CATEGORY_META[category].hint}
            {autoCategory ? ' · category follows the first dropped file' : ' · category set by hand'}
          </p>
        </div>

        <div className="lg:col-span-5">
          <SectionHead eyebrow="Step two" title="Name it and keep it" />
          <form
            className="panel space-y-4 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {editing ? (
              <Notice tone="warn" title={`Editing “${editing.title}”`} action={<Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Stop editing</Button>}>
                <p>Metadata only — the stored file bytes are untouched, so add files here to create a new entry instead.</p>
              </Notice>
            ) : null}

            <Field label="Title" htmlFor="up-title" hint={files[0] ? `Suggested: ${defaultTitle(files[0].name)}` : 'What a reader will search for'}>
              <Input id="up-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={files[0]?.name ?? 'Untitled entry'} />
            </Field>

            <Field label="Tags" htmlFor="up-tags" hint="Comma separated. Tags drive the library filter.">
              <Input id="up-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="queue, drill, friday" />
            </Field>

            <Field label="Summary" htmlFor="up-summary" hint="One or two sentences. Stored in the manifest.">
              <Textarea id="up-summary" rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What this is, and which chapter it belongs beside." />
            </Field>

            <Field label="External link" htmlFor="up-url" hint="For a video or document you do not want to store bytes for.">
              <Input id="up-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" inputMode="url" />
            </Field>

            {(category === 'story' || category === 'doc') && !files.length ? (
              <Field label="Or paste the text" htmlFor="up-text" hint="Markdown, rendered by the same article component the books use.">
                <Textarea id="up-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={'# Uncle Seng Huat counts his tickets\n\n…'} />
              </Field>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
              <span className="text-[11.5px] text-muted-foreground">
                {files.length
                  ? `${files.length} file(s) · ${formatBytes(totalQueued)}`
                  : url
                    ? 'link only'
                    : text
                      ? `${formatNumber(new Blob([text]).size)} of text`
                      : 'nothing queued yet'}
                {totalQueued > MAX_HINT_BYTES ? ' — large; IndexedDB may refuse it on a phone' : ''}
              </span>
              <Button type="submit" disabled={!canSubmit || busy}>
                {busy ? <Skeleton className="size-4 rounded-full" /> : <Check />}
                {editing ? 'Save changes' : 'Add to library'}
              </Button>
            </div>
          </form>

          {message ? (
            <Notice tone={message.tone} title={message.tone === 'ok' ? 'Done' : message.tone === 'warn' ? 'Partly accepted' : 'Not stored'} className="mt-4">
              <p>{message.body}</p>
            </Notice>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="manifest-head" id="manifest" className="mt-14 grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <SectionHead id="manifest-head" index="01" eyebrow="Take it with you" title="Manifest export" note="JSON, versioned as lumen-library@1. With files, every stored blob is base64-encoded inside the document — big, but complete." />
          <div className="panel space-y-4 p-5">
            <Switch
              id="inc-files"
              checked={includeFiles}
              onCheckedChange={setIncludeFiles}
              label="Include the file bytes"
              hint={`Adds images, videos and documents as data URLs. Metadata only keeps the JSON small and diffable.`}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void doExport(includeFiles)}>
                <Download />
                Download {includeFiles ? 'full' : 'metadata'} manifest
              </Button>
              <Button variant="outline" onClick={() => void copyText(JSON.stringify({ schema: 'lumen-library@1' }, null, 2))}>
                <FileJson />
                Copy schema header
              </Button>
            </div>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              Bundled entries (the shipped books, docs and artwork sets) are not exported — only what you added, so the file stays yours.
            </p>
          </div>
        </div>

        <div className="lg:col-span-7">
          <SectionHead index="02" eyebrow="Bring it back" title="Manifest import" note="Drop a manifest JSON, pick it, or pull the published one if the repository ships it." />
          <div className="grid gap-4 md:grid-cols-2">
            <ImportDrop onImport={(raw) => void doImport(raw, 'merge')} label="Merge into this shelf" />
            <ImportDrop onImport={(raw) => void doImport(raw, 'replace')} label="Replace this shelf" tone="danger" />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {published === null ? <Skeleton className="h-8 w-56 rounded-md" /> : null}
            {published ? (
              <Button
                variant="subtle"
                size="sm"
                onClick={() => {
                  void fetch(PUBLISHED_MANIFEST)
                    .then((r) => (r.ok ? r.text() : Promise.reject(new Error('not found'))))
                    .then((raw) => doImport(raw, 'merge'))
                    .catch(() => setMessage({ tone: 'warn', body: `No manifest published at ${PUBLISHED_MANIFEST} yet.` }));
                }}
              >
                <FolderInput />
                Pull the published catalogue
              </Button>
            ) : (
              <Tip content={`Nothing at ${PUBLISHED_MANIFEST}. Commit your exported manifest there and Pages will serve it to everyone.`}>
                <span className="inline-flex h-8 items-center gap-2 rounded-md border border-dashed px-3 text-[12px] text-muted-foreground">
                  <FolderInput className="size-3.5" /> no published manifest
                </span>
              </Tip>
            )}
            <span className="text-[11.5px] text-muted-foreground">The published path is read by anyone who opens this portal.</span>
          </div>

          {report ? (
            <div className="panel mt-4 p-5" role="status" aria-live="polite">
              <p className="rule-label text-[10px] text-muted-foreground">Import report</p>
              <StatStrip
                minColumn="7rem"
                items={[
                  { label: 'Added', value: String(report.added) },
                  { label: 'Skipped', value: String(report.skipped), hint: 'duplicate ids' },
                  { label: 'Files restored', value: String(report.filesRestored) },
                  { label: 'Errors', value: String(report.errors.length) },
                ]}
              />
              {report.errors.length ? (
                <ul className="mt-3 space-y-1 text-[12px] text-destructive">
                  {report.errors.map((e) => (
                    <li key={e} className="font-mono">
                      {e}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="install-head" className="mt-14">
        <SectionHead
          id="install-head"
          index="03"
          eyebrow="From your browser to the repository"
          title="Install these files into the repo"
          note="This is a static GitHub Pages deployment: there is no upload endpoint, no database behind the site, and no server that could accept one. So the manifest is the transfer mechanism — you commit what you exported, and the next build publishes it for everyone."
        />
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="panel min-w-0 p-5">
            <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
              <Terminal className="size-3.5" aria-hidden /> Where the files go
            </p>
            <ul className="mt-3 space-y-2 text-[12.5px]">
              {INSTALL_PATHS.map((row) => (
                <li key={row.path} className="rounded-md border bg-background/70 p-3">
                  <p className="font-mono text-[11.5px] break-all text-foreground">{row.path}</p>
                  <p className="mt-1 break-words text-muted-foreground">{row.note}</p>
                </li>
              ))}
            </ul>
          </div>
          <div className="panel min-w-0 p-5">
            <p className="rule-label flex items-center gap-2 text-[10px] text-muted-foreground">
              <Upload className="size-3.5" aria-hidden /> The commands
            </p>
            <pre className="reader-rail mt-3 overflow-x-auto rounded-md border bg-background/80 p-3 font-mono text-[11.5px] leading-relaxed">{INSTALL_COMMANDS}</pre>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="subtle" onClick={() => void copyText(INSTALL_COMMANDS)}>
                <FileJson />
                Copy the script
              </Button>
              <Button size="sm" variant="ghost" asChild>
                <Link to="/library">Back to the catalogue</Link>
              </Button>
            </div>
            <p className="mt-3 text-[11.5px] leading-relaxed text-muted-foreground">
              Nothing here is destructive: <code className="font-mono">prebuild</code> copies content and artwork into{' '}
              <code className="font-mono">website/public/</code>, and <code className="font-mono">.github/workflows/pages.yml</code> publishes{' '}
              <code className="font-mono">website/dist</code>.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="existing-head" className="mt-14">
        <SectionHead
          id="existing-head"
          index="04"
          eyebrow="Everything on this device"
          title="Edit or remove your entries"
          note="Bundled entries are references to files the repository ships; they cannot be removed, only filtered out of view."
        />
        {loading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-28 rounded-lg" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <MissingContent what="No catalogue entries yet" where="indexedDB: lumen-library" hint="Seeding the bundled artefacts failed, or site data was cleared. Rescan below; uploads appear here as soon as they are saved." onRetry={refresh} />
        ) : (
          <ul className="overflow-hidden rounded-lg border bg-card/50">
            {items.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-3 border-b px-4 py-3 last:border-b-0">
                <CoverThumb item={item} className="h-12 w-16 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold">{item.title}</span>
                  <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                    {CATEGORY_META[item.category].label} · {item.source} · {item.storage}
                    {item.sizeBytes ? ` · ${formatBytes(item.sizeBytes)}` : ''} · {relativeDay(item.updatedAt)}
                    {coverFor(item) ? ' · cover' : ''}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" onClick={() => loadForEdit(item)} aria-label={`Edit ${item.title}`}>
                    <Pencil />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    disabled={item.source === 'bundled'}
                    onClick={() => {
                      void removeItem(item.id).then(refresh);
                    }}
                    aria-label={`Delete ${item.title}`}
                  >
                    <Trash2 />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------- helpers */

const CATEGORY_DOT: Record<LibraryCategory, string> = {
  book: '#C4552B',
  doc: '#186A5E',
  comic: '#C8912A',
  video: '#2D5D8E',
  story: '#5B3A6B',
};

function defaultTitle(name: string): string {
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

function prefersSmooth(): boolean {
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function ImportDrop({ onImport, label, tone = 'default' }: { onImport: (raw: string) => void; label: string; tone?: 'default' | 'danger' }) {
  const [over, setOver] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const read = (file: File | undefined): void => {
    if (!file) return;
    if (!/\.json$/i.test(file.name) && file.type && !file.type.includes('json')) {
      setErr('That is not a .json manifest.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setErr(null);
      onImport(String(reader.result ?? ''));
    };
    reader.onerror = () => setErr('The file could not be read.');
    reader.readAsText(file);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        read(e.dataTransfer.files[0]);
      }}
      className={`rounded-lg border-2 border-dashed p-4 transition-colors ${over ? 'dropzone-active' : 'bg-card/40'} ${tone === 'danger' ? 'border-destructive/40' : ''}`}
    >
      <p className="flex items-center gap-2 text-[13px] font-semibold">
        <FolderInput className="size-4" aria-hidden /> {label}
      </p>
      <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
        {tone === 'danger' ? 'Every uploaded entry and its stored file is removed first. Bundled references come back on the next visit.' : 'Entries already present, by id, are skipped rather than duplicated.'}
      </p>
      <label className="mt-3 inline-flex">
        <span className="sr-only">Choose a manifest file</span>
        <input
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(e) => {
            read(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <span className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-[12px] font-semibold transition-colors hover:bg-muted">
          <FileJson />
          Choose file
        </span>
      </label>
      {err ? <p className="mt-2 text-[11.5px] text-destructive">{err}</p> : null}
    </div>
  );
}

const INSTALL_PATHS: { path: string; note: string }[] = [
  { path: 'website/public/library/uploads/<your-file>', note: 'Binary entries: .docx, .pdf, images, video. The catalogue points at these paths instead of IndexedDB.' },
  { path: 'website/public/content/stories/<slug>.md', note: 'Story and prose text, so it is readable on GitHub and searchable by the portal.' },
  { path: 'website/public/library/library-manifest.json', note: 'The exported catalogue. “Pull the published catalogue” on this page reads exactly this path.' },
  { path: 'docs/CONTENT-CATALOG.json', note: 'Optional machine-readable index; tools/catalog.mjs regenerates it and the sync step copies it into the site.' },
];

const INSTALL_COMMANDS = `# from the repository root — GitHub Pages is static, so this is the whole "upload"
mkdir -p website/public/library/uploads website/public/content/stories

# 1. copy the files your manifest refers to
cp ~/Downloads/my-drill.pdf  website/public/library/uploads/
cp ~/Downloads/my-story.md   website/public/content/stories/

# 2. commit the manifest you exported from this page
cp ~/Downloads/lumen-library-full.json website/public/library/library-manifest.json

# 3. rebuild the local copy so the site serves what you committed
cd website && node scripts/sync-content.mjs && npm run build && cd ..

# 4. publish
git add website/public/library website/public/content/stories docs/CONTENT-CATALOG.json
git commit -m "content(library): add my-drill and my-story"
git push origin main`;
