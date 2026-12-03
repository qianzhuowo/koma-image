// 批次目录：<企划根>/assets/sprites/<char_id>/<批次>/。只负责命名与配方，不碰磁盘。
import type { SpriteDna } from './dna.ts';
import type { CutoutOptions } from './cutout.ts';
import type { VariantMode } from './variant-mode.ts';

const pad = (n: number) => String(n).padStart(2, '0');
/** 默认批次名「日期-时间」，如 20261203-115830（本地时区）。 */
export function defaultBatchName(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** 单级目录名：可改名，但不能逃出批次目录或成为隐藏目录。 */
export function batchNameProblem(name: string) {
  const value = name.trim();
  if (!value) return '批次名不能为空';
  if (value.length > 64) return '批次名最多 64 个字符';
  if (value.startsWith('.') || /[\\/:*?"<>|\x00-\x1f]/.test(value)) return '批次名不能以点开头，也不能包含 \\ / : * ? " < > | 或控制字符';
  return '';
}

export function spriteDirectory(characterId: string, batch: string) {
  if (!characterId || characterId.startsWith('.') || /[\\/:\x00-\x1f]/.test(characterId)) throw new Error('角色 ID 无效');
  const issue = batchNameProblem(batch); if (issue) throw new Error(issue);
  return `assets/sprites/${characterId}/${batch.trim()}`;
}

/** 底图与同名配方；配方取「图片名.json」，企划集成果页据此聚合为一项。 */
export function baseFiles(directory: string, seed: number) {
  const image = `${directory}/base-${seed}.png`;
  return { image, recipe: `${image}.json` };
}
/** 差分：`<表情>-<种子>.png`；表情名由 moodNameProblem 保证可做文件名。 */
export function variantFiles(directory: string, mood: string, seed: number) {
  const image = `${directory}/${mood}-${seed}.png`;
  return { image, recipe: `${image}.json` };
}
/** 透明版另存，原图保留；不同阈值各成一个文件。 */
export function cutoutFiles(image: string, options: CutoutOptions) {
  const cut = `${image.replace(/\.png$/i, '')}-cutout-${options.tolerance}${options.feather ? '' : '-hard'}.png`;
  return { image: cut, recipe: `${cut}.json` };
}

interface RecipeCommon {
  schema: 'koma.sprite.recipe.v1';
  mood: string;
  character: { id: string; name: string };
  outfit: { id: string; label: string } | null;
  dna: SpriteDna;
  attempt: number;
  seed: number;
  image: string;
  /** 实际提交的参数（提示词、模型、采样、强度等；不含图片数据）。 */
  params: Record<string, unknown>;
  created_at: string;
}
export type SpriteRecipe =
  | RecipeCommon & { kind: 'base' }
  | RecipeCommon & { kind: 'variant'; mode: VariantMode; mood_tags: string; base: { image: string | null; seed: number } }
  | { schema: 'koma.sprite.recipe.v1'; kind: 'cutout'; source: string; image: string; tolerance: number; feather: boolean; created_at: string };

/** 定稿目录 `<角色目录>/expressions/`：一个表情一个 `<表情>.png`，另有登记 sprites.json。 */
export function expressionFiles(characterPath: string, slot: string) {
  const directory = `${characterPath}/expressions`;
  return { image: `${directory}/${slot}.png`, registry: `${directory}/sprites.json` };
}
export interface ExpressionEntry {
  file: string;
  /** 批次目录里的来源图（透明版或原图）与差分配方；未能写入批次时为 null。 */
  source: string | null;
  recipe: string | null;
  batch: string;
  transparent: boolean;
  updated_at: string;
}
export const EXPRESSIONS_SCHEMA = 'koma.sprite.expressions.v1';
/** Parse sprites.json for merge, default and export; a broken file is never guessed at or overwritten. */
export function parseRegistry(text: string): Record<string, unknown> & { expressions: Record<string, unknown> } {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('expressions/sprites.json 不是有效 JSON；请修复或移走后重试'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('expressions/sprites.json 需为 JSON 对象');
  const data = parsed as Record<string, unknown>;
  if (data.schema !== undefined && data.schema !== EXPRESSIONS_SCHEMA) throw new Error(`expressions/sprites.json 的 schema 不是 ${EXPRESSIONS_SCHEMA}`);
  const expressions = data.expressions ?? {};
  if (!expressions || typeof expressions !== 'object' || Array.isArray(expressions)) throw new Error('expressions/sprites.json 的 expressions 需为对象');
  return { ...data, expressions: expressions as Record<string, unknown> };
}
/** 合并登记：只改本次写入的槽位，保留其他槽位与未知字段（含可选的 default）；登记损坏时拒绝覆写。 */
export function mergeExpressions(previous: string | null, characterId: string, entries: Readonly<Record<string, ExpressionEntry>>) {
  const data = previous === null ? { expressions: {} } : parseRegistry(previous);
  return JSON.stringify({ ...data, schema: EXPRESSIONS_SCHEMA, character: characterId, expressions: { ...data.expressions, ...entries } }, null, 2);
}
