<script setup lang="ts">
import { defineAsyncComponent, provide, shallowRef, onScopeDispose, watch } from "vue";
import type { Component, ShallowRef } from "vue";
import { createPhotopea } from "../services/photopea.ts";
import { photopeaKey } from "./photopea.ts";
import AnnotationReview from "../shared/annotations/AnnotationReview.vue";
import { createAnnotations } from "../services/annotations.ts";
import { annotationsKey } from "./annotations.ts";
import { createRouter } from "./router";
import { createShell, shellKey } from "./shell";
import { setTileWavesPaused } from "../native/tile-wave.ts";
import { usePresentation } from "./presentation";
import HomeWorkspace from "../home/HomeWorkspace.vue";
import type { HomeActivity } from "../home/derive.ts";
import { createHomeNavigation, homeNavigationKey } from "../home/navigation.ts";
import ImageWorkspace from "../workspaces/image/ImageWorkspace.vue";
import ChatWorkspace from "../workspaces/chat/ChatWorkspace.vue";
import TagsWorkspace from "../workspaces/tags/TagsWorkspace.vue";
import EditWorkspace from "../workspaces/edit/EditWorkspace.vue";
import SpritesWorkspace from "../sprites/SpritesWorkspace.vue";
import { createSprites } from "../sprites/service.ts";
import { spritesKey } from "./sprites.ts";
import ConfirmSheet from "../shared/ConfirmSheet.vue";
import CompactLayoutNotice from "./CompactLayoutNotice.vue";
import ToastList from "../shared/ToastList.vue";
import ModelLogos from "../shared/ModelLogos.vue";
import IconSymbols from "../shared/IconSymbols.vue";
import { createUi, uiKey } from "./ui";
import { createTheme, themeKey } from "./theme";
import { createAskPresentation, askPresentationKey } from "../ask/presentation.ts";
import AskDrawer from "../ask/retrospect/RetrospectHost.vue";
import NavigationBar from "../navigation/NavigationBar.vue";
import { createNavigation, navigationKey } from "../navigation/service.ts";
import { createAsk } from "../ask/service";
import { askKey } from "./ask";
import { createBridge } from "../bridge/service";
import { createSlates } from "../slate/service";
import { slateKey } from "./slate";
import { bridgeKey } from "./bridge";
import { createHome } from "../home/service.ts";
import { homeKey } from "./home.ts";

import { useServices } from "./services";
import { createDrawing } from "../services/drawing";
import { createChat } from "../services/chat";
import { createEditor } from "../services/editor";
import { editorKey } from "./editor";
import { chatKey } from "./chat";
import { drawingKey } from "./drawing";
const router = createRouter();
const shell = createShell(router);
provide(shellKey, shell);
const ui = createUi();
provide(uiKey, ui);
const services = useServices();
provide(themeKey, createTheme(services.preferences));
const drawing = createDrawing(services, ui, router);
const chat = createChat(services, ui);
provide(chatKey, chat);
const editor = createEditor(services, ui, router, drawing, chat);
provide(editorKey, editor);
onScopeDispose(() => editor.dispose());
onScopeDispose(() => chat.dispose());
provide(drawingKey, drawing);
onScopeDispose(() => drawing.dispose());
const slates = createSlates(services, drawing, editor);
provide(slateKey, slates);
onScopeDispose(() => { void slates.dispose(); });
const home = createHome({ services, drawing, chat, editor, slates, router, onError: error => console.warn("HOME 本机数据暂不可用", error) });
provide(homeKey, home);
provide(homeNavigationKey, createHomeNavigation({ router, home, drawing, chat, editor, ui }));
onScopeDispose(() => { void home.dispose(); });
const photopea=createPhotopea();
provide(photopeaKey,photopea);
watch(() => !shell.workspaceVisible.value || !!photopea.task.value, setTileWavesPaused, { immediate: true, flush: 'sync' });
onScopeDispose(() => setTileWavesPaused(true));
const ask = createAsk({ services, router, drawing, chat, ui, slates, home, editor, photopea });
provide(askKey, ask);
watch(photopea.task,task=>{if(task)ask.hide();});
onScopeDispose(router.guard((previous,next)=>{
  if(photopea.task.value && previous.workspace!==next.workspace){ui.toast('请先返回，保留高级编辑现场');return false;}return true;
}));
const PhotopeaPanel=defineAsyncComponent(()=>import("../overlays/PhotopeaPanel.vue"));
const annotations = createAnnotations({ ask, editor, chat, router });
provide(annotationsKey, annotations);
onScopeDispose(() => annotations.dispose());
const askPresentation = createAskPresentation(ask, router, services.preferences);
provide(askPresentationKey, askPresentation);
provide(navigationKey, createNavigation({ router, preferences: services.preferences, presentation: askPresentation, hideAsk: () => ask.hide() }));
function syncHomeActivity() {
  const plan = ask.draftPlan.value, activity: HomeActivity[] = [];
  if (plan?.changes.length || plan?.newBoardName || plan?.handoff) {
    const line = plan.workspace === 'image' && plan.boardId ? `image:${plan.boardId}` as const
      : plan.workspace === 'chat' && plan.conversationId ? `chat:${plan.conversationId}` as const : null;
    if (line) activity.push({ line, kind: 'draft', text: '草稿待确认' });
  }
  for (const pending of editor.pendingEdits()) {
    const line = ("edit:" + pending.boardId) as HomeActivity["line"];
    if (pending.mask) activity.push({ line, kind: 'mask', text: '蒙版未重绘' });
    if (pending.photopea) activity.push({ line, kind: 'photopea', text: '高级编辑未应用' });
  }
  home.updateActivity(activity);
}
watch(ask.draftPlan, syncHomeActivity, { immediate: true });
onScopeDispose(editor.subscribe(syncHomeActivity));
onScopeDispose(() => ask.dispose());
const bridge = createBridge({ services, ask, drawing, router, ui, slates });
provide(bridgeKey, bridge);
onScopeDispose(() => { void bridge.dispose(); });
const sprites = createSprites({ services, drawing, bridge, ui });
provide(spritesKey, sprites);
onScopeDispose(() => sprites.dispose());
usePresentation(shell, ui);
const editCreated = shallowRef(router.route.value.workspace === "edit");
watch(() => router.route.value.workspace, w => { if (w === "edit") editCreated.value = true; });
const SettingsOverlay: ShallowRef<Component | null> = shallowRef(null);
const SlatePanel = defineAsyncComponent(() => import("../slate/SlatePanel.vue"));
const ProjectPanel = defineAsyncComponent(() => import('../bridge/project/ProjectPanel.vue'));
let settingsLoading = false, disposed = false;
let settingsRequest: Promise<{ default: Component }> | undefined;
onScopeDispose(() => { disposed = true; });
watch(() => router.route.value.overlay, async overlay => {
  if (overlay !== "settings" || SettingsOverlay.value || settingsLoading) return;
  settingsLoading = true;
  try {
    // Keep a rejected request too: retrying Vite's cached CSS preload can skip
    // the failed stylesheet and mount an unstyled dialog on the next attempt.
    const module = await (settingsRequest ??= import("../overlays/SettingsOverlay.vue"));
    if (!disposed) SettingsOverlay.value = module.default;
  } catch (error) {
    if (disposed) return;
    console.warn("设置界面加载失败", error);
    if (router.route.value.overlay === "settings") {
      // A rebuild can remove the chunk still referenced by this document.
      // Never auto-refresh: EDIT and uncollected ASK work live only in this page.
      router.closeOverlay();
      ui.toast("设置资源加载失败，可能是页面已更新或网络中断。请先保存当前工作，再刷新页面。", "err");
    }
  } finally {
    settingsLoading = false;
  }
}, { immediate: true });
// Stable workspace keys, regardless of overlay or query ticket. Components stay non-reactive.
const workspaces = {
  home: HomeWorkspace,
  image: ImageWorkspace,
  chat: ChatWorkspace,
  sprites: SpritesWorkspace,
  tags: TagsWorkspace,
};
</script>
<template>
  <IconSymbols />
  <NavigationBar />
  <KeepAlive :max="5">
    <component
      v-if="router.route.value.workspace !== 'edit'"
      :is="workspaces[router.route.value.workspace]"
      :key="router.route.value.workspace"
    />
  </KeepAlive>
  <AskDrawer />
  <AnnotationReview v-if="annotations.review.value" />
  <SlatePanel v-if="slates.visible.value" />
  <ProjectPanel v-if="bridge.projectOpen.value" />
  <component :is="SettingsOverlay" v-if="SettingsOverlay" />
  <!-- Keep the iframe in place: KeepAlive DOM moves would reload Photopea. -->
  <EditWorkspace v-if="editCreated" v-show="router.route.value.workspace === 'edit'" />
  <PhotopeaPanel v-if="photopea.created.value" v-show="!!photopea.task.value" :start="photopea.task.value" :title="photopea.task.value?.title ?? 'Photopea'" @close="photopea.task.value && photopea.close(photopea.task.value.id)" />
  <ConfirmSheet />
  <CompactLayoutNotice />
  <ToastList />
  <ModelLogos />
</template>
