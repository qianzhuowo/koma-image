import { shallowRef } from "vue";
import type { Ref } from "vue";
import type { ProjectWrite } from "../bridge/service.ts";
import { HISTORY_INDEX, HistoryIndexError, readSection, rebuiltSection, updateSection } from "../history/index-file.ts";
import { createHistoryQueue } from "../history/queue.ts";
import { pageRecordIds } from "../history/references.ts";
import type { HistoryPort } from "../history/queue.ts";
import type { HistorySource } from "../history/source.ts";
import { ASK_CONVERSATION_SCHEMA } from "./favorites.ts";
import type { SavedConversation } from "./favorites.ts";

/** ASK history in a project: `history/ask/<id>.json` holds one SavedConversation (the favorites structure),
 * `history/ask/<id>/<sha256>.<ext>` its attachment originals, and the `ask` section of `history/index.json`
 * the conversation list. */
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
  /** IMAGE history records (`#h`) the conversation refers to; protects them from capacity cleanup. */
  readonly images?: readonly string[];
}
/** Record ids of IMAGE history pictures the conversation refers to (see history/references.ts). */
export const historyRefs = (record: SavedConversation) => pageRecordIds(record);
export const summaryOf = (r: SavedConversation): AskSummary => ({ id: r.id, title: r.title, createdAt: r.createdAt, updatedAt: r.updatedAt ?? r.createdAt,
  messages: r.entries.filter(e => e.type === "turn").length, connection: r.connection?.name ?? "", model: r.connection?.model ?? "", fork: !!r.origin, images: historyRefs(r) });

const SECTION = "ask";
const validSummary = (s: unknown) => !!s && typeof s === "object" && typeof (s as AskSummary).id === "string" && typeof (s as AskSummary).title === "string" && typeof (s as AskSummary).updatedAt === "number";
/** The ask section of history/index.json: undefined when absent (rebuilt by a scan); damage throws HistoryIndexError. */
export const parseIndex = (text: string | null) => readSection<AskSummary>(text, SECTION, validSummary);
const order = (list: AskSummary[]) => list.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
export const indexWith = (text: string | null, summary: AskSummary) => updateSection<AskSummary>(text, SECTION, validSummary, rows => order([...rows.filter(s => s.id !== summary.id), summary]));
export const indexWithout = (text: string | null, id: string) => updateSection<AskSummary>(text, SECTION, validSummary, rows => rows.filter(s => s.id !== id));
export const rebuiltIndex = (text: string | null, summaries: readonly AskSummary[]) => rebuiltSection(text, SECTION, order([...summaries]));
/** Summaries read from the files themselves, for a missing or damaged ask section. */
export async function scanConversations(port: Pick<HistoryPort, "read" | "list">, projectId: string) {
  const found: AskSummary[] = [];
  for (const name of await port.list(projectId, ASK_DIR)) {
    if (!name.endsWith(".json")) continue;
    const blob = await port.read(projectId, `${ASK_DIR}/${name}`);
    try { if (blob) found.push(summaryOf(parseConversation(await blob.text(), name.slice(0, -5)))); } catch { /* Not ours; leave it alone. */ }
  }
  return order(found);
}

/**
 * ASK conversations on the shared history queue. `record` returns the conversation to write, null when it is gone
 * or empty, or "busy" to keep it pending.
 */
export function createConversationHistory(options: {
  record(id: string): SavedConversation | null | "busy";
  failed?(error: unknown): void;
  delay?: number; retry?: number;
}) {
  const summaries = shallowRef<readonly AskSummary[]>([]);
  const written = new Map<string, Set<string>>();
  async function rebuild(port: HistoryPort, projectId: string) {
    const found = await scanConversations(port, projectId);
    await port.write(projectId, [{ path: HISTORY_INDEX, update: previous => rebuiltIndex(previous, found) }]);
    return found;
  }
  const queue = createHistoryQueue({
    delay: options.delay, retry: options.retry, failed: options.failed,
    reset() { summaries.value = []; },
    async load(port, projectId) {
      const blob = await port.read(projectId, HISTORY_INDEX);
      let list: AskSummary[] | undefined;
      try { list = parseIndex(blob ? await blob.text() : null); }
      catch (error) { if (!(error instanceof HistoryIndexError)) throw error; }
      // Absent or damaged: the files are the truth.
      if (!list) list = (await port.list(projectId, ASK_DIR)).some(n => n.endsWith(".json")) ? await rebuild(port, projectId) : [];
      if (queue.writable() === projectId) summaries.value = list;
    },
    async save(port, projectId, id) {
      const record = options.record(id);
      if (record === "busy") return false;
      if (record) await save(port, projectId, record);
      return true;
    },
  });
  async function save(port: HistoryPort, projectId: string, record: SavedConversation) {
    const { text, files } = await encodeConversation(record), folder = attachmentFolder(record.id), summary = summaryOf(record);
    const known = written.get(projectId) ?? new Set<string>();
    const blobs = files.filter(f => !known.has(`${folder}/${f.name}`));
    const batch = (): ProjectWrite[] => [...blobs.map(f => ({ path: `${folder}/${f.name}`, value: f.blob, replace: true })),
      { path: conversationFile(record.id), value: text, replace: true }, { path: HISTORY_INDEX, update: (previous: string | null) => indexWith(previous, summary) }];
    try { await port.write(projectId, batch()); }
    catch (error) {
      if (!(error instanceof HistoryIndexError)) throw error;
      await rebuild(port, projectId); await port.write(projectId, batch());
    }
    blobs.forEach(f => known.add(`${folder}/${f.name}`)); written.set(projectId, known);
    if (queue.loaded() === projectId) summaries.value = order([...summaries.value.filter(s => s.id !== summary.id), summary]);
  }
  return {
    summaries: summaries as Readonly<Ref<readonly AskSummary[]>>,
    pending: queue.pending,
    target: queue.target,
    mark: (id: string) => queue.mark(id),
    /** Written to the current target and nothing newer waiting. */
    saved: (id: string) => !queue.has(id) && !!queue.loaded() && summaries.value.some(s => s.id === id),
    flush: queue.flush,
    /** Reads a conversation from the history target, or from `from` (a project the side bar browses read-only). */
    async open(id: string, from?: Pick<HistorySource, "read">) {
      if (from) {
        const blob = await from.read(conversationFile(id));
        if (!blob) throw new Error("历史文件已不存在");
        return decodeConversation(await blob.text(), name => from.read(`${attachmentFolder(id)}/${name}`), id);
      }
      return queue.run(async (port, projectId) => {
        const folder = attachmentFolder(id), blob = await port.read(projectId, conversationFile(id));
        if (!blob) throw new Error("历史文件已不存在");
        const known = written.get(projectId) ?? new Set<string>();
        const record = await decodeConversation(await blob.text(), async name => {
          const file = await port.read(projectId, `${folder}/${name}`);
          if (file) known.add(`${folder}/${name}`);
          return file;
        }, id);
        written.set(projectId, known);
        return record;
      });
    },
    /** Deletes only this conversation's file and attachment folder, then drops it from the index. */
    remove(id: string) {
      queue.forget(id);
      if (!summaries.value.some(s => s.id === id)) return Promise.resolve();
      // The row goes at once; a failed delete leaves the file, and the next index read lists it again.
      summaries.value = summaries.value.filter(s => s.id !== id);
      return queue.run(async (port, projectId) => {
        await port.write(projectId, [{ path: attachmentFolder(id), remove: true }, { path: conversationFile(id), remove: true }]);
        written.get(projectId)?.forEach(path => { if (path.startsWith(`${attachmentFolder(id)}/`)) written.get(projectId)!.delete(path); });
        try { await port.write(projectId, [{ path: HISTORY_INDEX, update: previous => indexWithout(previous, id) }]); }
        catch (error) { if (!(error instanceof HistoryIndexError)) throw error; await rebuild(port, projectId); }
        if (queue.loaded() === projectId) summaries.value = summaries.value.filter(s => s.id !== id);
      });
    },
    connect: queue.connect,
    dispose: queue.dispose,
  };
}
export type ConversationHistory = ReturnType<typeof createConversationHistory>;
