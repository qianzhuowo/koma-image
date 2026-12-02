import { createApp } from "vue";
import App from "./App.vue";
import { createApplicationServices } from "../services/application.ts";
import { servicesKey } from "./services.ts";
import { names } from "../storage/names.ts";
import { readRuntime } from "../config/runtime.ts";
import { isDesktop, loadDesktopFetch } from "../desktop/fetch.ts";
import { loadKeychainStore } from "../desktop/credentials.ts";

const desktop = isDesktop();
const keychain = desktop ? await loadKeychainStore() : undefined;
if (keychain?.discarded)
  console.warn("系统钥匙串无法解密已保存的 Key，原文件已另存，请重新填写 Key");
const services = createApplicationServices({
  local: readRuntime(document),
  fetch: desktop ? await loadDesktopFetch() : undefined,
  credentials: keychain?.store,
  storage: localStorage,
  indexedDB,
  locks: navigator.locks,
  events: window,
  channel:
    typeof BroadcastChannel === "function"
      ? new BroadcastChannel(names.sync)
      : undefined,
});
// A single shared lease precedes all database initialization, outside KeepAlive.
try {
  await services.start();
} catch {
  console.error("本地数据初始化失败，业务写入已暂停");
}
const app = createApp(App);
app.provide(servicesKey, services);
app.onUnmount(() => {
  void services.dispose();
});
app.mount(document.body);
const leaving = (event: PageTransitionEvent) => {
  if (!event.persisted)
    void services.data
      .export(async () => {})
      .catch(() => {})
      .finally(() => services.dispose());
};
window.addEventListener("pagehide", leaving);
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    window.removeEventListener("pagehide", leaving);
    app.unmount();
  });
