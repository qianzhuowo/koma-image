// 立绘 DNA：同一角色的底图与差分共享「固定外观 + 构图 + 负面词 + 种子 + 尺寸」，只换表情词。
// 格式对齐 ST-GaL 立绘工坊（src/studio/dna.ts）；白底构图供后续本地抠图。
import { composeProjectTags } from '../bridge/project/model.ts';
import type { ProjectTags } from '../bridge/project/model.ts';
import type { DirectorEmotion } from '../domain/director-tools.ts';

export interface SpriteDna {
  /** 共同 TAG 加所选服装，即固定外观标签。 */
  appearance: string;
  composition: string;
  negative: string;
  seed: number;
  width: number;
  height: number;
}

/** 表情槽 → 英文表情标签；槽名与 ST-GaL 情绪组一致。 */
export const MOOD_TAGS: Readonly<Record<string, string>> = Object.freeze({
  平和: 'calm, light smile, closed mouth',
  喜悦: 'smile, happy, open mouth',
  愤怒: 'angry, frown, clenched teeth, v-shaped eyebrows',
  悲伤: 'sad, frown, downcast eyes, teary eyes',
  惊讶: 'surprised, wide-eyed, open mouth',
  害羞: 'blush, embarrassed, shy smile, looking away',
  紧张: 'nervous, sweat, worried smile',
  思考: 'thinking, hand on own chin, looking up',
  爱恋: 'blush, gentle smile, half-closed eyes, loving gaze',
  嫌弃: 'disgust, frown, looking down on viewer',
  得意: 'smug, grin, hand on own hip',
  冷淡: 'expressionless, half-closed eyes, cold stare',
  大笑: 'laughing, closed eyes, open mouth, teeth',
  哭泣: 'crying, tears, streaming tears, open mouth',
  不满: 'pout, annoyed, puffed cheeks',
  无奈: 'wry smile, sweatdrop, raised eyebrows',
  心虚: 'nervous smile, looking away, sweat',
  委屈: 'pout, teary eyes, sad',
  怀疑: 'suspicious, narrowed eyes, raised eyebrow',
  动情: 'blush, half-closed eyes, parted lips',
  害怕: 'scared, trembling, teary eyes, open mouth',
  兴奋: 'excited, sparkling eyes, open mouth smile',
  担忧: 'worried, furrowed brow, closed mouth',
  坚定: 'determined, serious, closed mouth',
  调皮: 'mischievous smile, one eye closed, tongue out',
  默认: 'expressionless, closed mouth',
});
/** 底图固定使用的表情。 */
export const BASE_MOOD = '平和';
/** 首次打开时勾选的差分（ST-GaL DEFAULT_MOODS 去掉底图已有的「平和」）。 */
export const DEFAULT_MOODS: readonly string[] = Object.freeze(['喜悦', '害羞', '愤怒', '悲伤', '惊讶', '思考', '默认']);
/** 表情工具只接受 24 种官方表情；表情词作为补充描述一并提交。 */
export const MOOD_EMOTION: Readonly<Record<string, DirectorEmotion>> = Object.freeze({
  平和: 'neutral', 喜悦: 'happy', 愤怒: 'angry', 悲伤: 'sad', 惊讶: 'surprised', 害羞: 'shy', 紧张: 'nervous',
  思考: 'thinking', 爱恋: 'love', 嫌弃: 'disgusted', 得意: 'smug', 冷淡: 'bored', 大笑: 'laughing', 哭泣: 'sad',
  不满: 'irritated', 无奈: 'tired', 心虚: 'nervous', 委屈: 'hurt', 怀疑: 'confused', 动情: 'aroused', 害怕: 'scared',
  兴奋: 'excited', 担忧: 'worried', 坚定: 'determined', 调皮: 'playful', 默认: 'neutral',
});
/** 一个差分表情：名称即文件名与 expressions/ 槽位，tags 为英文表情词。 */
/** strength／defry 只在对应模式下覆盖本次统一的图生图强度／表情强度（来自表情方案）。 */
export interface MoodSpec { name: string; tags: string; emotion: DirectorEmotion; strength?: number; defry?: number }
export const builtinMood = (name: string): MoodSpec => ({ name, tags: MOOD_TAGS[name] ?? '', emotion: MOOD_EMOTION[name] ?? 'neutral' });
/** 自定义表情名会成为文件名：单级、非隐藏、不含非法字符，也不能与登记文件同名。 */
export function moodNameProblem(name: string, taken: readonly string[] = []) {
  const value = name.trim();
  if (!value) return '表情名不能为空';
  if (value.length > 24) return '表情名最多 24 个字符';
  if (value.startsWith('.') || /[\\/:*?"<>|\x00-\x1f]/.test(value)) return '表情名不能以点开头，也不能包含 \\ / : * ? " < > | 或控制字符';
  if (/^sprites$/i.test(value) || value.toLowerCase().endsWith('.json')) return '该名称与表情登记文件冲突';
  if (taken.includes(value)) return `表情「${value}」已存在`;
  return '';
}
export const COMPOSITION = 'solo, standing, cowboy shot, looking at viewer, simple background, white background';
export const DEFAULT_NEGATIVE = 'lowres, bad anatomy, bad hands, text, watermark, multiple views, cropped';
export const SEED_LIMIT = 4294967295;

const splitTags = (s: string) => s.split(/[,，\n]/).map(t => t.trim()).filter(Boolean);

export function buildSpritePrompt(dna: Pick<SpriteDna, 'appearance' | 'composition'>, mood: string | Pick<MoodSpec, 'tags'>): string {
  const words = typeof mood === 'string' ? MOOD_TAGS[mood] ?? mood : mood.tags;
  const tags = [...splitTags(dna.appearance), ...splitTags(words), ...splitTags(dna.composition)];
  return [...new Set(tags)].join(', ');
}

/** 重画只偏移种子；第 0 次即 DNA 种子。与 ST-GaL variantSeed 一致。 */
export function variantSeed(base: number, attempt: number): number {
  return attempt <= 0 ? base : (base + attempt * 7919) % SEED_LIMIT;
}

export const randomSpriteSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % SEED_LIMIT;

/** 共同 TAG 加一套服装（空 id 为仅共同 TAG）；角色未写负面词时用 ST-GaL 默认负面词。 */
export function dnaFromTags(tags: ProjectTags, outfitId: string, seed: number, size = { width: 832, height: 1216 }): SpriteDna {
  const composed = composeProjectTags(tags, outfitId);
  return { appearance: composed.prompt, composition: COMPOSITION, negative: composed.negative.trim() || DEFAULT_NEGATIVE, seed, ...size };
}

/** 返回 DNA 的第一处问题；尺寸规则沿用 IMAGE（64 对齐、64–2048）。 */
export function dnaProblem(dna: SpriteDna): string {
  if (!splitTags(dna.appearance).length) return '外观标签为空，请先选择有 TAG 的角色';
  if (!Number.isSafeInteger(dna.seed) || dna.seed < 0 || dna.seed >= SEED_LIMIT) return '种子须为 0–4294967294 的整数';
  for (const v of [dna.width, dna.height]) if (!Number.isSafeInteger(v) || v < 64 || v > 2048 || v % 64) return '宽高须为 64–2048 且为 64 的倍数';
  return '';
}
