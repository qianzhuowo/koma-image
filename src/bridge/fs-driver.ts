import { INBOX_LIMIT } from "./protocol.ts";
export type Directory = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
};
export const directoryPicker = () => (window as Window & { showDirectoryPicker?: (options: { mode: "read" | "readwrite"; id: string }) => Promise<Directory> }).showDirectoryPicker;
/** Native directory reads have no AbortSignal. Ignore their result if the mount ends first. */
export async function readWhileMounted<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); });
  signal.addEventListener("abort", abort, { once: true });
  try { return await Promise.race([cancelled, read()]); }
  finally { signal.removeEventListener("abort", abort); }
}
export function safePath(path: string) {
  const parts = path.split("/");
  if (!path || parts.some(p => !p || p === "." || p === ".." || /[\\:\x00-\x1f]/.test(p))) throw new Error("协同路径无效");
  return parts;
}
/** One interface for project files, whatever holds them: a File System Access handle (web, and folders the
 * desktop mounts by hand) or the desktop default working folder through Rust commands (`nativeDriver`).
 * Paths are project-relative and checked by `safePath`; every write replaces its target whole or not at all. */
export interface ProjectDriver {
  read(path: string, limit?: number): Promise<{ text: string; version: string } | null>;
  /** A folder with this name also occupies the path. */
  exists(path: string): Promise<boolean>;
  snapshot(path: string): Promise<Blob | null>;
  /** Names directly inside a folder: its files, or its folders with `folders`. A missing folder lists nothing. */
  list(path: string, folders?: boolean): Promise<string[]>;
  write(path: string, value: string | Blob, signal: AbortSignal): Promise<void>;
  remove(path: string, signal: AbortSignal, recursive?: boolean): Promise<void>;
}
export function fileDriver(root: FileSystemDirectoryHandle): ProjectDriver {
  async function parent(path: string, create = false) {
    const parts = safePath(path), name = parts.pop()!;
    let directory = root;
    for (const part of parts) directory = await directory.getDirectoryHandle(part, { create });
    return { directory, name };
  }
  return {
    async read(path: string, limit = INBOX_LIMIT) {
      try {
        // A missing folder reads as a missing file, like the desktop driver.
        const { directory, name } = await parent(path), file = await (await directory.getFileHandle(name)).getFile();
        if (file.size > limit) throw new Error(`文件超过 ${Math.round(limit / 1024)} KB`);
        return { text: await file.text(), version: `${file.lastModified}:${file.size}` };
      } catch (e) { if (e instanceof DOMException && e.name === "NotFoundError") return null; throw e; }
    },
    async exists(path: string) {
      try { const { directory, name } = await parent(path); await directory.getFileHandle(name); return true; }
      catch (e) {
        if (e instanceof DOMException && e.name === "NotFoundError") return false;
        // A directory with this name also occupies the path.
        if (e instanceof DOMException && e.name === "TypeMismatchError") return true;
        throw e;
      }
    },
    /** Detached copy of a file's bytes, so a replaced file can be restored after a failed batch. */
    async snapshot(path: string) {
      try {
        const { directory, name } = await parent(path), file = await (await directory.getFileHandle(name)).getFile();
        return new Blob([await file.arrayBuffer()], { type: file.type });
      } catch (e) { if (e instanceof DOMException && e.name === "NotFoundError") return null; throw e; }
    },
    async list(path: string, folders = false) {
      const parts = safePath(path);
      let directory = root;
      try { for (const part of parts) directory = await directory.getDirectoryHandle(part); }
      catch (e) { if (e instanceof DOMException && e.name === "NotFoundError") return []; throw e; }
      const names: string[] = [];
      for await (const [name, handle] of (directory as FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries())
        if (handle.kind === (folders ? "directory" : "file")) names.push(name);
      return names.sort();
    },
    /** createWritable() writes a swap file that replaces the target only on close(), so an
     * aborted or failed write leaves the previous file whole. */
    async write(path: string, value: string | Blob, signal: AbortSignal) {
      signal.throwIfAborted();
      const { directory, name } = await parent(path, true);
      signal.throwIfAborted();
      const stream = await (await directory.getFileHandle(name, { create: true })).createWritable();
      try { signal.throwIfAborted(); await stream.write(value); signal.throwIfAborted(); await stream.close(); }
      catch (error) { await stream.abort().catch(() => {}); throw error; }
    },
    /** A folder goes with everything inside it. */
    async remove(path: string, signal: AbortSignal, recursive = false) {
      signal.throwIfAborted();
      try {
        const { directory, name } = await parent(path);
        signal.throwIfAborted();
        await directory.removeEntry(name, { recursive });
      } catch (e) { if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e; }
    },
  };
}
/** A partially replaced JSON file gets exactly one quiet, short re-read. */
export async function readInbox(driver: Pick<ProjectDriver, "read">, signal: AbortSignal) {
  const first = await driver.read("draft.inbox.json");
  if (!first) return null;
  try { return { ...first, value: JSON.parse(first.text) as unknown }; }
  catch {
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 120);
      if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
    });
    const second = await driver.read("draft.inbox.json");
    signal.throwIfAborted();
    return second ? { ...second, value: JSON.parse(second.text) as unknown } : null;
  }
}
