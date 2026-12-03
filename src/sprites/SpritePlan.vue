<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import { useAsk } from '../app/ask.ts';
import { useBridge } from '../app/bridge.ts';
import { message } from '../app/ui.ts';
import type { ProjectCharacter, ProjectTags } from '../bridge/project/model.ts';
import { directorEmotions, directorLevels } from '../domain/director-tools.ts';
import type { DirectorEmotion } from '../domain/director-tools.ts';
import type { MoodSpec } from './dna.ts';
import { PLAN_COUNT, parsePlan, planItemProblem, planMood, planPath, planPromptVersion, planRequestText, planSystem, readPlan, serializePlan } from './plan.ts';
import type { PlanItem, SavedPlan } from './plan.ts';
import { STRENGTH, variantModeInfo } from './variant-mode.ts';
import type { VariantMode } from './variant-mode.ts';

const props = defineProps<{ character: ProjectCharacter | null; tags: ProjectTags | null; outfitId: string; mode: VariantMode | null; taken: readonly string[] }>();
const emit = defineEmits<{ confirm: [moods: MoodSpec[]] }>();
const ask = useAsk(), bridge = useBridge();
/** Profiles are cut to the ASK text budget after reading; this only bounds the file read itself. */
const PROFILE_BYTES = 4 * 1024 * 1024;

type Row = PlanItem & { on: boolean; key: number };
type Meta = Omit<SavedPlan, 'items'>;
const rows = shallowRef<Row[]>([]), meta = shallowRef<Meta | null>(null);
const running = shallowRef(false), loading = shallowRef(false), needsSetup = shallowRef(false);
const error = shallowRef(''), notice = shallowRef(''), dropped = shallowRef<string[]>([]), renamed = shallowRef<string[]>([]), truncated = shallowRef(false);
let sequence = 0, abort: AbortController | undefined;

const path = computed(() => props.character ? planPath(props.character.path) : '');
const saved = computed(() => !!path.value && bridge.refFiles.value.some(f => f.path === path.value));
const writeIssue = computed(() => bridge.projectWriteIssue.value);
const chosen = computed(() => rows.value.filter(r => r.on));
const issues = computed(() => new Map(rows.value.map(r => [r.key, r.on && props.mode
  ? planItemProblem(r, props.mode, [...props.taken, ...rows.value.filter(o => o.on && o.key !== r.key).map(o => o.name.trim())]) : ''])));
const blocked = computed(() => !props.mode || !chosen.value.length || [...issues.value.values()].some(Boolean));
const limit = computed(() => props.mode === 'img2img' ? '图生图只适合改脸部与小动作；大幅改姿势需提高强度，一致性会下降。'
  : props.mode === 'emotion' ? '表情工具只能选 24 种官方表情之一，角色专属的部分靠 TAG 补充描述。'
  : props.mode === 'seed' ? '种子模式整张重画，只换表情 TAG，一致性较差。' : '');

function reset() {
  abort?.abort(); rows.value = []; meta.value = null;
  error.value = ''; notice.value = ''; dropped.value = []; renamed.value = []; truncated.value = false; needsSetup.value = false;
}
watch(() => props.character?.id, reset);
onBeforeUnmount(() => abort?.abort());

const update = (key: number, patch: Partial<Row>) => { rows.value = rows.value.map(r => r.key === key ? { ...r, ...patch } : r); };
const remove = (key: number) => { rows.value = rows.value.filter(r => r.key !== key); };
const strengthOf = (event: Event) => { const v = Number((event.target as HTMLInputElement | HTMLSelectElement).value); return Number.isFinite(v) ? v : null; };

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
    const outfit = props.tags?.outfits.find(o => o.id === props.outfitId) ?? null, common = props.tags?.prompt ?? '';
    const request = planRequestText({ name: c.name, aliases: c.aliases, brief: c.brief, profile, common, outfit: outfit ? { label: outfit.label, tags: outfit.prompt } : null, mode },
      ask.settings.value.textAttachments.chars);
    const reply = await ask.textOnce({ label: `表情方案 · ${c.name}`, conversation: `sprites:${c.id}`, promptVersion: planPromptVersion, system: planSystem, text: request.text, maxTokens: 4096 }, own.signal);
    if (own !== abort) return;
    const parsed = parsePlan(reply.text, { mode, taken: props.taken, appearance: [common, outfit?.prompt ?? ''].join(', ') });
    rows.value = parsed.items.map(i => ({ ...i, on: true, key: ++sequence }));
    meta.value = { character: { id: c.id, name: c.name }, createdAt: new Date().toISOString(), connection: reply.connection, model: reply.model, mode };
    dropped.value = parsed.dropped; renamed.value = parsed.renamed; truncated.value = request.truncated;
  } catch (e) {
    if (own === abort) { if (own.signal.aborted) notice.value = '已取消，未生成方案'; else error.value = `生成方案失败：${message(e)}`; }
  } finally { if (own === abort) running.value = false; }
}
function cancel() { abort?.abort(); running.value = false; notice.value = '已取消，未生成方案'; }

async function loadLast() {
  const c = props.character, source = bridge.referenceSnapshot();
  if (!c || !source || !saved.value) return;
  loading.value = true; error.value = ''; notice.value = '';
  try {
    const plan = readPlan(await (await source.read(path.value, new AbortController().signal, 1024 * 1024)).file.text(), c.id);
    if (props.character?.id !== c.id) return;
    const sameMode = plan.mode === props.mode;
    rows.value = plan.items.map(i => ({ ...i, strength: sameMode ? i.strength : null, key: ++sequence }));
    meta.value = { character: plan.character, createdAt: plan.createdAt, connection: plan.connection, model: plan.model, mode: props.mode ?? plan.mode };
    dropped.value = []; renamed.value = []; truncated.value = false;
    notice.value = sameMode ? '已载入上次方案' : `已载入上次方案；它生成于「${variantModeInfo[plan.mode].name}」模式，强度已清空，沿用本次统一设置`;
  } catch (e) { error.value = `载入方案失败：${message(e)}`; }
  finally { loading.value = false; }
}

async function confirm() {
  const mode = props.mode, m = meta.value;
  if (blocked.value || !mode || !m) return;
  emit('confirm', chosen.value.map(r => planMood(r, mode)));
  const count = chosen.value.length, plan: SavedPlan = { ...m, mode, items: rows.value.map(({ key: _key, ...r }) => r) }, projectId = bridge.projectId();
  rows.value = []; dropped.value = []; renamed.value = [];
  if (writeIssue.value || !projectId || !path.value) { notice.value = `已加入 ${count} 个自定义表情。${writeIssue.value || '未挂载企划目录'}，方案只留在本页、未写入 plan.json。`; return; }
  try {
    await bridge.writeProjectFiles(projectId, [{ path: path.value, value: serializePlan(plan), replace: true }]);
    notice.value = `已加入 ${count} 个自定义表情，方案已保存到 ${path.value}`;
  } catch (e) { error.value = `已加入 ${count} 个自定义表情，但方案未保存：${message(e)}`; }
}
</script>
<template>
  <section class="plan" aria-label="表情方案">
    <div class="plan-bar">
      <button class="btn btn-sm" type="button" :disabled="!character || !mode || running" :title="!character ? '请先选择角色' : !mode ? '正在读取连接能力' : ''" @click="generate">{{ running ? '正在生成方案…' : '按人设生成表情方案' }}</button>
      <button v-if="running" class="btn btn-sm btn-quiet" type="button" @click="cancel">取消</button>
      <button v-if="saved && !running" class="btn btn-sm btn-quiet" type="button" :disabled="loading" @click="loadLast">载入上次方案</button>
      <span class="hint">用 ASK 当前的文本模型读角色资料，给出 {{ PLAN_COUNT.min }}–{{ PLAN_COUNT.max }} 个专属表情；确认后加入自定义表情，不会自动出图或扣费。</span>
    </div>
    <p v-if="limit" class="hint">{{ limit }}</p>
    <p v-if="needsSetup" class="hint warn" role="alert">未配置文本连接：请在设置 → ASK 选择推理连接与模型后再生成。<button class="btn btn-link btn-sm" type="button" @click="ask.openSettings()">去配置</button></p>
    <p v-if="error" class="hint warn" role="alert">{{ error }}</p>
    <p v-if="notice" class="hint" role="status">{{ notice }}</p>
    <div v-if="rows.length" class="plan-review">
      <p v-if="meta" class="hint">{{ meta.connection }} · {{ meta.model }}<template v-if="truncated"> · 档案超出文本预算，已截断后发送</template></p>
      <ul v-if="renamed.length || dropped.length" class="plan-notes">
        <li v-for="r in renamed" :key="r" class="hint">{{ r }}</li>
        <li v-for="d in dropped" :key="d" class="hint warn">已丢弃 {{ d }}</li>
      </ul>
      <ul class="plan-list" aria-label="待审阅的表情方案">
        <li v-for="r in rows" :key="r.key" class="plan-row" :class="{ off: !r.on }">
          <div class="plan-line">
            <input type="checkbox" :checked="r.on" :aria-label="`采用 ${r.name}`" @change="update(r.key, { on: ($event.target as HTMLInputElement).checked })" />
            <input class="plan-name" type="text" maxlength="24" :value="r.name" aria-label="方案表情名" @input="update(r.key, { name: ($event.target as HTMLInputElement).value })" />
            <select v-if="mode === 'emotion'" :value="r.emotion" aria-label="方案官方表情" @change="update(r.key, { emotion: ($event.target as HTMLSelectElement).value as DirectorEmotion })">
              <option v-for="[id, label] in directorEmotions" :key="id" :value="id">{{ label }}</option>
            </select>
            <select v-if="mode === 'emotion'" :value="r.strength ?? ''" aria-label="方案表情强度" @change="update(r.key, { strength: ($event.target as HTMLSelectElement).value === '' ? null : strengthOf($event) })">
              <option value="">沿用统一强度</option>
              <option v-for="(label, i) in directorLevels" :key="label" :value="i">{{ label }}</option>
            </select>
            <input v-if="mode === 'img2img'" class="plan-strength" type="number" :min="STRENGTH.min" :max="STRENGTH.max" step="0.05" :value="r.strength ?? ''" placeholder="统一" aria-label="方案图生图强度"
              @change="update(r.key, { strength: ($event.target as HTMLInputElement).value === '' ? null : Math.min(STRENGTH.max, Math.max(STRENGTH.min, strengthOf($event) ?? STRENGTH.default)) })" />
            <button class="btn btn-sm btn-quiet" type="button" :aria-label="`删除方案表情 ${r.name}`" @click="remove(r.key)">删除</button>
          </div>
          <input class="plan-tags" type="text" :value="r.tags" aria-label="方案表情 TAG" @input="update(r.key, { tags: ($event.target as HTMLInputElement).value })" />
          <p v-if="r.note" class="hint">{{ r.note }}</p>
          <p v-if="issues.get(r.key)" class="hint warn">{{ issues.get(r.key) }}</p>
        </li>
      </ul>
      <div class="plan-bar">
        <button class="btn btn-sm btn-primary" type="button" :disabled="blocked" @click="confirm">加入自定义表情（{{ chosen.length }}）</button>
        <button class="btn btn-sm btn-quiet" type="button" @click="reset">放弃方案</button>
        <span v-if="writeIssue" class="hint">{{ writeIssue }}，确认后方案只留在本页。</span>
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
.plan-row { display: grid; gap: 4px; padding: 8px; border: 1px solid var(--line); border-radius: var(--r2); }
.plan-row.off { opacity: .6; }
.plan-name { flex: 1 1 120px; min-width: 0; }
.plan-strength { width: 6em; }
.plan-tags { width: 100%; min-width: 0; }
</style>
