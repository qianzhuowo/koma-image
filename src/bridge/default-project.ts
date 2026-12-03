import { shallowRef } from "vue";
import { names } from "../storage/names.ts";
import { fileDriver, readWhileMounted } from "./fs-driver.ts";
import type { Directory, ProjectDriver } from "./fs-driver.ts";
import type { NativeWorkdir } from "../desktop/workdir.ts";
import type { Mount } from "./storage.ts";

/**
 * The default project: where history goes while no project of the user's is mounted. On the web it is either
 * the default working folder the user picked in settings, or `koma-default/` in the browser's private storage
 * (OPFS). On the desktop it is only the ordinary folder picked with the native dialog (`NativeWorkdir`): with no
 * folder chosen, history is not written, and browser storage is never used. It only holds a writer lock and a file driver; the mount state machine (inbox, live state, slates,
 * references) never runs against it.
 */
export const BROWSER_PROJECT = Object.freeze({ id: "koma-default", directory: "koma-default", label: "默认企划（浏览器存储）" });
export const DEFAULT_FOLDER_KEY = "default-folder";
export type DefaultPhase = "off" | "starting" | "active" | "occupied" | "unsupported" | "unset" | "error";
export interface DefaultProjectState {
  readonly phase: DefaultPhase;
  readonly kind: "browser" | "folder";
  /** Display name of the directory in use. */
  readonly label: string;
  /** Name of the default working folder chosen in settings, also while it is not usable. */
  readonly folder: string;
  /** Why the chosen folder is not in use; shown wherever the default project is shown. Empty when none. */
  readonly notice: string;
  readonly error: string;
}
export type FolderCheck = { readonly name: string; readonly permission: PermissionState } | { readonly name: string; readonly error: string };
const folderLabel = (name: string) => `默认工作目录 · ${name}`;
/** Which directory the default project uses. The chosen folder wins only with read-write permission; any other
 * outcome falls back to browser storage and says so. */
export function chooseDefault(folder: FolderCheck | null, browser: boolean): { kind: "folder" | "browser" | "none"; notice: string } {
  if (folder && "permission" in folder && folder.permission === "granted") return { kind: "folder", notice: "" };
  const reason = !folder ? "" : "error" in folder ? `默认工作目录「${folder.name}」无法访问（${folder.error}）`
    : `默认工作目录「${folder.name}」需要重新授权`;
  if (!browser) return { kind: "none", notice: reason ? `${reason}，浏览器存储也不可用` : "" };
  return { kind: "browser", notice: reason ? `${reason}，已回退到浏览器存储` : "" };
}
export function defaultIssue(state: DefaultProjectState) {
  return state.phase === "active" ? ""
    : state.phase === "occupied" ? "另一个标签页正在使用默认企划，本页历史不写盘。"
    : state.phase === "unset" ? "桌面版尚未选择默认工作目录，历史不写盘。请在 设置 → 外部协同 → 默认企划 里选择文件夹。"
    : state.phase === "unsupported" ? `浏览器不支持本地存储目录，历史不写盘。${state.notice ? state.notice + "。" : ""}`
    : state.phase === "error" ? `默认企划不可用：${state.error}`
    : "默认企划尚未就绪，历史暂不写盘。";
}
/** Where history is written now. A mounted project of the user's always decides, also when it cannot be
 * written: history is never redirected to the default project behind a read-only or occupied project. */
export type HistoryRoot = { readonly projectId: string | null; readonly source: "project" | "folder" | "browser"; readonly label: string; readonly issue: string };
export function historyRoot(input: { directory: string; projectId: string | null; projectLabel: string; projectIssue: string; fallback: DefaultProjectState; fallbackId: string | null }): HistoryRoot {
  if (input.directory) {
    const issue = input.projectIssue ? `历史不写盘：${input.projectIssue}` : !input.projectId ? "历史不写盘：企划目录身份尚未确认。" : "";
    return { projectId: issue ? null : input.projectId, source: "project", label: input.projectLabel, issue };
  }
  const issue = defaultIssue(input.fallback);
  return { projectId: issue ? null : input.fallbackId, source: input.fallback.kind, label: input.fallback.label || BROWSER_PROJECT.label, issue };
}

type Session = { id: string; driver: ProjectDriver; signal: AbortSignal; abort: AbortController; release: () => Promise<void> };
type Store = { read<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void>; remove(key: string): Promise<void>; register(handle: Directory, signal: AbortSignal, active?: boolean): Promise<Mount> };
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Hold a writer lock: take it now, or report `waiting` and queue until the other tab lets go. */
async function holdLock(name: string, signal: AbortSignal, waiting: () => void) {
  let release!: () => void, lock: Promise<unknown> = Promise.resolve();
  const held = new Promise<void>(resolve => { release = resolve; });
  const now = await new Promise<boolean>(resolve => {
    lock = navigator.locks.request(name, { ifAvailable: true }, async value => { resolve(!!value); if (value) await held; });
    lock.catch(() => resolve(false));
  });
  if (!now) {
    waiting();
    await new Promise<void>((resolve, reject) => {
      // Some runtimes still grant an aborted queued request; let such a grant go at once.
      lock = navigator.locks.request(name, { signal }, async () => { if (signal.aborted) return; resolve(); await held; });
      lock.catch(reject);
    });
  }
  return async () => { release(); await lock.catch(() => {}); };
}
/** The native folder lock has no queue: retry until it is free or the session ends. */
async function holdNativeLock(native: NativeWorkdir, signal: AbortSignal, waiting: () => void, retryMs: number) {
  let told = false;
  while (!await native.lock()) {
    if (!told) { told = true; waiting(); }
    await new Promise<void>((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, retryMs);
      if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
    });
  }
  if (signal.aborted) { await native.unlock(); signal.throwIfAborted(); }
  return () => native.unlock();
}
/** Stable in-memory id of a desktop folder; the absolute path itself goes nowhere. */
function nativeId(path: string) {
  let hash = 0x811c9dc5;
  for (const char of path) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0;
  return `workdir-${hash.toString(16)}`;
}
async function browserDirectory() {
  try { return await (await navigator.storage.getDirectory()).getDirectoryHandle(BROWSER_PROJECT.directory, { create: true }); }
  catch { return null; }
}

export function createDefaultProject(store: Store, native: NativeWorkdir | null = null, options: { retryMs?: number } = {}) {
  const state = shallowRef<DefaultProjectState>({ phase: "off", kind: "browser", label: "", folder: "", notice: "", error: "" });
  let session: Session | null = null, run: AbortController | null = null, queue = Promise.resolve(), wanted = false;
  // Kept in memory so re-authorization can ask for permission inside the click, before any await.
  let chosen: Mount | null = null;
  const serial = (work: () => Promise<void>) => (queue = queue.then(work, work));
  async function close() {
    run?.abort(new DOMException("默认企划已停用", "AbortError")); run = null;
    const previous = session; session = null;
    if (previous) { previous.abort.abort(); await previous.release(); }
  }
  async function openNative(native: NativeWorkdir, abort: AbortController) {
    let folder = "";
    try {
      const chosen = await native.state();
      if (abort.signal.aborted) return;
      if (!chosen.path) { state.value = { phase: "unset", kind: "folder", label: "", folder: "", notice: "", error: "" }; return; }
      folder = chosen.name;
      const base = { kind: "folder", label: folderLabel(folder), folder, notice: "", error: "" } as const;
      if (chosen.error) { state.value = { ...base, phase: "error", error: `默认工作目录「${folder}」无法访问（${chosen.error}）` }; return; }
      state.value = { ...base, phase: "starting" };
      const release = await holdNativeLock(native, abort.signal, () => { state.value = { ...base, phase: "occupied" }; }, options.retryMs ?? 2000);
      session = { id: nativeId(chosen.path), driver: native.driver, signal: abort.signal, abort, release };
      state.value = { ...base, phase: "active" };
    } catch (e) {
      if (abort.signal.aborted) return;
      state.value = { phase: "error", kind: "folder", label: folder ? folderLabel(folder) : "", folder, notice: "", error: message(e) };
    }
  }
  async function open() {
    await close();
    if (!wanted) return;
    const abort = new AbortController(); run = abort;
    if (native) return openNative(native, abort);
    const saved = chosen = await store.read<Mount>(DEFAULT_FOLDER_KEY) ?? null;
    let check: FolderCheck | null = null;
    if (saved) {
      try { check = { name: saved.handle.name, permission: await saved.handle.queryPermission({ mode: "readwrite" }) }; }
      catch (e) { check = { name: saved.handle.name, error: message(e) }; }
    }
    const folder = saved?.handle.name ?? "";
    const browser = check && "permission" in check && check.permission === "granted" ? null : await browserDirectory();
    const choice = chooseDefault(check, !!browser);
    if (abort.signal.aborted) return;
    if (choice.kind === "none") { state.value = { phase: "unsupported", kind: "browser", label: BROWSER_PROJECT.label, folder, notice: choice.notice, error: "" }; return; }
    const target = choice.kind === "folder" ? { id: saved!.id, root: saved!.handle as FileSystemDirectoryHandle, label: folderLabel(folder) }
      : { id: BROWSER_PROJECT.id, root: browser!, label: BROWSER_PROJECT.label };
    const base = { kind: choice.kind, label: target.label, folder, notice: choice.notice, error: "" } as const;
    state.value = { ...base, phase: "starting" };
    try {
      const release = await holdLock(names.bridgeWriter(target.id), abort.signal, () => { state.value = { ...base, phase: "occupied" }; });
      if (abort.signal.aborted) { await release(); return; }
      session = { id: target.id, driver: fileDriver(target.root), signal: abort.signal, abort, release };
      state.value = { ...base, phase: "active" };
    } catch (e) {
      if (abort.signal.aborted) return;
      state.value = { ...base, phase: "error", error: message(e) };
    }
  }
  return {
    state,
    /** Read the remembered default working folder, so settings can show it while a project is mounted. */
    async load() {
      const folder = native ? (await native.state()).name : (chosen = await store.read<Mount>(DEFAULT_FOLDER_KEY) ?? null)?.handle.name ?? "";
      if (state.value.phase === "off") state.value = { ...state.value, kind: native ? "folder" : state.value.kind, folder };
    },
    /** The desktop folder lives in a native folder; web folders are File System Access handles. */
    native: !!native,
    /** The live session when `id` is the default project in use; writes are checked against it. */
    session: (id: string) => session && state.value.phase === "active" && session.id === id ? session : null,
    id: () => session && state.value.phase === "active" ? session.id : null,
    start() { wanted = true; return serial(open); },
    async stop() {
      // Release at once, so a mount of the same folder in this tab can take the writer lock.
      wanted = false;
      const closing = close();
      state.value = { ...state.value, phase: "off" };
      await closing; await serial(close);
    },
    /** Pick and remember the default working folder. Call `pick` inside the click before any await. */
    async choose(pick: Promise<Directory>) {
      const handle = await pick, signal = AbortSignal.timeout(1500);
      const entry = await readWhileMounted(signal, () => store.register(handle, signal, false))
        .catch((e: unknown) => { throw new Error(`默认工作目录登记失败：${message(e)}`); });
      await store.put(DEFAULT_FOLDER_KEY, entry);
      chosen = entry;
      await serial(open);
    },
    /** Desktop: the native folder dialog. True when a folder was chosen. */
    async chooseNative() {
      if (!native) throw new Error("只有桌面版使用本机文件夹");
      if (!await native.pick()) return false;
      await serial(open);
      return true;
    },
    reveal() { return native ? native.reveal() : Promise.reject(new Error("只有桌面版能在文件管理器中打开")); },
    async forget() {
      if (native) { await native.forget(); await serial(open); return; }
      await store.remove(DEFAULT_FOLDER_KEY);
      chosen = null;
      await serial(open);
    },
    /** Ask again for the chosen folder; call inside the click. True when access was granted. */
    async reauthorize() {
      if (native || !chosen) return false;
      const granted = await chosen.handle.requestPermission({ mode: "readwrite" }) === "granted";
      if (granted) await serial(open);
      return granted;
    },
    dispose() { wanted = false; return serial(close); },
  };
}
export type DefaultProject = ReturnType<typeof createDefaultProject>;
