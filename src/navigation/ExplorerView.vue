<script setup lang="ts">
import { computed, onActivated, onMounted, shallowRef, watch } from "vue";
import AppIcon from "../shared/AppIcon.vue";
import ProjectFileTree from "../bridge/project/ProjectFileTree.vue";
import type { ProjectTreeFile } from "../bridge/project/file-tree.ts";
import { useBridge } from "../app/bridge.ts";
import { message } from "../app/ui.ts";
import { historyFiles } from "../history/source.ts";
import type { Mount } from "../bridge/storage.ts";

const bridge = useBridge();
const load = () => { void bridge.loadRecent().catch(() => {}); };
onMounted(load); onActivated(load);
watch(bridge.mountedId, load);
const mounted = computed(() => bridge.mountedId.value);
const phaseLabel = computed(() => ({ active: "读写", readonly: "只读", occupied: "其他页面同步中", permission: "待授权", error: "不可用", off: "" })[bridge.phase.value]);
const projectFiles = computed<ProjectTreeFile[]>(() => bridge.refFiles.value.map(f => ({ path: f.path, title: f.path.split("/").pop() ?? f.path })));
const projectCollapsed = shallowRef<ReadonlySet<string>>(new Set()), defaultCollapsed = shallowRef<ReadonlySet<string>>(new Set(["history/ask", "history/images"]));
const expanded = shallowRef<"project" | "default" | null>("project");

/* The default project (browser storage or the default working folder) is listed read-only: its history/ folder. */
const browsingDefault = computed(() => !bridge.directory.value && bridge.historyBrowse.value?.live ? bridge.historyBrowse.value : null);
const defaultFiles = shallowRef<{ files: ProjectTreeFile[]; limited: boolean } | null>(null), defaultError = shallowRef("");
watch(() => expanded.value === "default" ? browsingDefault.value : null, async source => {
  defaultFiles.value = null; defaultError.value = "";
  if (!source) return;
  try {
    const { files, limited } = await historyFiles(source);
    if (browsingDefault.value === source) defaultFiles.value = { files: files.map(path => ({ path, title: path.split("/").pop() ?? path })), limited };
  } catch (error) { defaultError.value = `读取失败：${message(error)}`; }
}, { immediate: true });
const defaultLabel = computed(() => bridge.defaultProject.value.label || (bridge.desktopFolder ? "默认工作目录" : "默认企划"));

function toggle(which: "project" | "default") { expanded.value = expanded.value === which ? null : which; }
function choose(entry: Mount) {
  if (entry.id === mounted.value) { toggle("project"); return; }
  expanded.value = "project";
  void bridge.mountRecent(entry);
}
</script>

<template>
  <section class="nav-explorer" aria-label="资源管理器">
    <header class="nav-section-head"><h3>最近企划</h3>
      <button type="button" class="ibtn ibtn-xs" aria-label="挂载企划" title="挂载企划目录" :disabled="bridge.busy.value" @click="bridge.mount()"><AppIcon name="i-plus" /></button>
    </header>
    <p v-if="!bridge.recentProjects.value.length" class="nav-note">还没有挂载过企划目录</p>
    <ul class="nav-projects" role="list">
      <li v-for="entry in bridge.recentProjects.value" :key="entry.id">
        <button type="button" class="nav-project" :aria-current="entry.id === mounted ? 'true' : undefined" :aria-expanded="entry.id === mounted ? expanded === 'project' : undefined"
          :disabled="bridge.busy.value && entry.id !== mounted" :title="entry.id === mounted ? entry.handle.name : `挂载 ${entry.handle.name}`" @click="choose(entry)">
          <AppIcon :name="entry.id === mounted ? 'i-chevron' : 'i-folder'" :class="{ 'nav-caret': entry.id === mounted, open: entry.id === mounted && expanded === 'project' }" />
          <span class="nav-project-name">{{ entry.id === mounted && bridge.project.value?.title || entry.handle.name }}</span>
          <small v-if="entry.id === mounted">{{ phaseLabel }}</small>
        </button>
        <div v-if="entry.id === mounted && expanded === 'project'" class="nav-tree">
          <p v-if="bridge.phase.value !== 'active' && bridge.phase.value !== 'readonly'" class="nav-note">{{ bridge.projectWriteIssue.value }}
            <button v-if="bridge.phase.value === 'permission'" type="button" class="nav-link" @click="bridge.resume()">授权</button></p>
          <ProjectFileTree v-else-if="projectFiles.length" v-model:collapsed="projectCollapsed" :files="projectFiles" search="" @select="bridge.openProject()" />
          <p v-else class="nav-note">企划目录里没有可列出的资料</p>
          <div class="nav-project-actions">
            <button type="button" class="nav-link" @click="bridge.openProject()">打开企划集</button>
            <button type="button" class="nav-link" :disabled="!bridge.canUnmount.value" @click="bridge.unmount()">卸载</button>
          </div>
        </div>
      </li>
    </ul>
    <header class="nav-section-head"><h3>{{ bridge.desktopFolder ? "默认工作目录" : "默认企划" }}</h3></header>
    <button type="button" class="nav-project" :aria-expanded="browsingDefault ? expanded === 'default' : undefined" :disabled="!browsingDefault" @click="toggle('default')"
      :title="browsingDefault ? '只读浏览 history/' : '挂载企划期间不使用默认企划'">
      <AppIcon name="i-chevron" class="nav-caret" :class="{ open: !!browsingDefault && expanded === 'default' }" />
      <span class="nav-project-name">{{ defaultLabel }}</span><small>{{ browsingDefault ? "只读浏览" : bridge.directory.value ? "未使用" : bridge.historyTarget.value.issue ? "不可用" : "" }}</small>
    </button>
    <div v-if="browsingDefault && expanded === 'default'" class="nav-tree">
      <p v-if="defaultError" class="nav-note is-error">{{ defaultError }}</p>
      <p v-else-if="!defaultFiles" class="nav-note">正在读取…</p>
      <p v-else-if="!defaultFiles.files.length" class="nav-note">history/ 里还没有文件</p>
      <template v-else>
        <ProjectFileTree v-model:collapsed="defaultCollapsed" :files="defaultFiles.files" search="" />
        <p v-if="defaultFiles.limited" class="nav-note">只列出前 500 个文件</p>
      </template>
    </div>
    <p v-else-if="!browsingDefault && !bridge.directory.value && bridge.historyTarget.value.issue" class="nav-note">{{ bridge.historyTarget.value.issue }}</p>
  </section>
</template>

<style scoped>
.nav-explorer { display: flex; flex: 1; flex-direction: column; gap: 2px; min-height: 0; padding: var(--sp-2); overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.nav-section-head { display: flex; align-items: center; justify-content: space-between; min-height: 28px; padding: 0 var(--sp-1) 0 var(--sp-2); }
.nav-section-head + .nav-note, .nav-projects + .nav-section-head { margin-top: var(--sp-2); }
.nav-section-head h3 { margin: 0; color: var(--fg-4); font-size: var(--fz-2xs); font-weight: var(--fw-medium); letter-spacing: .04em; }
.nav-projects { margin: 0; padding: 0; list-style: none; }
.nav-project { display: flex; align-items: center; gap: var(--sp-2); width: 100%; min-height: 32px; padding: 0 var(--sp-2); color: var(--fg-2); text-align: left; border-radius: var(--r2); --ico: var(--ico-sm); }
.nav-project:hover:not(:disabled) { color: var(--fg); background: var(--hover); }
.nav-project[aria-current="true"] { color: var(--fg); font-weight: var(--fw-medium); }
.nav-project:disabled { color: var(--fg-4); cursor: default; }
.nav-project:focus-visible, .nav-link:focus-visible { outline: 1px solid var(--focus-line); outline-offset: -1px; }
.nav-project .ico { flex: none; color: var(--fg-3); }
.nav-caret.open { transform: rotate(90deg); }
.nav-project-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav-project small { flex: none; color: var(--fg-4); font-size: var(--fz-2xs); font-weight: var(--fw-regular); }
.nav-tree { display: flex; flex-direction: column; max-height: 50vh; padding-left: var(--sp-3); }
.nav-note { padding: 4px var(--sp-2); color: var(--fg-3); font-size: var(--fz-xs); }
.nav-note.is-error { color: var(--err); }
.nav-project-actions { display: flex; gap: var(--sp-3); padding: 4px var(--sp-2); }
.nav-link { color: var(--a); font-size: var(--fz-xs); border-radius: var(--r1); }
.nav-link:disabled { color: var(--fg-4); cursor: not-allowed; }
</style>
