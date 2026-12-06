<script setup lang="ts">
import { computed } from "vue";
import { useAsk } from "../app/ask.ts";
import { useDrawing } from "../app/drawing.ts";
import { useShell } from "../app/shell.ts";
import { useUi } from "../app/ui.ts";
import AppIcon from "../shared/AppIcon.vue";
import RefillMenu from "../workspaces/image/RefillMenu.vue";
import { useRefill } from "../workspaces/image/use-refill.ts";
import { activityTime } from "./pictures.ts";

/** 继续 also offers the newest history conversation and IMAGE record of the history target, opened the way the side bar opens them. */
const ask = useAsk(), { drawing, view } = useDrawing(), { router } = useShell(), ui = useUi(), { refill } = useRefill();
const conversation = computed(() => ask.historySummaries.value[0] ?? null);
const row = computed(() => drawing.historyRows.value[0] ?? null);
const record = computed(() => row.value ? [...view.value.history, ...view.value.favorites].find(r => r.id === row.value!.id) ?? null : null);
const shown = computed(() => !!conversation.value || !!row.value);
async function openConversation() {
  const c = conversation.value;
  if (c && await ask.openConversation(c.id)) ask.show();
}
async function held() {
  const r = row.value;
  if (!r) return null;
  if (!record.value) await drawing.recallHistory([r.id]);
  return [...drawing.snapshot().history, ...drawing.snapshot().favorites].find(x => x.id === r.id) ?? null;
}
async function openRecord() {
  const found = await held();
  if (!found) { ui.toast("这条记录已读不回来", "err"); return; }
  router.switchWorkspace("image");
  drawing.show(found, true);
}
function refillRecord(board: "current" | "new") {
  return refill(async () => { const found = await held(); if (!found) throw new Error("这条记录已读不回来"); return found.params; }, board);
}
</script>
<template>
  <div v-if="shown" class="home-resume" role="group" aria-label="接着上次">
    <button v-if="conversation" class="home-resume-item" type="button" :title="conversation.title" :aria-label="`打开最近对话 · ${conversation.title || '未命名对话'}`" @click="openConversation">
      <AppIcon name="i-chat" /><span>{{ conversation.title || "未命名对话" }}</span><small>{{ activityTime(conversation.updatedAt) }}</small>
    </button>
    <div v-if="row" class="home-resume-record">
      <button class="home-resume-item" type="button" :title="row.prompt" :aria-label="`打开最近生图 · ${row.prompt || row.id}`" @click="openRecord">
        <img v-if="record" :src="drawing.url(record, true)" alt="" /><AppIcon v-else name="i-history" /><span>{{ row.prompt || `${row.width}×${row.height}` }}</span><small>{{ activityTime(row.createdAt) }}</small>
      </button>
      <RefillMenu id="homeRefill" @choose="refillRecord" />
    </div>
  </div>
</template>
<style scoped>
.home-resume { display: grid; gap: 2px; min-width: 0; }
.home-resume-record { display: flex; align-items: center; gap: var(--sp-1); min-width: 0; }
.home-resume-item { display: flex; flex: 1; align-items: center; gap: var(--sp-2); min-width: 0; height: 28px; padding: 0 var(--sp-1); color: var(--fg-3); font-size: var(--fz-xs); text-align: left; border-radius: var(--r2); --ico: var(--ico-xs); }
.home-resume-item:hover { color: var(--fg); background: var(--hover); }
.home-resume-item:focus-visible { outline: 1px solid var(--focus-line); outline-offset: -1px; }
.home-resume-item img { flex: none; width: 20px; height: 20px; object-fit: cover; border-radius: var(--r1); }
.home-resume-item span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.home-resume-item small { flex: none; color: var(--fg-4); font-size: var(--fz-2xs); }
</style>
