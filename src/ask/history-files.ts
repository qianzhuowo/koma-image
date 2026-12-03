import { shallowRef, watch } from "vue";
import type { Ref } from "vue";
import type { HistoryRoot } from "../bridge/default-project.ts";
import type { ProjectWrite } from "../bridge/service.ts";
import { ASK_CONVERSATION_SCHEMA } from "./favorites.ts";
import type { SavedConversation } from "./favorites.ts";

/** ASK history in a project: `history/ask/<id>.json` holds one SavedConversation (the favorites structure),
 * `history/ask/<id>/<sha256>.<ext>` its attachment originals, and `history/index.json` the conversation list. */
export const HISTORY_INDEX = "history/index.json";
export const HISTORY_INDEX_SCHEMA = "koma.history.index.v1";
const ASK_DIR = "history/ask";
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const checked = (id: string) => { if (!ID.test(id)) throw new Error("会话 id 无效"); return id; };
export const conversationFile = (id: string) => `${ASK_DIR}/${checked(id)}.json`;
export const attachmentFolder = (id: string) => `${ASK_DIR}/${checked(id)}`;

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "image/avif": "avif", "image/bmp": "bmp", "image/heic": "heic", "image/heif": "heif" };
async function sha256(blob: Blob) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return [...digest].map(b => b.toString(16).padStart(2, "0")).join("");
}
const plain = (v: object) => { const proto = Object.getPrototypeOf(v); return proto === Object.prototype || proto === null; };

/** JSON text plus the Blobs it names. Every Blob becomes `{ $blob: "<sha256>.<ext>", type }`; one file per content. */
export async function encodeConversation(record: SavedConversation) {
  const files = new Map<string, Blob>();
  const walk = async (value: unknown): Promise<unknown> => {
    if (value instanceof Blob) {
      const name = `${await sha256(value)}.${EXTENSIONS[value.type] ?? "bin"}`;
      files.set(name, value);
      return { $blob: name, type: value.type };
    }
    if (Array.isArray(value)) { const out: unknown[] = []; for (const v of value) out.push(await walk(v)); return out; }
    if (value && typeof value === "object") {
      if (!plain(value)) throw new Error("会话含有无法写入文件的数据");
      const out: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(value)) if (v !== undefined) out[key] = await walk(v);
      return out;
    }
    return value;
  };
  const text = JSON.stringify(await walk(record));
  return { text, files: [...files].map(([name, blob]) => ({ name, blob })) };
}
const blobRef = (v: Record<string, unknown>) => typeof v.$blob === "string" && typeof v.type === "string" && Object.keys(v).length === 2;
function parseConversation(text: string, id?: string) {
  const value = JSON.parse(text) as SavedConversation;
  if (value?.schema !== ASK_CONVERSATION_SCHEMA || value.version !== 1 || typeof value.id !== "string" || (id && value.id !== id))
    throw new Error("历史会话版本不受支持");
  return value;
}
export async function decodeConversation(text: string, load: (name: string) => Promise<Blob | null>, id?: string): Promise<SavedConversation> {
  const walk = async (value: unknown): Promise<unknown> => {
    if (Array.isArray(value)) { const out: unknown[] = []; for (const v of value) out.push(await walk(v)); return out; }
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (blobRef(record)) {
        const name = record.$blob as string;
        if (!/^[0-9a-f]{64}\.[a-z0-9]+$/.test(name)) throw new Error("历史附件名无效");
        const blob = await load(name);
        if (!blob) throw new Error(`历史附件 ${name} 缺失`);
        return blob.type === record.type ? blob : new Blob([blob], { type: record.type as string });
      }
      const out: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(record)) out[key] = await walk(v);
      return out;
    }
    return value;
  };
  return await walk(parseConversation(text, id)) as SavedConversation;
}

export interface AskSummary {
  readonly id: string; readonly title: string; readonly createdAt: number; readonly updatedAt: number;
  readonly messages: number; readonly connection: string; readonly model: string; readonly fork: boolean;
}
export const summaryOf = (r: SavedConversation): AskSummary => ({ id: r.id, title: r.title, createdAt: r.createdAt, updatedAt: r.updatedAt ?? r.createdAt,
  messages: r.entries.filter(e => e.type === "turn").length, connection: r.connection?.name ?? "", model: r.connection?.model ?? "", fork: !!r.origin });

export class HistoryIndexError extends Error {}
type Index = Record<string, unknown> & { schema: string; ask: AskSummary[] };
/** A missing index is empty; an unreadable one throws HistoryIndexError, to be rebuilt by a scan. */
export function parseIndex(text: string | null): Index {
  if (text === null) return { schema: HISTORY_INDEX_SCHEMA, ask: [] };
  let value: Index;
  try { value = JSON.parse(text) as Index; } catch { throw new HistoryIndexError("history/index.json 已损坏"); }
  if (!value || typeof value !== "object" || value.schema !== HISTORY_INDEX_SCHEMA || !Array.isArray(value.ask)
    || value.ask.some(s => !s || typeof s.id !== "string" || typeof s.title !== "string" || typeof s.updatedAt !== "number"))
    throw new HistoryIndexError("history/index.json 已损坏");
  return value;
}
const order = (list: AskSummary[]) => list.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
const indexText = (index: Index) => `${JSON.stringify(index, null, 2)}\n`;
/** Read-modify-write keeps the other sections (H3's images) as they are. */
export function indexWith(text: string | null, summary: AskSummary) {
  const index = parseIndex(text);
  return indexText({ ...index, ask: order([...index.ask.filter(s => s.id !== summary.id), summary]) });
}
export function indexWithout(text: string | null, id: string) {
  const index = parseIndex(text);
  return indexText({ ...index, ask: index.ask.filter(s => s.id !== id) });
}
export const rebuiltIndex = (summaries: readonly AskSummary[]) => indexText({ schema: HISTORY_INDEX_SCHEMA, ask: order([...summaries]) });

export interface HistoryPort {
  readonly target: Readonly<Ref<HistoryRoot>>;
  write(projectId: string, files: readonly ProjectWrite[]): Promise<void>;
  read(projectId: string, path: string): Promise<Blob | null>;
  list(projectId: string, path: string): Promise<string[]>;
}

/**
 * Pending conversations stay in memory until the history target can take them: an issue (read-only project,
 * another tab holding the lock) only delays the write, and the target becoming writable writes them.
 * `record` returns the conversation to write, null when it is gone or empty, or "busy" to keep it pending.
 */
export function createConversationHistory(options: {
  record(id: string): SavedConversation | null | "busy";
  failed?(error: unknown): void;
  delay?: number; retry?: number;
}) {
  const delay = options.delay ?? 300, retryDelay = options.retry ?? 3000;
  const pending = new Set<string>(), revisions = new Map<string, number>();
  const summaries = shallowRef<readonly AskSummary[]>([]), pendingCount = shallowRef(0), target = shallowRef<HistoryRoot | null>(null);
  const written = new Map<string, Set<string>>();
  let port: HistoryPort | null = null, indexFor: string | null = null, chain = Promise.resolve(), timer: ReturnType<typeof setTimeout> | undefined;
  let warned = false, disposed = false;
  const count = () => { pendingCount.value = pending.size; };
  const queue = <T>(job: () => Promise<T>) => { const next = chain.catch(() => {}).then(job); chain = next.then(() => {}, () => {}); return next; };
  const writable = () => { const t = port?.target.value; return t && t.projectId && !t.issue ? t.projectId : null; };
  function schedule(ms = delay) {
    clearTimeout(timer);
    if (!disposed && pending.size) timer = setTimeout(() => void flush().catch(() => {}), ms);
  }
  async function rebuild(projectId: string) {
    const found: AskSummary[] = [];
    for (const name of await port!.list(projectId, ASK_DIR)) {
      if (!name.endsWith(".json")) continue;
      const blob = await port!.read(projectId, `${ASK_DIR}/${name}`);
      try { if (blob) found.push(summaryOf(parseConversation(await blob.text(), name.slice(0, -5)))); } catch { /* Not ours; leave it alone. */ }
    }
    await port!.write(projectId, [{ path: HISTORY_INDEX, value: rebuiltIndex(found), replace: true }]);
    return order(found);
  }
  async function loadIndex(projectId: string) {
    const blob = await port!.read(projectId, HISTORY_INDEX);
    let list: AskSummary[];
    try {
      list = parseIndex(blob ? await blob.text() : null).ask;
      if (!blob && (await port!.list(projectId, ASK_DIR)).some(n => n.endsWith(".json"))) list = await rebuild(projectId);
    } catch (error) { if (!(error instanceof HistoryIndexError)) throw error; list = await rebuild(projectId); }
    if (writable() !== projectId) return;
    indexFor = projectId; summaries.value = list;
  }
  async function save(projectId: string, record: SavedConversation) {
    const { text, files } = await encodeConversation(record), folder = attachmentFolder(record.id), summary = summaryOf(record);
    const known = written.get(projectId) ?? new Set<string>();
    const blobs = files.filter(f => !known.has(`${folder}/${f.name}`));
    const batch = (): ProjectWrite[] => [...blobs.map(f => ({ path: `${folder}/${f.name}`, value: f.blob, replace: true })),
      { path: conversationFile(record.id), value: text, replace: true }, { path: HISTORY_INDEX, update: (previous: string | null) => indexWith(previous, summary) }];
    try { await port!.write(projectId, batch()); }
    catch (error) {
      if (!(error instanceof HistoryIndexError)) throw error;
      await rebuild(projectId); await port!.write(projectId, batch());
    }
    blobs.forEach(f => known.add(`${folder}/${f.name}`)); written.set(projectId, known);
    if (indexFor === projectId) summaries.value = order([...summaries.value.filter(s => s.id !== summary.id), summary]);
  }
  async function run() {
    const projectId = writable();
    if (!projectId || !pending.size) return;
    if (indexFor !== projectId) await loadIndex(projectId);
    for (const id of [...pending]) {
      if (writable() !== projectId) return;
      const revision = revisions.get(id), record = options.record(id);
      if (record === "busy") continue;
      if (record) await save(projectId, record);
      if (revisions.get(id) === revision) pending.delete(id);
      count();
    }
  }
  function flush() {
    clearTimeout(timer);
    return queue(async () => {
      try { await run(); warned = false; }
      catch (error) {
        if (!warned && !disposed) options.failed?.(error);
        warned = true; schedule(retryDelay);
        throw error;
      }
    });
  }
  return {
    summaries: summaries as Readonly<Ref<readonly AskSummary[]>>,
    pending: pendingCount as Readonly<Ref<number>>,
    target: target as Readonly<Ref<HistoryRoot | null>>,
    mark(id: string) {
      if (disposed) return;
      pending.add(id); revisions.set(id, (revisions.get(id) ?? 0) + 1); count();
      schedule();
    },
    /** Written to the current target and nothing newer waiting. */
    saved: (id: string) => !pending.has(id) && !!writable() && indexFor === writable() && summaries.value.some(s => s.id === id),
    flush,
    async open(id: string) {
      const projectId = writable();
      if (!projectId) throw new Error(port?.target.value.issue || "历史不可读");
      const folder = attachmentFolder(id), blob = await port!.read(projectId, conversationFile(id));
      if (!blob) throw new Error("历史文件已不存在");
      const known = written.get(projectId) ?? new Set<string>();
      const record = await decodeConversation(await blob.text(), async name => {
        const file = await port!.read(projectId, `${folder}/${name}`);
        if (file) known.add(`${folder}/${name}`);
        return file;
      }, id);
      written.set(projectId, known);
      return record;
    },
    /** Deletes only this conversation's file and attachment folder, then drops it from the index. */
    remove(id: string) {
      pending.delete(id); revisions.delete(id); count();
      if (!summaries.value.some(s => s.id === id)) return Promise.resolve();
      // The row goes at once; a failed delete leaves the file, and the next index read lists it again.
      summaries.value = summaries.value.filter(s => s.id !== id);
      return queue(async () => {
        const projectId = writable();
        if (!projectId) throw new Error(port?.target.value.issue || "历史不可写");
        await port!.write(projectId, [{ path: attachmentFolder(id), remove: true }, { path: conversationFile(id), remove: true }]);
        written.get(projectId)?.forEach(path => { if (path.startsWith(`${attachmentFolder(id)}/`)) written.get(projectId)!.delete(path); });
        try { await port!.write(projectId, [{ path: HISTORY_INDEX, update: previous => indexWithout(previous, id) }]); }
        catch (error) { if (!(error instanceof HistoryIndexError)) throw error; await rebuild(projectId); }
        if (indexFor === projectId) summaries.value = summaries.value.filter(s => s.id !== id);
      });
    },
    connect(next: HistoryPort) {
      port = next;
      const stop = watch(next.target, value => {
        target.value = value;
        if (writable() === indexFor) return;
        indexFor = null; summaries.value = [];
        const projectId = writable();
        if (projectId) void queue(async () => { if (writable() === projectId && indexFor !== projectId) await loadIndex(projectId); }).catch(error => options.failed?.(error));
        if (pending.size) void flush().catch(() => {});
      }, { immediate: true });
      return () => { stop(); if (port === next) { port = null; target.value = null; indexFor = null; summaries.value = []; } };
    },
    dispose() { disposed = true; clearTimeout(timer); },
  };
}
export type ConversationHistory = ReturnType<typeof createConversationHistory>;
