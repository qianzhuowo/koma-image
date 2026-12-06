import type { HistoryPort } from "./queue.ts";

/**
 * History the side bar browses: the history target itself (`live`: its lists come from the ASK and IMAGE services
 * and changes go through them), or a mounted project readable only (no writer lock, deletes and favorites off).
 */
export interface HistorySource {
  readonly key: string;
  readonly label: string;
  readonly live: boolean;
  /** Why changes are off; empty for the live target. */
  readonly reason: string;
  /** Only paths under history/. */
  read(path: string): Promise<Blob | null>;
  list(path: string, folders?: boolean): Promise<string[]>;
}
/** The reads of a HistoryPort over a source, for scans that only read. */
export const readingPort = (source: HistorySource): Pick<HistoryPort, "read" | "list"> => ({
  read: (_projectId, path) => source.read(path),
  list: (_projectId, path, folders) => source.list(path, folders),
});
/** Files under history/, folders first walked breadth by breadth, at most `limit` paths. */
export async function historyFiles(source: Pick<HistorySource, "list">, limit = 500) {
  const files: string[] = [];
  let folders = ["history"], limited = false;
  while (folders.length && !limited) {
    const next: string[] = [];
    for (const folder of folders) {
      for (const name of await source.list(folder)) { if (files.length >= limit) { limited = true; break; } files.push(`${folder}/${name}`); }
      if (limited) break;
      for (const name of await source.list(folder, true)) next.push(`${folder}/${name}`);
    }
    folders = next;
  }
  return { files, limited };
}
