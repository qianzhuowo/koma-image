// 批次目录：<企划根>/assets/sprites/<char_id>/<批次>/。只负责命名与配方，不碰磁盘。
import type { SpriteDna } from './dna.ts';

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

export interface SpriteRecipe {
  schema: 'koma.sprite.recipe.v1';
  kind: 'base';
  mood: string;
  character: { id: string; name: string };
  outfit: { id: string; label: string } | null;
  dna: SpriteDna;
  attempt: number;
  seed: number;
  image: string;
  /** 实际提交的 IMAGE 参数（提示词、模型、采样等）。 */
  params: Record<string, unknown>;
  created_at: string;
}
