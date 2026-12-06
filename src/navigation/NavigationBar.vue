<script setup lang="ts">
import { computed, nextTick, shallowRef, watch } from "vue";
import type { Component } from "vue";
import AppIcon from "../shared/AppIcon.vue";
import { useShell } from "../app/shell";
import { useNavigation } from "./service.ts";
import { SIDEBAR_WIDTH, ACTIVITY_WIDTH, sidebarViewInfo, sidebarViews } from "./state.ts";
import type { SidebarView } from "./state.ts";
import WorkspacesView from "./WorkspacesView.vue";
import ExplorerView from "./ExplorerView.vue";
import ConversationsView from "./ConversationsView.vue";
import ImagesView from "./ImagesView.vue";

const navigation = useNavigation(), { router } = useShell();
const views: Record<SidebarView, Component> = { workspaces: WorkspacesView, explorer: ExplorerView, conversations: ConversationsView, images: ImagesView };
const floating = navigation.floating, info = sidebarViewInfo;
const title = computed(() => info[navigation.view.value].name);
const panel = shallowRef<HTMLElement | null>(null);
const pressed = (view: SidebarView) => navigation.shown.value && navigation.view.value === view;
/* The drawer takes focus when it opens and gives it back to the brand island when it closes. */
watch(() => floating.value && navigation.drawer.value, async (open, was) => {
  const inside = !!panel.value?.contains(document.activeElement);
  await nextTick();
  if (open) panel.value?.querySelector<HTMLElement>("[aria-pressed='true']")?.focus({ preventScroll: true });
  else if (was && inside) [...document.querySelectorAll<HTMLElement>(".brand-button[aria-controls='navigationSidebar']")].find(b => b.getClientRects().length)?.focus({ preventScroll: true });
});
function settings() { navigation.close(); router.openOverlay("settings"); }

let dragging: { id: number } | null = null;
function down(event: PointerEvent) {
  if (event.button !== 0) return;
  dragging = { id: event.pointerId };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  event.preventDefault();
}
function move(event: PointerEvent) { if (dragging?.id === event.pointerId) navigation.resize(event.clientX - ACTIVITY_WIDTH); }
function up(event: PointerEvent) {
  if (dragging?.id !== event.pointerId) return;
  dragging = null;
  navigation.resize(event.clientX - ACTIVITY_WIDTH, true);
}
function keys(event: KeyboardEvent) {
  const step = event.shiftKey ? 64 : 16, width = navigation.width.value;
  const next = event.key === "ArrowLeft" ? width - step : event.key === "ArrowRight" ? width + step : event.key === "Home" ? SIDEBAR_WIDTH.min : event.key === "End" ? SIDEBAR_WIDTH.max : null;
  if (next === null) return;
  event.preventDefault();
  navigation.resize(next, true);
}
</script>

<template>
  <nav v-if="!floating" class="activity-bar" aria-label="活动栏">
    <button v-for="view in sidebarViews" :key="view" type="button" class="activity-item" :aria-pressed="pressed(view)" :aria-label="info[view].name" :title="pressed(view) ? `${info[view].name} · 再次点击收起（Ctrl+B）` : info[view].name" @click="navigation.press(view)"><AppIcon :name="info[view].icon" /></button>
  </nav>
  <div v-if="floating && navigation.drawer.value" class="nav-scrim" aria-hidden="true" @click="navigation.close()"></div>
  <aside v-show="navigation.shown.value" id="navigationSidebar" ref="panel" class="nav-sidebar" :class="{ 'is-drawer': floating }"
    :style="floating ? undefined : { width: `${navigation.width.value}px` }" :aria-label="`导航侧栏 · ${title}`" @keydown.esc.stop="navigation.close()">
    <header class="nav-head">
      <div v-if="floating" class="nav-tabs" role="group" aria-label="活动栏">
        <button v-for="view in sidebarViews" :key="view" type="button" class="activity-item" :aria-pressed="pressed(view)" :aria-label="info[view].name" :title="info[view].name" @click="navigation.press(view)"><AppIcon :name="info[view].icon" /></button>
      </div>
      <h2 class="nav-title">{{ title }}</h2>
      <button type="button" class="ibtn" aria-label="收起导航侧栏" title="收起 · Ctrl+B" @click="navigation.close()"><AppIcon name="i-close" /></button>
    </header>
    <div class="nav-body">
      <KeepAlive><component :is="views[navigation.view.value]" v-if="navigation.shown.value" :key="navigation.view.value" /></KeepAlive>
    </div>
    <footer v-if="floating" class="nav-foot">
      <button type="button" class="btn btn-sm btn-quiet nav-settings" @click="settings"><AppIcon name="i-settings" />设置</button>
    </footer>
    <div v-if="!floating" class="nav-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-label="调整导航侧栏宽度"
      :aria-valuemin="SIDEBAR_WIDTH.min" :aria-valuemax="SIDEBAR_WIDTH.max" :aria-valuenow="navigation.width.value"
      @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @keydown="keys"></div>
  </aside>
</template>

<style scoped>
.activity-bar { position: fixed; top: 0; bottom: 0; left: 0; z-index: calc(var(--z-sticky) + 2); display: flex; flex-direction: column; align-items: center; gap: var(--sp-1); width: 48px; padding: var(--sp-2) 0; background: var(--chrome); border-right: 1px solid var(--line); }
.activity-item { position: relative; display: grid; place-items: center; width: 40px; height: 40px; color: var(--fg-3); border-radius: var(--r2); transition: color var(--t1) var(--e), background var(--t1) var(--e); --ico: var(--ico-md); }
.activity-item:hover { color: var(--fg); background: var(--hover); }
.activity-item[aria-pressed="true"] { color: var(--nav-active-ink); background: var(--nav-active-bg); box-shadow: var(--nav-active-shadow); }
.activity-bar .activity-item[aria-pressed="true"]::before { position: absolute; top: 10px; bottom: 10px; left: -4px; width: 2px; background: var(--a); border-radius: 1px; content: ""; }
.activity-item:focus-visible { outline: 1px solid var(--focus-line); outline-offset: -1px; }
.nav-sidebar { position: fixed; top: 0; bottom: 0; left: 48px; z-index: calc(var(--z-sticky) + 2); display: flex; flex-direction: column; min-width: 0; color: var(--fg); background: var(--chrome); border-right: 1px solid var(--line); }
.nav-sidebar.is-drawer { top: max(8px, env(safe-area-inset-top)); bottom: max(8px, env(safe-area-inset-bottom)); left: max(8px, env(safe-area-inset-left)); z-index: var(--z-scrim); width: min(360px, calc(100vw - 16px)); border: 1px solid var(--line-2); border-radius: 16px; box-shadow: var(--sh-3); animation: nav-drawer-in var(--t2) var(--e-out); }
.nav-scrim { position: fixed; inset: 0; z-index: var(--z-scrim); background: color-mix(in srgb, var(--scrim) 56%, transparent); }
.nav-head { display: flex; flex: none; align-items: center; gap: var(--sp-2); min-height: 48px; padding: var(--sp-2) var(--sp-2) var(--sp-2) var(--sp-4); border-bottom: 1px solid var(--line); }
.is-drawer .nav-head { flex-wrap: wrap; padding-left: var(--sp-2); }
.nav-tabs { display: flex; gap: var(--sp-1); }
.is-drawer .nav-title { order: 1; flex-basis: 100%; padding: 0 var(--sp-2); }
.nav-title { flex: 1; margin: 0; overflow: hidden; color: var(--fg-2); font-size: var(--fz-sm); font-weight: var(--fw-semibold); text-overflow: ellipsis; white-space: nowrap; }
.is-drawer .nav-head > .ibtn { margin-left: auto; }
.nav-body { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; }
.nav-foot { flex: none; padding: var(--sp-2); border-top: 1px solid var(--line); }
.nav-settings { gap: var(--sp-2); width: 100%; justify-content: flex-start; }
.nav-resize { position: absolute; top: 0; right: -3px; bottom: 0; width: 6px; cursor: col-resize; touch-action: none; }
.nav-resize:hover, .nav-resize:focus-visible { background: color-mix(in srgb, var(--a) 40%, transparent); outline: none; }
@keyframes nav-drawer-in { from { opacity: 0; transform: translateX(-8px); } }
@media (prefers-reduced-motion: reduce) { .nav-sidebar.is-drawer { animation: none; } }
</style>
