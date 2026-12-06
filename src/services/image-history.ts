import { shallowRef } from "vue";
import type { Ref } from "vue";
import type { ProjectWrite } from "../bridge/service.ts";
import { hasOriginal } from "../domain/drawing.ts";
import type { HistoryRecord, ImageRecord } from "../domain/drawing.ts";
import { capacityPlan, validImageSummary } from "../domain/image-history.ts";
import type { HistoryCapacity, ImageSummary } from "../domain/image-history.ts";
import type { Fields } from "../storage/records.ts";
import { HISTORY_INDEX, HistoryIndexError, readSection, rebuiltSection, updateSection } from "../history/index-file.ts";
import { createHistoryQueue } from "../history/queue.ts";
import { pageRecordIds } from "../history/references.ts";
import type { HistoryPort } from "../history/queue.ts";

/**
 * IMAGE history in a project. Each generated picture is one record in `history/images/<YYYYMMDD>/`:
 * `<id>.<ext>` is the original exactly as received (NAI PNG metadata intact, never re-encoded), `<id>.json` the
 * recipe (`koma.history.image.v1`) and `<id>.thumb.webp` the thumbnail. Reference and Vibe source images are
 * stored once by content in `history/images/refs/<sha256>.<ext>`. The `images` section of history/index.json
 * lists the records newest first.
 */
export const IMAGE_RECORD_SCHEMA = "koma.history.image.v1";
export const IMAGES_DIR = "history/images";
export const REFS_DIR = `${IMAGES_DIR}/refs`;
const SECTION = "images", ID = /^[A-Za-z0-9_-]{1,80}$/, DAY = /^\d{8}$/, SHA = /^[0-9a-f]{64}$/;
const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/bmp": "bmp" };
const extension = (type: string) => EXTENSIONS[type] ?? "bin";
const TYPES = Object.fromEntries(Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]));
const pad = (n: number) => String(n).padStart(2, "0");
/** The local day a record was created on, as its folder name. */
export function dayOf(time: number) { const d = new Date(time); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; }
const checked = (id: string) => { if (!ID.test(id)) throw new Error("生图记录 id 无效"); return id; };
export const recordFolder = (day: string) => { if (!DAY.test(day)) throw new Error("生图记录日期无效"); return `${IMAGES_DIR}/${day}`; };
export const recordFile = (row: Pick<ImageSummary, "id" | "day">) => `${recordFolder(row.day)}/${checked(row.id)}.json`;

export interface SavedImage {
  readonly schema: typeof IMAGE_RECORD_SCHEMA; readonly version: 1;
  readonly id: string; readonly createdAt: number; readonly entity_key?: string; readonly lineage?: ImageRecord["lineage"];
  readonly size: { width: number; height: number }; readonly ms?: number; readonly quote?: Fields | null;
  /** The generation parameters: prompt, negative, model, sampler, seed, size, characters, reference settings… */
  readonly params: Fields;
  /** Display name of the connection and the model; never its URL, key or id. */
  readonly connection: { readonly name: string; readonly model: string };
  readonly original: { readonly file: string; readonly type: string; readonly bytes: number };
  readonly thumb: { readonly file: string; readonly type: string } | null;
  /** Reference/Vibe images used, by their asset id (a content sha256) and their stored copy, when one exists. */
  readonly references: readonly { readonly kind: string; readonly assetId: string; readonly file: string | null }[];
}
/** Never written: how the request was routed (connection id, upstream id). */
const PRIVATE_PARAMS = new Set(["via"]);
export function encodeImage(record: ImageRecord, connection: SavedImage["connection"], references: SavedImage["references"]) {
  checked(record.id);
  const params = Object.fromEntries(Object.entries(record.params).filter(([key]) => !PRIVATE_PARAMS.has(key))) as Fields;
  const saved: SavedImage = { schema: IMAGE_RECORD_SCHEMA, version: 1, id: record.id, createdAt: record.createdAt,
    ...(record.entity_key ? { entity_key: record.entity_key } : {}), ...(record.lineage ? { lineage: record.lineage } : {}),
    size: { ...record.size }, ...(record.ms === undefined ? {} : { ms: record.ms }), quote: record.quote ?? null,
    params: JSON.parse(JSON.stringify(params)) as Fields, connection: { ...connection },
    original: { file: `${record.id}.${extension(record.blob.type)}`, type: record.blob.type, bytes: record.blob.size },
    thumb: record.thumbBlob ? { file: `${record.id}.thumb.${extension(record.thumbBlob.type)}`, type: record.thumbBlob.type } : null,
    references };
  return { saved, text: `${JSON.stringify(saved, null, 2)}\n` };
}
export function decodeImage(text: string, id?: string): SavedImage {
  const value = JSON.parse(text) as SavedImage;
  if (value?.schema !== IMAGE_RECORD_SCHEMA || value.version !== 1 || typeof value.id !== "string" || !ID.test(value.id) || (id && value.id !== id)
    || typeof value.createdAt !== "number" || !value.original || typeof value.original.file !== "string" || !value.params || typeof value.params !== "object")
    throw new Error("生图记录版本不受支持");
  return value;
}
export const summaryOf = (saved: SavedImage, favorite: boolean, bytes: { thumb: number; recipe: number }, present = { original: true, thumb: true }): ImageSummary => ({
  id: saved.id, createdAt: saved.createdAt, day: dayOf(saved.createdAt), width: saved.size.width, height: saved.size.height,
  file: present.original ? saved.original.file : null, type: saved.original.type, thumb: saved.thumb && present.thumb ? saved.thumb.file : null,
  prompt: String(saved.params.prompt ?? "").slice(0, 140), favorite,
  bytes: { original: saved.original.bytes, thumb: bytes.thumb, recipe: bytes.recipe } });

const order = (rows: ImageSummary[]) => rows.sort((a, b) => b.createdAt - a.createdAt);
export const parseImages = (text: string | null) => readSection<ImageSummary>(text, SECTION, validImageSummary);
/** A reference or Vibe source image stored in history/images/refs/ under its content id; null when it is not there. */
export async function readHistoryReference(source: { list(path: string): Promise<string[]>; read(path: string): Promise<Blob | null> }, assetId: string, names?: Iterable<string>) {
  if (!SHA.test(assetId)) return null;
  const name = [...(names ?? await source.list(REFS_DIR))].find(n => n.startsWith(`${assetId}.`));
  const blob = name ? await source.read(`${REFS_DIR}/${name}`) : null;
  if (!blob || !name) return null;
  const type = TYPES[name.split(".").pop()!] ?? blob.type;
  return blob.type === type ? blob : new Blob([blob], { type });
}
/** The recipe parameters of a record, read from its file. */
export async function readRecipe(source: { read(path: string): Promise<Blob | null> }, row: Pick<ImageSummary, "id" | "day">) {
  const file = await source.read(recordFile(row));
  if (!file) throw new Error("这条记录的配方文件已不在");
  return decodeImage(await file.text(), row.id).params;
}
export const imagesWith = (text: string | null, rows: readonly ImageSummary[]) =>
  updateSection<ImageSummary>(text, SECTION, validImageSummary, list => order([...list.filter(r => !rows.some(n => n.id === r.id)), ...rows]));
export const imagesWithout = (text: string | null, ids: readonly string[]) => updateSection<ImageSummary>(text, SECTION, validImageSummary, list => list.filter(r => !ids.includes(r.id)));

export interface ImageEntry { readonly record: HistoryRecord; readonly favorite: boolean }
/**
 * IMAGE records on the shared history queue: write each new record once, keep its favorite flag current in the
 * index, restore the newest records from the first writable target, and apply the capacity limit after writes.
 */
export function createImageHistory(options: {
  /** The record to write, null when it is gone, "busy" to keep it pending. */
  entry(id: string): ImageEntry | null | "busy";
  connection(record: ImageRecord): SavedImage["connection"];
  reference(assetId: string): Promise<Blob | null>;
  capacity(): HistoryCapacity;
  /** Records this page is using (favorites, open, leased, referenced by a live ASK conversation). */
  protectedIds(): ReadonlySet<string>;
  /** Records read back from files: the newest ones of the first target, or the ones asked for by `recall`. */
  restored(records: readonly HistoryRecord[]): void;
  /** Capacity cleanup removed these originals, or whole records, from disk. */
  evicted(change: { originals: readonly string[]; records: readonly string[] }): void;
  /** A record reached disk: its original no longer needs to stay in memory for the write. */
  written(id: string): void;
  failed?(error: unknown): void;
  delay?: number; retry?: number; restoreLimit?: number;
}) {
  const rows = shallowRef<readonly ImageSummary[]>([]);
  const refs = new Map<string, Set<string>>();
  let restoredOnce = false, currentPort: HistoryPort | null = null;
  const queue = createHistoryQueue({
    delay: options.delay, retry: options.retry, failed: options.failed,
    reset() { rows.value = []; },
    async load(port, projectId) {
      const blob = await port.read(projectId, HISTORY_INDEX);
      let list: ImageSummary[] | undefined;
      try { list = parseImages(blob ? await blob.text() : null); }
      catch (error) { if (!(error instanceof HistoryIndexError)) throw error; }
      if (!list) list = (await port.list(projectId, IMAGES_DIR, true)).some(n => DAY.test(n)) ? await rebuild(port, projectId) : [];
      refs.set(projectId, new Set(await port.list(projectId, REFS_DIR)));
      if (queue.writable() !== projectId) return;
      rows.value = order([...list]);
      if (!restoredOnce) {
        restoredOnce = true;
        const records = await readRecords(port, projectId, rows.value.slice(0, options.restoreLimit ?? 200));
        if (records.length) options.restored(records);
      }
    },
    async save(port, projectId, id) {
      const entry = options.entry(id);
      if (entry === "busy") return false;
      if (!entry) return true;
      const existing = rows.value.find(r => r.id === id);
      if (existing) {
        if (existing.favorite !== entry.favorite) await writeIndex(port, projectId, [{ ...existing, favorite: entry.favorite }]);
        return true;
      }
      // Pending records keep their original until written (see drawing trim); a missing one cannot be saved.
      if (!hasOriginal(entry.record)) return true;
      await saveRecord(port, projectId, entry.record, entry.favorite);
      options.written(id);
      await enforce(port, projectId);
      return true;
    },
  });
  async function rebuild(port: HistoryPort, projectId: string) {
    const found: ImageSummary[] = [];
    for (const day of await port.list(projectId, IMAGES_DIR, true)) {
      if (!DAY.test(day)) continue;
      const names = new Set(await port.list(projectId, recordFolder(day)));
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const blob = await port.read(projectId, `${recordFolder(day)}/${name}`);
        try {
          if (!blob) continue;
          const saved = decodeImage(await blob.text(), name.slice(0, -5));
          const thumb = saved.thumb && names.has(saved.thumb.file) ? await port.read(projectId, `${recordFolder(day)}/${saved.thumb.file}`) : null;
          found.push(summaryOf(saved, false, { thumb: thumb?.size ?? 0, recipe: blob.size }, { original: names.has(saved.original.file), thumb: !!thumb }));
        } catch { /* Not ours; leave it alone. */ }
      }
    }
    order(found);
    await port.write(projectId, [{ path: HISTORY_INDEX, update: previous => rebuiltSection(previous, SECTION, found) }]);
    return found;
  }
  async function writeIndex(port: HistoryPort, projectId: string, changed: readonly ImageSummary[]) {
    const write = () => port.write(projectId, [{ path: HISTORY_INDEX, update: previous => imagesWith(previous, changed) }]);
    try { await write(); }
    catch (error) { if (!(error instanceof HistoryIndexError)) throw error; await rebuild(port, projectId); await write(); }
    if (queue.loaded() === projectId) rows.value = order([...rows.value.filter(r => !changed.some(c => c.id === r.id)), ...changed]);
  }
  async function saveRecord(port: HistoryPort, projectId: string, record: ImageRecord, favorite: boolean) {
    const known = refs.get(projectId) ?? new Set<string>(), files: ProjectWrite[] = [];
    const config = record.params.naiReferences as { active?: string; vibe?: { assetId: string; on: boolean }[]; precise?: { assetId: string; on: boolean }[] } | undefined;
    const kind = config?.active === "vibe" || config?.active === "precise" ? config.active : null;
    const references: { kind: string; assetId: string; file: string | null }[] = [];
    for (const item of kind ? (config![kind] ?? []).filter(r => r.on) : []) {
      if (references.some(r => r.assetId === item.assetId)) continue;
      const blob = SHA.test(item.assetId) ? await options.reference(item.assetId) : null;
      const file = blob ? `${item.assetId}.${extension(blob.type)}` : null;
      if (blob && file && !known.has(file)) files.push({ path: `${REFS_DIR}/${file}`, value: blob, replace: true });
      references.push({ kind: kind!, assetId: item.assetId, file: file ? `refs/${file}` : null });
    }
    const { saved, text } = encodeImage(record, options.connection(record), references), folder = recordFolder(dayOf(record.createdAt));
    files.push({ path: `${folder}/${saved.original.file}`, value: record.blob, replace: true });
    if (saved.thumb) files.push({ path: `${folder}/${saved.thumb.file}`, value: record.thumbBlob!, replace: true });
    files.push({ path: `${folder}/${record.id}.json`, value: text, replace: true });
    const summary = summaryOf(saved, favorite, { thumb: record.thumbBlob?.size ?? 0, recipe: new Blob([text]).size });
    const batch = [...files, { path: HISTORY_INDEX, update: (previous: string | null) => imagesWith(previous, [summary]) }];
    try { await port.write(projectId, batch); }
    catch (error) { if (!(error instanceof HistoryIndexError)) throw error; await rebuild(port, projectId); await port.write(projectId, batch); }
    for (const f of files) if (f.path.startsWith(`${REFS_DIR}/`)) known.add(f.path.slice(REFS_DIR.length + 1));
    refs.set(projectId, known);
    if (queue.loaded() === projectId) rows.value = order([...rows.value.filter(r => r.id !== summary.id), summary]);
  }
  /** Records ASK conversations on disk refer to: their index `images` list, or the file itself when the list is missing. */
  async function askReferences(port: HistoryPort, projectId: string) {
    const ids = new Set<string>(), index = await port.read(projectId, HISTORY_INDEX);
    let ask: { id: string; images?: string[] }[] = [];
    try { ask = readSection(index ? await index.text() : null, "ask", row => !!row && typeof (row as { id?: unknown }).id === "string") ?? []; }
    catch (error) { if (!(error instanceof HistoryIndexError)) throw error; }
    const listed = new Set(ask.map(s => s.id));
    for (const name of await port.list(projectId, "history/ask")) if (name.endsWith(".json") && !listed.has(name.slice(0, -5))) ask.push({ id: name.slice(0, -5) });
    for (const summary of ask) {
      if (summary.images) { summary.images.forEach(id => ids.add(id)); continue; }
      const file = /^[A-Za-z0-9_-]{1,80}$/.test(summary.id) ? await port.read(projectId, `history/ask/${summary.id}.json`) : null;
      let value: unknown = null;
      try { value = file ? JSON.parse(await file.text()) : null; } catch { /* Unreadable: nothing to protect from it. */ }
      for (const id of pageRecordIds(value)) ids.add(id);
    }
    return ids;
  }
  async function enforce(port: HistoryPort, projectId: string) {
    const capacity = options.capacity();
    if (capacity === "unlimited" || !rows.value.length) return;
    const protectedIds = new Set(options.protectedIds());
    let plan = capacityPlan(rows.value, capacity, protectedIds);
    if (!plan.dropOriginals.length && !plan.dropRecords.length) return;
    // Only now read which records ASK conversations on disk refer to.
    for (const id of await askReferences(port, projectId)) protectedIds.add(id);
    plan = capacityPlan(rows.value, capacity, protectedIds);
    const byId = new Map(rows.value.map(r => [r.id, r]));
    const removals: ProjectWrite[] = [];
    for (const id of plan.dropOriginals) { const r = byId.get(id)!; removals.push({ path: `${recordFolder(r.day)}/${r.file}`, remove: true }); }
    for (const id of plan.dropRecords) {
      const r = byId.get(id)!, folder = recordFolder(r.day);
      for (const name of [r.file, r.thumb, `${r.id}.json`]) if (name) removals.push({ path: `${folder}/${name}`, remove: true });
    }
    if (!removals.length) return;
    // Files go before the index: a failed delete leaves the record listed, so the next run tries again.
    await port.write(projectId, removals);
    const changed = plan.dropOriginals.map(id => ({ ...byId.get(id)!, file: null }));
    const write = () => port.write(projectId, [{ path: HISTORY_INDEX, update: previous => imagesWith(imagesWithout(previous, plan.dropRecords), changed) }]);
    try { await write(); } catch (error) { if (!(error instanceof HistoryIndexError)) throw error; await rebuild(port, projectId); }
    if (queue.loaded() === projectId) rows.value = order([...rows.value.filter(r => !plan.dropRecords.includes(r.id) && !plan.dropOriginals.includes(r.id)), ...changed]);
    options.evicted({ originals: plan.dropOriginals, records: plan.dropRecords });
  }
  async function readRecords(port: HistoryPort, projectId: string, wanted: readonly ImageSummary[]) {
    const records: HistoryRecord[] = [];
    for (let i = 0; i < wanted.length; i += 6) {
      const batch = await Promise.all(wanted.slice(i, i + 6).map(row => readRecord(port, projectId, row).catch(() => null)));
      for (const r of batch) if (r) records.push(r);
    }
    return records;
  }
  async function readRecord(port: HistoryPort, projectId: string, row: ImageSummary): Promise<HistoryRecord | null> {
    const folder = recordFolder(row.day), text = await port.read(projectId, recordFile(row));
    if (!text) return null;
    const saved = decodeImage(await text.text(), row.id);
    const meta = { id: saved.id, createdAt: saved.createdAt, ...(saved.entity_key ? { entity_key: saved.entity_key } : {}), ...(saved.lineage ? { lineage: saved.lineage } : {}),
      size: { ...saved.size }, params: saved.params, quote: saved.quote ?? null, ...(saved.ms === undefined ? {} : { ms: saved.ms }) };
    const thumb = row.thumb ? await port.read(projectId, `${folder}/${row.thumb}`) : null;
    if (thumb?.size) return { ...meta, thumbBlob: typed(thumb, saved.thumb!.type), originalMime: saved.original.type };
    // Without a thumbnail the original is the only picture.
    const original = row.file ? await port.read(projectId, `${folder}/${row.file}`) : null;
    return original ? { ...meta, blob: typed(original, saved.original.type), thumbBlob: null } : null;
  }
  const typed = (blob: Blob, type: string) => blob.type === type ? blob : new Blob([blob], { type });
  return {
    rows: rows as Readonly<Ref<readonly ImageSummary[]>>,
    pending: queue.pending,
    target: queue.target,
    /** A new record to write, or a favorite flag to update. */
    mark: (id: string) => queue.mark(id),
    has: queue.has,
    /** Waiting for its first write (a pending favorite flag alone does not count). */
    unwritten: (id: string) => queue.has(id) && !rows.value.some(r => r.id === id),
    /** Written to the current target and nothing newer waiting. */
    saved: (id: string) => !queue.has(id) && !!queue.loaded() && rows.value.some(r => r.id === id),
    /** The original from disk; null when it is not there (cleanup removed it, or the target changed). */
    async original(id: string) {
      // The rows belong to the writable target as soon as its index is read (restore runs inside that read).
      const projectId = queue.writable(), row = rows.value.find(r => r.id === id);
      const port = currentPort;
      if (!projectId || !row?.file || !port) return null;
      const blob = await port.read(projectId, `${recordFolder(row.day)}/${row.file}`);
      return blob ? typed(blob, row.type || TYPES[row.file.split(".").pop()!] || "") : null;
    },
    /** A reference source image from refs/ of the current target (for a refill); null when it is not there. */
    async reference(assetId: string) {
      const projectId = queue.writable(), port = currentPort;
      if (!projectId || !port) return null;
      // Listed afresh: refs/ may have gained files from another tab or by hand since this page cached its names.
      return readHistoryReference({ list: path => port.list(projectId, path), read: path => port.read(projectId, path) }, assetId);
    },
    /** Read back records named by id that this page does not hold (an ASK conversation's older #h). */
    recall(ids: readonly string[]) {
      const wanted = rows.value.filter(r => ids.includes(r.id));
      if (!wanted.length) return Promise.resolve();
      return queue.run(async (port, projectId) => { const records = await readRecords(port, projectId, wanted); if (records.length) options.restored(records); });
    },
    /** User deletion: these records' files and index rows. Records never written only leave the queue. */
    remove(ids: readonly string[]) {
      ids.forEach(queue.forget);
      const gone = rows.value.filter(r => ids.includes(r.id));
      if (!gone.length) return Promise.resolve();
      rows.value = rows.value.filter(r => !ids.includes(r.id));
      return queue.run(async (port, projectId) => {
        const removals: ProjectWrite[] = gone.flatMap(r => [r.file, r.thumb, `${r.id}.json`].flatMap(name => name ? [{ path: `${recordFolder(r.day)}/${name}`, remove: true as const }] : []));
        await port.write(projectId, removals);
        try { await port.write(projectId, [{ path: HISTORY_INDEX, update: previous => imagesWithout(previous, gone.map(r => r.id)) }]); }
        catch (error) { if (!(error instanceof HistoryIndexError)) throw error; await rebuild(port, projectId); }
      });
    },
    /** Apply the capacity limit now (after the setting changed). */
    enforce: () => queue.run((port, projectId) => enforce(port, projectId)),
    flush: queue.flush,
    connect(port: HistoryPort) {
      currentPort = port;
      const stop = queue.connect(port);
      return () => { stop(); if (currentPort === port) currentPort = null; };
    },
    dispose: queue.dispose,
  };
}
export type ImageHistory = ReturnType<typeof createImageHistory>;
