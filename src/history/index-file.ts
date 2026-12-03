/**
 * `history/index.json`: one file listing every history section (`ask`, `images`). Each section is owned by its
 * module, which reads and writes only its own key and keeps the others as they are. A section that is missing
 * (for example after another section rebuilt a damaged index) is rebuilt by its owner from a scan of its folder.
 */
export const HISTORY_INDEX = "history/index.json";
export const HISTORY_INDEX_SCHEMA = "koma.history.index.v1";
export class HistoryIndexError extends Error {}
type Doc = Record<string, unknown> & { schema: string };
const damaged = () => new HistoryIndexError("history/index.json 已损坏");

/** A missing file is an empty index; unreadable JSON or a foreign schema throws HistoryIndexError. */
export function readIndex(text: string | null): Doc {
  if (text === null) return { schema: HISTORY_INDEX_SCHEMA };
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw damaged(); }
  if (!value || typeof value !== "object" || Array.isArray(value) || (value as Doc).schema !== HISTORY_INDEX_SCHEMA) throw damaged();
  return value as Doc;
}
/** One section: undefined when absent (to be rebuilt by a scan); a malformed section throws HistoryIndexError. */
export function readSection<T>(text: string | null, key: string, valid: (row: unknown) => boolean): T[] | undefined {
  const value = readIndex(text)[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(valid)) throw damaged();
  return value as T[];
}
const indexText = (doc: Doc) => `${JSON.stringify(doc, null, 2)}\n`;
/** Read-modify-write of one section; the other sections stay as they are. */
export function updateSection<T>(text: string | null, key: string, valid: (row: unknown) => boolean, change: (rows: T[]) => T[]) {
  const doc = readIndex(text);
  return indexText({ ...doc, [key]: change(readSection<T>(text, key, valid) ?? []) });
}
/** After a scan: this section replaces its rows; the other sections survive when the file still parses. */
export function rebuiltSection(text: string | null, key: string, rows: readonly unknown[]) {
  let doc: Doc;
  try { doc = readIndex(text); } catch { doc = { schema: HISTORY_INDEX_SCHEMA }; }
  return indexText({ ...doc, [key]: rows });
}
