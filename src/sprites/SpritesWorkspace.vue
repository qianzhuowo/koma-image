<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import { useBridge } from '../app/bridge.ts';
import { useDrawing } from '../app/drawing.ts';
import { useSprites } from '../app/sprites.ts';
import { useWorkspaceLifecycle } from '../app/workspace-lifecycle.ts';
import { message } from '../app/ui.ts';
import WorkspaceSwitch from '../shared/WorkspaceSwitch.vue';
import ThemeToggle from '../shared/ThemeToggle.vue';
import DirectoryChip from '../bridge/DirectoryChip.vue';
import SpriteReview from './SpriteReview.vue';
import SpriteExport from './SpriteExport.vue';
import { loadProjectTags } from '../bridge/project/model.ts';
import type { ProjectTags } from '../bridge/project/model.ts';
import { BASE_MOOD, COMPOSITION, DEFAULT_NEGATIVE, dnaFromTags, dnaProblem, randomSpriteSeed, variantSeed } from './dna.ts';
import type { SpriteDna } from './dna.ts';
import { batchNameProblem, defaultBatchName, spriteDirectory } from './batch.ts';
import { variantModeInfo } from './variant-mode.ts';

const bridge = useBridge(), sprites = useSprites(), { view } = useDrawing();
const lifecycle = useWorkspaceLifecycle('sprites');
lifecycle.whileActive(() => { void sprites.refreshVariant(undefined, true); });

const state = sprites.state;
const characters = computed(() => bridge.project.value?.characters ?? []);
const characterId = shallowRef(''), outfitId = shallowRef(''), tags = shallowRef<ProjectTags | null>(null), tagsError = shallowRef('');
/** TAG values last written into the DNA; differing current values are manual edits and are never overwritten silently. */
const applied = shallowRef<{ appearance: string; negative: string } | null>(null);
const incoming = shallowRef<{ appearance: string; negative: string; label: string } | null>(null);
const character = computed(() => characters.value.find(c => c.id === characterId.value) ?? null);
// Small JSON form state; the base image itself lives in the app-level service.
const dna = shallowRef<SpriteDna>({ appearance: '', composition: COMPOSITION, negative: DEFAULT_NEGATIVE, seed: randomSpriteSeed(), width: 832, height: 1216 });
const batch = shallowRef(defaultBatchName());
const edit = (patch: Partial<SpriteDna>) => { dna.value = { ...dna.value, ...patch }; };
const int = (event: Event) => Math.floor(Number((event.target as HTMLInputElement).value));

let tagsRead: AbortController | undefined;
watch([() => character.value && JSON.stringify(character.value), () => bridge.projectEpoch.value], async () => {
  tagsRead?.abort(); const own = tagsRead = new AbortController();
  tags.value = null; tagsError.value = '';
  const c = character.value;
  if (!c) return;
  if (!c.tags.available) { tagsError.value = '该角色没有 TAG，请先在企划中补充'; return; }
  try {
    const next = await loadProjectTags(c, bridge.referenceSnapshot(), own.signal);
    if (own.signal.aborted) return;
    tags.value = next;
    outfitId.value = next.outfits.some(o => o.id === outfitId.value) ? outfitId.value : next.outfits[0]?.id ?? '';
    applyTags();
  } catch (e) { if (!own.signal.aborted) tagsError.value = `TAG 无法读取：${message(e)}`; }
}, { immediate: true });
watch(characters, list => { if (characterId.value && !list.some(c => c.id === characterId.value)) characterId.value = ''; });
onBeforeUnmount(() => tagsRead?.abort());
function applyTags() {
  if (!tags.value) return;
  const next = dnaFromTags(tags.value, outfitId.value, dna.value.seed, { width: dna.value.width, height: dna.value.height });
  const value = { appearance: next.appearance, negative: next.negative }, current = dna.value;
  const edited = applied.value ? current.appearance !== applied.value.appearance || current.negative !== applied.value.negative
    : !!current.appearance.trim() || current.negative !== DEFAULT_NEGATIVE;
  incoming.value = null;
  if (edited && (current.appearance !== value.appearance || current.negative !== value.negative)) {
    const o = tags.value.outfits.find(o => o.id === outfitId.value);
    incoming.value = { ...value, label: `${character.value?.name ?? ''}${o ? ` · ${o.label}` : ''}` };
    return;
  }
  applied.value = value; edit(value);
}
function acceptIncoming() { const v = incoming.value; if (!v) return; incoming.value = null; applied.value = { appearance: v.appearance, negative: v.negative }; edit(applied.value); }
// Keeping the edits: they stay "manual" relative to the new TAG, so the next switch asks again.
function keepEdits() { const v = incoming.value; if (!v) return; incoming.value = null; applied.value = { appearance: v.appearance, negative: v.negative }; }
function chooseOutfit(id: string) { outfitId.value = id; applyTags(); }

const outfit = computed(() => tags.value?.outfits.find(o => o.id === outfitId.value) ?? null);
const problem = computed(() => !character.value ? '请先选择角色' : dnaProblem(dna.value));
const batchIssue = computed(() => batchNameProblem(batch.value));
const target = computed(() => { try { return character.value && !batchIssue.value ? `${spriteDirectory(character.value.id, batch.value)}/` : ''; } catch { return ''; } });
const result = computed(() => state.value.result);
const writeIssue = computed(() => bridge.projectWriteIssue.value);
const canGrant = computed(() => !!bridge.directory.value && ['readonly', 'permission'].includes(bridge.phase.value));
const variant = computed(() => state.value.variant ? variantModeInfo[state.value.variant.mode] : null);

function generate() {
  const c = character.value; if (!c || problem.value) return;
  void sprites.generate({ character: { id: c.id, name: c.name }, outfit: outfit.value ? { id: outfit.value.id, label: outfit.value.label } : null }, dna.value, 0, batch.value);
}
function reroll() {
  const r = result.value; if (!r) return;
  void sprites.generate({ character: r.character, outfit: r.outfit }, r.dna, r.attempt + 1, batch.value);
}
</script>
<template>
  <header class="sprites-nav">
    <WorkspaceSwitch workspace="sprites" />
    <div class="sprites-nav-end"><DirectoryChip /><ThemeToggle /></div>
  </header>
  <main class="sprites-main" data-workspace-root="sprites">
    <section class="sprites-form" aria-label="立绘 DNA">
      <h1 class="sprites-title">立绘工作区</h1>
      <p v-if="!bridge.project.value" class="hint warn" role="status">未挂载企划目录。请从右上角挂载企划，角色列表来自企划的 characters/。</p>
      <div class="fld">
        <label for="spriteCharacter">角色</label>
        <select id="spriteCharacter" v-model="characterId" :disabled="!characters.length">
          <option value="">{{ characters.length ? '选择角色' : '企划中没有角色' }}</option>
          <option v-for="c in characters" :key="c.id" :value="c.id">{{ c.name }}（{{ c.id }}）</option>
        </select>
        <p v-if="tagsError" class="hint warn">{{ tagsError }}</p>
      </div>
      <div v-if="tags?.outfits.length" class="fld">
        <span class="sprites-label" id="spriteOutfitLabel">服装</span>
        <div class="seg sprites-outfits" role="radiogroup" aria-labelledby="spriteOutfitLabel">
          <label v-for="o in [...tags.outfits, { id: '', label: '仅共同 TAG' }]" :key="o.id"><input type="radio" name="spriteOutfit" :value="o.id" :checked="outfitId === o.id" @change="chooseOutfit(o.id)" /><span>{{ o.label }}</span></label>
        </div>
      </div>
      <div class="fld">
        <label for="spriteAppearance">固定外观（共同 TAG + 服装）</label>
        <div v-if="incoming" class="sprites-incoming" role="alertdialog" aria-label="DNA 已手改">
          <p>外观或负面词已手改。切换到「{{ incoming.label }}」会用新 TAG 覆盖这些修改。</p>
          <div class="sprites-inline"><button class="btn btn-sm" type="button" @click="acceptIncoming">用新 TAG 覆盖</button><button class="btn btn-sm btn-quiet" type="button" @click="keepEdits">保留手改</button></div>
        </div>
        <textarea id="spriteAppearance" rows="3" :value="dna.appearance" @input="edit({ appearance: ($event.target as HTMLTextAreaElement).value })"></textarea>
      </div>
      <div class="fld">
        <label for="spriteComposition">构图</label>
        <textarea id="spriteComposition" rows="2" :value="dna.composition" @input="edit({ composition: ($event.target as HTMLTextAreaElement).value })"></textarea>
        <p class="hint">白底便于后续本地抠图。表情固定为「{{ BASE_MOOD }}」。</p>
      </div>
      <div class="fld">
        <label for="spriteNegative">负面词</label>
        <textarea id="spriteNegative" rows="2" :value="dna.negative" @input="edit({ negative: ($event.target as HTMLTextAreaElement).value })"></textarea>
      </div>
      <div class="sprites-row">
        <div class="fld"><label for="spriteSeed">种子</label>
          <div class="sprites-inline"><input id="spriteSeed" type="number" min="0" max="4294967294" :value="dna.seed" @change="edit({ seed: int($event) })" /><button class="btn btn-sm" type="button" @click="edit({ seed: randomSpriteSeed() })">随机</button></div>
        </div>
        <div class="fld"><label for="spriteWidth">宽</label><input id="spriteWidth" type="number" min="64" max="2048" step="64" :value="dna.width" @change="edit({ width: int($event) })" /></div>
        <div class="fld"><label for="spriteHeight">高</label><input id="spriteHeight" type="number" min="64" max="2048" step="64" :value="dna.height" @change="edit({ height: int($event) })" /></div>
      </div>
      <p class="hint">模型、采样与步数沿用 IMAGE 当前画板：{{ view.model?.name ?? '未配置' }}。</p>
      <section class="sprites-variant" aria-label="差分模式">
        <h2>差分模式</h2>
        <p v-if="variant" role="status"><b>{{ variant.name }}</b> · {{ variant.detail }}</p>
        <p v-else class="hint" role="status">{{ state.variantError || '正在读取连接能力…' }}</p>
      </section>
    </section>
    <section class="sprites-stage" aria-label="底图">
      <div class="sprites-actions">
        <button class="btn btn-primary" type="button" :disabled="state.busy || !!problem" :title="problem" @click="generate">画底图</button>
        <button class="btn" type="button" :disabled="state.busy || !result" @click="reroll">重画</button>
        <button v-if="state.busy" class="btn btn-quiet" type="button" @click="sprites.cancel()">取消</button>
        <span class="hint" role="status">{{ state.busy ? state.label : problem }}</span>
      </div>
      <p v-if="state.error" class="hint warn" role="alert">{{ state.error }}</p>
      <figure class="sprites-figure" :class="{ empty: !result }">
        <img v-if="result" :src="result.picture.url" :width="result.picture.width" :height="result.picture.height" :alt="`${result.character.name} 底图`" />
        <figcaption v-if="result">{{ result.character.name }}<template v-if="result.outfit"> · {{ result.outfit.label }}</template> · 种子 {{ result.seed }}<template v-if="result.attempt"> （DNA {{ result.dna.seed }}，第 {{ result.attempt }} 次重画）</template> · {{ result.modelName }}</figcaption>
        <p v-else class="hint">选择角色后点「画底图」。重画时种子按次数偏移（DNA 种子 + 次数 × 7919），下一次为 {{ variantSeed(dna.seed, 1) }}。</p>
      </figure>
      <section class="sprites-batch" aria-label="批次目录">
        <div class="fld">
          <label for="spriteBatch">批次</label>
          <div class="sprites-inline"><input id="spriteBatch" v-model="batch" type="text" maxlength="64" spellcheck="false" /><button class="btn btn-sm" type="button" @click="batch = defaultBatchName()">新批次</button></div>
          <p v-if="batchIssue" class="hint warn">{{ batchIssue }}</p>
          <p v-else-if="target" class="hint">写入 {{ target }}</p>
        </div>
        <p v-if="writeIssue" class="hint warn" role="status">{{ writeIssue }}<button v-if="canGrant" class="btn btn-link btn-sm" type="button" :disabled="bridge.busy.value" @click="bridge.resume()">启用读写</button></p>
        <div v-if="result" class="sprites-inline">
          <span v-if="result.written" class="hint" role="status">已写入 {{ result.written.image }}</span>
          <button v-else class="btn btn-sm" type="button" :disabled="state.writing || !!writeIssue || !!batchIssue" @click="sprites.write(batch)">写入批次</button>
        </div>
        <p v-if="state.writeError" class="hint warn" role="alert">{{ state.writeError }}</p>
        <p v-if="result?.writeError" class="hint warn" role="alert">{{ result.writeError }}</p>
      </section>
    </section>
    <SpriteReview class="sprites-review" :batch="batch" :character="character" :tags="tags" :outfit-id="outfitId" />
    <SpriteExport class="sprites-review" :character="character" />
  </main>
</template>

<style scoped>
.sprites-nav { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); padding: 10px 16px; background: var(--chrome); border-bottom: 1px solid var(--line); }
.sprites-nav-end { display: flex; align-items: center; gap: var(--sp-2); }
.sprites-main { display: grid; grid-template-columns: minmax(300px, 400px) minmax(0, 1fr); gap: 20px; padding: 20px; min-height: calc(100vh - 56px); background: var(--page-bg); color: var(--fg); }
.sprites-form, .sprites-stage { display: grid; align-content: start; gap: var(--sp-3); min-width: 0; }
.sprites-title { margin: 0; font-size: var(--fz-lg); font-weight: var(--fw-semibold); }
.sprites-label { font-size: var(--fz-xs); font-weight: var(--fw-medium); color: var(--fg-3); }
.sprites-row { display: grid; grid-template-columns: 1.6fr 1fr 1fr; gap: var(--sp-2); }
.sprites-inline { display: flex; align-items: center; gap: var(--sp-2); }
.sprites-inline input { flex: 1 1 auto; min-width: 0; }
.sprites-outfits { grid-auto-flow: row; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); }
.sprites-variant { display: grid; gap: 4px; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--r2); background: var(--card-bg); }
.sprites-variant h2 { margin: 0; font-size: var(--fz-xs); font-weight: var(--fw-medium); color: var(--fg-3); }
.sprites-variant p { margin: 0; font-size: var(--fz-sm); line-height: 1.5; }
.sprites-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
.sprites-figure { display: grid; justify-items: center; gap: var(--sp-2); margin: 0; padding: 12px; min-height: 320px; border-radius: var(--r2); background: var(--stage); }
.sprites-figure.empty { place-content: center; }
.sprites-figure img { max-width: 100%; max-height: 70vh; width: auto; height: auto; object-fit: contain; }
.sprites-figure figcaption { font-size: var(--fz-xs); color: var(--fg-3); }
.sprites-batch { display: grid; gap: var(--sp-2); }
.sprites-batch .hint { margin: 0; }
.sprites-review { grid-column: 1 / -1; }
.sprites-incoming { display: grid; gap: 6px; padding: 8px 10px; border: 1px solid var(--warn); border-radius: var(--r2); }
.sprites-incoming p { margin: 0; font-size: var(--fz-xs); }
@media (max-width: 860px) { .sprites-main { grid-template-columns: 1fr; } }
</style>
