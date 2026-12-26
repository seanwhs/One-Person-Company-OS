import { del, get, keys, set, createStore } from 'idb-keyval';

/**
 * The personal library: books (.docx/.pdf), docs (.md/.txt), comics (images or image sets),
 * videos (.mp4 files or links) and stories (.md/.txt).
 *
 * GitHub Pages serves static files only, so uploads cannot be committed to a server here.
 * Instead every file and its metadata go into IndexedDB — it survives reloads and restarts on
 * the reader's own machine — and `exportManifest()` writes the whole catalogue out as one JSON
 * file so a reader can commit it back into the repository, or move to another machine.
 * `importManifest()` reads that file back. Bundled items (the shipped books, tutorials and
 * comics) are seeded as references to `public/content` so the catalogue always starts full.
 */

const metaStore = createStore('lumen-library', 'items');
const blobStore = createStore('lumen-library', 'blobs');

export type LibraryCategory = 'book' | 'doc' | 'comic' | 'video' | 'story';
export type LibrarySource = 'bundled' | 'uploaded' | 'link';
export type LibraryStorage = 'idb' | 'url' | 'text';

export interface LibraryItem {
  id: string;
  title: string;
  category: LibraryCategory;
  tags: string[];
  summary: string;
  createdAt: string;
  updatedAt: string;
  source: LibrarySource;
  storage: LibraryStorage;
  /** Present for storage 'url' (bundled files and linked videos). */
  url?: string;
  /** Present for storage 'text' (pasted markdown). */
  text?: string;
  /** Original filename and mime for IndexedDB-backed items. */
  fileName?: string;
  mime?: string;
  sizeBytes?: number;
  /** Comic page order for multi-image sets. */
  pages?: string[];
  /** Links to the ecosystem, so an uploaded item can reference what it illustrates. */
  links?: { label: string; to: string }[];
}

export interface LibraryDraft {
  title: string;
  category: LibraryCategory;
  tags?: string[];
  summary?: string;
  files?: File[];
  url?: string;
  text?: string;
  links?: { label: string; to: string }[];
}

export interface ManifestV1 {
  schema: 'lumen-library@1';
  exportedAt: string;
  items: LibraryItem[];
  /** Only when `includeFiles` was requested: id → base64 data URL. */
  files?: Record<string, string>;
}

export const CATEGORY_META: Record<LibraryCategory, { label: string; hint: string; accept: string; icon: string; accent: string }> = {
  book: { label: 'Books', hint: '.docx / .pdf manuscripts, or a link to one', accept: '.docx,.pdf,application/pdf', icon: 'book', accent: 'terracotta' },
  doc: { label: 'Docs', hint: '.md / .txt specs, runbooks, papers', accept: '.md,.markdown,.txt,text/markdown,text/plain', icon: 'file-text', accent: 'jade' },
  comic: { label: 'Comics', hint: 'one or more images — a page set you can flip through', accept: '.png,.jpg,.jpeg,.webp,.gif,image/*', icon: 'images', accent: 'ochre' },
  video: { label: 'Videos', hint: '.mp4 file, or a link to a talk or walkthrough', accept: '.mp4,.webm,.ogv,video/*', icon: 'video', accent: 'blue' },
  story: { label: 'Stories', hint: '.md / .txt fiction from the same universe', accept: '.md,.markdown,.txt,text/markdown,text/plain', icon: 'feather', accent: 'plum' },
};

function newId(): string {
  return `lib-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function guessCategory(file: File): LibraryCategory {
  const name = file.name.toLowerCase();
  const type = file.type;
  if (/\.(docx|pdf)$/.test(name) || type.includes('pdf') || type.includes('word')) return 'book';
  if (type.startsWith('video/') || /\.(mp4|webm|ogv|mov)$/.test(name)) return 'video';
  if (type.startsWith('image/')) return 'comic';
  if (/\.(json|ya?ml|toml)$/.test(name)) return 'doc';
  return /\bstor|tale|chapter/i.test(name) ? 'story' : 'doc';
}

function titleFromFile(name: string): string {
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

export async function listItems(): Promise<LibraryItem[]> {
  const ids = (await keys(metaStore)) as string[];
  const items = await Promise.all(ids.map((id) => get<LibraryItem>(id, metaStore)));
  return items
    .filter((i): i is LibraryItem => Boolean(i))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export async function getItem(id: string): Promise<LibraryItem | undefined> {
  return get<LibraryItem>(id, metaStore);
}

export async function addItem(draft: LibraryDraft): Promise<LibraryItem> {
  const stamp = nowIso();
  const files = draft.files ?? [];
  const first = files[0];
  const category = draft.category ?? (first ? guessCategory(first) : 'doc');
  const multiple = files.length > 1;
  const base: LibraryItem = {
    id: newId(),
    title: draft.title.trim() || (first ? titleFromFile(first.name) : 'Untitled'),
    category,
    tags: (draft.tags ?? []).map((t) => t.trim()).filter(Boolean),
    summary: draft.summary ?? '',
    createdAt: stamp,
    updatedAt: stamp,
    source: files.length ? 'uploaded' : draft.url ? 'link' : 'uploaded',
    storage: files.length ? 'idb' : draft.text ? 'text' : 'url',
    links: draft.links,
  };

  if (files.length) {
    const pages: string[] = [];
    for (const file of files) {
      const pageId = `${base.id}-${pages.length}`;
      await set(pageId, file, blobStore);
      if (category === 'comic') pages.push(pageId);
    }
    base.fileName = multiple ? `${files.length} files` : first?.name;
    base.mime = first?.type || 'application/octet-stream';
    base.sizeBytes = files.reduce((total, f) => total + f.size, 0);
    if (pages.length) base.pages = pages;
    if (category === 'video' && first) base.pages = [base.id];
  } else if (draft.url) {
    base.url = draft.url;
    base.mime = 'link';
  } else if (draft.text) {
    base.text = draft.text;
    base.sizeBytes = new Blob([draft.text]).size;
    base.mime = 'text/markdown';
  }

  await set(base.id, base, metaStore);
  return base;
}

export async function updateItem(id: string, patch: Partial<Omit<LibraryItem, 'id' | 'createdAt'>>): Promise<LibraryItem | undefined> {
  const current = await getItem(id);
  if (!current) return undefined;
  const next: LibraryItem = { ...current, ...patch, id: current.id, createdAt: current.createdAt, updatedAt: nowIso() };
  await set(id, next, metaStore);
  return next;
}

export async function removeItem(id: string): Promise<void> {
  const item = await getItem(id);
  const pageIds = item?.pages ?? [id];
  for (const page of pageIds) await del(page, blobStore);
  await del(id, metaStore);
}

/** Object URLs are created on demand and revoked by the caller (see `useObjectUrl`). */
export async function getBlob(id: string): Promise<Blob | undefined> {
  return get<Blob>(id, blobStore);
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read file for export'));
    reader.readAsDataURL(blob);
  });
}

function fromBase64(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',');
  const mime = /:(.*?);/.exec(head ?? '')?.[1] ?? 'application/octet-stream';
  const bin = atob(body ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function exportManifest(options: { includeFiles?: boolean } = {}): Promise<ManifestV1> {
  const items = await listItems();
  const own = items.filter((i) => i.source !== 'bundled');
  const manifest: ManifestV1 = { schema: 'lumen-library@1', exportedAt: nowIso(), items: own };
  if (options.includeFiles) {
    const files: Record<string, string> = {};
    for (const item of own.filter((i) => i.storage === 'idb')) {
      const blob = await getBlob(item.id);
      if (blob) files[item.id] = await toBase64(blob);
    }
    manifest.files = files;
  }
  return manifest;
}

export interface ImportReport {
  added: number;
  skipped: number;
  filesRestored: number;
  errors: string[];
}

export async function importManifest(raw: string, mode: 'merge' | 'replace' = 'merge'): Promise<ImportReport> {
  const report: ImportReport = { added: 0, skipped: 0, filesRestored: 0, errors: [] };
  let parsed: ManifestV1;
  try {
    parsed = JSON.parse(raw) as ManifestV1;
  } catch {
    report.errors.push('That file is not valid JSON.');
    return report;
  }
  if (parsed.schema !== 'lumen-library@1' || !Array.isArray(parsed.items)) {
    report.errors.push('Missing "schema": "lumen-library@1" or an items[] array.');
    return report;
  }
  if (mode === 'replace') {
    for (const item of await listItems()) await removeItem(item.id);
    report.added = 0;
  }
  const existing = new Set((await listItems()).map((i) => i.id));
  for (const item of parsed.items) {
    if (!item || typeof item.id !== 'string' || typeof item.title !== 'string') {
      report.skipped += 1;
      continue;
    }
    if (existing.has(item.id)) {
      report.skipped += 1;
      continue;
    }
    await set(item.id, { ...item, source: 'uploaded' }, metaStore);
    report.added += 1;
    const data = parsed.files?.[item.id];
    if (data) {
      try {
        await set(item.id, fromBase64(data), blobStore);
        report.filesRestored += 1;
      } catch (error) {
        report.errors.push(`${item.title}: ${error instanceof Error ? error.message : 'file could not be restored'}`);
      }
    }
  }
  return report;
}

/**
 * Seeds the catalogue with the shipped material so a first-time visitor sees a full library.
 * Idempotent: it only adds entries whose bundled id is missing.
 */
export async function seedBundledCatalog(entries: Omit<LibraryItem, 'createdAt' | 'updatedAt' | 'source' | 'storage'>[]): Promise<number> {
  const have = new Set((itemsFrom(await Promise.all(((await keys(metaStore)) as string[]).map((k) => get<LibraryItem>(k, metaStore))))).map((i) => i.id));
  let added = 0;
  const stamp = nowIso();
  for (const e of entries) {
    if (have.has(e.id)) continue;
    const item: LibraryItem = {
      ...e,
      source: e.url && e.url.startsWith('http') ? 'link' : 'bundled',
      storage: 'url',
      createdAt: stamp,
      updatedAt: stamp,
    };
    await set(item.id, item, metaStore);
    added += 1;
  }
  return added;
}

function itemsFrom(list: (LibraryItem | undefined)[]): LibraryItem[] {
  return list.filter((i): i is LibraryItem => Boolean(i));
}

export async function libraryStats(): Promise<{ items: number; bytes: number; byCategory: Record<LibraryCategory, number> }> {
  const items = await listItems();
  const byCategory: Record<LibraryCategory, number> = { book: 0, doc: 0, comic: 0, video: 0, story: 0 };
  let bytes = 0;
  for (const i of items) {
    byCategory[i.category] += 1;
    bytes += i.sizeBytes ?? 0;
  }
  return { items: items.length, bytes, byCategory };
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** exp).toFixed(exp === 0 ? 0 : 1)} ${units[exp]}`;
}
