<script setup lang="ts">
import { computed, shallowRef, toRef, watch } from 'vue';
import { useBridge } from '../app/bridge.ts';
import { useSprites } from '../app/sprites.ts';
import { DEFAULT_MOODS, moodNameProblem } from './dna.ts';
import { useMoodList } from './use-mood-list.ts';
import type { MoodSpec } from './dna.ts';
import { directorEmotions, directorLevels } from '../domain/director-tools.ts';
import type { DirectorEmotion } from '../domain/director-tools.ts';
import { CUTOUT_TOLERANCE } from './cutout.ts';
import { STRENGTH } from './variant-mode.ts';
import SpritePlan from './SpritePlan.vue';
import type { ProjectCharacter, ProjectTags } from '../bridge/project/model.ts';
import type { SpriteShot } from './service.ts';

const props = defineProps<{ batch: string; character: ProjectCharacter | null; tags: ProjectTags | null; outfitId: string }>();
const bridge = useBridge(), sprites = useSprites(), state = sprites.state;
/** The selected character's own mood list (built-in preset on first use); plans adjust the same list. */
const moodList = useMoodList(toRef(props, 'character'));
const chosen = shallowRef<ReadonlySet<string>>(new Set(DEFAULT_MOODS));
watch(() => props.character?.id, () => { chosen.value = new Set(DEFAULT_MOODS); });
const draftName = shallowRef(''), draftTags = shallowRef(''), draftEmotion = shallowRef<DirectorEmotion>('neutral');
const strength = shallowRef(STRENGTH.default), defry = shallowRef(0);

const mode = computed(() => state.value.result && state.value.variant?.connection === state.value.result.connection ? state.value.variant.mode : null);
const names = computed(() => moodList.list.value.map(m => m.name));
const draftIssue = computed(() => draftName.value.trim() ? moodNameProblem(draftName.value, names.value) || (draftTags.value.trim() ? '' : '请填写表情提示词') : '');
const moods = computed(() => moodList.list.value.filter(m => chosen.value.has(m.name)));
const shots = computed<SpriteShot[]>(() => [...(state.value.result ? [state.value.result] : []), ...state.value.variants]);
const adopted = computed(() => shots.value.filter(s => s.slot && s.picture));
const character = computed(() => bridge.project.value?.characters.find(c => c.id === state.value.result?.character.id) ?? null);
const writeIssue = computed(() => bridge.projectWriteIssue.value);

function toggle(name: string, on: boolean) {
  const next = new Set(chosen.value); if (on) next.add(name); else next.delete(name); chosen.value = next;
}
function addCustom() {
  if (!draftName.value.trim() || draftIssue.value) return;
  const mood: MoodSpec = { name: draftName.value.trim(), tags: draftTags.value.trim(), emotion: draftEmotion.value };
  moodList.set([...moodList.list.value, mood]); toggle(mood.name, true);
  draftName.value = ''; draftTags.value = ''; draftEmotion.value = 'neutral';
}
function removeMood(name: string) { moodList.set(moodList.list.value.filter(m => m.name !== name)); toggle(name, false); }
/** A plan replaces the list; renamed, edited and added moods become checked, removed ones disappear. */
function applyPlan(next: MoodSpec[], touched: string[]) {
  moodList.set(next);
  const names = new Set(next.map(m => m.name)), keep = new Set([...chosen.value, ...touched].filter(n => names.has(n)));
  chosen.value = keep;
}
const statusText = (s: SpriteShot) => s.kind === 'base' ? '底图' : { queued: '排队中', running: '生成中', done: '', failed: '失败', skipped: '未提交' }[s.status];
const shown = (s: SpriteShot) => s.transparent && s.cutout ? s.cutout.picture : s.picture;
const needsWrite = (s: SpriteShot) => !!s.picture && (s.kind === 'variant' && !s.written || !!s.written && !!s.cutout && !s.cutout.written);
const cutCurrent = (s: SpriteShot) => !!s.cutout && s.cutout.options.tolerance === state.value.cutout.tolerance && s.cutout.options.feather === state.value.cutout.feather;
</script>
<template>
  <section class="review" aria-label="差分与审阅">
    <div class="review-head">
      <h2>差分</h2>
      <span v-if="mode" class="hint">当前模式：{{ { emotion: '表情工具', img2img: '图生图', seed: '种子模式' }[mode] }}<template v-if="mode === 'seed'">（同种子换表情词，一致性较差）</template></span>
    </div>
    <div class="review-moods" role="group" aria-label="差分表情">
      <label v-for="m in moodList.list.value" :key="m.name" class="review-mood" :title="m.tags">
        <input type="checkbox" :checked="chosen.has(m.name)" @change="toggle(m.name, ($event.target as HTMLInputElement).checked)" /><span>{{ m.name }}</span>
        <button class="review-remove" type="button" :aria-label="`删除表情 ${m.name}`" @click.prevent="removeMood(m.name)">×</button>
      </label>
    </div>
    <p v-if="props.character" class="hint" role="status">{{ moodList.loading.value ? '正在读取表情列表…' : moodList.blocked.value ? `${moodList.blocked.value}：「${props.character.name}」的表情列表只保存在本页，刷新后恢复` : `「${props.character.name}」的表情列表保存在 ${moodList.path.value}` }}</p>
    <p v-if="moodList.error.value" class="hint warn" role="alert">{{ moodList.error.value }}</p>
    <p v-for="i in moodList.issues.value" :key="i" class="hint warn">{{ i }}</p>
    <div class="review-custom">
      <input v-model="draftName" type="text" maxlength="24" placeholder="自定义表情名" aria-label="自定义表情名" />
      <input v-model="draftTags" type="text" placeholder="表情提示词，如 sleepy, half-closed eyes" aria-label="自定义表情提示词" />
      <select v-if="mode === 'emotion'" v-model="draftEmotion" aria-label="对应官方表情">
        <option v-for="[id, label] in directorEmotions" :key="id" :value="id">{{ label }}</option>
      </select>
      <button class="btn btn-sm" type="button" :disabled="!draftName.trim() || !!draftIssue" @click="addCustom">添加表情</button>
      <p v-if="draftIssue" class="hint warn">{{ draftIssue }}</p>
    </div>
    <SpritePlan :character="props.character" :tags="props.tags" :outfit-id="props.outfitId" :mode="state.variant?.mode ?? null" :current="moodList.list.value" @apply="applyPlan" />
    <div class="review-options">
      <label v-if="mode === 'img2img'" class="review-range">图生图强度 <input v-model.number="strength" type="range" :min="STRENGTH.min" :max="STRENGTH.max" step="0.05" aria-label="图生图强度" /><b>{{ strength.toFixed(2) }}</b></label>
      <label v-if="mode === 'emotion'" class="review-range">表情强度
        <select v-model.number="defry" aria-label="表情强度"><option v-for="(label, i) in directorLevels" :key="label" :value="i">{{ label }}</option></select>
      </label>
      <button class="btn btn-primary" type="button" :disabled="state.busy || !mode || !moods.length" @click="sprites.generateVariants(moods, { strength, defry }, props.batch)">生成差分（{{ moods.length }} 张）</button>
      <button v-if="state.busy" class="btn btn-quiet" type="button" @click="sprites.cancel()">取消</button>
      <span v-if="!state.result" class="hint">先画底图，差分都基于这张底图。</span>
    </div>
    <div class="review-options">
      <label class="review-check"><input type="checkbox" :checked="state.cutout.auto" @change="sprites.setCutout({ auto: ($event.target as HTMLInputElement).checked })" />自动去背景</label>
      <label class="review-range">阈值 <input type="range" :min="CUTOUT_TOLERANCE.min" :max="CUTOUT_TOLERANCE.max" step="1" :value="state.cutout.tolerance" aria-label="去背景阈值" @change="sprites.setCutout({ tolerance: Number(($event.target as HTMLInputElement).value) })" /><b>{{ state.cutout.tolerance }}</b></label>
      <label class="review-check"><input type="checkbox" :checked="state.cutout.feather" @change="sprites.setCutout({ feather: ($event.target as HTMLInputElement).checked })" />边缘羽化</label>
      <span class="hint">本地把白底变透明，另存透明 PNG，原图保留。</span>
    </div>

    <div v-if="shots.length" class="review-grid">
      <article v-for="s in shots" :key="s.id" class="review-card" :class="{ adopted: !!s.slot }" :aria-label="s.kind === 'base' ? '底图' : `${s.mood.name} 差分`">
        <div class="review-pic" :class="{ checker: s.transparent && !!s.cutout }">
          <img v-if="shown(s)" :src="shown(s)!.url" :width="shown(s)!.width" :height="shown(s)!.height" :alt="`${s.mood.name}${s.transparent && s.cutout ? ' 透明版' : ''}`" />
          <span v-else class="hint">{{ statusText(s) }}</span>
        </div>
        <div class="review-meta">
          <b>{{ s.mood.name }}</b><span>种子 {{ s.seed }}<template v-if="s.attempt"> · 第 {{ s.attempt }} 次重画</template></span>
          <span v-if="statusText(s) && s.picture" class="hint">{{ statusText(s) }}</span>
        </div>
        <p v-if="s.kind === 'variant' && s.error" class="hint warn" role="status">{{ s.error }}</p>
        <p v-if="s.writeError" class="hint warn" role="alert">{{ s.writeError }}</p>
        <p v-if="s.cutoutError" class="hint warn" role="alert">{{ s.cutoutError }}</p>
        <p v-if="s.written" class="hint">批次：{{ s.written.image.split('/').at(-1) }}<template v-if="s.cutout?.written"> · 透明版 {{ s.cutout.written.split('/').at(-1) }}</template></p>
        <div class="review-actions">
          <button v-if="s.kind === 'variant'" class="btn btn-sm" type="button" :disabled="state.busy" @click="sprites.rerollVariant(s.id, props.batch)">{{ s.picture ? '重画' : '生成' }}</button>
          <button v-if="s.picture && !cutCurrent(s)" class="btn btn-sm" type="button" @click="sprites.cutout(s.id, props.batch)">去背景</button>
          <label v-if="s.cutout" class="review-check"><input type="checkbox" :checked="s.transparent" @change="sprites.review(s.id, { transparent: ($event.target as HTMLInputElement).checked })" />用透明版</label>
          <button v-if="needsWrite(s) && !writeIssue" class="btn btn-sm" type="button" :disabled="state.writing" @click="sprites.write(props.batch, s.id)">写入批次</button>
        </div>
        <div v-if="s.picture" class="review-actions">
          <button class="btn btn-sm" :class="{ 'btn-primary': s.slot === s.mood.name }" type="button" :aria-pressed="s.slot === s.mood.name" @click="sprites.review(s.id, { slot: s.slot === s.mood.name ? null : s.mood.name })">{{ s.slot === s.mood.name ? '已采用' : '采用' }}</button>
          <label class="review-slot">正式图
            <select :value="s.slot ?? ''" :aria-label="`${s.kind === 'base' ? '底图' : s.mood.name}的正式图槽位`" @change="sprites.review(s.id, { slot: ($event.target as HTMLSelectElement).value || null })">
              <option value="">不采用</option>
              <option v-for="n in names" :key="n" :value="n">{{ n }}</option>
            </select>
          </label>
        </div>
      </article>
    </div>

    <section class="review-write" aria-label="写入表情">
      <div class="review-options">
        <button class="btn btn-primary" type="button" :disabled="!adopted.length || state.expressions.writing || !!writeIssue" @click="sprites.writeExpressions()">写入表情（{{ adopted.length }}）</button>
        <span v-if="character" class="hint">写入 {{ character.path }}/expressions/&lt;表情&gt;.png，并更新 sprites.json</span>
      </div>
      <p v-if="writeIssue && adopted.length" class="hint warn">{{ writeIssue }}</p>
      <div v-if="state.expressions.confirm" class="review-confirm" role="alertdialog" aria-label="表情已存在">
        <p>这些表情已有正式图：{{ state.expressions.confirm.existing.join('、') }}。替换会覆盖原文件。</p>
        <div class="review-actions">
          <button class="btn btn-sm btn-danger" type="button" @click="sprites.writeExpressions('replace')">替换已有</button>
          <button class="btn btn-sm" type="button" @click="sprites.writeExpressions('skip')">只写新表情</button>
          <button class="btn btn-sm btn-quiet" type="button" @click="sprites.cancelExpressions()">取消</button>
        </div>
      </div>
      <p v-if="state.expressions.error" class="hint warn" role="alert">{{ state.expressions.error }}</p>
      <p v-if="state.expressions.done" class="hint" role="status">{{ state.expressions.done }}</p>
    </section>
  </section>
</template>

<style scoped>
.review { display: grid; gap: var(--sp-3); padding-top: var(--sp-3); border-top: 1px solid var(--line); }
.review-head { display: flex; align-items: baseline; gap: var(--sp-2); }
.review-head h2 { margin: 0; font-size: var(--fz-md); font-weight: var(--fw-semibold); }
.review-moods { display: flex; flex-wrap: wrap; gap: 6px; }
.review-mood { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border: 1px solid var(--line); border-radius: var(--r2); font-size: var(--fz-xs); cursor: pointer; }
.review-mood:has(input:checked) { border-color: var(--a-line); background: var(--ghost-hover); }
.review-remove { padding: 0 2px; border: 0; background: none; color: var(--fg-3); cursor: pointer; }
.review-custom, .review-options, .review-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
.review-custom input[type="text"] { flex: 1 1 160px; min-width: 0; }
.review-custom .hint { flex-basis: 100%; margin: 0; }
.review-range, .review-check, .review-slot { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fz-xs); color: var(--fg-3); }
.review-range b { min-width: 2.5em; font-family: var(--mono); font-weight: var(--fw-medium); color: var(--fg); }
.review-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--sp-3); }
.review-card { display: grid; align-content: start; gap: 6px; padding: 8px; border: 1px solid var(--line); border-radius: var(--r2); background: var(--card-bg); }
.review-card.adopted { border-color: var(--a-line); }
.review-card p { margin: 0; }
.review-pic { display: grid; place-items: center; aspect-ratio: 2 / 3; overflow: hidden; border-radius: var(--r1); background: var(--stage); }
.review-pic.checker { background: repeating-conic-gradient(var(--line) 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
.review-pic img { max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; }
.review-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: var(--fz-xs); color: var(--fg-3); }
.review-meta b { color: var(--fg); font-size: var(--fz-sm); }
.review-write { display: grid; gap: var(--sp-2); }
.review-write .hint { margin: 0; }
.review-confirm { display: grid; gap: var(--sp-2); padding: 10px 12px; border: 1px solid var(--warn); border-radius: var(--r2); }
.review-confirm p { margin: 0; font-size: var(--fz-sm); }
</style>
