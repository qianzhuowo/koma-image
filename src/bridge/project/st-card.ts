// SillyTavern／TauriTavern 人物卡与世界书解析（纯函数）。只读出文本字段，不执行、不渲染其中任何内容。
// 人物卡：PNG 的 tEXt/iTXt `ccv3`（V3）优先于 `chara`（V2/V1），均为 base64 JSON；JSON 卡 V1（顶层字段）、
// V2（spec chara_card_v2，字段在 data 内）、V3（spec chara_card_v3）。世界书：`entries` 为对象或数组。
import { readPngText } from '../../native/image-meta.ts';

export const IMPORT_LIMITS = Object.freeze({
  /** PNG 卡含卡面图，JSON 卡只有文本。 */
  pngCard: 20 * 1024 * 1024, jsonCard: 5 * 1024 * 1024, worldBook: 10 * 1024 * 1024,
  /** 单本世界书最多转换的条目数；企划扫描总共只收 2048 个文件。 */
  entries: 500,
});
const MiB = (n: number) => `${Math.round(n / 1024 / 1024)} MiB`;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type CardSpec = 'chara_card_v3' | 'chara_card_v2' | 'chara_card_v1';
export interface WorldEntry { title: string; keys: string[]; secondary: string[]; content: string; disabled: boolean; constant: boolean; order: number | null }
export interface WorldBook { name: string; entries: WorldEntry[] }
export interface StCard {
  spec: CardSpec; name: string; nickname: string;
  description: string; personality: string; scenario: string; first_mes: string; alternate_greetings: string[]; group_only_greetings: string[];
  mes_example: string; creator_notes: string; depth_prompt: string; system_prompt: string; post_history_instructions: string;
  tags: string[]; creator: string; character_version: string;
  book: WorldBook | null;
}
export interface ParsedCard { card: StCard; portrait: Blob | null }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : null;
const str = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
const strings = (v: unknown) => Array.isArray(v) ? v.map(str).map(s => s.trim()).filter(Boolean)
  : typeof v === 'string' ? v.split(/[,，]/).map(s => s.trim()).filter(Boolean) : [];
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : null;

function decodeBase64Json(text: string, label: string): unknown {
  let bytes: Uint8Array;
  try { const bin = atob(text.replace(/\s+/g, '')); bytes = Uint8Array.from(bin, c => c.charCodeAt(0)); }
  catch { throw new Error(`PNG 里的 ${label} 不是有效的 base64`); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error(`PNG 里的 ${label} 不是有效的 JSON`); }
}

/** World book entries from a standalone ST export (`key`, `keysecondary`, `disable`, `order`) or a card's
 * `character_book` (`keys`, `secondary_keys`, `enabled`, `insertion_order`). */
export function parseWorldBook(raw: unknown, name: string): WorldBook {
  const book = obj(raw);
  if (!book) throw new Error('世界书需为 JSON 对象');
  const list = Array.isArray(book.entries) ? book.entries : obj(book.entries) ? Object.values(book.entries as Obj) : null;
  if (!list) throw new Error('世界书缺少 entries（对象或数组）');
  if (list.length > IMPORT_LIMITS.entries) throw new Error(`世界书条目超过 ${IMPORT_LIMITS.entries} 条，未导入`);
  const entries = list.map((item, i): WorldEntry => {
    const e = obj(item);
    if (!e) throw new Error(`世界书第 ${i + 1} 条不是对象`);
    const keys = strings(e.key ?? e.keys), secondary = strings(e.keysecondary ?? e.secondary_keys);
    const title = (str(e.comment) || str(e.name) || keys[0] || '').trim();
    return { title, keys, secondary, content: str(e.content), disabled: e.disable === true || e.enabled === false,
      constant: e.constant === true, order: num(e.order) ?? num(e.insertion_order) };
  });
  return { name: (str(book.name).trim() || name), entries };
}

/** Normalise a card object of any spec. A plain world book is rejected with a pointer to the right entry. */
export function parseCardJson(raw: unknown): StCard {
  const top = obj(raw);
  if (!top) throw new Error('角色卡需为 JSON 对象');
  const spec: CardSpec = top.spec === 'chara_card_v3' ? 'chara_card_v3' : top.spec === 'chara_card_v2' ? 'chara_card_v2' : 'chara_card_v1';
  if (spec !== 'chara_card_v1' && !obj(top.data)) throw new Error(`${spec} 角色卡缺少 data`);
  const d = spec === 'chara_card_v1' ? top : top.data as Obj;
  const name = str(d.name).trim();
  if (!name) throw new Error(top.entries !== undefined && top.name === undefined ? '这是世界书，请用「导入世界书」' : '角色卡缺少名称（name）');
  const ext = obj(d.extensions), depth = obj(ext?.depth_prompt);
  const bookRaw = obj(d.character_book);
  const book = bookRaw ? parseWorldBook(bookRaw, `${name}-世界书`) : null;
  return { spec, name, nickname: str(d.nickname).trim(),
    description: str(d.description), personality: str(d.personality), scenario: str(d.scenario), first_mes: str(d.first_mes),
    alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.map(str).filter(s => s.trim()) : [],
    group_only_greetings: Array.isArray(d.group_only_greetings) ? d.group_only_greetings.map(str).filter(s => s.trim()) : [],
    mes_example: str(d.mes_example), creator_notes: str(d.creator_notes ?? d.creatorcomment), depth_prompt: str(depth?.prompt),
    system_prompt: str(d.system_prompt), post_history_instructions: str(d.post_history_instructions),
    tags: strings(d.tags), creator: str(d.creator).trim(), character_version: str(d.character_version).trim(),
    book: book && book.entries.length ? book : null };
}

const isPng = (bytes: Uint8Array) => PNG.every((b, i) => bytes[i] === b);
/** Read a character card file: a PNG card (portrait kept byte for byte) or a JSON card. */
export async function parseCardFile(file: Blob): Promise<ParsedCard> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (isPng(head)) {
    if (file.size > IMPORT_LIMITS.pngCard) throw new Error(`PNG 角色卡超过 ${MiB(IMPORT_LIMITS.pngCard)}，未导入`);
    const bytes = new Uint8Array(await file.arrayBuffer()), text = await readPngText(bytes);
    const find = (key: string) => [...text].find(([k]) => k.toLowerCase() === key)?.[1];
    const v3 = find('ccv3'), v2 = find('chara');
    if (v3 === undefined && v2 === undefined) throw new Error('PNG 里没有角色卡数据（chara／ccv3）');
    const card = parseCardJson(v3 !== undefined ? decodeBase64Json(v3, 'ccv3') : decodeBase64Json(v2!, 'chara'));
    return { card, portrait: new Blob([bytes], { type: 'image/png' }) };
  }
  if (file.size > IMPORT_LIMITS.jsonCard) throw new Error(`JSON 角色卡超过 ${MiB(IMPORT_LIMITS.jsonCard)}，未导入`);
  return { card: parseCardJson(await readJson(file, '角色卡')), portrait: null };
}
export async function parseWorldBookFile(file: Blob, name: string): Promise<WorldBook> {
  if (file.size > IMPORT_LIMITS.worldBook) throw new Error(`世界书超过 ${MiB(IMPORT_LIMITS.worldBook)}，未导入`);
  const raw = await readJson(file, '世界书');
  const card = obj(raw);
  if (card && (card.spec === 'chara_card_v2' || card.spec === 'chara_card_v3') && card.entries === undefined) throw new Error('这是角色卡，请用「导入角色卡」');
  return parseWorldBook(raw, name);
}
async function readJson(file: Blob, label: string): Promise<unknown> {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
  catch { throw new Error(`${label}不是 UTF-8 文本，也不是 PNG 角色卡`); }
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new Error(`${label}不是有效的 JSON`); }
}
