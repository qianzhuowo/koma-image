<script setup lang="ts">
import { shallowRef } from "vue";
import { useAsk } from "../app/ask";
import { message, useUi } from "../app/ui";
import AppIcon from "../shared/AppIcon.vue";

/** A reopened conversation last used another connection or model: say so, never switch on its own. */
const ask = useAsk(), ui = useUi(), busy = shallowRef(false);
async function switchOver() {
  busy.value = true;
  try { if (await ask.useSavedConnection()) ui.toast("已切换连接与模型，未发送任何内容", "ok"); }
  catch (error) { ui.toast(message(error), "err"); }
  finally { busy.value = false; }
}
</script>
<template>
  <div v-if="ask.connectionHint.value" class="ask-connection-hint" role="status" aria-label="上次使用的连接">
    <AppIcon name="i-info" />
    <p>
      <span>这段对话上次用的是 <b>{{ ask.connectionHint.value.name || "未命名连接" }}</b> · <b class="mono">{{ ask.connectionHint.value.model || "未记录模型" }}</b></span>
      <small v-if="ask.connectionHint.value.reason === 'connection'">现有连接里找不到它，继续使用当前设置</small>
      <small v-else-if="ask.connectionHint.value.reason === 'model'">该连接没有选用这个模型，继续使用当前设置</small>
    </p>
    <button v-if="ask.connectionHint.value.target" class="btn btn-xs" type="button" :disabled="busy || ask.running.value" @click="switchOver">切换过去</button>
    <button class="btn btn-xs btn-quiet" type="button" :disabled="busy" @click="ask.keepConnection()">{{ ask.connectionHint.value.target ? "保持当前" : "知道了" }}</button>
  </div>
</template>
<style scoped>
.ask-connection-hint { display: flex; align-items: center; gap: var(--sp-2); flex: none; min-width: 0; margin-bottom: var(--sp-2); padding: 6px var(--sp-2); color: var(--fg-2); font-size: var(--fz-xs); background: var(--ask-hover, var(--hover)); border-radius: var(--r2); }
.ask-connection-hint > .ico { flex: none; --ico: var(--ico-xs); color: var(--fg-3); }
.ask-connection-hint p { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; margin: 0; }
.ask-connection-hint p span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ask-connection-hint b { color: var(--fg); font-weight: var(--fw-medium); }
.ask-connection-hint small { color: var(--fg-3); font-size: var(--fz-2xs); }
.ask-connection-hint .btn { flex: none; }
</style>
