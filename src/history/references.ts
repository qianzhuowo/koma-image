import { idPattern } from "../ask/ids.ts";

type Refs = Record<string, { record_id?: unknown; scope?: { kind?: unknown } } | undefined>;
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const text = (v: unknown) => typeof v === "string" ? v.match(idPattern) ?? [] : [];
const strings = (v: unknown) => list(v).filter((s): s is string => typeof s === "string");

/**
 * IMAGE history records (`#h`) a saved ASK conversation refers to: the picture ids its turns actually use (question
 * text, anchor, answer text, picks, retrospect nodes, the turns' view targets), resolved through that turn's
 * pictureRefs to records bound to a page scope. A turn's pictureRefs is the whole binding table of its page, so
 * only the tags in use count. One definition for the ask index (`images` of each summary) and for capacity cleanup
 * reading files written before that list.
 */
export function pageRecordIds(conversation: unknown): string[] {
  const found = new Set<string>(), c = (conversation ?? {}) as Record<string, unknown>;
  const add = (tags: readonly string[], refs: unknown) => {
    for (const tag of tags) {
      const ref = (refs as Refs | undefined)?.[tag];
      if (ref && typeof ref.record_id === "string" && ref.scope?.kind === "page") found.add(ref.record_id);
    }
  };
  const session = (c.session ?? {}) as Record<string, unknown>;
  for (const turn of [...list(session.turns), ...list(session.archive)] as Record<string, unknown>[])
    add([...strings(turn?.targets), ...strings(turn?.viewed)], turn?.pictureRefs);
  for (const entry of list(c.entries) as Record<string, unknown>[]) {
    const turn = entry?.turn as Record<string, unknown> | undefined;
    if (!turn) continue;
    const tags = [...text(turn.question), ...(typeof turn.anchor === "string" ? [turn.anchor] : [])];
    for (const item of list(turn.items) as Record<string, unknown>[]) {
      if (item?.kind === "text") tags.push(...text(item.text));
      else if (item?.kind === "pick") tags.push(...strings(item.ids));
      else if (item?.kind === "retrospect") for (const node of list((item.value as Record<string, unknown> | undefined)?.nodes) as Record<string, unknown>[]) tags.push(...strings(node?.image_ids));
    }
    add(tags, turn.pictureRefs);
  }
  return [...found].sort();
}
