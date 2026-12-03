/**
 * Serialised saves of one file: `now` writes at once, `later` coalesces edits into one write after `delay`.
 * Only the newest text is written; writes never overlap and a failure is reported, not retried.
 */
export function createSaver(write: (text: string) => Promise<void>, options: { delay?: number; failed?: (error: unknown) => void } = {}) {
  const delay = options.delay ?? 800;
  let timer: ReturnType<typeof setTimeout> | undefined, pending: string | null = null, chain: Promise<void> = Promise.resolve();
  function run() {
    clearTimeout(timer); timer = undefined;
    if (pending === null) return chain;
    const text = pending; pending = null;
    chain = chain.then(() => write(text)).catch(error => { options.failed?.(error); });
    return chain;
  }
  return {
    now(text: string) { pending = text; return run(); },
    later(text: string) { pending = text; clearTimeout(timer); timer = setTimeout(run, delay); },
    /** Write a scheduled save immediately (e.g. before leaving). */
    flush: run,
    /** Drop a scheduled save; writes already started still finish. */
    cancel() { clearTimeout(timer); timer = undefined; pending = null; },
    get scheduled() { return timer !== undefined; },
  };
}
export type Saver = ReturnType<typeof createSaver>;
