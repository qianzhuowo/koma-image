// igs 角色图包（igs-character-card）导出：只读 expressions/sprites.json 登记的定稿，不扫描批次目录。
// 格式以 ST-GaL 的真实读取逻辑为准（src/assets/card-pack.ts、zip.ts、match.ts、mood-groups.ts）：
// 根目录 pack.json + images/*，STORE ZIP；library.characters[角色][槽位] = 'igs-gen:<imageId>'。
import { parseRegistry } from './batch.ts';

export const IGS_FORMAT = 'igs-character-card';
export const IGS_REF = 'igs-gen:';
/** ST-GaL 的找图兜底槽位：情绪组与同向回退都落空时先取「默认」，再取「平和」。 */
export const IGS_DEFAULT = '默认';

/** ST-GaL mood-groups.ts 的预设情绪组（label 与 words，顺序一致：resolveGroup 取第一个命中的组）。 */
export const IGS_MOOD_GROUPS: readonly { label: string; words: readonly string[] }[] = [
  { label: '平和', words: ['平静', '淡然', '冷静', '沉稳', '从容', '坦然', '淡定', '放松', '安心', '惬意', '温和', '温馨', '温暖', '欣慰', '释然'] },
  { label: '喜悦', words: ['开心', '高兴', '愉快', '欢喜', '欣喜', '愉悦', '微笑', '轻松', '甜蜜', '期待', '满足', '幸福', '享受', '感动', '陶醉', '沉醉'] },
  { label: '愤怒', words: ['愤怒', '暴怒', '气愤', '愤慨', '暴躁', '怒吼', '震怒', '火大', '发火', '生气', '怒喝', '怒斥', '呵斥', '喝斥', '厉声', '咆哮', '吼叫'] },
  { label: '悲伤', words: ['难过', '伤心', '失落', '低落', '沮丧', '惆怅', '忧伤', '心酸', '孤独', '寂寞', '失望'] },
  { label: '惊讶', words: ['惊讶', '吃惊', '震惊', '错愕', '愣住', '意外', '诧异', '惊愕', '目瞪口呆'] },
  { label: '害羞', words: ['害羞', '羞涩', '脸红', '羞耻', '扭捏', '不好意思'] },
  { label: '紧张', words: ['紧张', '焦虑', '不安', '忐忑', '慌张'] },
  { label: '思考', words: ['思考', '沉思', '琢磨', '回忆', '疑惑', '困惑', '迷茫', '纠结', '犹豫', '若有所思'] },
  { label: '爱恋', words: ['喜欢', '爱慕', '心动', '倾慕', '迷恋', '宠溺', '温柔', '深情', '怜爱', '撒娇', '依恋', '黏人', '讨好', '央求', '卖萌', '求抱抱'] },
  { label: '嫌弃', words: ['嫌弃', '厌恶', '反感', '排斥', '鄙视', '鄙夷', '不屑', '白眼', '冷哼'] },
  { label: '得意', words: ['得意', '骄傲', '自豪', '自信', '傲慢', '炫耀', '嚣张', '挑衅', '嘲讽', '讥讽', '讽刺', '嗤笑', '讥笑', '冷笑', '揶揄', '戏谑', '阴阳怪气'] },
  { label: '冷淡', words: ['冷淡', '冷漠', '疏离', '无视', '敷衍', '爱答不理', '懒得理'] },
  { label: '大笑', words: ['大笑', '狂喜', '欢呼', '畅快', '捧腹'] },
  { label: '哭泣', words: ['哭泣', '落泪', '流泪', '哽咽', '大哭', '痛哭', '心痛', '悲痛', '痛苦', '崩溃'] },
  { label: '不满', words: ['不满', '恼火', '窝火', '烦躁', '烦闷', '抱怨', '不服', '赌气', '闹别扭', '不悦', '吃醋', '嫉妒', '醋意', '眼红', '争宠'] },
  { label: '无奈', words: ['无奈', '苦笑', '叹气', '扶额', '头疼', '认命', '哭笑不得', '无可奈何', '尴尬', '窘迫', '难堪', '冷场', '局促', '拘谨', '不自在', '假笑'] },
  { label: '心虚', words: ['心虚', '理亏', '愧疚', '内疚', '装傻', '搪塞', '支吾', '含糊其辞'] },
  { label: '委屈', words: ['委屈', '憋屈', '冤枉', '受气', '不甘', '欲哭无泪'] },
  { label: '怀疑', words: ['怀疑', '猜疑', '狐疑', '戒备', '警惕', '提防', '防备', '审视', '试探', '敌意'] },
  { label: '动情', words: ['动情', '情动', '迷离', '意乱情迷', '渴求', '燥热'] },
  { label: '害怕', words: ['害怕', '恐惧', '惊恐', '畏惧', '胆怯', '惧怕', '发抖', '吓坏'] },
  { label: '兴奋', words: ['兴奋', '雀跃', '激动', '跃跃欲试', '迫不及待', '亢奋'] },
  { label: '担忧', words: ['担忧', '担心', '牵挂', '挂念', '忧虑', '放心不下'] },
  { label: '坚定', words: ['坚定', '决心', '决然', '毅然', '果断', '斗志', '不屈'] },
  { label: '调皮', words: ['调皮', '俏皮', '淘气', '顽皮', '坏笑', '捉弄', '狡黠', '恶作剧'] },
  { label: '默认', words: ['无表情', '面无表情', '无语', '木然', '沉默', '默然', '麻木', '认真', '严肃', '发呆', '愣神', '呆滞'] },
];

/** 表情名 → ST-GaL 情绪组名（组名本身或组词精确命中，同 resolveGroup）；映射不上返回 null。 */
export function igsMood(name: string) {
  const target = name.trim();
  if (!target) return null;
  return IGS_MOOD_GROUPS.find(g => g.label === target || g.words.includes(target))?.label ?? null;
}

export interface RegistrySlot { slot: string; file: string; transparent: boolean }
export interface ExpressionRegistry { slots: RegistrySlot[]; default: string | null; issues: string[] }

/** Slots the registry lists, in its order. Unusable entries are reported and left out; files are checked by the caller. */
export function readRegistry(text: string): ExpressionRegistry {
  const data = parseRegistry(text), slots: RegistrySlot[] = [], issues: string[] = [];
  for (const [slot, raw] of Object.entries(data.expressions)) {
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
    const file = typeof entry?.file === 'string' ? entry.file : '';
    if (!slot.trim() || slot !== slot.trim()) { issues.push(`表情名「${slot}」首尾有空白或为空，已跳过`); continue; }
    if (!/^[^\\/]+\.png$/i.test(file) || file.startsWith('.')) { issues.push(`「${slot}」的 file 需为同目录下的 PNG 文件名，已跳过`); continue; }
    slots.push({ slot, file, transparent: entry?.transparent === true });
  }
  let fallback: string | null = null;
  if (data.default !== undefined && data.default !== null) {
    if (typeof data.default === 'string' && slots.some(s => s.slot === data.default)) fallback = data.default;
    else issues.push('sprites.json 的 default 不是已登记的表情，已忽略');
  }
  return { slots, default: fallback, issues };
}

/** Set or clear the optional top-level `default` (a registered slot); other fields are kept. */
export function setRegistryDefault(previous: string | null, slot: string | null) {
  if (previous === null) throw new Error('还没有 expressions/sprites.json，请先写入表情');
  const data = parseRegistry(previous);
  if (slot !== null && !(slot in data.expressions)) throw new Error(`「${slot}」不是已登记的表情`);
  const { default: _old, ...rest } = data;
  return JSON.stringify(slot === null ? rest : { ...rest, default: slot }, null, 2);
}

export interface IgsEntry extends RegistrySlot { igs: string; mapped: boolean }
export interface IgsPlan {
  entries: IgsEntry[];
  /** 映射不上情绪组、保留原名的表情。 */
  unmapped: string[];
  /** 与另一表情落到同一情绪组、因此保留原名的表情。 */
  shared: { slot: string; group: string; owner: string }[];
  /** 登记为非透明版的表情。 */
  opaque: string[];
  /** 导出时额外指向「默认」槽位的表情；包内已有「默认」时为 null。 */
  fallback: string | null;
  notes: string[];
}

/** Decide each slot's igs name. A group label goes to the slot named exactly like it, else to the first slot in
 * registry order; the others keep their own names, which ST-GaL still matches exactly before groups. */
export function planIgs(registry: ExpressionRegistry): IgsPlan {
  const groups = registry.slots.map(s => igsMood(s.slot));
  const owner = new Map<string, number>();
  registry.slots.forEach((s, i) => { const g = groups[i]; if (g && (s.slot === g || !owner.has(g))) owner.set(g, i); });
  const entries: IgsEntry[] = [], unmapped: string[] = [], shared: IgsPlan['shared'] = [], notes = [...registry.issues];
  registry.slots.forEach((s, i) => {
    const g = groups[i];
    if (!g) { unmapped.push(s.slot); entries.push({ ...s, igs: s.slot, mapped: false }); return; }
    if (owner.get(g) === i) { entries.push({ ...s, igs: g, mapped: true }); return; }
    shared.push({ slot: s.slot, group: g, owner: registry.slots[owner.get(g)!]!.slot });
    entries.push({ ...s, igs: s.slot, mapped: false });
  });
  const names = new Set<string>();
  for (const e of entries) {
    if (names.has(e.igs)) throw new Error(`导出后有两个表情都叫「${e.igs}」，请在 expressions/ 里改名后重试`);
    names.add(e.igs);
  }
  let fallback = registry.default;
  if (fallback && names.has(IGS_DEFAULT)) { notes.push(`已有映射到「${IGS_DEFAULT}」的表情，sprites.json 的 default 不另外生效`); fallback = null; }
  return { entries, unmapped, shared, opaque: registry.slots.filter(s => !s.transparent).map(s => s.slot), fallback, notes };
}

export interface IgsTarget { cardName: string; character: string; aliases: readonly string[] }
const NAME_LIMIT = 120;
export function igsNameProblem(value: string, label: string) {
  const v = value.trim();
  if (!v) return `请填写${label}`;
  if (v.length > NAME_LIMIT) return `${label}最长 ${NAME_LIMIT} 字符`;
  return /[\x00-\x1f]/.test(v) ? `${label}不能含控制字符` : '';
}
/** pack.json plus image entries for createArchive; image ids never use ST-GaL's own `studio-` prefix. */
export function buildIgsPack(plan: IgsPlan, target: IgsTarget, images: ReadonlyMap<string, Blob>): [string, Blob][] {
  const problem = igsNameProblem(target.cardName, '角色卡名') || igsNameProblem(target.character, '角色名');
  if (problem) throw new Error(problem);
  if (!plan.entries.length) throw new Error('没有可导出的表情');
  const character = target.character.trim(), slots: Record<string, string> = {}, records: Record<string, unknown> = {}, files: [string, Blob][] = [];
  plan.entries.forEach((e, i) => {
    const blob = images.get(e.slot);
    if (!blob) throw new Error(`缺少「${e.slot}」的图片`);
    const id = `koma-${i + 1}`, name = `images/${i}-${id}-dataUrl.png`;
    records[id] = { id, files: { dataUrl: { name, mime: 'image/png' } } };
    slots[e.igs] = IGS_REF + id;
    files.push([name, blob]);
  });
  if (plan.fallback) slots[IGS_DEFAULT] = slots[plan.entries.find(e => e.slot === plan.fallback)!.igs]!;
  const aliases = [...new Set(target.aliases.map(a => a.trim()).filter(a => a && a !== character))];
  // moodGroups stays empty: ST-GaL merges pack groups and only falls back to its presets when none are present.
  const pack = { format: IGS_FORMAT, version: 1, characterName: target.cardName.trim(),
    library: { characters: { [character]: slots }, characterAliases: aliases.length ? { [character]: aliases } : {}, characterOutfits: {}, scenes: {} },
    images: records, moodGroups: [], timeGroups: [], weatherGroups: [], spriteLayouts: {}, worldview: '' };
  return [['pack.json', new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' })], ...files];
}
export const igsFilename = (cardName: string) => `${cardName.trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').replace(/^\.+|[. ]+$/g, '').slice(0, 90) || 'koma'}-igs.zip`;
