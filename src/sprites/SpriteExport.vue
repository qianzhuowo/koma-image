<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import { useBridge } from '../app/bridge.ts';
import { message } from '../app/ui.ts';
import { createArchive } from '../storage/backup-archive.ts';
import { download } from '../shared/files.ts';
import type { ProjectCharacter } from '../bridge/project/model.ts';
import { expressionFiles } from './batch.ts';
import { writeWhenIdle } from './project-saver.ts';
import { buildIgsPack, igsFilename, igsNameProblem, planIgs, readRegistry, setRegistryDefault, IGS_DEFAULT } from './igs.ts';
import type { IgsPlan, RegistrySlot } from './igs.ts';

const props = defineProps<{ character: ProjectCharacter | null }>();
const bridge = useBridge();
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IMAGE_LIMIT = 20 * 1024 * 1024;

/** What the last read of expressions/ found. Image blobs stay plain (not deep reactive). */
interface Loaded { characterId: string; registry: string; plan: IgsPlan; slots: RegistrySlot[]; saved: string | null; images: ReadonlyMap<string, Blob> }
const loaded = shallowRef<Loaded | null>(null), loading = shallowRef(false), error = shallowRef(''), done = shallowRef('');
const cardName = shallowRef(''), characterName = shallowRef(''), fallback = shallowRef(''), saving = shallowRef(false), exporting = shallowRef(false);
const registryPath = computed(() => props.character ? expressionFiles(props.character.path, '').registry : '');
// Re-read whenever the indexed expressions/ files change (e.g. right after "写入表情").
const signature = computed(() => {
  const dir = registryPath.value.replace(/sprites\.json$/, '');
  return dir ? bridge.refFiles.value.filter(f => f.path.startsWith(dir)).map(f => `${f.path}:${f.bytes}:${f.modified}`).join('|') : '';
});
const nameIssue = computed(() => igsNameProblem(cardName.value, '角色卡名') || igsNameProblem(characterName.value, '角色名'));
const writeIssue = computed(() => bridge.projectWriteIssue.value);
const hasDefaultSlot = computed(() => !!loaded.value?.plan.entries.some(e => e.igs === IGS_DEFAULT));

let read: AbortController | undefined;
async function load() {
  read?.abort(); const own = read = new AbortController();
  error.value = '';
  const c = props.character, path = registryPath.value;
  if (!c) { loaded.value = null; return; }
  const source = bridge.referenceSnapshot();
  if (!source) { loaded.value = null; error.value = '未挂载企划目录或目录暂不可读'; return; }
  if (!bridge.refFiles.value.some(f => f.path === path)) { loaded.value = null; error.value = `还没有定稿：${path} 不存在，请先在上方「写入表情」`; return; }
  loading.value = true;
  try {
    const registry = readRegistry(await (await source.read(path, own.signal, 1024 * 1024)).file.text());
    const images = new Map<string, Blob>(), slots: RegistrySlot[] = [];
    for (const s of registry.slots) {
      const file = `${c.path}/expressions/${s.file}`;
      try {
        const blob = (await source.read(file, own.signal, IMAGE_LIMIT)).file;
        const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
        if (!PNG.every((b, i) => head[i] === b)) { registry.issues.push(`「${s.slot}」的 ${s.file} 不是 PNG，已跳过`); continue; }
        images.set(s.slot, new Blob([blob], { type: 'image/png' })); slots.push(s);
      } catch (e) {
        if (own.signal.aborted) return;
        registry.issues.push(`「${s.slot}」的 ${s.file} 无法读取（${message(e)}），已跳过`);
      }
    }
    if (own.signal.aborted) return;
    const kept = { ...registry, slots, default: registry.default && slots.some(s => s.slot === registry.default) ? registry.default : null };
    const plan = planIgs(kept);
    if (loaded.value?.characterId !== c.id) { cardName.value = c.name; characterName.value = c.name; }
    loaded.value = { characterId: c.id, registry: path, plan, slots, saved: kept.default, images };
    fallback.value = kept.default ?? '';
  } catch (e) {
    if (!own.signal.aborted) { loaded.value = null; error.value = message(e); }
  } finally { if (read === own) loading.value = false; }
}
watch(() => props.character?.id, () => { done.value = ''; });
watch([() => props.character?.id, signature, () => bridge.projectEpoch.value], () => { void load(); }, { immediate: true });
onBeforeUnmount(() => read?.abort());

async function saveDefault() {
  const l = loaded.value, projectId = bridge.projectId();
  if (!l || !projectId || writeIssue.value) return;
  saving.value = true; error.value = '';
  try {
    const slot = fallback.value || null;
    await writeWhenIdle(bridge, projectId, [{ path: l.registry, update: previous => setRegistryDefault(previous, slot) }]);
    done.value = slot ? `已把「${slot}」设为默认表情` : '已取消默认表情';
  } catch (e) { error.value = message(e); }
  finally { saving.value = false; }
}
async function exportPack() {
  const l = loaded.value, c = props.character;
  if (!l || !c || nameIssue.value) return;
  exporting.value = true; error.value = ''; done.value = '';
  try {
    const zip = await createArchive(buildIgsPack(l.plan, { cardName: cardName.value, character: characterName.value, aliases: c.aliases }, l.images));
    const name = igsFilename(cardName.value);
    download(zip, name);
    done.value = `已导出 ${name}：${l.plan.entries.length} 个表情`;
  } catch (e) { error.value = message(e); }
  finally { exporting.value = false; }
}
</script>

<template>
  <section class="igs" aria-label="导出 igs 图包">
    <div class="igs-head">
      <h2>导出 igs 图包</h2>
      <span class="hint">读取 {{ registryPath || 'expressions/sprites.json' }}，导出 ST-GaL 可导入的 igs-character-card 图包（ZIP）。</span>
      <button class="btn btn-sm btn-quiet" type="button" :disabled="loading || !character" @click="load()">重新读取</button>
    </div>
    <p v-if="!character" class="hint">先在上方选择角色。</p>
    <p v-if="loading" class="hint" role="status">正在读取定稿…</p>
    <template v-if="loaded && !loading">
      <table class="igs-table">
        <thead><tr><th scope="col">表情</th><th scope="col">igs 槽位</th><th scope="col">文件</th></tr></thead>
        <tbody>
          <tr v-for="e in loaded.plan.entries" :key="e.slot">
            <td>{{ e.slot }}</td>
            <td>{{ e.igs }}<span v-if="!e.mapped" class="igs-tag">保留原名</span><span v-if="loaded.plan.fallback === e.slot" class="igs-tag">兼作默认</span></td>
            <td>{{ e.file }}<span v-if="!e.transparent" class="igs-tag warn">非透明</span></td>
          </tr>
        </tbody>
      </table>
      <div class="igs-notes" role="status" aria-label="导出摘要">
        <p v-if="loaded.plan.opaque.length" class="hint warn">这些表情不是透明版：{{ loaded.plan.opaque.join('、') }}。导出后会带着背景显示。</p>
        <p v-if="loaded.plan.unmapped.length" class="hint">不在 ST-GaL 情绪组里、保留原名：{{ loaded.plan.unmapped.join('、') }}。只有剧本写出同名表情时才会用到。</p>
        <p v-for="s in loaded.plan.shared" :key="s.slot" class="hint">「{{ s.slot }}」与「{{ s.owner }}」同属情绪组「{{ s.group }}」，组名给了「{{ s.owner }}」，「{{ s.slot }}」保留原名。</p>
        <p v-for="n in loaded.plan.notes" :key="n" class="hint warn">{{ n }}</p>
      </div>
      <div class="igs-form">
        <label class="igs-field">角色卡名<input v-model="cardName" type="text" maxlength="120" aria-label="角色卡名" /></label>
        <label class="igs-field">角色名<input v-model="characterName" type="text" maxlength="120" aria-label="图包内角色名" /></label>
        <span v-if="character?.aliases.length" class="hint">别名：{{ character.aliases.join('、') }}</span>
      </div>
      <p class="hint">角色卡名须与 SillyTavern 里角色卡的名字一致，ST-GaL 按它关联图包；角色名是剧本里写的立绘角色名。</p>
      <p v-if="nameIssue" class="hint warn">{{ nameIssue }}</p>
      <div class="igs-form">
        <label class="igs-field">默认表情
          <select v-model="fallback" aria-label="默认表情" :disabled="hasDefaultSlot">
            <option value="">不设置</option>
            <option v-for="s in loaded.slots" :key="s.slot" :value="s.slot">{{ s.slot }}</option>
          </select>
        </label>
        <button class="btn btn-sm" type="button" :disabled="saving || hasDefaultSlot || fallback === (loaded.saved ?? '') || !!writeIssue" @click="saveDefault()">保存为默认表情</button>
        <span class="hint">{{ hasDefaultSlot ? '已有映射到「默认」的表情。' : '写入 sprites.json 的 default；找不到对应表情时 ST-GaL 先用它，再用「平和」。' }}</span>
      </div>
      <p v-if="fallback !== (loaded.saved ?? '') && writeIssue" class="hint warn">{{ writeIssue }}</p>
      <p v-else-if="fallback !== (loaded.saved ?? '')" class="hint">默认表情尚未保存，导出仍按 sprites.json。</p>
      <div class="igs-form">
        <button class="btn btn-primary" type="button" :disabled="exporting || !loaded.plan.entries.length || !!nameIssue" @click="exportPack()">导出图包（{{ loaded.plan.entries.length }} 个表情）</button>
      </div>
    </template>
    <p v-if="error" class="hint warn" role="alert">{{ error }}</p>
    <p v-if="done" class="hint" role="status">{{ done }}</p>
  </section>
</template>

<style scoped>
.igs { display: grid; gap: var(--sp-2); padding-top: var(--sp-3); border-top: 1px solid var(--line); }
.igs p { margin: 0; }
.igs-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-2); }
.igs-head h2 { margin: 0; font-size: var(--fz-md); font-weight: var(--fw-semibold); }
.igs-table { width: 100%; max-width: 720px; border-collapse: collapse; font-size: var(--fz-sm); }
.igs-table th, .igs-table td { padding: 4px 8px; border-bottom: 1px solid var(--line); text-align: left; }
.igs-table th { color: var(--fg-3); font-size: var(--fz-xs); font-weight: var(--fw-medium); }
.igs-tag { margin-left: 6px; padding: 0 6px; border: 1px solid var(--line); border-radius: var(--r1); color: var(--fg-3); font-size: var(--fz-xs); }
.igs-tag.warn { border-color: var(--warn); color: var(--warn); }
.igs-notes { display: grid; gap: 4px; }
.igs-form { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
.igs-field { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fz-xs); color: var(--fg-3); }
.igs-field input { width: 200px; }
</style>
