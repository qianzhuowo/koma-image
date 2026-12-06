<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import AppIcon from "../shared/AppIcon.vue";
import { useAsk } from "../app/ask.ts";
import { useBridge } from "../app/bridge.ts";
import { message, useUi } from "../app/ui.ts";
import type { AskSummary } from "../ask/history-files.ts";
import { useNavigation } from "./service.ts";
import { CONVERSATION_PAGE, matchTitle, pageOf } from "./state.ts";
import { readConversations } from "./history-lists.ts";

const ask = useAsk(), bridge = useBridge(), navigation = useNavigation(), ui = useUi();
const source = bridge.historyBrowse;
/* A read-only project is read once per source; the live target's list is ASK's own copy of the index. */
const readOnly = shallowRef<readonly AskSummary[]>([]), loading = shallowRef(false), failure = shallowRef("");
watch(() => source.value?.live === false ? source.value : null, async browsed => {
  readOnly.value = []; failure.value = "";
  if (!browsed) return;
  loading.value = true;
  try { const rows = await readConversations(browsed); if (source.value === browsed) readOnly.value = rows; }
  catch (error) { if (source.value === browsed) failure.value = `读取历史失败：${message(error)}`; }
  finally { loading.value = false; }
}, { immediate: true });
const rows = computed(() => !source.value ? [] : source.value.live ? ask.historySummaries.value : readOnly.value);
const query = shallowRef(""), page = shallowRef(0), confirming = shallowRef("");
watch([query, () => source.value?.key], () => { page.value = 0; confirming.value = ""; });
const matched = computed(() => matchTitle(rows.value, query.value));
const shown = computed(() => pageOf(matched.value, page.value, CONVERSATION_PAGE));
const locked = computed(() => source.value && !source.value.live ? `只读企划：${source.value.reason}` : "");
const time = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

async function open(row: AskSummary) {
  const from = source.value;
  if (!from) return;
  if (!await ask.openConversation(row.id, from.live ? undefined : from)) return;
  ask.show();
  navigation.leave();
}
async function remove(row: AskSummary) {
  if (locked.value) return;
  if (confirming.value !== row.id) { confirming.value = row.id; return; }
  confirming.value = "";
  await ask.deleteConversation(row.id);
  ui.toast("已删除历史对话", "ok");
}
</script>

<template>
  <section class="nav-history" aria-label="历史对话">
    <p v-if="!source" class="nav-note">{{ bridge.historyTarget.value.issue || "历史不写盘，没有可浏览的历史。" }}</p>
    <template v-else>
      <p class="nav-source" :title="source.label"><AppIcon :name="source.live ? 'i-folder' : 'i-lock'" />{{ source.label }}</p>
      <p v-if="locked" class="nav-note">{{ locked }}</p>
      <input v-model="query" class="nav-search" type="search" placeholder="搜索标题" aria-label="搜索历史对话标题" />
      <p v-if="loading" class="nav-note">正在读取…</p>
      <p v-else-if="failure" class="nav-note is-error">{{ failure }}</p>
      <p v-else-if="!matched.length" class="nav-note">{{ query ? "没有匹配的对话" : "还没有写入的历史对话" }}</p>
      <ul v-else class="nav-rows">
        <li v-for="row in shown.rows" :key="row.id" class="nav-row">
          <button type="button" class="nav-open" :title="row.title" @click="open(row)">
            <b>{{ row.title || "未命名对话" }}</b>
            <small><span class="mono">{{ time.format(row.updatedAt) }}</span> · <span class="mono">{{ row.messages }}</span> 条消息<template v-if="row.model"> · {{ row.model }}</template></small>
          </button>
          <button type="button" class="nav-delete" :class="{ 'is-confirming': confirming === row.id }" :disabled="!!locked"
            :aria-label="confirming === row.id ? `确认删除 ${row.title}` : `删除 ${row.title}`" :title="locked || (confirming === row.id ? '再次点击删除' : '删除')"
            @click="remove(row)" @blur="confirming === row.id && (confirming = '')">
            <template v-if="confirming === row.id">删除</template><AppIcon v-else name="i-trash" />
          </button>
        </li>
      </ul>
      <footer v-if="shown.pages > 1" class="nav-pager">
        <button type="button" class="ibtn" aria-label="上一页" :disabled="shown.page === 0" @click="page = shown.page - 1"><AppIcon name="i-back" /></button>
        <span class="mono">{{ shown.page + 1 }} / {{ shown.pages }}</span>
        <button type="button" class="ibtn nav-next" aria-label="下一页" :disabled="shown.page >= shown.pages - 1" @click="page = shown.page + 1"><AppIcon name="i-back" /></button>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.nav-history { display: flex; flex: 1; flex-direction: column; gap: var(--sp-2); min-height: 0; padding: var(--sp-2); }
.nav-source { display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-1); overflow: hidden; color: var(--fg-3); font-size: var(--fz-xs); text-overflow: ellipsis; white-space: nowrap; --ico: var(--ico-sm); }
.nav-note { padding: 0 var(--sp-1); color: var(--fg-3); font-size: var(--fz-xs); }
.nav-note.is-error { color: var(--err); }
.nav-search { flex: none; width: 100%; }
.nav-rows { flex: 1; min-height: 0; margin: 0; padding: 0; overflow: auto; list-style: none; overscroll-behavior: contain; scrollbar-width: thin; }
.nav-row { position: relative; display: flex; align-items: center; border-radius: var(--r3); }
.nav-row:hover { background: var(--hover); }
.nav-open { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; padding: 7px var(--sp-2); text-align: left; border-radius: var(--r3); }
.nav-open:focus-visible, .nav-delete:focus-visible { outline: 1px solid var(--focus-line); outline-offset: -1px; }
.nav-open b { overflow: hidden; color: var(--fg); font-weight: var(--fw-medium); text-overflow: ellipsis; white-space: nowrap; }
.nav-open small { overflow: hidden; color: var(--fg-4); font-size: var(--fz-2xs); text-overflow: ellipsis; white-space: nowrap; }
.nav-delete { display: grid; flex: none; place-items: center; min-width: 32px; height: 32px; margin-right: var(--sp-1); padding: 0 var(--sp-2); color: var(--fg-3); font-size: var(--fz-xs); border-radius: var(--r2); opacity: 0; --ico: var(--ico-sm); }
.nav-row:is(:hover, :focus-within) .nav-delete, .nav-delete.is-confirming { opacity: 1; }
.nav-delete:hover:not(:disabled) { color: var(--err); background: var(--err-dim); }
.nav-delete.is-confirming { color: var(--err); background: var(--err-dim); font-weight: var(--fw-semibold); }
.nav-delete:disabled { color: var(--fg-4); cursor: not-allowed; }
.nav-pager { display: flex; flex: none; align-items: center; justify-content: center; gap: var(--sp-3); color: var(--fg-3); }
.nav-next :deep(.ico) { transform: scaleX(-1); }
@media (pointer: coarse) { .nav-delete { opacity: 1; } }
</style>
