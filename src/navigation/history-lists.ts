import { HISTORY_INDEX, HistoryIndexError } from "../history/index-file.ts";
import { readingPort } from "../history/source.ts";
import type { HistorySource } from "../history/source.ts";
import { parseIndex, scanConversations } from "../ask/history-files.ts";
import type { AskSummary } from "../ask/history-files.ts";
import { parseImages } from "../services/image-history.ts";
import type { ImageSummary } from "../domain/image-history.ts";

/* Lists of a project browsed read-only. The live history target's lists come from the ASK and IMAGE services instead. */
async function indexText(source: HistorySource) {
  const blob = await source.read(HISTORY_INDEX);
  return blob ? blob.text() : null;
}
/** The ask section; a missing or damaged one is read from the conversation files, without writing an index. */
export async function readConversations(source: HistorySource): Promise<readonly AskSummary[]> {
  let list: AskSummary[] | undefined;
  try { list = parseIndex(await indexText(source)); }
  catch (error) { if (!(error instanceof HistoryIndexError)) throw error; }
  return list ?? scanConversations(readingPort(source), source.key);
}
/** The images section, newest first; without one there is nothing to list (rebuilding it needs a write). */
export async function readImages(source: HistorySource): Promise<readonly ImageSummary[]> {
  let list: ImageSummary[] | undefined;
  try { list = parseImages(await indexText(source)); }
  catch (error) { if (!(error instanceof HistoryIndexError)) throw error; }
  return [...(list ?? [])].sort((a, b) => b.createdAt - a.createdAt);
}
