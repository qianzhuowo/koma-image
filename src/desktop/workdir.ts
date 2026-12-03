import { INBOX_LIMIT } from "../bridge/protocol.ts";
import { safePath } from "../bridge/fs-driver.ts";
import type { ProjectDriver } from "../bridge/fs-driver.ts";

/**
 * Desktop default working folder: an ordinary folder the user picked with the native dialog. Its files are
 * read and written by the Rust commands in `src-tauri/src/workdir.rs`, which resolve every project-relative
 * path under that one folder and refuse the rest; the page holds no absolute path and no file permission.
 * The writer lock is an OS lock on `.koma-writer.lock` inside the folder, so another window or another Koma
 * process sees the folder as occupied.
 */
export type WorkdirInvoke = <T>(command: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }) => Promise<T>;
export interface WorkdirState {
  /** Absolute path, for display in settings only. Null while no folder is chosen. */
  readonly path: string | null;
  readonly name: string;
  /** Why the chosen folder cannot be used now. */
  readonly error: string;
}
export interface NativeWorkdir {
  state(): Promise<WorkdirState>;
  /** Null when the user cancels the dialog. */
  pick(): Promise<WorkdirState | null>;
  forget(): Promise<void>;
  reveal(): Promise<void>;
  /** False while another window or process holds the folder. */
  lock(): Promise<boolean>;
  unlock(): Promise<void>;
  readonly driver: ProjectDriver;
}

const missing = (e: unknown) => e === "NotFound" || (e instanceof Error && e.message === "NotFound");
const failure = (e: unknown) => e instanceof Error ? e : new Error(String(e));

/** The same driver interface as `fileDriver`, over the Rust commands. */
export function nativeDriver(invoke: WorkdirInvoke): ProjectDriver {
  const call = async <T>(command: string, args: Record<string, unknown>) => { try { return await invoke<T>(command, args); } catch (e) { throw failure(e); } };
  return {
    async read(path, limit = INBOX_LIMIT) { safePath(path); return call<{ text: string; version: string } | null>("workdir_read", { path, limit }); },
    async exists(path) { safePath(path); return await call<string>("workdir_kind", { path }) !== "none"; },
    async snapshot(path) {
      safePath(path);
      try { return new Blob([await invoke<ArrayBuffer>("workdir_bytes", { path })]); }
      catch (e) { if (missing(e)) return null; throw failure(e); }
    },
    async list(path, folders = false) { safePath(path); return call<string[]>("workdir_list", { path, folders }); },
    async write(path, value, signal) {
      safePath(path);
      signal.throwIfAborted();
      const bytes = new Uint8Array(await (typeof value === "string" ? new Blob([value]) : value).arrayBuffer());
      // Rust writes a temp file beside the target and renames it over, so a failure keeps the previous file.
      signal.throwIfAborted();
      try { await invoke("workdir_write", bytes, { headers: { "x-koma-path": encodeURIComponent(path) } }); }
      catch (e) { throw failure(e); }
    },
    async remove(path, signal, recursive = false) { safePath(path); signal.throwIfAborted(); await call("workdir_remove", { path, recursive }); },
  };
}

export function createNativeWorkdir(invoke: WorkdirInvoke): NativeWorkdir {
  const call = async <T>(command: string, args?: Record<string, unknown>) => { try { return await invoke<T>(command, args); } catch (e) { throw failure(e); } };
  // Identifies this page: after a reload, the old page's late unlock must not free the new page's lock.
  const token = crypto.randomUUID();
  return {
    state: () => call<WorkdirState>("workdir_state"),
    pick: () => call<WorkdirState | null>("workdir_pick"),
    forget: () => call<void>("workdir_forget"),
    reveal: () => call<void>("workdir_reveal"),
    lock: () => call<boolean>("workdir_lock", { token }),
    unlock: () => call<void>("workdir_unlock", { token }),
    driver: nativeDriver(invoke),
  };
}

/** The desktop shell's folder; `@tauri-apps/api` loads on first use, so the web build never needs it. */
export function desktopWorkdir() {
  const invoke: WorkdirInvoke = async (command, args, options) => (await import("@tauri-apps/api/core")).invoke(command, args, options);
  return createNativeWorkdir(invoke);
}
