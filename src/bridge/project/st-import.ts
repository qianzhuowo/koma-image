// 人物卡／世界书 → 企划文件。只生成 Bridge `writeProjectFiles` 的写入项，不触盘、不调用模型。
// 角色目录 `<paths.characters>/<char_id>/`：char.json、brief.md、profile.md、portrait.png（仅 PNG 卡）；
// 世界书 `<paths.lore>/<目录>/`：`<序号>-<条目标题>.md` 与 index.md。K6b 的角色表单复用同一套目录与 char.json 约定。
import type { StCard, WorldBook, WorldEntry } from './st-card.ts';

/** 简介：creator_notes 优先，否则 description；取首段，空白合并为单个空格，最多 160 字（与企划索引的 brief 上限一致）。 */
export const BRIEF_LIMIT = 160;
/** 备用开场白只全文收录前几条，其余只记条数。 */
export const GREETINGS_SHOWN = 3;
const FOLDER_LIMIT = 48, TITLE_LIMIT = 40;
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

/** One path segment from free text: keeps CJK, drops characters Windows/ST paths reject, never hidden or empty. */
export function folderName(text: string, fallback: string, limit = FOLDER_LIMIT) {
  let name = text.normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '-').replace(/\s+/g, ' ').trim();
  name = [...name].slice(0, limit).join('').replace(/^[.\s-]+/, '').replace(/[.\s]+$/, '');
  if (!name) return fallback;
  return RESERVED.test(name) ? `${name}-` : name;
}
/** Stable character directory name derived from the card name. */
export const characterId = (name: string) => folderName(name, 'character');

export function briefOf(card: Pick<StCard, 'creator_notes' | 'description'>) {
  const source = card.creator_notes.trim() || card.description.trim();
  const first = (source.split(/\r?\n\s*\r?\n/)[0] ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...first];
  return chars.length > BRIEF_LIMIT ? `${chars.slice(0, BRIEF_LIMIT - 1).join('')}…` : first;
}

const section = (title: string, body: string) => body.trim() ? `## ${title}\n\n${body.trim()}\n` : '';
/** Full profile in plain Markdown sections; `{{char}}`／`{{user}}` and all other text stay as written. */
export function profileOf(card: StCard, lore: { dir: string; count: number } | null) {
  const meta = [`来源：SillyTavern 角色卡（${card.spec}）`, card.creator && `创建者：${card.creator}`, card.character_version && `版本：${card.character_version}`].filter(Boolean).join(' · ');
  const extra = card.alternate_greetings.length;
  const greetings = extra ? [`共 ${extra} 条${extra > GREETINGS_SHOWN ? `，下列前 ${GREETINGS_SHOWN} 条，其余请查看原卡` : ''}。`,
    ...card.alternate_greetings.slice(0, GREETINGS_SHOWN).map((g, i) => `### 备用开场白 ${i + 1}\n\n${g.trim()}`)].join('\n\n') : '';
  const parts = [`# ${card.name}\n\n${meta}\n`,
    lore ? `内嵌世界书已导入 ${lore.dir}/（${lore.count} 条）。\n` : '',
    section('描述', card.description), section('性格', card.personality), section('场景', card.scenario),
    section('开场白', card.first_mes), section('备用开场白', greetings),
    card.group_only_greetings.length ? section('群聊开场白', `共 ${card.group_only_greetings.length} 条，未收录，请查看原卡。`) : '',
    section('示例对话', card.mes_example), section('作者备注', card.creator_notes), section('角色备注（深度提示）', card.depth_prompt),
    section('系统提示', card.system_prompt), section('历史后指令（post_history）', card.post_history_instructions),
    section('标签', card.tags.join('、'))];
  return parts.filter(Boolean).join('\n');
}

const yesNo = (v: boolean) => v ? '是' : '否';
const listed = (v: readonly string[]) => v.length ? v.join('、') : '（无）';
export function entryFileName(entry: WorldEntry, index: number) {
  return `${String(index + 1).padStart(3, '0')}-${folderName(entry.title, '条目', TITLE_LIMIT)}.md`;
}
function entryText(entry: WorldEntry, index: number) {
  const head = [`# ${entry.title || `条目 ${index + 1}`}`, '', `- 关键词：${listed(entry.keys)}`, `- 次关键词：${listed(entry.secondary)}`,
    `- 禁用：${yesNo(entry.disabled)}`, `- 顺序：${entry.order ?? '（未设置）'}`, ...(entry.constant ? ['- 常驻：是'] : [])];
  return `${head.join('\n')}\n\n---\n\n${entry.content.trim()}\n`;
}
/** One Markdown file per entry plus index.md, all directly inside `dir`. */
export function loreFiles(book: WorldBook, dir: string, source: string) {
  const files = book.entries.map((e, i) => ({ path: `${dir}/${entryFileName(e, i)}`, value: entryText(e, i) }));
  const index = [`# ${book.name}`, '', `来源：${source}。共 ${book.entries.length} 条；每个文件开头列出关键词、次关键词、是否禁用与顺序。`, '',
    ...book.entries.map((e, i) => `- ${entryFileName(e, i)} · ${e.title || `条目 ${i + 1}`} · 关键词：${listed(e.keys)}${e.disabled ? ' · 已禁用' : ''}`)].join('\n');
  return [...files, { path: `${dir}/index.md`, value: `${index}\n` }];
}

export interface CharacterImport {
  id: string; dir: string; lore: string | null;
  /** char.json content; `merge` keeps fields of an existing char.json that the card does not provide (tags, refs…). */
  manifest(previous: string | null): string;
  files: { path: string; value: Blob | string }[];
}
export const loreDirOf = (lorePath: string, id: string) => `${lorePath}/${id}-世界书`;
export function characterImport(card: StCard, portrait: Blob | null, paths: { characters: string; lore: string }, id: string, now = new Date().toISOString()): CharacterImport {
  const dir = `${paths.characters}/${id}`, brief = briefOf(card);
  const lore = card.book ? loreDirOf(paths.lore, id) : null;
  const own: Record<string, unknown> = { name: card.name, aliases: card.nickname && card.nickname !== card.name ? [card.nickname] : [],
    ...(brief ? { brief_file: 'brief.md' } : {}), profile: 'profile.md', ...(portrait ? { portrait: 'portrait.png' } : {}),
    source: { kind: 'st-card', spec: card.spec, imported_at: now } };
  const files: CharacterImport['files'] = [
    ...(brief ? [{ path: `${dir}/brief.md`, value: brief }] : []),
    { path: `${dir}/profile.md`, value: profileOf(card, lore && card.book ? { dir: lore, count: card.book.entries.length } : null) },
    ...(portrait ? [{ path: `${dir}/portrait.png`, value: portrait }] : []),
    ...(card.book && lore ? loreFiles(card.book, lore, `角色卡「${card.name}」内嵌世界书`) : []),
  ];
  return { id, dir, lore, files, manifest(previous) {
    let old: Record<string, unknown> = {};
    if (previous !== null) try { const v: unknown = JSON.parse(previous); if (v && typeof v === 'object' && !Array.isArray(v)) old = v as Record<string, unknown>; } catch { /* replaced wholesale */ }
    // An inline `brief` would win over brief_file in the scanner; the imported brief.md is the single source.
    const { brief: _inline, brief_file: _file, ...rest } = old;
    return `${JSON.stringify({ ...rest, ...own }, null, 2)}\n`;
  } };
}

/** First free `<base>-<n>` (n ≥ 2) for which `taken` is false. */
export function nextFree(base: string, taken: (candidate: string) => boolean) {
  for (let n = 2; n < 1000; n++) { const c = `${base}-${n}`; if (!taken(c)) return c; }
  throw new Error('同名目录过多，请先整理企划');
}
