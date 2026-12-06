<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from "vue";
import AppIcon from "../shared/AppIcon.vue";
import { useDrawing } from "../app/drawing.ts";
import { useBridge } from "../app/bridge.ts";
import { useShell } from "../app/shell";
import { message, useUi } from "../app/ui.ts";
import type { ImageSummary } from "../domain/image-history.ts";
import type { HistoryRecord } from "../domain/drawing.ts";
import type { HistorySource } from "../history/source.ts";
import { readHistoryReference, readRecipe, recordFolder } from "../services/image-history.ts";
import RefillMenu from "../workspaces/image/RefillMenu.vue";
import { useRefill } from "../workspaces/image/use-refill.ts";
import { useNavigation } from "./service.ts";
import { IMAGE_PAGE, dayGroups } from "./state.ts";
import { readImages } from "./history-lists.ts";

const { drawing, view } = useDrawing(), bridge = useBridge(), { router } = useShell(), navigation = useNavigation(), ui = useUi();
const source = bridge.historyBrowse;
const readOnly = shallowRef<readonly ImageSummary[]>([]), loading = shallowRef(false), failure = shallowRef("");
/* Thumbnails of a read-only project, read straight from its folder; released when the source changes. */
const urls = shallowRef(new Map<string, string>());
function release() { for (const url of urls.value.values()) URL.revokeObjectURL(url); urls.value = new Map(); }
onBeforeUnmount(release);
watch(() => source.value?.live === false ? source.value : null, async browsed => {
  release(); readOnly.value = []; failure.value = "";
  if (!browsed) return;
  loading.value = true;
  try { const rows = await readImages(browsed); if (source.value === browsed) readOnly.value = rows; }
  catch (error) { if (source.value === browsed) failure.value = `读取生图历史失败：${message(error)}`; }
  finally { loading.value = false; }
}, { immediate: true });

const live = computed(() => !!source.value?.live);
const rows = computed(() => !source.value ? [] : live.value ? drawing.historyRows.value : readOnly.value);
const pages = shallowRef(1), confirming = shallowRef("");
watch(() => source.value?.key, () => { pages.value = 1; confirming.value = ""; });
const shown = computed(() => rows.value.slice(0, pages.value * IMAGE_PAGE));
const groups = computed(() => dayGroups(shown.value));
const locked = computed(() => source.value && !source.value.live ? `只读企划：${source.value.reason}` : "");
/** Records this page holds: the restored newest ones, and older pages read back as they are shown. */
const held = computed(() => new Map<string, HistoryRecord>([...view.value.favorites, ...view.value.history].map(r => [r.id, r])));
const favorite = (row: ImageSummary) => view.value.favorites.some(f => f.id === row.id) || (!held.value.has(row.id) && row.favorite);

/* Showing an older page reads its records back (thumbnails and recipes, H3's recall); originals stay on disk until opened. */
watch(shown, list => {
  const from = source.value;
  if (!from) return;
  if (from.live) { const missing = list.filter(r => !held.value.has(r.id)).map(r => r.id); if (missing.length) void drawing.recallHistory(missing).catch(() => {}); return; }
  void readThumbs(from, list);
}, { immediate: true });
async function readThumbs(from: HistorySource, list: readonly ImageSummary[]) {
  for (const row of list) {
    const name = row.thumb ?? row.file;
    if (!name || urls.value.has(row.id)) continue;
    const blob = await from.read(`${recordFolder(row.day)}/${name}`).catch(() => null);
    if (source.value !== from) return;
    if (blob) urls.value = new Map(urls.value).set(row.id, URL.createObjectURL(blob));
  }
}
function thumb(row: ImageSummary) {
  const record = held.value.get(row.id);
  return record ? drawing.url(record, true) : urls.value.get(row.id) ?? null;
}
async function record(row: ImageSummary) {
  if (!held.value.has(row.id)) await drawing.recallHistory([row.id]);
  return [...drawing.snapshot().favorites, ...drawing.snapshot().history].find(r => r.id === row.id) ?? null;
}

const viewer = shallowRef<HTMLDialogElement | null>(null), original = shallowRef<{ url: string; label: string } | null>(null);
function closeViewer() { if (original.value) URL.revokeObjectURL(original.value.url); original.value = null; }
onBeforeUnmount(closeViewer);
async function open(row: ImageSummary) {
  const from = source.value;
  if (!from) return;
  if (!from.live) {
    // A read-only project's record is not merged into this page's IMAGE history: its original opens here.
    const blob = await from.read(`${recordFolder(row.day)}/${row.file ?? row.thumb ?? ""}`).catch(() => null);
    if (!blob) { ui.toast("原图文件已不在", "err"); return; }
    closeViewer();
    original.value = { url: URL.createObjectURL(blob), label: `${row.width}×${row.height}${row.file ? "" : " · 仅缩略图"}` };
    viewer.value?.showModal();
    return;
  }
  const found = await record(row);
  if (!found) { ui.toast("这条记录已读不回来", "err"); return; }
  router.switchWorkspace("image");
  drawing.show(found, true);
  navigation.leave();
}
const { refill } = useRefill();
/** A read-only project's recipe and reference images are read from its own folder; the live target's go through IMAGE. */
async function refillRow(row: ImageSummary, board: "current" | "new") {
  const from = source.value;
  if (!from) return;
  const done = from.live
    ? await refill(async () => { const found = await record(row); if (!found) throw new Error("这条记录已读不回来"); return found.params; }, board)
    : await refill(() => readRecipe(from, row), board, id => readHistoryReference(from, id));
  if (done) navigation.leave();
}
async function toggleFavorite(row: ImageSummary) {
  if (locked.value) return;
  const found = await record(row);
  if (found) await drawing.toggleFavorite(found);
}
function remove(row: ImageSummary) {
  if (locked.value) return;
  if (confirming.value !== row.id) { confirming.value = row.id; return; }
  confirming.value = "";
  drawing.remove(row.id);
}
</script>

<template>
  <section class="nav-images" aria-label="生图历史">
    <p v-if="!source" class="nav-note">{{ bridge.historyTarget.value.issue || "历史不写盘，没有可浏览的历史。" }}</p>
    <template v-else>
      <p class="nav-source" :title="source.label"><AppIcon :name="source.live ? 'i-folder' : 'i-lock'" />{{ source.label }}<span class="mono">{{ rows.length }} 张</span></p>
      <p v-if="locked" class="nav-note">{{ locked }}</p>
      <p v-if="loading" class="nav-note">正在读取…</p>
      <p v-else-if="failure" class="nav-note is-error">{{ failure }}</p>
      <p v-else-if="!rows.length" class="nav-note">还没有写入的生图记录</p>
      <div v-else class="nav-scroll">
        <section v-for="group in groups" :key="group.day" class="nav-day" :aria-label="group.label">
          <h3 class="nav-day-label mono">{{ group.label }}</h3>
          <div class="nav-grid">
            <div v-for="row in group.rows" :key="row.id" class="nav-tile" :data-id="row.id">
              <button type="button" class="nav-thumb" :aria-label="`查看 ${row.prompt || row.id}`" :title="row.prompt || `${row.width}×${row.height}`" @click="open(row)">
                <img v-if="thumb(row)" :src="thumb(row)!" alt="" loading="lazy" decoding="async" />
              </button>
              <!-- Tile actions: refill (parameters only, never generates), favorite, delete. -->
              <div class="nav-tile-actions">
                <RefillMenu :id="`navRefill-${row.id}`" @choose="refillRow(row, $event)" />
                <button type="button" class="nav-act" :class="{ 'is-on': favorite(row) }" :aria-pressed="favorite(row)" :disabled="!!locked"
                  :aria-label="favorite(row) ? '取消收藏' : '收藏'" :title="locked || (favorite(row) ? '取消收藏' : '收藏')" @click="toggleFavorite(row)"><AppIcon name="i-star" /></button>
                <button type="button" class="nav-act nav-act-delete" :class="{ 'is-confirming': confirming === row.id }" :disabled="!!locked"
                  :aria-label="confirming === row.id ? '确认删除' : '删除'" :title="locked || (confirming === row.id ? '再次点击删除' : '删除')"
                  @click="remove(row)" @blur="confirming === row.id && (confirming = '')"><template v-if="confirming === row.id">删除</template><AppIcon v-else name="i-trash" /></button>
              </div>
            </div>
          </div>
        </section>
        <button v-if="shown.length < rows.length" type="button" class="btn btn-sm btn-quiet nav-more" @click="pages++">加载更早的 {{ Math.min(IMAGE_PAGE, rows.length - shown.length) }} 张</button>
      </div>
    </template>
    <dialog ref="viewer" class="nav-viewer" aria-label="原图" @close="closeViewer" @keydown.esc.stop @click.self="viewer?.close()">
      <template v-if="original">
        <img :src="original.url" alt="原图" />
        <p class="mono">{{ original.label }} · 只读</p>
      </template>
      <button type="button" class="ibtn nav-viewer-x" aria-label="关闭" @click="viewer?.close()"><AppIcon name="i-close" /></button>
    </dialog>
  </section>
</template>

<style scoped>
.nav-images { display: flex; flex: 1; flex-direction: column; gap: var(--sp-2); min-height: 0; padding: var(--sp-2); }
.nav-source { display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-1); overflow: hidden; color: var(--fg-3); font-size: var(--fz-xs); white-space: nowrap; --ico: var(--ico-sm); }
.nav-source .mono { margin-left: auto; color: var(--fg-4); }
.nav-note { padding: 0 var(--sp-1); color: var(--fg-3); font-size: var(--fz-xs); }
.nav-note.is-error { color: var(--err); }
.nav-scroll { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.nav-day + .nav-day { margin-top: var(--sp-3); }
.nav-day-label { margin: 0 0 var(--sp-1); padding: 0 var(--sp-1); color: var(--fg-4); font-weight: var(--fw-regular); }
.nav-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: var(--sp-1); }
.nav-tile { position: relative; aspect-ratio: 1; overflow: hidden; background: var(--ghost-tile-bg); border-radius: var(--r2); }
.nav-thumb { display: block; width: 100%; height: 100%; }
.nav-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.nav-thumb:focus-visible { outline: 2px solid var(--focus-line); outline-offset: -2px; border-radius: var(--r2); }
.nav-tile-actions { position: absolute; top: 4px; right: 4px; display: flex; gap: 2px; opacity: 0; transition: opacity var(--t1) var(--e); }
.nav-tile:is(:hover, :focus-within) .nav-tile-actions, .nav-tile-actions:has(.is-confirming) { opacity: 1; }
.nav-act { display: grid; place-items: center; min-width: 24px; height: 24px; padding: 0 4px; color: var(--media-ink); font-size: var(--fz-2xs); background: color-mix(in srgb, var(--media-shade) 55%, transparent); border-radius: 6px; --ico: var(--ico-xs); }
.nav-act.is-on { color: var(--media-accent); }
.nav-act.is-confirming { color: var(--media-ink); background: var(--err); font-weight: var(--fw-semibold); }
.nav-act:disabled { opacity: .5; cursor: not-allowed; }
.nav-more { width: 100%; margin-top: var(--sp-3); justify-content: center; }
.nav-viewer { max-width: calc(100vw - 32px); max-height: calc(100dvh - 32px); padding: var(--sp-3); color: var(--fg); background: var(--raised); border: 1px solid var(--line-2); border-radius: var(--r4); box-shadow: var(--sh-3); }
.nav-viewer::backdrop { background: var(--lightbox-bg); }
.nav-viewer img { display: block; max-width: calc(100vw - 64px); max-height: calc(100dvh - 104px); object-fit: contain; background: var(--image-checker); border-radius: var(--r2); }
.nav-viewer p { margin-top: var(--sp-2); color: var(--fg-3); }
.nav-viewer-x { position: absolute; top: var(--sp-2); right: var(--sp-2); }
@media (pointer: coarse) { .nav-tile-actions { opacity: 1; } }
</style>
