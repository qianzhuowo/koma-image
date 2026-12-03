import { shallowRef, watch } from "vue";
import type { Ref } from "vue";
import type { HistoryRoot } from "../bridge/default-project.ts";
import type { ProjectWrite } from "../bridge/service.ts";

/** What a history section needs from Bridge: where history goes now, and reads/writes under `history/`. */
export interface HistoryPort {
  readonly target: Readonly<Ref<HistoryRoot>>;
  write(projectId: string, files: readonly ProjectWrite[]): Promise<void>;
  read(projectId: string, path: string): Promise<Blob | null>;
  list(projectId: string, path: string, folders?: boolean): Promise<string[]>;
}

/**
 * The one write queue for a history section (ASK conversations, IMAGE records). Marked ids stay in memory until
 * the history target can take them: an issue (read-only project, another tab or window holding the lock) only
 * delays the write, and the target becoming writable writes them. Writes are debounced, run one at a time, and a
 * failure is reported once and retried. `load` reads the section's index for a newly writable target before
 * anything is written there; `save` writes one id and returns false to keep it pending.
 */
export function createHistoryQueue(options: {
  load(port: HistoryPort, projectId: string): Promise<void>;
  save(port: HistoryPort, projectId: string, id: string): Promise<boolean>;
  /** The target changed: drop what was read from the previous one. */
  reset(): void;
  failed?(error: unknown): void;
  delay?: number; retry?: number;
}) {
  const delay = options.delay ?? 300, retryDelay = options.retry ?? 3000;
  const pending = new Set<string>(), revisions = new Map<string, number>();
  const pendingCount = shallowRef(0), target = shallowRef<HistoryRoot | null>(null);
  let port: HistoryPort | null = null, loadedFor: string | null = null, chain = Promise.resolve(), timer: ReturnType<typeof setTimeout> | undefined;
  let warned = false, disposed = false;
  const count = () => { pendingCount.value = pending.size; };
  const queue = <T>(job: () => Promise<T>) => { const next = chain.catch(() => {}).then(job); chain = next.then(() => {}, () => {}); return next; };
  const writable = () => { const t = port?.target.value; return t && t.projectId && !t.issue ? t.projectId : null; };
  function schedule(ms = delay) {
    clearTimeout(timer);
    if (!disposed && pending.size) timer = setTimeout(() => void flush().catch(() => {}), ms);
  }
  async function load(projectId: string) {
    if (loadedFor === projectId) return;
    await options.load(port!, projectId);
    if (writable() === projectId) loadedFor = projectId;
  }
  async function run() {
    const projectId = writable();
    if (!projectId || !pending.size) return;
    await load(projectId);
    for (const id of [...pending]) {
      if (writable() !== projectId || loadedFor !== projectId) return;
      const revision = revisions.get(id);
      if (!await options.save(port!, projectId, id)) continue;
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
    pending: pendingCount as Readonly<Ref<number>>,
    target: target as Readonly<Ref<HistoryRoot | null>>,
    mark(id: string, ms = delay) {
      if (disposed) return;
      pending.add(id); revisions.set(id, (revisions.get(id) ?? 0) + 1); count();
      schedule(ms);
    },
    forget(id: string) { pending.delete(id); revisions.delete(id); count(); },
    has: (id: string) => pending.has(id),
    /** The writable target whose index has been read; null while none. */
    loaded: () => { const id = writable(); return id && loadedFor === id ? id : null; },
    writable,
    flush,
    /** One job on the queue against the writable target (its index read first). */
    run<T>(job: (port: HistoryPort, projectId: string) => Promise<T>) {
      return queue(async () => {
        const projectId = writable();
        if (!projectId) throw new Error(port?.target.value.issue || "历史不可写");
        await load(projectId);
        return job(port!, projectId);
      });
    },
    connect(next: HistoryPort) {
      port = next;
      const stop = watch(next.target, value => {
        target.value = value;
        const projectId = writable();
        if (projectId === loadedFor) return;
        loadedFor = null; options.reset();
        if (projectId) void queue(async () => { if (writable() === projectId) await load(projectId); }).catch(error => options.failed?.(error));
        if (pending.size) void flush().catch(() => {});
      }, { immediate: true });
      return () => { stop(); if (port === next) { port = null; target.value = null; loadedFor = null; options.reset(); } };
    },
    dispose() { disposed = true; clearTimeout(timer); },
  };
}
export type HistoryQueue = ReturnType<typeof createHistoryQueue>;
