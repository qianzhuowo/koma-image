<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import { useAsk } from '../app/ask.ts';
import { useBridge } from '../app/bridge.ts';
import { message } from '../app/ui.ts';
import type { ProjectCharacter, ProjectTags } from '../bridge/project/model.ts';
import { directorEmotions, directorLevels } from '../domain/director-tools.ts';
import type { DirectorEmotion } from '../domain/director-tools.ts';
import type { MoodSpec } from './dna.ts';
import { projectSaver } from './project-saver.ts';
import { PLAN_COUNT, applyChanges, changeProblems, parsePlan, planItemOf, planPath, planPromptVersion, planRequestText, planSummary, planSystem, readPlan, serializePlan } from './plan.ts';
import type { PlanChange, PlanItem, PlanStatus, SavedPlan } from './plan.ts';
import { STRENGTH, variantModeInfo } from './variant-mode.ts';
import type { VariantMode } from './variant-mode.ts';

const props = defineProps<{ character: ProjectCharacter | null; tags: ProjectTags | null; outfitId: string; mode: VariantMode | null; current: readonly MoodSpec[] }>();
const emit = defineEmits<{ apply: [list: MoodSpec[], touched: string[]] }>();
const ask = useAsk(), bridge = useBridge();
/** Profiles are cut to the ASK text budget after reading; this only bounds the file read itself. */
const PROFILE_BYTES = 4 * 1024 * 1024;

type Row = PlanChange & { key: number };
type Meta = Omit<SavedPlan, 'changes' | 'status'>;
const rows = shallowRef<Row[]>([]), meta = shallowRef<Meta | null>(null), kept = shallowRef(0);
const running = shallowRef(false), needsSetup = shallowRef(false);
const error = shallowRef(''), notice = shallowRef(''), dropped = shallowRef<string[]>([]), notes = shallowRef<string[]>([]), truncated = shallowRef(false);
let sequence = 0, abort: AbortController | undefined, read: AbortController | undefined;

const path = computed(() => props.character ? planPath(props.character.path) : '');
const blocked = computed(() => bridge.projectWriteIssue.value || (bridge.projectId() ? '' : '未挂载企划目录'));
/** The plan's own mode decides which strength its entries carry. */
const planMode = computed(() => meta.value?.mode ?? props.mode ?? 'seed');
const problems = computed(() => changeProblems(props.current, rows.value, planMode.value));
const summary = computed(() => planSummary(props.current, rows.value, planMode.value));
const accepted = computed(() => rows.value.filter(r => r.on).length);
const applyBlocked = computed(() => !meta.value || !accepted.value || problems.value.some(Boolean));
const stale = computed(() => !!meta.value && meta.value.base.join('\n') !== props.current.map(m => m.name).join('\n'));
const limit = computed(() => props.mode === 'img2img' ? '图生图只适合改脸部与小动作；大幅改姿势需提高强度，一致性会下降。'
  : props.mode === 'emotion' ? '表情工具只能选 24 种官方表情之一，角色专属的部分靠 TAG 补充描述。'
  : props.mode === 'seed' ? '种子模式整张重画，只换表情 TAG，一致性较差。' : '');

// plan.json saves: right after parsing, coalesced while reviewing, and on apply／discard.
let saver = makeSaver();
function makeSaver() {
  return projectSaver(bridge, path.value, e => { error.value = `方案未保存：${message(e)}`; });
}
function planText(status: PlanStatus) {
  const m = meta.value!;
  return serializePlan({ ...m, status, changes: rows.value.map(({ key: _key, ...c }) => c) });
}
function save(status: PlanStatus, when: 'now' | 'later') {
  if (!meta.value || blocked.value) return Promise.resolve();
  if (when === 'later') { saver.later(planText(status)); return Promise.resolve(); }
  return saver.now(planText(status));
}

function clear() {
  rows.value = []; meta.value = null; kept.value = 0; dropped.value = []; notes.value = []; truncated.value = false;
}
/** Switching character: finish pending saves, then show that character's last unapplied plan, if any. */
async function enter() {
  abort?.abort(); read?.abort(); running.value = false;
  void saver.flush(); saver = makeSaver();
  clear(); error.value = ''; notice.value = ''; needsSetup.value = false;
  const c = props.character, source = bridge.referenceSnapshot();
  if (!c || !source || !bridge.refFiles.value.some(f => f.path === path.value)) return;
  const own = read = new AbortController();
  try {
    const plan = readPlan(await (await source.read(path.value, own.signal, 1024 * 1024)).file.text(), c.id);
    if (own !== read || plan.status !== 'pending') return;
    meta.value = { character: plan.character, createdAt: plan.createdAt, connection: plan.connection, model: plan.model, mode: plan.mode, base: plan.base };
    rows.value = plan.changes.map(ch => ({ ...ch, key: ++sequence }));
    notice.value = `已恢复上次未应用的方案（${plan.createdAt.slice(0, 16).replace('T', ' ')}）`;
  } catch (e) { if (own === read) error.value = `上次的方案无法读取：${message(e)}`; }
}
watch([() => props.character?.id, () => bridge.projectEpoch.value], () => { void enter(); }, { immediate: true });
onBeforeUnmount(() => { abort?.abort(); read?.abort(); void saver.flush(); });

function update(key: number, patch: Partial<PlanItem> | { on: boolean }) {
  rows.value = rows.value.map(r => r.key !== key ? r : 'on' in patch ? { ...r, on: patch.on } : r.after ? { ...r, after: { ...r.after, ...patch } } : r);
  void save('pending', 'later');
}
const strengthOf = (event: Event) => { const v = Number((event.target as HTMLInputElement | HTMLSelectElement).value); return Number.isFinite(v) ? v : null; };
const emotionLabel = (id: string) => directorEmotions.find(([e]) => e === id)?.[1] ?? id;
const strengthLabel = (v: number | null) => v === null ? '统一强度' : planMode.value === 'emotion' ? directorLevels[v] ?? String(v) : v.toFixed(2);
const before = (r: Row) => { const m = r.from ? props.current.find(x => x.name === r.from) : undefined; return m ? planItemOf(m, planMode.value) : null; };
/** Field-by-field before → after for an edit. */
function diff(r: Row) {
  const b = before(r), a = r.after;
  if (!b || !a) return [];
  return [
    b.name !== a.name.trim() ? ['名称', b.name, a.name] : null,
    b.tags !== a.tags.trim() ? ['TAG', b.tags, a.tags] : null,
    planMode.value === 'emotion' && b.emotion !== a.emotion ? ['官方表情', emotionLabel(b.emotion), emotionLabel(a.emotion)] : null,
    b.strength !== a.strength ? ['强度', strengthLabel(b.strength), strengthLabel(a.strength)] : null,
  ].filter((x): x is string[] => !!x);
}
const kindLabel = { add: '新增', edit: '修改', remove: '删除' } as const;
const rowName = (r: Row) => r.after?.name || r.from || '';

async function generate() {
  const c = props.character, mode = props.mode;
  error.value = ''; notice.value = '';
  if (ask.ready.value !== 'ok') { needsSetup.value = true; return; }
  needsSetup.value = false;
  if (!c || !mode || running.value) return;
  abort?.abort(); const own = abort = new AbortController();
  running.value = true;
  try {
    let profile = '';
    if (c.profile) {
      const source = bridge.referenceSnapshot();
      if (!source) throw new Error('企划目录暂不可读，无法读取档案');
      profile = await (await source.read(c.profile, own.signal, PROFILE_BYTES)).file.text();
    }
    const outfit = props.tags?.outfits.find(o => o.id === props.outfitId) ?? null, common = props.tags?.prompt ?? '', current = [...props.current];
    const request = planRequestText({ name: c.name, aliases: c.aliases, brief: c.brief, profile, common, outfit: outfit ? { label: outfit.label, tags: outfit.prompt } : null, mode, current },
      ask.settings.value.textAttachments.chars);
    const reply = await ask.textOnce({ label: `表情方案 · ${c.name}`, conversation: `sprites:${c.id}`, promptVersion: planPromptVersion, system: planSystem, text: request.text, maxTokens: 4096 }, own.signal);
    if (own !== abort) return;
    const parsed = parsePlan(reply.text, { mode, current, appearance: [common, outfit?.prompt ?? ''].join(', ') });
    saver.cancel();
    meta.value = { character: { id: c.id, name: c.name }, createdAt: new Date().toISOString(), connection: reply.connection, model: reply.model, mode, base: current.map(m => m.name) };
    rows.value = parsed.changes.map(ch => ({ ...ch, key: ++sequence }));
    kept.value = parsed.kept; dropped.value = parsed.dropped; notes.value = parsed.notes; truncated.value = request.truncated;
    if (!parsed.changes.length) notice.value = '模型认为现有列表无需调整';
    if (blocked.value) notice.value = `${blocked.value}，方案只留在本页、未写入 plan.json`;
    else await save('pending', 'now');
  } catch (e) {
    if (own === abort) { if (own.signal.aborted) notice.value = '已取消，未生成方案'; else error.value = `生成方案失败：${message(e)}`; }
  } finally { if (own === abort) running.value = false; }
}
function cancel() { abort?.abort(); running.value = false; notice.value = '已取消，未生成方案'; }

async function apply() {
  if (applyBlocked.value) return;
  const next = applyChanges(props.current, rows.value, planMode.value), touched = rows.value.flatMap(r => r.on && r.after ? [r.after.name.trim()] : []);
  emit('apply', next, touched);
  const s = summary.value, text = `已应用：新增 ${s.add}、修改 ${s.edit}、删除 ${s.remove}，现共 ${next.length} 条`;
  await save('applied', 'now');
  clear(); notice.value = blocked.value ? `${text}。${blocked.value}，方案只留在本页、未写入 plan.json。` : `${text}，方案已标为已应用`;
}
async function discard() {
  await save('discarded', 'now');
  clear(); notice.value = '已放弃方案';
}
</script>
<template>
  <section class="plan" aria-label="表情方案">
    <div class="plan-bar">
      <button class="btn btn-sm" type="button" :disabled="!character || !mode || running" :title="!character ? '请先选择角色' : !mode ? '正在读取连接能力' : ''" @click="generate">{{ running ? '正在生成方案…' : '按人设调整表情列表' }}</button>
      <button v-if="running" class="btn btn-sm btn-quiet" type="button" @click="cancel">取消</button>
      <span class="hint">用 ASK 当前的文本模型对照角色资料，逐条建议保留、修改、删除并新增专属表情（建议共 {{ PLAN_COUNT.min }}–{{ PLAN_COUNT.max }} 条）；接受后才改列表，不会自动出图或扣费。</span>
    </div>
    <p v-if="limit" class="hint">{{ limit }}</p>
    <p v-if="needsSetup" class="hint warn" role="alert">未配置文本连接：请在设置 → ASK 选择推理连接与模型后再生成。<button class="btn btn-link btn-sm" type="button" @click="ask.openSettings()">去配置</button></p>
    <p v-if="error" class="hint warn" role="alert">{{ error }}</p>
    <p v-if="notice" class="hint" role="status">{{ notice }}</p>
    <div v-if="meta && rows.length" class="plan-review">
      <p class="hint">{{ meta.connection }} · {{ meta.model }}<template v-if="truncated"> · 档案超出文本预算，已截断后发送</template>
        <template v-if="meta.mode !== mode"> · 方案按「{{ variantModeInfo[meta.mode].name }}」模式生成，强度按该模式</template>
        <template v-if="!blocked"> · 自动保存到 {{ path }}</template><template v-else> · {{ blocked }}，方案只留在本页</template></p>
      <p v-if="stale" class="hint warn">方案生成后表情列表又改过，请逐条核对。</p>
      <p class="hint" role="status">接受的：新增 {{ summary.add }} · 修改 {{ summary.edit }} · 删除 {{ summary.remove }}；其余原样保留（模型明确保留 {{ kept }} 条）；应用后共 {{ summary.total }} 条</p>
      <ul v-if="notes.length || dropped.length" class="plan-notes">
        <li v-for="n in notes" :key="n" class="hint">{{ n }}</li>
        <li v-for="d in dropped" :key="d" class="hint warn">已丢弃 {{ d }}</li>
      </ul>
      <ul class="plan-list" aria-label="待审阅的表情方案">
        <li v-for="(r, i) in rows" :key="r.key" class="plan-row" :class="[r.kind, { off: !r.on }]" :aria-label="`${kindLabel[r.kind]} ${rowName(r)}`">
          <div class="plan-line">
            <input type="checkbox" :checked="r.on" :aria-label="`接受${kindLabel[r.kind]} ${rowName(r)}`" @change="update(r.key, { on: ($event.target as HTMLInputElement).checked })" />
            <span class="plan-kind">{{ kindLabel[r.kind] }}</span>
            <template v-if="r.kind === 'remove'"><b class="plan-removed">{{ r.from }}</b><span class="hint">{{ before(r)?.tags }}</span></template>
            <template v-else-if="r.after">
              <input class="plan-name" type="text" maxlength="24" :value="r.after.name" aria-label="方案表情名" @input="update(r.key, { name: ($event.target as HTMLInputElement).value })" />
              <select v-if="planMode === 'emotion'" :value="r.after.emotion" aria-label="方案官方表情" @change="update(r.key, { emotion: ($event.target as HTMLSelectElement).value as DirectorEmotion })">
                <option v-for="[id, label] in directorEmotions" :key="id" :value="id">{{ label }}</option>
              </select>
              <select v-if="planMode === 'emotion'" :value="r.after.strength ?? ''" aria-label="方案表情强度" @change="update(r.key, { strength: ($event.target as HTMLSelectElement).value === '' ? null : strengthOf($event) })">
                <option value="">沿用统一强度</option>
                <option v-for="(label, n) in directorLevels" :key="label" :value="n">{{ label }}</option>
              </select>
              <input v-if="planMode === 'img2img'" class="plan-strength" type="number" :min="STRENGTH.min" :max="STRENGTH.max" step="0.05" :value="r.after.strength ?? ''" placeholder="统一" aria-label="方案图生图强度"
                @change="update(r.key, { strength: ($event.target as HTMLInputElement).value === '' ? null : Math.min(STRENGTH.max, Math.max(STRENGTH.min, strengthOf($event) ?? STRENGTH.default)) })" />
            </template>
          </div>
          <input v-if="r.after" class="plan-tags" type="text" :value="r.after.tags" aria-label="方案表情 TAG" @input="update(r.key, { tags: ($event.target as HTMLInputElement).value })" />
          <dl v-if="r.kind === 'edit' && diff(r).length" class="plan-diff">
            <template v-for="[field, from, to] in diff(r)" :key="field"><dt>{{ field }}</dt><dd><del>{{ from }}</del> → <ins>{{ to }}</ins></dd></template>
          </dl>
          <p v-if="r.note" class="hint">{{ r.note }}</p>
          <p v-if="problems[i]" class="hint warn">{{ problems[i] }}</p>
        </li>
      </ul>
      <div class="plan-bar">
        <button class="btn btn-sm btn-primary" type="button" :disabled="applyBlocked" @click="apply">应用到表情列表（{{ accepted }}）</button>
        <button class="btn btn-sm btn-quiet" type="button" @click="discard">放弃方案</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.plan { display: grid; gap: var(--sp-2); padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r2); background: var(--card-bg); }
.plan p { margin: 0; }
.plan-bar, .plan-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
.plan-review { display: grid; gap: var(--sp-2); }
.plan-notes, .plan-list { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.plan-row { display: grid; gap: 4px; padding: 8px; border: 1px solid var(--line); border-left-width: 3px; border-radius: var(--r2); }
.plan-row.add { border-left-color: var(--a-line); }
.plan-row.edit { border-left-color: var(--warn); }
.plan-row.remove { border-left-color: var(--fg-3); }
.plan-row.off { opacity: .6; }
.plan-kind { font-size: var(--fz-xs); font-weight: var(--fw-medium); color: var(--fg-3); }
.plan-removed { text-decoration: line-through; }
.plan-name { flex: 1 1 120px; min-width: 0; }
.plan-strength { width: 6em; }
.plan-tags { width: 100%; min-width: 0; }
.plan-diff { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px var(--sp-2); margin: 0; font-size: var(--fz-xs); }
.plan-diff dt { color: var(--fg-3); }
.plan-diff dd { margin: 0; overflow-wrap: anywhere; }
.plan-diff del { color: var(--fg-3); }
.plan-diff ins { text-decoration: none; }
</style>
