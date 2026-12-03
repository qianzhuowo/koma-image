// 每个角色自己的一份差分表情列表：首次使用时取内置预设（MOOD_TAGS），之后存 <角色目录>/expressions/moods.json。
import { directorEmotions } from '../domain/director-tools.ts';
import type { DirectorEmotion } from '../domain/director-tools.ts';
import { MOOD_TAGS, builtinMood, moodNameProblem } from './dna.ts';
import type { MoodSpec } from './dna.ts';
import { STRENGTH } from './variant-mode.ts';

export const MOODS_SCHEMA = 'koma.sprite.moods.v1';
/** 每个角色的表情上限，与方案调整后的上限一致。 */
export const MOODS_LIMIT = 32;
export const moodsPath = (characterPath: string) => `${characterPath}/expressions/moods.json`;
const EMOTIONS = new Set<string>(directorEmotions.map(([id]) => id));

/** 新角色的初始列表：内置预设全部表情，顺序同 MOOD_TAGS。 */
export const initialMoods = (): MoodSpec[] => Object.keys(MOOD_TAGS).map(builtinMood);

export function serializeMoods(characterId: string, moods: readonly MoodSpec[], now = new Date()) {
  return JSON.stringify({ schema: MOODS_SCHEMA, character: characterId, updated_at: now.toISOString(),
    moods: moods.map(m => ({ name: m.name, tags: m.tags, emotion: m.emotion, ...(m.strength !== undefined ? { strength: m.strength } : {}), ...(m.defry !== undefined ? { defry: m.defry } : {}) })) }, null, 2);
}
const record = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
/** A broken file throws (and is never overwritten by the caller); single unusable entries are skipped and listed. */
export function readMoods(text: string, characterId: string): { moods: MoodSpec[]; issues: string[] } {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('moods.json 不是有效的 JSON'); }
  const v = record(data);
  if (!v || v.schema !== MOODS_SCHEMA) throw new Error(`moods.json 的 schema 不是 ${MOODS_SCHEMA}`);
  if (v.character !== characterId) throw new Error('moods.json 属于其他角色');
  if (!Array.isArray(v.moods)) throw new Error('moods.json 缺少 moods 数组');
  const moods: MoodSpec[] = [], issues: string[] = [];
  v.moods.forEach((raw, i) => {
    const m = record(raw), name = typeof m?.name === 'string' ? m.name.trim() : '';
    const problem = !m ? '不是对象' : moodNameProblem(name, moods.map(x => x.name)) || (typeof m.tags === 'string' && m.tags.trim() ? '' : '缺少 tags');
    if (problem || !m) { issues.push(`第 ${i + 1} 条${name ? `「${name}」` : ''}：${problem}，已跳过`); return; }
    if (moods.length >= MOODS_LIMIT) { issues.push(`第 ${i + 1} 条「${name}」：超过 ${MOODS_LIMIT} 条上限，已跳过`); return; }
    const mood: MoodSpec = { name, tags: String(m.tags).trim(), emotion: typeof m.emotion === 'string' && EMOTIONS.has(m.emotion) ? m.emotion as DirectorEmotion : 'neutral' };
    if (typeof m.strength === 'number' && m.strength >= STRENGTH.min && m.strength <= STRENGTH.max) mood.strength = m.strength;
    if (Number.isInteger(m.defry) && (m.defry as number) >= 0 && (m.defry as number) <= 5) mood.defry = m.defry as number;
    moods.push(mood);
  });
  return { moods, issues };
}
