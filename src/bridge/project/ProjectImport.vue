<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { useBridge } from '../../app/bridge.ts';
import { useProjectImport } from './use-project-import.ts';
import type { ImportKind } from './use-project-import.ts';

const props = defineProps<{ kind: ImportKind }>();
const emit = defineEmits<{ imported: [path: string]; edit: [dir: string] }>();
const bridge = useBridge(), job = useProjectImport(), input = shallowRef<HTMLInputElement>();
const label = computed(() => props.kind === 'character' ? '导入角色卡' : '导入世界书');
const issue = computed(() => bridge.phase.value === 'readonly' ? '只读浏览时不能导入，请先「启用读写同步」。' : bridge.projectWriteIssue.value);
watch(job.imported, path => { if (path) emit('imported', path); });
async function pick(event: Event) {
  const target = event.target as HTMLInputElement, file = target.files?.[0];
  target.value = '';
  if (!file) return;
  await (props.kind === 'character' ? job.importCard(file) : job.importLore(file));
}
</script>

<template>
  <div class="project-import">
    <div class="import-row">
      <button class="btn btn-quiet btn-sm" type="button" :disabled="!!issue || job.busy.value || bridge.busy.value" :title="issue || undefined" @click="input?.click()">{{ label }}</button>
      <input ref="input" class="import-file" type="file" :aria-label="`${label}文件`" :accept="kind === 'character' ? '.png,.json,image/png,application/json' : '.json,application/json'" @change="pick" />
      <span v-if="issue" class="import-hint">{{ issue }}</span>
      <span v-else class="import-hint">{{ kind === 'character' ? 'SillyTavern／TauriTavern 的 PNG 或 JSON 人物卡（V1–V3）' : 'SillyTavern／TauriTavern 世界书 JSON' }}</span>
      <span v-if="job.busy.value" class="import-hint" role="status">正在导入…</span>
    </div>
    <div v-if="job.conflict.value" class="import-confirm" role="alertdialog" :aria-label="kind === 'character' ? '角色已存在' : '世界书已存在'">
      <p>{{ job.conflict.value.kind === 'character' ? '角色' : '世界书' }}「{{ job.conflict.value.label }}」已存在：{{ job.conflict.value.target }}</p>
      <div class="import-actions">
        <button class="btn btn-sm btn-danger" type="button" @click="job.resolve('replace')">覆盖</button>
        <button class="btn btn-sm" type="button" @click="job.resolve('rename')">另存为新{{ kind === 'character' ? '角色' : '世界书' }}（{{ job.conflict.value.alternative }}）</button>
        <button class="btn btn-sm btn-quiet" type="button" @click="job.resolve('cancel')">取消</button>
      </div>
      <p class="import-hint">覆盖只替换导入生成的同名文件；目录里的其他文件保留，char.json 中 TAG、参考图等非导入字段保留。</p>
    </div>
    <p v-if="job.error.value" class="import-message warn" role="alert">{{ job.error.value }}</p>
    <p v-if="job.done.value" class="import-message" role="status">{{ job.done.value }}<button v-if="kind === 'character' && job.imported.value" class="btn btn-link btn-sm" type="button" @click="emit('edit', job.imported.value)">编辑资料</button></p>
  </div>
</template>

<style scoped>
.project-import { display: grid; flex: none; gap: var(--sp-2); margin-bottom: var(--sp-4); }
.import-row, .import-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); }
.import-file { display: none; }
.import-hint { color: var(--fg-3); font-size: var(--fz-2xs); }
.import-confirm { display: grid; gap: var(--sp-2); padding: 10px 12px; border: 1px solid var(--warn); border-radius: var(--r2); }
.import-confirm p, .import-message { margin: 0; font-size: var(--fz-xs); overflow-wrap: anywhere; }
.import-message.warn { color: var(--warn); }
</style>
