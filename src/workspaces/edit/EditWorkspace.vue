<script setup lang="ts">
import EditReferences from "./EditReferences.vue";
import ModelParameterInput from "../../shared/ModelParameterInput.vue";
import EvolutionAction from '../../ask/retrospect/EvolutionAction.vue';
import { evolutionTarget } from '../../domain/evolution-input.ts';
import {
  computed,
  defineAsyncComponent,
  ref,
  shallowRef,
  watch,
  nextTick,
  onMounted,
  onBeforeUnmount,
} from "vue";

import { useEditor } from "../../app/editor";
import { useShell } from "../../app/shell";
import { useAskPresentation } from "../../ask/presentation";
const { fullscreen: askFullscreen, editCanvas: layout, selectCanvasPanel, showTodos } = useAskPresentation();
const coCreate = layout.active;
/* Any compact pane closes version browsing; only a full sheet pauses painting. */
const compactPanel = layout.covered;
const annotations = useAnnotations(), ask = useAsk();
const selection = shallowRef<InstanceType<typeof RegionAnnotator>>();
const selectionHost = shallowRef<AnnotationViewport>();
const annotationToolbar = shallowRef<HTMLElement>();
const sendingSelection = shallowRef(false);
const selecting = computed(() => !!annotations.active.value?.target.inline && annotations.active.value.target.edit?.boardId === editor.session.id && annotations.active.value.target.edit?.versionId === view.value.viewed?.id);
function closeSelection() { if (annotations.active.value?.target.inline) { selection.value?.saveComment(false); annotations.close(); } }
/** CHAT goes to the board's own conversation unless `fresh`; a clean picture there joins as a reference. */
async function sendSelection(action: 'ask' | 'chat', fresh = false) {
  const v=shown.value; if (!v || unsavedPreview.value || sendingSelection.value) return;
  sendingSelection.value=true;
  try {
    selection.value?.saveComment(false);
    if (selecting.value && annotations.active.value!.snapshot.regions.length) { await annotations.act(action, fresh); return; }
    const references = editor.referenceImages();
    if (references.length) {
      if (action==='ask')await ask.prepareEditorImages(v.blob,references);
      else {await chat.prepareEditorImages(v,references,s.value.fields.prompt,fresh?undefined:chatSource.value?.id);router.switchWorkspace('chat');}
    }
    else if (action === 'ask') { await ask.addFiles([new File([v.blob], v.name || '编辑图片.png', {type:v.blob.type})]); ask.show(); }
    else if (!fresh && chatSource.value) await editor.useResult(v.id);
    else {
      const ticket=await createHandoff(services).queue(v.blob,v.name,{recordId:v.recordId,entityKey:v.entity_key});
      const url=new URL(location.href);url.searchParams.set('image',ticket);history.replaceState(history.state,'',url);
      router.switchWorkspace('chat');ui.imageDelivery.value++;
    }
    closeSelection();
  } catch(e) { ui.toast(message(e),'err'); }
  finally { sendingSelection.value=false; }
}
async function annotate(initialTool: AnnotationShape = 'point') {
  if (selecting.value) { selection.value?.choose(initialTool); return; }
  const v=view.value.viewed;if(!v)return;
  saveMask();focusRegion?.cancel();focusTool.value=false;canvas?.setHand(false);syncMaskLock();
  try { await annotations.open({blob:v.blob,name:v.name,recordId:v.recordId,tag:editor.reference(v),workspace:'edit',initialTool,inline:true,edit:{boardId:editor.session.id,versionId:v.id}}); }
  catch(e){ui.toast(message(e),'err');}
}

import { useAsk } from "../../app/ask";
import { useChat } from "../../app/chat";
import { createHandoff } from "../../services/handoff";
import type { AnnotationShape } from "../../domain/region-annotation";
import { compositeKey } from "../../native/inpaint-result.ts";
import { annotationAlignment } from "../../domain/region-annotation";
import type { AnnotationViewport } from "../../native/region-annotator";
import RegionAnnotator from "../../shared/annotations/RegionAnnotator.vue";
import { useAnnotations } from "../../app/annotations.ts";
import { useServices } from "../../app/services";
import { useUi, message } from "../../app/ui";
import type { EditorSession, EditorVersion } from "../../services/editor";
import { modeNames } from "../../services/editor";
import { editorModels } from "../../domain/media.ts";
import { naiEnhancePrompt } from "../../domain/nai-enhance";
import NaiTokenCount from "../../shared/nai/NaiTokenCount.vue";
import { compileNaiPrompt, naiCapabilities, NAI_OFFICIAL_UPSCALE } from "../../domain/nai.ts";
import { editStrengthRange } from "../../domain/nai-parameters.ts";
import { normalizeOptions } from "../../domain/catalog";
import { quoteLabel } from "../../domain/quote";
import { names } from "../../storage/names";
import { createMaskEditor } from "../../native/mask-editor.ts";
import type { MaskEditor } from "../../native/mask-editor.ts";
import { createEditorCanvas } from "../../native/editor-canvas";
import { createEditorToolbar } from "../../native/editor-toolbar";
import { installCanvasSplitter } from "../../native/canvas-splitter";
import { useCanvasSheet } from "../../ask/canvas-sheet";
import CanvasPanelSwitch from "../../shared/ui/CanvasPanelSwitch.vue";
import { useTransientMark } from "../../shared/ui/use-transient-mark";
import { watchTheme } from "../../native/theme-watch";
import BrandButton from "../../shared/BrandButton.vue";
import ThemeToggle from "../../shared/ThemeToggle.vue";
import EditBoards from "./EditBoards.vue";
import { createFocusRegion } from "../../native/focus-region";
import EditToolMode from "./EditToolMode.vue";
import EditViewMenu from "./EditViewMenu.vue";
import EditComparisonTools from "./EditComparisonTools.vue";
import PhotopeaIcon from "../../shared/PhotopeaIcon.vue";
import EnhanceControl from "./EnhanceControl.vue";
import DirectorTools from "./DirectorTools.vue";
import { placeEditorPanel } from "./panels";
import { directorName, directorTools, directorVariantNames } from "../../domain/director-tools";
import AppIcon from "../../shared/AppIcon.vue";
import PopoverMenu from "../../shared/ui/PopoverMenu.vue";
import WalletDisplay from "../../shared/WalletDisplay.vue";
import HighlightInput from "../../shared/HighlightInput.vue";
import { provideNaiComposer } from "../../app/nai-composer";
import ModelField from "../../shared/nai/ModelField.vue";
import NaiPromptOptions from "../../shared/nai/NaiPromptOptions.vue";
import CharactersEditor from "../../shared/nai/CharactersEditor.vue";
import DrawingBottomPanel from "../../shared/nai/DrawingBottomPanel.vue";
import EditorParameters from "../../overlays/EditorParameters.vue";
import EditImageParameters from "./EditImageParameters.vue";
import { usePhotopea } from "../../app/photopea.ts";
const LayerPanel=defineAsyncComponent(()=>import('../../layer/LayerPanel.vue'));
const layerOpen=ref(false), layerStage=shallowRef<HTMLElement|null>(null);
const layerSize=shallowRef<{width:number;height:number}>();
const layerDock = shallowRef<HTMLElement | null>(null);
const layerHeadHome = shallowRef<HTMLElement | null>(null);
const layerHeadFloat = shallowRef<HTMLElement | null>(null);
const layerViewHome = shallowRef<HTMLElement | null>(null);
const layerViewFloat = shallowRef<HTMLElement | null>(null);
const layerRailHost = shallowRef<HTMLElement | null>(null);
const layerEmptyHost = shallowRef<HTMLElement | null>(null);
const layerPeekHost = shallowRef<HTMLElement | null>(null);
const layerPanel = shallowRef<InstanceType<typeof LayerPanel>>();
const layerRail = ref(true);
const layerRailWidth = ref<number | null>(null);
const layerState = shallowRef({ hasProject: false, busy: false });
watch([layerRail, () => layerState.value.hasProject], () => {
  if (layerOpen.value && !coCreate.value) void nextTick(() => canvas?.layout());
});
function toggleLayerRail() {
  layerRail.value = !layerRail.value;
  preference('layerRail', layerRail.value);
}
function clampLayerRailWidth(width: number) {
  return Math.max(228, Math.min(420, Math.round(width)));
}
function startLayerRailResize(e: PointerEvent) {
  if (!dialog.value || !layerRailHost.value || e.button !== 0) return;
  e.preventDefault();
  const handle = e.currentTarget as HTMLElement;
  const startX = e.clientX;
  const startWidth = layerRailHost.value.getBoundingClientRect().width;
  let last = clampLayerRailWidth(startWidth);
  handle.setPointerCapture(e.pointerId);
  dialog.value.dataset.drag = 'on';
  const move = (ev: PointerEvent) => {
    last = clampLayerRailWidth(startWidth - (ev.clientX - startX));
    layerRailWidth.value = last;
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    handle.removeEventListener('lostpointercapture', end);
    delete dialog.value?.dataset.drag;
    preference('layerRailWidth', last);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('lostpointercapture', end);
}
function resetLayerRailWidth() {
  layerRailWidth.value = null;
  preference('layerRailWidth', null);
}
function nudgeLayerRailWidth(e: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || !layerRailHost.value) return;
  e.preventDefault();
  const delta = (e.key === 'ArrowLeft' ? 1 : -1) * (e.shiftKey ? 40 : 12);
  const next = clampLayerRailWidth(layerRailHost.value.getBoundingClientRect().width + delta);
  layerRailWidth.value = next;
  preference('layerRailWidth', next);
}
async function toggleLayer() {
  const opening = !layerOpen.value;
  if(opening) {
    closeSelection(); saveMask(); focusRegion?.cancel(); canvas?.setHand(false);
    if(coCreate.value) {
      if (shown.value) layout.panel.value='context';
      else if (layout.panel.value === 'context') layout.panel.value = null;
    }
  } else if (await layerPanel.value?.readyToClose() === false) return;
  layerOpen.value=opening;
  layerSize.value=undefined;
  if (!opening) layerState.value = { hasProject: false, busy: false };
  void nextTick(()=>canvas?.layout());
}
watch(
  () => layerState.value.hasProject,
  (has, prev) => {
    if (!layerOpen.value) return;
    if (coCreate.value) {
      if (has && !prev) layout.panel.value = 'context';
      else if (!has && layout.panel.value === 'context') layout.panel.value = null;
    }
    void nextTick(() => canvas?.layout());
  },
);
function askScalpel(action?: 'layers' | 'missing') {
  const question = action === 'missing'
    ? '请根据当前缺失部件和说明，从母版原图或正式图层中选底图，提议 SD Layer 补缺失件草稿，写明部件名称和需要补全的遮挡结构。'
    : action === 'layers'
      ? '请根据当前补画部件和说明，从正式图层中选择适合一起补画的图层，提议一份补画底图选择草稿。'
      : '请结合当前补画部件、底图、已选参考图与参考图层的用途，帮我拟一份局部补画说明。';
  ask.show({ question });
}
function locateLayerForm() {
  if (coCreate.value) layout.panel.value = 'context';
  else ask.hide();
}
function sizeLayer(size:{width:number;height:number}) {
  const fit = layerSize.value?.width !== size.width || layerSize.value?.height !== size.height;
  layerSize.value=size; void nextTick(()=>fit ? canvas?.fit() : canvas?.layout());
}
async function layerBackground(source:Blob) {
  layerOpen.value=false;
  try {
    const target=await editor.open('edit',source,'Koma Layer 去背景.png');
    if(!target || editor.session.id!==target.boardId)return;
    editor.setDirectorTool('bg-removal');editor.directorToggle(true);
  } catch(e){ui.toast(message(e),'err');}
}
const photopeaService=usePhotopea();
const { editor, view } = useEditor(),
  { router } = useShell(),
  services = useServices(),
  ui = useUi();
const dialog = shallowRef<HTMLElement | null>(null),
  file = shallowRef<HTMLInputElement | null>(null),
  maskFile = shallowRef<HTMLInputElement | null>(null),
  pop = shallowRef<HTMLElement | null>(null),
  focusHost = shallowRef<HTMLElement | null>(null),
  maskCanvas = shallowRef<HTMLCanvasElement | null>(null),
  elapsed = shallowRef<HTMLElement | null>(null);
watch([()=>view.value.session.id,()=>view.value.open],()=>{layerOpen.value=false;layerSize.value=undefined;});
const boards = shallowRef<InstanceType<typeof EditBoards>>();
const inpaintMode = shallowRef<InstanceType<typeof EditToolMode>>();
const upscaleMode = shallowRef<InstanceType<typeof EditToolMode>>();
const directorPanel = shallowRef<InstanceType<typeof DirectorTools>>();
const bottomPanel = shallowRef<InstanceType<typeof DrawingBottomPanel>>();
const photopea = shallowRef<ReturnType<typeof editor.beginExternalEdit>>();
const formHome = shallowRef<HTMLElement | null>(null), formSide = shallowRef<HTMLElement | null>(null);
const boardHome = shallowRef<HTMLElement | null>(null), boardFloat = shallowRef<HTMLElement | null>(null);
const navHome = shallowRef<HTMLElement | null>(null), navFloat = shallowRef<HTMLElement | null>(null);
const accountHome = shallowRef<HTMLElement | null>(null), accountFloat = shallowRef<HTMLElement | null>(null);
const toolsHome = shallowRef<HTMLElement | null>(null), toolsFloat = shallowRef<HTMLElement | null>(null);
const goHome = shallowRef<HTMLElement | null>(null), goDock = shallowRef<HTMLElement | null>(null);
const askHost = shallowRef<HTMLElement | null>(null), canvasSplitter = shallowRef<HTMLElement | null>(null);
const sheet = shallowRef<HTMLElement | null>(null), canvasStage = shallowRef<HTMLElement | null>(null);
/* Measure the fixed stage: the scroll viewport shrinks above the sheet and must not feed that size back. */
const canvasSheet = useCanvasSheet(layout, { host: dialog, sheet, cover: () => canvasStage.value, open: pane => selectPanel(pane) });
const { mode: sheetMode, stageCovered, switchShown } = canvasSheet;
const canvasPaused = computed(() => sheetMode.value ? !!layout.panel.value && layout.detent.value === 'full' : compactPanel.value);
const switchHome = shallowRef<HTMLElement | null>(null), switchSide = shallowRef<HTMLElement | null>(null);
const versionSlot = shallowRef<HTMLElement | null>(null), versionBrowser = shallowRef<HTMLDialogElement | null>(null), versionBrowserBody = shallowRef<HTMLElement | null>(null);
const versionBrowserOpen = shallowRef(false), versionToggle = shallowRef<HTMLButtonElement | null>(null);
const formTarget = computed(() => coCreate.value ? formSide.value : formHome.value);
const boardTarget = computed(() => coCreate.value ? boardFloat.value : boardHome.value);
const navTarget = computed(() => coCreate.value ? navFloat.value : navHome.value);
const accountTarget = computed(() => coCreate.value ? accountFloat.value : accountHome.value);
const toolsTarget = computed(() => coCreate.value ? toolsFloat.value : toolsHome.value);
const goTarget = computed(() => coCreate.value ? goDock.value : goHome.value);
const switchTarget = computed(() => layout.switchInTray.value ? switchSide.value : switchHome.value);
const versionTarget = computed(() => layout.compact.value ? versionBrowserBody.value : versionSlot.value);
/* The tray keeps the form on screen while it leaves; display:none follows the exit. */
const formShown = computed(() => coCreate.value && layout.shownPanel.value === 'context');
const panelOptions = computed(() => [
  ...(layerOpen.value && !layerState.value.hasProject
    ? []
    : [{ value: 'context', label: layerOpen.value ? '分件' : '表单', icon: layerOpen.value ? 'i-layers' : 'i-menu', controls: 'editorForm' }]),
  { value: 'ask', label: 'ASK', icon: 'i-ask', controls: 'askDrawer' },
]);
watch(askHost, host => { layout.askHost.value = host; });
function selectPanel(panel: 'ask' | 'context') {
  bottomPanel.value?.close();
  selectCanvasPanel(layout, panel);
}
/* Only a user's opening of the version groove animates it in. */
const grooveMotion = useTransientMark();
function toggleVersions() {
  if (coCreate.value && layout.compact.value) versionBrowserOpen.value = !versionBrowserOpen.value;
  else { rail.value = !rail.value; preference('editorRail', rail.value); if (rail.value && coCreate.value) grooveMotion.mark(); }
}
function browseVersion(id: number) { editor.view(id); versionBrowserOpen.value = false; }
watch([versionBrowserOpen, versionBrowser], async ([open, browser]) => {
  await nextTick();
  if (open && versionBrowserOpen.value && browser?.isConnected && !browser.open) browser.showModal();
  else if (!versionBrowserOpen.value) browser?.close();
}, { flush: 'post' });
watch(versionBrowserOpen, async open => {
  if (!open) { await nextTick(); if (coCreate.value && !compactPanel.value) versionToggle.value?.focus({ preventScroll: true }); }
});
watch([coCreate, layout.compact, compactPanel, () => view.value.session.id], () => { versionBrowserOpen.value = false; });
onBeforeUnmount(() => { versionBrowser.value?.close(); layout.askHost.value = null; });

const tab = ref<"prompt" | "negative_prompt">("prompt"),
  brush = ref(64),
  eraser = ref(false),
  focusTool = ref(false),
  undo = ref(false),
  redo = ref(false),
  comparing = ref(false),
  rail = ref(true),
  drop = ref("");
const summaryModel = computed(() => view.value.model?.name ?? '未配置模型');
const summaryModelShort = computed(() => summaryModel.value.replace(/^NAI Diffusion\s+/, ''));
const versionsBeside = computed(() => !layerOpen.value && coCreate.value && !layout.compact.value && rail.value && view.value.session.versions.length > 0);
const versionsVisible = computed(() => view.value.open && (coCreate.value && layout.compact.value ? versionBrowserOpen.value : rail.value));
const comparisonMode = shallowRef<'source' | 'raw' | 'composite'>('raw'), previewImage = shallowRef<EditorVersion>();
const colorMatch=shallowRef(true);
const previewBusy = shallowRef(false), previewError = shallowRef('');
let previewController: AbortController | undefined;
const comparison = computed(() => {
  const info = view.value.viewed?.comparison;
  if (!info) return;
  const versions = view.value.session.versions;
  const source = versions.find(v => v.id === info.sourceId), raw = versions.find(v => v.id === info.rawId), composite = versions.find(v => v.id === info.compositeId);
  if (source && raw) return { source, raw, composite:composite?.comparison?.appliedKey===compositeKey({colorMatch:colorMatch.value,focus:info.focus})?composite:undefined, info, compatible: !!info.focus || !!annotationAlignment(source, raw) };
});
const unsavedPreview = computed(() => !!comparison.value && comparisonMode.value === 'composite' && !comparison.value.composite);
const { chat, view: chatView } = useChat();
const chatSource = computed(() => { const id = s.value.origin === 'chat' ? s.value.conversationId : undefined; return id ? chatView.value.conversations.find(c => c.id === id) : undefined; });
const sendCount = computed(() => selecting.value ? annotations.active.value?.snapshot.regions.length ?? 0 : 0);
const sendDisabled = computed(() => locked.value || unsavedPreview.value || sendingSelection.value || annotations.busy.value);
async function showComparison(mode: typeof comparisonMode.value) {
  const group = comparison.value;
  if (!group) return;
  closeSelection(); comparing.value = false; previewError.value = '';
  if (mode !== 'composite' || group.composite || previewImage.value) { previewController?.abort(); previewController = undefined; previewBusy.value = false; comparisonMode.value = mode; return; }
  if (!group.info.mask || !group.compatible || previewBusy.value) return;
  const boardId = s.value.id, versionId = group.raw.id;
  previewController?.abort(); const controller = previewController = new AbortController(); previewBusy.value = true;
  try {
    const blob = await editor.previewComparison(boardId, versionId, controller.signal,colorMatch.value);
    if (controller.signal.aborted || comparison.value?.raw !== group.raw) return;
    previewImage.value = { ...group.raw, blob, url: URL.createObjectURL(blob), width: group.source.width, height: group.source.height };
    comparisonMode.value = 'composite';
  } catch (e) { if (!controller.signal.aborted) previewError.value = message(e); }
  finally { if (previewController === controller) previewBusy.value = false; }
}
async function applyComparison() {
  const group = comparison.value; if (!group) return;
  try { await editor.applyComparison(s.value.id, group.raw.id,colorMatch.value); }
  catch (e) { ui.toast(message(e), 'err'); }
}
async function toggleColorMatch() {
  colorMatch.value = !colorMatch.value;
  const wasPreview=comparisonMode.value==='composite';clearPreview();
  if(wasPreview)await showComparison('composite');
}
function openFusion() {
  const group=comparison.value;if(!group)return;
  try {saveMask();closeSelection();photopeaService.open(editor.beginComparisonFusion(s.value.id,group.raw.id,colorMatch.value));pause();}
  catch(e){ui.toast(message(e),'err');}
}
watch(()=>photopeaService.task.value,(value,old)=>{if(!value&&old?.fusion){editor.cancelExternalEdit(old.id);void activate();}});
function clearPreview() {
  previewController?.abort(); previewController = undefined; previewBusy.value = false; previewError.value = '';
  if (previewImage.value) URL.revokeObjectURL(previewImage.value.url);
  previewImage.value = undefined;
}
function submitEdit() { selection.value?.saveComment(false); closeSelection(); void editor.run(); }
const s = computed(() => view.value.session),
  locked = computed(
    () => view.value.busy || view.value.reading || view.value.preparing,
  ),
  shown = computed(() =>
    comparing.value
      ? s.value.versions.find((v) => v.id === view.value.viewed?.parentId) ||
        view.value.viewed
      : comparison.value ? comparisonMode.value === 'source' ? comparison.value.source : comparisonMode.value === 'composite' ? comparison.value.composite ?? previewImage.value ?? comparison.value.raw : comparison.value.raw : view.value.viewed,
  ),
  parent = computed(() =>
    s.value.versions.find((v) => v.id === view.value.viewed?.parentId),
  );
const medium = computed(() => naiCapabilities(view.value.model?.id ?? "").medium);
const strength = computed(() => view.value.enhancing ? s.value.enhance.strength : s.value.strength[s.value.mode]);
const runLabel = computed(() => view.value.busy ? `${view.value.running === 'director' ? directorName(view.value.runningDirector) : view.value.runningEnhance ? "Enhance" : modeNames[view.value.running]}中…`
  : view.value.reading ? "读取底图中…" : view.value.preparing ? "准备提交…"
  : view.value.edit.quoting && !view.value.edit.canRun ? "报价中…"
  : view.value.generative ? "生成修改图" : view.value.enhancing ? "Enhance" : view.value.focusing ? "聚焦重绘" : modeNames[s.value.mode]);
const strengthRange = computed(() => editStrengthRange(view.value.model?.profileId === "nai-official-v1", s.value.mode === "inpaint"));

const maskActive = computed(
  () =>
    s.value.mode === "inpaint" &&
    s.value.viewId === s.value.baseId &&
    editor.session.maskFor === s.value.baseId &&
    !!view.value.base,
);
const editModels = computed(() =>
    editorModels({ models: view.value.models }, s.value.mode),
  ),
  upModels = computed(() =>
    editorModels({ models: view.value.models }, "upscale"),
  );
provideNaiComposer({
  input: computed(() => {
    const model = view.value.model;
    const compiled = compileNaiPrompt({ ...s.value.fields, negative: s.value.fields.negative_prompt }, model ?? { id: s.value.chosen[s.value.mode], transparentBackground: false });
    return { model: model?.id ?? s.value.chosen[s.value.mode], prompt: view.value.enhancing ? naiEnhancePrompt(compiled.prompt, s.value.enhance.scale) : compiled.prompt, negative_prompt: compiled.negative_prompt, characters: s.value.characters };
  }),
  view: computed(() => ({
    form: { ...s.value.fields, model: s.value.chosen[s.value.mode], negative: s.value.fields.negative_prompt,
      characters: s.value.characters, placement: s.value.placement, naiReferences: s.value.naiReferences,
      width: view.value.base?.width ?? 1, height: view.value.base?.height ?? 1, tagSuggest: false },
    activeBoardId: view.value.contextId, models: editModels.value, model: view.value.model,
    characterCapability: view.value.characterCapability, characterProblem: view.value.characterProblem,
    referenceSupported: view.value.referenceSupported, referenceKinds: view.value.referenceKinds, referenceProblem: view.value.referenceProblem, locked: locked.value,
  })),
  drawing: {
    patch(values) {
      const { model, negative, ...fields } = values;
      if (model !== undefined) editor.setModel(model);
      editor.patch({ ...fields, ...(negative !== undefined ? { negative_prompt: negative } : {}) });
    },
    editCharacters: editor.editCharacters, addCharacter: editor.addCharacter,
    editReferences: editor.editReferences, board: editor.referenceOwner,
  },
  id: name => name === "model" ? "editorModel" : `editor-${name}`,
  stageTarget: "#editorPositionLayer", stageViewport: "#editorViewport",
});
const upOptions = computed(() =>
  view.value.upscaleModel
    ? s.value.options[view.value.upscaleModel.id] ||
      normalizeOptions(view.value.upscaleModel)
    : {},
);
const upChoices = computed(() => {
  const official = upModels.value.filter(m => m.profileId === "nai-official-v1");
  const chosen = official.find(m => m.id === s.value.chosen.upscale) ?? official[0];
  return upModels.value.filter(m => m.profileId !== "nai-official-v1" || m === chosen)
    .filter((m, i, list) => list.findIndex(item => item.id === m.id) === i);
});
const upscaleType = (provider?: string) => provider === "fal" ? "external" : "native";
const upscaleKind = computed(() => upscaleType(view.value.upscaleModel?.provider));
const upscaleTitle = computed(() => upscaleKind.value === "native" ? "原生放大" : "外部放大");
const upscaleChoices = computed(() => upChoices.value.filter(m => upscaleType(m.provider) === upscaleKind.value));
const annotationOptions = [
  { value: "point", label: "点击批注", icon: "i-annotate" },
  { value: "rect", label: "矩形选区", icon: "i-select-rect" },
  { value: "ellipse", label: "椭圆选区", icon: "i-select-ellipse" },
  { value: "polygon", label: "多边形选区", icon: "i-select-polygon" },
];
const annotationTool = computed(() => annotationOptions.find(o => o.value === (selecting.value ? selection.value?.tool : 'point')) ?? annotationOptions[0]);
const inpaintOptions = computed(() => view.value.generative ? [{ value: 'ordinary', label: '绘制蒙版', icon: 'i-mask' }] : [
  { value: "ordinary", label: "普通重绘", icon: "i-mask" },
  { value: "focused", label: "聚焦重绘", icon: "i-frame", disabled: !view.value.focusAvailable },
]);
const upscaleOptions = computed(() => [
  { value: "native", label: "原生放大", icon: "i-upscale", disabled: !upModels.value.some(m => m.provider === "novelai") },
  { value: "external", label: "外部放大", icon: "i-external", disabled: !upModels.value.some(m => m.provider === "fal") },
]);
const ordered = computed(() => {
  const grouped = new Set<string>();
  return (
  [
    view.value.base,
    ...s.value.versions
      .filter((v) => v !== view.value.base)
      .slice()
      .reverse(),
  ].filter((v): v is EditorVersion => {
    if (!v) return false;
    if (!v.director) return true;
    if (grouped.has(v.director.group)) return false;
    grouped.add(v.director.group); return true;
  }).map(v => v.director ? s.value.versions.find(p => p.id === s.value.directorChoices[v.director!.group]) ?? v : v));
});
const variants = computed(() => shown.value?.director?.tool === 'bg-removal' && !comparing.value
  ? s.value.versions.filter(v => v.director?.group === shown.value?.director?.group) : []);
const groupIsBase = (id: number) => id === s.value.baseId || !!s.value.versions.find(v => v.id === id)?.director && s.value.versions.find(v => v.id === id)?.director?.group === view.value.base?.director?.group;
const optionLabels: Record<string, string> = {
  output_format: "格式",
  size: "尺寸",
  image_size: "分辨率",
  aspect_ratio: "比例",
  quality: "质量",
};
const label = (v: typeof shown.value) =>
  v?.comparison ? (v.params?.localComposite ? "蒙版替换" : "AI 生成") : v?.kind === "source" ? "原图" : v?.kind === "manual" ? "手动编辑" : v?.director ? directorName(v.director.tool) : v?.params?.enhance ? v.params.enhanceScale === "max" ? "Enhance Max" : "Enhance" : v?.params?.inpaintFocus ? "聚焦重绘" : v?.mode ? modeNames[v.mode] : "";
const facts = computed(() => {
  const v = shown.value;
  if (!v) return "";
  const list = [`${v.width}×${v.height}`];
  const { requestedWidth, requestedHeight } = v.params ?? {};
  if (typeof requestedWidth === "number" && typeof requestedHeight === "number" &&
    (requestedWidth !== v.width || requestedHeight !== v.height))
    list.push(`请求 ${requestedWidth}×${requestedHeight}`);
  if (v.kind === "result" && v.mode && v.mode !== "upscale" && typeof v.params?.strength === 'number')
    list.push(`强度 ${v.params?.strength}`);
  if (v.kind === "result" && v.mode === "upscale" && parent.value)
    list.push(`×${Number((v.width / parent.value.width).toFixed(2))}`);
  return list.join(" · ");
});
const removeCapture = router.beforeChange((previous, next) => {
  if (previous.workspace === "edit" && next.workspace !== "edit") { saveView(); saveMask(); }
});
const removeGuard = router.guard((previous, next) => {
  if (previous.workspace === "edit" && next.workspace !== "edit" && photopea.value) {
    ui.toast("请先返回 EDIT，保留高级编辑现场"); return false;
  }
  return true;
});
let mask: MaskEditor | undefined,
  focusRegion: ReturnType<typeof createFocusRegion> | undefined,
  canvas: ReturnType<typeof createEditorCanvas> | undefined,
  toolbar: ReturnType<typeof createEditorToolbar> | undefined,
  activeSession: EditorSession | undefined,
  maskRevision = -1,
  syncing = false,
  tick: ReturnType<typeof setInterval> | undefined,
  promptObserver: ResizeObserver | undefined,
  activeEvents: AbortController | undefined,
  unwatchTheme: (() => void) | undefined;
const prefs = () =>
  services.preferences.get<Record<string, unknown>>(names.preferences, {});
function preference(key: string, value: unknown) {
  void services.preferences
    .set(names.preferences, { ...prefs(), [key]: value })
    .catch(() => {});
}
function saveMask() {
  if (activeSession && mask && activeSession.maskFor && activeSession.maskRevision === maskRevision)
    editor.writeMask(activeSession, mask.snapshot(), false);
}
function changedMask() {
  if (!mask || syncing) return;
  undo.value = mask.canUndo();
  redo.value = mask.canRedo();
  if (activeSession) {
    editor.writeMask(activeSession, mask.snapshot());
    maskRevision = activeSession.maskRevision;
  }
}
function compare(value: boolean) {
  comparing.value = value && !!parent.value;
  syncMaskLock();
}
watch(() => comparison.value?.raw, () => {
  colorMatch.value=comparison.value?.info.colorMatch!==false;clearPreview(); comparisonMode.value = view.value.viewed?.id === comparison.value?.info.compositeId ? 'composite' : 'raw';
});
watch(() => view.value.viewed?.id, () => {if(comparison.value){clearPreview();colorMatch.value=view.value.viewed?.comparison?.colorMatch!==false;comparisonMode.value=view.value.viewed?.params?.localComposite?'composite':'raw';}});
watch([shown, comparisonMode], () => { void nextTick(() => canvas?.layout()); });
onBeforeUnmount(clearPreview);
function syncMaskLock() {
  mask?.setLocked(locked.value || !maskActive.value || comparing.value || focusTool.value || selecting.value);
  focusRegion?.sync();
}
function ensureMask() {
  if (!mask) return;
  syncing = true;
  try {
    if (activeSession !== editor.session || maskRevision !== editor.session.maskRevision) {
      activeSession = editor.session;
      maskRevision = editor.session.maskRevision;
      if (editor.session.mask) mask.restore(editor.session.mask);
      else mask.resize(1, 1);

    }
    undo.value = mask.canUndo();
    redo.value = mask.canRedo();
    syncMaskLock();
  } finally {
    syncing = false;
  }
}
function paintBrush() {
  mask?.setBrush(brush.value, eraser.value);
}
function setBrush(erase: boolean) {
  closeSelection();
  focusRegion?.cancel(); focusTool.value = false; syncMaskLock();
  eraser.value = erase;
  paintBrush();
}
function selectFocus() {
  closeSelection();
  if (locked.value || !view.value.focusAvailable || !view.value.focusing) return;
  if (s.value.viewId !== s.value.baseId) editor.setBase(s.value.viewId);
  focusRegion?.cancel(); mask?.cancel(); canvas?.setHand(false);
  focusTool.value = true; syncMaskLock();
  if (innerWidth < 768) dialog.value?.querySelector("#editorViewport")?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}
async function changeInpaint(focused?: boolean) {
  closeSelection();
  if (locked.value) return;
  focusRegion?.cancel(); mask?.cancel(); focusTool.value = false;
  closePop();
  const entering = focused !== undefined || s.value.mode !== "inpaint";
  editor.setMode(entering ? "inpaint" : "img2img");
  if (focused !== undefined) editor.setFocus(focused);
  await nextTick();
  if (entering && view.value.focusing && !editor.session.focus.rect) selectFocus();
  syncMaskLock();
}
function changeUpscale(kind: string) {
  if (locked.value) return;
  const candidates = upChoices.value.filter(m => upscaleType(m.provider) === kind);
  const model = candidates.find(m => m.id === s.value.chosen.upscale) ?? candidates[0];
  if (!model) return;
  if (model.id !== s.value.chosen.upscale) editor.setModel(model.id, "upscale");
  editor.upscaleToggle(true);
}
function placeUpscale() {
  if (!pop.value || !dialog.value) return;
  const opener = dialog.value.querySelector<HTMLElement>("#editorUpscale");
  if (opener) placeEditorPanel(pop.value, opener);
}
function upscaleToggle(e: Event) {
  const open = (e as ToggleEvent).newState === "open";
  if (view.value.upscaleOpen !== open) editor.upscaleToggle(open);
  if (open) placeUpscale();
}
function closePop() {
  pop.value?.hidePopover();
  editor.upscaleToggle(false);
}
function stopClock() {
  clearInterval(tick);
  tick = undefined;
}
function saveView() {
  if (activeSession && canvas && dialog.value?.querySelector('#editorViewport')?.getClientRects().length) {
    activeSession.viewport = canvas.snapshot();
    activeSession.controls = { brush: brush.value, eraser: eraser.value, tab: tab.value };
  }
}
function pause() {
  closeSelection();
  saveView();
  saveMask();
  closePop(); directorPanel.value?.close(); inpaintMode.value?.close(); upscaleMode.value?.close(); bottomPanel.value?.close(); boards.value?.close();
  for (const menu of dialog.value?.querySelectorAll<HTMLElement>(":popover-open") ?? []) menu.hidePopover();
  focusRegion?.pause();
  canvas?.pause();
  toolbar?.pause();
  stopClock();
  promptObserver?.disconnect();
  activeEvents?.abort();
  activeEvents = undefined;
  comparing.value = false;
  drop.value = "";
}
async function activate() {
  await nextTick();
  if (!view.value.open || !dialog.value || photopea.value) return;
  if (coCreate.value && layout.panel.value === 'ask' && !ask.visible.value) ask.show();
  ensureMask();
  syncCanvasSurface();
  if (!canvasPaused.value) canvas?.restore(editor.session.viewport);
  paintBrush();
  const settings = prefs();
  rail.value = settings.editorRail !== false;
  layerRail.value = settings.layerRail !== false;
  layerRailWidth.value =
    typeof settings.layerRailWidth === "number"
      ? clampLayerRailWidth(settings.layerRailWidth)
      : null;
  if (typeof settings.editorPanel === "number")
    dialog.value.style.setProperty(
      "--editor-panel",
      `${settings.editorPanel}px`,
    );
  activeEvents?.abort();
  activeEvents = new AbortController();
  const signal = activeEvents.signal;
  canvasSheet.install(signal);
  if (canvasSplitter.value && dialog.value) installCanvasSplitter(canvasSplitter.value, dialog.value, () => layout.ratio.value, layout.setRatio, signal);
  const sizeViewport = () => {
    if (coCreate.value && window.visualViewport) dialog.value?.style.setProperty('--edit-canvas-height', `${window.visualViewport.height}px`);
    else dialog.value?.style.removeProperty('--edit-canvas-height');
  };
  sizeViewport();
  window.visualViewport?.addEventListener('resize', sizeViewport, { signal });
  window.addEventListener(
    "resize",
    () => {
      if (view.value.upscaleOpen) placeUpscale();
    },
    { signal },
  );
  dialog.value.addEventListener(
    "scroll",
    () => {
      if (view.value.upscaleOpen) placeUpscale();
    },
    { passive: true, signal },
  );
  observePromptResize();
  canvas?.layout();
  startClock();
}
function syncCanvasSurface() {
  if (!view.value.open || photopeaService.task.value) return;
  if (canvasPaused.value) { canvas?.pause(); focusRegion?.pause(); }
  else { canvas?.resume(); focusRegion?.resume(); }
  if (stageCovered.value) toolbar?.pause(); else toolbar?.resume();
}
watch([coCreate, canvasPaused, stageCovered], async () => {
  saveView(); saveMask(); focusRegion?.cancel(); mask?.cancel();
  await nextTick();
  if (view.value.open) await activate();
});
watch(versionsBeside, () => { void nextTick(() => canvas?.layout()); });
function observePromptResize() {
  promptObserver?.disconnect();
  if (!view.value.open || !dialog.value || photopea.value) return;
  const wraps = [...dialog.value.querySelectorAll<HTMLElement>(".promptbox .hl-wrap")];
  const saved = prefs().editorPromptH;
  if (typeof saved === 'number' && Number.isFinite(saved) && saved > 0)
    for (const w of wraps) {
      w.style.height = `${saved}px`;
      w.closest<HTMLElement>(".promptbox")!.dataset.resized = "1";
    }
  const seen = new WeakMap<Element, string>();
  for (const w of wraps) seen.set(w, w.style.height);
  promptObserver = new ResizeObserver((entries) => {
    for (const e of entries) {
      const w = e.target as HTMLElement,
        h = Math.round(w.getBoundingClientRect().height),
        old = seen.get(w);
      // Only the native resize handle changes inline height. Responsive layout
      // and hidden panes must not overwrite the user's saved input size.
      if (
        h > 0 &&
        old !== w.style.height &&
        w.style.height
      ) {
        w.closest<HTMLElement>(".promptbox")!.dataset.resized = "1";
        preference("editorPromptH", h);
        for (const other of wraps)
          if (other !== w) { other.style.height = `${h}px`; seen.set(other, other.style.height); }
      }
      seen.set(w, w.style.height);
    }
  });
  for (const w of wraps) promptObserver.observe(w);
}
watch(() => view.value.generative, observePromptResize, { flush: 'post' });
watch(
  () => router.route.value.workspace,
  async (next) => {
    if (next === "edit") { editor.activate(); await activate(); }
    else { pause(); editor.close(); }
  },
  { flush: "post" },
);
watch(() => s.value.id, () => {
  inpaintMode.value?.close(); upscaleMode.value?.close(); closePop();
  focusRegion?.cancel(); focusTool.value = false;
  saveView();
  const controls = editor.session.controls;
  brush.value = controls?.brush ?? 64; eraser.value = controls?.eraser ?? false; tab.value = controls?.tab ?? "prompt";
  comparing.value = false;
  ensureMask(); paintBrush(); bottomPanel.value?.close();
  void nextTick(() => canvas?.restore(editor.session.viewport));
}, { flush: "post" });
watch(
  () => view.value.open,
  (open) => {
    if (open) void activate();
    else pause();
  },
  { flush: "post" },
);
watch(
  [
    () => s.value.id,
    () => s.value.baseId,
    () => s.value.mode,
    () => s.value.maskRevision,
    () => view.value.focusing,
    () => { const r = s.value.focus.rect; return r ? `${r.x},${r.y},${r.width},${r.height}` : ""; },
    () => view.value.warning,
  ],
  () => {
    if (!view.value.focusing) { focusRegion?.cancel(); focusTool.value = false; }
    ensureMask();
    focusRegion?.sync();
    void nextTick(() => {
      canvas?.layout();
      if (view.value.open) editor.retry("edit");
    });
  },
  { flush: "post" },
);
watch(
  () => view.value.viewed?.id,
  () => {
    comparing.value = false; focusRegion?.cancel(); focusTool.value = false;
    syncMaskLock();
    void nextTick(() => canvas?.layout());
  },
);
watch(locked, syncMaskLock);
watch(maskActive, syncMaskLock);
watch(selecting, on => {
  if (on) { saveMask(); focusRegion?.cancel(); focusTool.value = false; canvas?.setHand(false); }
  syncMaskLock();
});
watch([() => s.value.id, () => s.value.viewId, () => router.route.value.workspace], closeSelection, {flush:'sync'});
watch(
  () => view.value.upscaleOpen,
  async (on) => {
    await nextTick();
    if (!pop.value) return;
    if (on && view.value.open) {
      if (!pop.value.matches(":popover-open")) pop.value.showPopover();
      placeUpscale();
    } else if (pop.value.matches(":popover-open")) pop.value.hidePopover();
  },
);
function startClock() {
  stopClock(); syncMaskLock();
  if (view.value.busy && view.value.open && !photopea.value) {
    tick = setInterval(() => {
      if (elapsed.value) elapsed.value.textContent = Math.round((Date.now() - view.value.startedAt) / 1000) + "s";
    }, 1000);
  }
}
watch(() => view.value.busy, startClock);
function pick() {
  file.value?.click();
}
function openPhotopea() {
  if (locked.value || !view.value.viewed) return;
  try {
    closePop(); bottomPanel.value?.close();
    const start = editor.beginExternalEdit();
    pause(); photopea.value = start; photopeaService.open({id:start.id,title:view.value.viewed?.name ?? "图像",editor:start});
  } catch (e) { ui.toast(e instanceof Error ? e.message : String(e), "err"); }
}
async function closePhotopea() {
  if (photopea.value) editor.cancelExternalEdit(photopea.value.id);
  if(photopea.value)photopeaService.close(photopea.value.id);
  photopea.value = undefined;
  await nextTick();
  if (view.value.open) {
    await activate(); canvas?.fit();
    dialog.value?.querySelector<HTMLButtonElement>(coCreate.value ? '.edit-canvas-options' : '#editorPhotopea')?.focus({ preventScroll: true });
  }
}
watch(()=>photopeaService.task.value, task=>{if(!task && photopea.value)void closePhotopea();});
watch([() => view.value.contextId, () => view.value.open], () => {
  if (photopea.value && (!view.value.open || photopea.value.id !== view.value.externalId)) void closePhotopea();
});
function openFile(e: Event) {
  const input = e.target as HTMLInputElement,
    f = input.files?.[0];
  input.value = "";
  if (f) void editor.addSource(f, f.name);
}
function openMaskFile(e: Event) {
  const input = e.target as HTMLInputElement, blob = input.files?.[0];
  input.value = "";
  if (blob) void editor.importMask(blob);
}
function key(e: KeyboardEvent) {
  if ((e.target as Element).closest('#askIsland') || versionBrowserOpen.value) return;
  if (photopea.value || annotations.active.value && !selecting.value || annotations.review.value) return;
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
  if (layerOpen.value) {
    if (e.key === ' ' && (e.target as Element).closest('#editorViewport')) {
      e.preventDefault(); canvas?.setSpace(true);
    } else layerPanel.value?.shortcut(e);
    return;
  }
  const key = e.key.toLowerCase(),
    mod = e.metaKey || e.ctrlKey;
  if (key === "escape") {
    e.preventDefault();
    e.stopPropagation();
    const menu = dialog.value?.querySelector<HTMLElement>(":popover-open");
    if (menu) {
      menu.hidePopover();
      dialog.value?.querySelector<HTMLElement>(`[aria-controls="${menu.id}"], [popovertarget="${menu.id}"]`)?.focus({ preventScroll: true });
    }
    else if (focusTool.value) { focusRegion?.cancel(); focusTool.value = false; syncMaskLock(); }
    else if (view.value.upscaleOpen) closePop();
    else if (!bottomPanel.value?.close() && coCreate.value && layout.panel.value) layout.panel.value = null;
    return;
  }
  if (mod && key === "enter") {
    e.preventDefault();
    if (view.value.directorOpen) void editor.runDirector();
    else if (view.value.upscaleOpen) void editor.run('upscale');
    else submitEdit();
    return;
  }
  if (
    (e.target as Element).closest(
      "textarea,select,[contenteditable],input:not([type=range]):not([type=radio]):not([type=checkbox])",
    )
  )
    return;
  if (mod) {
    if (key === "z") {
      e.preventDefault();
      if (e.shiftKey) mask?.redo();
      else mask?.undo();
    } else if (key === "y") {
      e.preventDefault();
      mask?.redo();
    } else if (["=", "+", "-", "0", "1"].includes(key)) {
      e.preventDefault();
      if (key === "0") canvas?.fit();
      else if (key === "1") canvas?.zoomTo(1);
      else canvas?.step(key === "-" ? -1 : 1);
    }
    return;
  }
  if (e.altKey) return;
  if (key === " " && !(e.target as Element).closest("button,a,input,summary")) {
    e.preventDefault();
    canvas?.setSpace(true);
  } else if (key === "\\") {
    e.preventDefault();
    compare(true);
  } else if (key === "h") canvas?.toggleHand();
  else if (maskActive.value) {
    if (key === "b") setBrush(false);
    else if (key === "e") setBrush(true);
    else if (key === "f" && view.value.focusing) selectFocus();
    else if (key === "[" || key === "]") {
      brush.value = Math.max(
        8,
        Math.min(256, brush.value + (key === "[" ? -8 : 8)),
      );
      paintBrush();
    }
  }
}
function keyup(e: KeyboardEvent) {
  if ((e.target as Element).closest('#askIsland')) return;
  if (e.key === " ") canvas?.setSpace(false);
  if (e.key === "\\") compare(false);
}
const isLayerInputFile = (f: File) =>
  ["image/png", "image/jpeg", "image/webp", "image/vnd.adobe.photoshop", "application/x-photoshop"].includes(f.type) ||
  /\.psd$/i.test(f.name);
function dragenter(e: DragEvent) {
  if (photopea.value || (e.target as Element).closest('#askIsland')) return;
  if (layerOpen.value) {
    if (!layerState.value.hasProject && !locked.value && !layerState.value.busy && e.dataTransfer?.types.includes("Files")) {
      drop.value = "打开图片或 PSD";
    }
    return;
  }
  if ((e.target as Element).closest('[data-reference-composer],[data-comment]')) {
    drop.value = '';
    return;
  }
  if (
    !locked.value &&
    (e.dataTransfer?.types.includes("Files") ||
      e.dataTransfer?.types.includes(names.dragType))
  )
    drop.value = e.dataTransfer?.types.includes(names.dragType)
      ? "设为底图"
      : view.value.base
        ? "新建编辑画板"
        : "打开图片";
}
function dragVersion(id: number, e: DragEvent) {
  e.dataTransfer?.setData(names.dragType, String(id));
}
function dropImage(e: DragEvent) {
  if (photopea.value || (e.target as Element).closest('#askIsland')) return;
  if (layerOpen.value) {
    e.preventDefault();
    e.stopPropagation();
    drop.value = "";
    if (!layerState.value.hasProject && !locked.value && !layerState.value.busy) {
      const f = [...(e.dataTransfer?.files || [])].find(isLayerInputFile);
      if (f) void layerPanel.value?.openFile(f);
    }
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  drop.value = "";
  const id = e.dataTransfer?.getData(names.dragType);
  if (id) {
    if ((e.target as Element).closest("#editorCanvas"))
      editor.setBase(Number(id));
    return;
  }
  const f = [...(e.dataTransfer?.files || [])].find((f) =>
    ["image/png", "image/jpeg", "image/webp"].includes(f.type),
  );
  if (f) void editor.addSource(f, f.name);
}
function paste(e: ClipboardEvent) {
  if (photopea.value || (e.target as Element).closest('#askIsland')) return;
  if ((e.target as Element).closest("textarea,input,select,[contenteditable]"))
    return;
  if (layerOpen.value) {
    if (layerState.value.hasProject || locked.value || layerState.value.busy) return;
    const f = [...(e.clipboardData?.files || [])].find(isLayerInputFile);
    if (f) {
      e.preventDefault();
      e.stopPropagation();
      void layerPanel.value?.openFile(f);
    }
    return;
  }
  const f = [...(e.clipboardData?.files || [])].find((f) =>
    ["image/png", "image/jpeg", "image/webp"].includes(f.type),
  );
  if (f) {
    e.preventDefault();
    e.stopPropagation();
    void editor.addSource(f, f.name || "粘贴的图片");
  }
}
onMounted(async () => {
  await nextTick();
  editor.setComparisonReader((boardId,versionId)=>view.value.session.id===boardId&&view.value.viewed?.id===versionId&&comparison.value
    ? {mode:comparisonMode.value,preview:previewBusy.value?'loading':previewError.value?'error':previewImage.value?'ready':'idle'} : undefined);
  toolbar = createEditorToolbar(dialog.value!);
  mask = createMaskEditor(maskCanvas.value!, changedMask);
  unwatchTheme = watchTheme(() => mask?.retint());
  focusRegion = createFocusRegion(dialog.value!, focusHost.value!, {
    size: () => view.value.base, rect: () => editor.session.focus.rect,
    visible: () => !layerOpen.value && maskActive.value && view.value.focusing && !comparing.value && !selecting.value,
    selecting: () => focusTool.value, locked: () => locked.value || !maskActive.value || comparing.value || selecting.value,
    commit: rect => { editor.setFocusRect(rect); },
    settled: () => editor.retry("edit"),
  });
  canvas = createEditorCanvas(dialog.value!, mask, {
    size: () => layerOpen.value ? layerSize.value : comparison.value?.compatible ? comparison.value.source : shown.value,
    maskActive: () => !layerOpen.value && maskActive.value,
    focus: { selecting: () => focusTool.value || selecting.value, cancel: () => { focusRegion?.cancel(); selection.value?.cancel(); layerPanel.value?.cancelStroke(); } },
    brush: () => brush.value,
    compare,
    panel: (width) => preference("editorPanel", width),
    reserveWidth: () => versionsBeside.value ? 76 : 0,
  });
  selectionHost.value = {
    stage: dialog.value!.querySelector<HTMLElement>('#editorViewport')!, content: dialog.value!.querySelector<HTMLElement>('#editorStage')!,
    fit: () => canvas?.fit(), zoom: () => canvas?.zoom() ?? 1, pan: () => canvas?.handActive() ?? false,
    setHand: value => canvas?.setHand(value), setSpace: value => canvas?.setSpace(value),
  };
  editor.setMaskPort({
    getMask: () => mask!.getMask(),
    isDrawing: () => mask!.isDrawing() || !!focusRegion?.isDrawing() || !!selection.value?.isDrawing(),
    save: () => { saveMask(); saveView(); },
  });
  editor.activate();
  void activate();
});
onBeforeUnmount(() => {
  removeGuard(); removeCapture();
  pause();
  focusRegion?.dispose();
  canvas?.dispose();
  toolbar?.dispose();
  unwatchTheme?.();
  mask?.dispose();
  editor.setMaskPort(undefined);
  editor.setComparisonReader(undefined);
});
const number = (e: Event) => Number((e.target as HTMLInputElement).value);
const img2imgScale = computed({
  get: () => view.value.img2imgResolution?.scale ?? 1,
  set: (value: number) => editor.setImg2ImgScale(value),
});
async function copyReference(v: EditorVersion) {
  try { await navigator.clipboard.writeText(editor.reference(v)); ui.toast("已复制图片引用", "ok"); } catch { ui.toast("复制失败", "err"); }
}
</script>
<template>
  <section
    ref="dialog"
    id="imageEditor"
    class="editor"
    :class="{ 'edit-collaboration': coCreate, 'canvas-collaboration': coCreate, 'edit-sidebar-collapsed': coCreate && !layout.trayHeld.value, 'edit-history-browsing': versionBrowserOpen, 'canvas-sheet-host': coCreate, 'canvas-sheet': sheetMode }"
    :data-sheet-pane="sheetMode ? layout.shownPanel.value || undefined : undefined"
    :data-detent="sheetMode ? layout.detent.value : undefined"
    :style="{ '--canvas-ask-width': `${layout.ratio.value * 100}%`, ...(layerRailWidth ? { '--layer-rail': `${layerRailWidth}px` } : {}) }"
    :data-mode="s.mode"
    :data-active="view.open ? 'true' : undefined"
    :data-layer="layerOpen || undefined"
    :data-layer-empty="(layerOpen && !layerState.hasProject) || undefined"
    :data-rail="layerOpen ? (!coCreate && layerRail && layerState.hasProject ? 'on' : 'off') : (coCreate || rail) ? 'on' : 'off'"
    :data-photopea="photopea ? 'on' : undefined"
    data-workspace-root="edit"
    :inert="askFullscreen || !!photopeaService.task.value"
    aria-label="图像编辑"
    @keydown="key"
    @keyup="keyup"
    @paste="paste"
    @dragover.prevent
    @dragenter="dragenter"
    @dragleave="
      (e) => {
        if (!dialog?.contains(e.relatedTarget as Node)) drop = '';
      }
    "
    @dragend="drop = ''"
    @drop="dropImage"
  >
    <header class="topbar editor-bar" :hidden="!!photopea || coCreate" :inert="!!photopea">
      <div ref="navHome" class="edit-home-slot"></div>
      <Teleport :to="navTarget || 'body'" :disabled="!navTarget"><BrandButton workspace="edit" :compact="coCreate" /></Teleport>
      <div v-if="!coCreate" class="seg editor-mode-seg" role="group" aria-label="编辑模式">
        <button
          type="button"
          class="editor-mode-btn"
          :aria-pressed="!layerOpen"
          :disabled="locked || unsavedPreview"
          @click="layerOpen && toggleLayer()"
        >编辑</button>
        <button
          type="button"
          class="editor-mode-btn"
          aria-label="Koma Layer"
          :data-tip="layerOpen ? undefined : 'Koma Layer 分件工作台'"
          :aria-pressed="layerOpen"
          :disabled="locked || unsavedPreview"
          @click="!layerOpen && toggleLayer()"
        >分件</button>
      </div>
      <div ref="toolsHome" class="edit-home-slot"></div>
      <Teleport :to="toolsTarget || 'body'" :disabled="!toolsTarget">
      <div class="topbar-end editor-bar-end" role="group" aria-label="工具">
        <button id="editorPhotopea" class="ibtn" type="button" :aria-label="layerOpen ? 'Photopea 精修' : '高级编辑'" :data-tip="layerOpen ? 'Photopea 精修' : '高级编辑 · Photopea'" :disabled="locked || (layerOpen ? !layerState.hasProject || layerState.busy : !view.viewed)" @click="layerOpen ? layerPanel?.openInPhotopea() : openPhotopea()"><PhotopeaIcon /></button>
        <button
          class="ibtn"
          type="button"
          v-show="!coCreate && (!layerOpen || layerState.hasProject)"
          :aria-label="layerOpen ? '图层栈栏' : '版本栏'"
          :data-tip="layerOpen ? (layerRail ? '收起图层栏' : '展开图层栏') : '版本'"
          :aria-pressed="layerOpen ? layerRail : rail"
          @click="
            if (layerOpen) {
              toggleLayerRail();
            } else {
              rail = !rail;
              preference('editorRail', rail);
            }
          "
        >
          <AppIcon :name="layerOpen ? 'i-sidebar' : 'i-layers'" />
        </button>
      </div>
      </Teleport>
      <div ref="accountHome" class="edit-home-slot"></div>
      <Teleport :to="accountTarget || 'body'" :disabled="!accountTarget">
      <div class="topbar-account">
        <WalletDisplay
          :quota="view.quota"
          :model="view.accountModel"
          :operation="view.directorOpen || view.busy && view.running === 'director' ? 'director' : undefined"
        />
        <ThemeToggle />
      </div>
      </Teleport>
      <input
        ref="file"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        @change="openFile"
      />
      <input ref="maskFile" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="openMaskFile" />
    </header>
    <div id="editorPositionLayer"></div>
    <div class="editor-shell" :hidden="!!photopea" :inert="!!photopea">
      <div ref="formHome" class="edit-form-home"></div>
      <Teleport :to="formTarget || 'body'" :disabled="!formTarget">
      <div v-if="layerOpen" class="composer layer-host"><LayerPanel ref="layerPanel" :stage="layerStage" :empty-host="layerEmptyHost" :dock="layerDock" :head-host="coCreate ? layerHeadFloat : layerHeadHome" :view-host="coCreate ? layerViewFloat : layerViewHome" :rail-host="layerRailHost" :co-create="coCreate" :compact="coCreate && layout.compact.value" @panel="selectPanel('context')" @locate-form="locateLayerForm" @todos="showTodos('layer', $event)" @ask-scalpel="askScalpel" @review-rejections="ask.show({ question: '列出这个分件项目最近三轮淘汰的部件，查看代表图并描述画面内容。' })" :source="shown" :source-key="s.sourceKey" @size="sizeLayer" @close="toggleLayer" @collapse-rail="toggleLayerRail" @zoom-step="canvas?.step($event)" @zoom-fit="canvas?.fit()" @zoom-actual="canvas?.zoomTo(1)" @state-change="layerState = $event" :models="view.models" :active-model="view.model?.id" :background-available="view.director.available" @background="layerBackground" /></div>
      <form
        v-show="!layerOpen && (!coCreate || formShown)"
        class="composer generation-form"
        id="editorForm"
        novalidate
        :aria-busy="view.busy"
        @submit.prevent="submitEdit"
      >
        <div class="composer-scroll">
          <div ref="boardHome" class="edit-home-slot"></div>
          <Teleport :to="boardTarget || 'body'" :disabled="!boardTarget"><EditBoards ref="boards" :compact="coCreate" @open-image="pick" /></Teleport>
          <fieldset class="editor-fields editor-controls" :disabled="locked">
          <ModelField v-if="view.open" />
          <template v-if="!view.generative">
          <div class="fld fld-hero promptbox" id="editorPromptBox">
            <div class="promptbox-head">
              <div class="tabs" role="tablist" aria-label="描述">
                <button
                  v-for="(text, k) in {
                    prompt: 'Prompt',
                    negative_prompt: 'Negative',
                  }"
                  :key="k"
                  class="tab"
                  type="button"
                  role="tab"
                  :aria-selected="tab === k"
                  :tabindex="tab === k ? 0 : -1"
                  @click="tab = k"
                  @keydown.left.prevent="
                    tab = tab === 'prompt' ? 'negative_prompt' : 'prompt'
                  "
                  @keydown.right.prevent="
                    tab = tab === 'prompt' ? 'negative_prompt' : 'prompt'
                  "
                >
                  <span>{{ text }}</span
                  ><NaiTokenCount :field="k === 'prompt' ? 'prompt' : 'negative'" :text="s.fields[k]" />
                </button>
              </div>
            </div>
            <div class="promptbox-body">
              <div
                v-for="(placeholder, k) in {
                  prompt: '描述想要的画面',
                  negative_prompt: 'lowres, blurry, watermark…',
                }"
                :key="k"
                class="pane"
                role="tabpanel"
                :hidden="tab !== k"
              >
                <HighlightInput
                  v-if="view.open"
                  :id="k === 'prompt' ? 'editorPrompt' : 'editorNegative'"
                  :model-value="s.fields[k]"
                  :label="k === 'prompt' ? 'Prompt' : 'Negative'"
                  :placeholder="placeholder"
                  :disabled="locked"
                  :readonly="k === 'negative_prompt' && medium"
                  :max-length="24000"
                  @update:model-value="(v) => editor.patch({ [k]: v })"
                />
                <NaiPromptOptions v-if="view.open" :negative="k === 'negative_prompt'" />
              </div>
            </div>
          </div>
          <CharactersEditor v-if="view.open" :key="view.contextId" />
          <EnhanceControl />
          <div v-if="view.img2imgResolution" class="fld editor-resolution">
            <div class="fld-top">
              <label for="editorImg2ImgScale">输出分辨率倍率</label>
              <output for="editorImg2ImgScale" class="mono" aria-live="polite">
                <template v-if="view.img2imgResolution.size">{{ view.img2imgResolution.size.width }}×{{ view.img2imgResolution.size.height }}</template>
              </output>
            </div>
            <div class="editor-resolution-input">
              <input
                id="editorImg2ImgScale"
                type="number"
                min="1"
                step="any"
                v-model.lazy="img2imgScale"
                :aria-invalid="!!view.img2imgResolution.error"
                @blur="($event.target as HTMLInputElement).value = String(img2imgScale)"
              />
              <span class="mono" aria-hidden="true">×</span>
            </div>
          </div>
          <label
            class="scrub"
            :style="{ '--p': `${strength * 100}%` }"
            ><span>重绘强度</span
            ><output>{{ strength.toFixed(2) }}</output
            ><input
              id="editorStrength"
              type="range"
              :min="strengthRange.min"
              :max="strengthRange.max"
              step="0.01"
              :value="strength"
              :disabled="locked"
              @input="editor.setNumber('strength', number($event))"
          /></label>

          </template>
          <template v-else>
            <EditReferences>
            <div class="fld fld-hero promptbox" id="editorImagePromptBox">
              <div class="promptbox-head"><label for="editorImagePrompt">修改说明</label></div>
              <div class="promptbox-body"><div class="pane">
                <HighlightInput v-if="view.open" id="editorImagePrompt" label="修改说明" :model-value="s.fields.prompt" :highlight="false" :disabled="locked" placeholder="描述需要修改的内容…" :max-length="24000" @update:model-value="editor.patch({prompt: $event})" />
              </div></div>
            </div>
            </EditReferences>
            <EditImageParameters />
          </template>
          </fieldset>
        </div>
        <div class="composer-foot">
          <fieldset class="editor-controls" :disabled="locked">
            <DrawingBottomPanel v-if="view.open && !view.generative" ref="bottomPanel" :key="view.contextId"><template #parameters><EditorParameters /></template></DrawingBottomPanel>
          </fieldset>
          <div ref="goHome" class="edit-home-slot"></div>
          <Teleport :to="goTarget || 'body'" :disabled="!goTarget">
          <div class="edit-generation">
          <div class="edit-generation-notices">
          <div v-if="view.warning && view.warning !== view.referenceProblem && view.warning !== view.characterProblem" class="quota-warning" role="status">
            <AppIcon name="i-alert" /><span>{{ view.warning }}</span>
          </div>
          <div
            v-if="view.edit.error"
            class="quota-warning editor-err"
            role="alert"
          >
            <AppIcon name="i-alert" /><span>{{ view.edit.error }}</span
            ><button
              class="ibtn ibtn-xs"
              type="button"
              aria-label="重新报价"
              :disabled="locked"
              @click="editor.retry('edit', true)"
            >
              <AppIcon name="i-retry" />
            </button>
          </div>
          <div
            v-if="view.runError"
            class="quota-warning editor-err"
            role="alert"
          >
            <AppIcon name="i-alert" /><span>{{ view.runError }}</span>
          </div>
          </div>
          <div class="go-row">
            <button
              class="btn btn-primary btn-go"
              id="editorRun"
              type="submit" form="editorForm"
              :disabled="
                locked || view.reading || !view.edit.canRun || !view.base || !!view.warning
              "
            >
              <AppIcon class="solid" name="i-generate" /><span
                class="go-spin"
              ></span
              ><span aria-live="polite">{{
                runLabel
              }}</span
              ><span
                v-if="!view.busy && (view.edit.quote ? quoteLabel(view.edit.quote) : view.edit.price && view.edit.price !== '费用未知')"
                class="cost-tag"
                ><AppIcon name="i-points" /><b>{{
                  view.edit.quote
                    ? quoteLabel(view.edit.quote)
                    : view.edit.price
                }}</b></span
              ><span class="go-keys"
                ><kbd class="key-mod"><AppIcon name="i-cmd" /></kbd
                ><kbd><AppIcon name="i-enter" /></kbd></span
              ><span ref="elapsed" class="go-time">0s</span></button
            ><button
              class="btn btn-stop"
              id="editorStop"
              type="button"
              :hidden="!view.busy"
              @click="editor.cancel"
            >
              <AppIcon name="i-stop" />停止
            </button>
          </div>
          </div>
          </Teleport>
        </div>
      </form>
      </Teleport>
      <div
        v-show="!coCreate"
        class="splitter"
        id="editorSplitter"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整栏宽"
        tabindex="0"
      ></div>
      <section
        ref="canvasStage"
        class="stage"
        id="editorCanvas"
        aria-label="画布"
        :data-drop="drop || undefined"
        :data-receded="stageCovered || undefined"
        :inert="stageCovered"
      >
        <div class="viewport editor-mat">
          <header v-show="coCreate" class="edit-canvas-head canvas-recede-hide" :data-layer="layerOpen || undefined">
            <div ref="navFloat" class="edit-canvas-nav"></div>
            <div v-show="!layerOpen" ref="boardFloat" class="edit-canvas-board"></div>
            <div v-if="layerOpen && coCreate" ref="layerHeadFloat" class="layer-head-host" :inert="canvasPaused"></div>
            <div v-if="layerOpen && coCreate" ref="layerViewFloat" class="layer-view-host" :inert="canvasPaused"></div>
            <button v-show="!layerOpen" class="edit-canvas-summary" type="button" aria-label="调整编辑模型与参数" :title="summaryModel" @click="layout.panel.value = 'context'">
              <span class="edit-canvas-lead"><AppIcon name="i-edit" /><strong>{{ summaryModelShort }}</strong></span>
              <span v-if="view.base" class="edit-canvas-chip">{{ view.base.width }}<span class="edit-canvas-times">×</span>{{ view.base.height }}</span>
            </button>
            <PopoverMenu id="editCanvasOptions" label="编辑画布选项" side="right" compact menu-class="canvas-options-menu" pointer-focus="menu">
              <template #trigger="{ open, toggle }"><button class="ibtn edit-canvas-options" type="button" aria-label="编辑画布选项" aria-haspopup="menu" :aria-expanded="open" @click="toggle"><AppIcon name="i-more" /></button></template>
              <template #default><div class="edit-canvas-account"><div ref="accountFloat"></div><div ref="toolsFloat"></div></div></template>
            </PopoverMenu>
            <button class="edit-canvas-options layer-entry" type="button" :aria-label="layerOpen ? '切回普通编辑' : 'Koma Layer'" :title="layerOpen ? '切回普通编辑' : 'Koma Layer 分件'" :disabled="locked || unsavedPreview" @click="toggleLayer"><AppIcon :name="layerOpen ? 'i-edit' : 'i-layers'" /><span class="layer-entry-label">{{ layerOpen ? '编辑' : '分件' }}</span></button>
            <div ref="switchHome" class="edit-switch-home"></div>
          </header>
          <div class="editor-viewport" :class="{ 'canvas-recede': coCreate }" id="editorViewport" :inert="canvasPaused" tabindex="-1">
            <div class="edit-print-layout" :class="{ 'with-versions': versionsBeside }">
            <div ref="versionSlot" v-show="versionsBeside" class="edit-version-slot" :data-groove-motion="grooveMotion.on.value || undefined"></div>
            <div ref="layerStage" class="editor-print" id="editorStage" :hidden="layerOpen ? !layerSize : !shown" :data-transparent="shown?.director?.tool === 'bg-removal' || undefined">
              <img
                v-if="shown && !layerOpen"
                id="editorImage"
                :src="shown.url"
                alt="当前版本"
                draggable="false"
                @load="canvas?.layout()"
              /><canvas
                ref="maskCanvas"
                id="editorMask"
                :hidden="!maskActive || layerOpen"
                aria-label="蒙版：涂抹要重绘的区域"
              ></canvas>
              <div v-show="!layerOpen" ref="focusHost" id="editorFocusRegion" class="focus-region" hidden>
                <div class="focus-box" role="group" hidden>
                  <span class="focus-label mono" aria-hidden="true"></span>
                  <span v-for="corner in ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']" :key="corner" class="focus-handle" :data-corner="corner" aria-hidden="true"></span>
                </div>
              </div>
              <div class="bar" :hidden="!view.busy"><i></i></div>
              <div class="sheen" :hidden="!view.busy"></div>
            </div>
            </div>
          </div>
          <div v-if="layerOpen" ref="layerDock" class="layer-tools-host" :inert="canvasPaused"></div>
          <div v-if="layerOpen" ref="layerEmptyHost" class="layer-empty-host" :inert="canvasPaused"></div>
          <div v-if="layerOpen && sheetMode" ref="layerPeekHost" class="layer-peek-host"></div>
          <div class="blank editor-empty" :hidden="!!view.base || layerOpen">
            <div class="editor-empty-sheet" aria-hidden="true">
              <span class="editor-empty-crop editor-empty-crop-tl"></span>
              <span class="editor-empty-crop editor-empty-crop-tr"></span>
              <span class="editor-empty-crop editor-empty-crop-bl"></span>
              <span class="editor-empty-crop editor-empty-crop-br"></span>
              <div class="editor-empty-frame editor-empty-frame-main">
                <span class="editor-empty-sun"></span>
                <span class="editor-empty-hill editor-empty-hill-back"></span>
                <span class="editor-empty-hill editor-empty-hill-front"></span>
              </div>
              <div class="editor-empty-frame"></div>
              <div class="editor-empty-frame editor-empty-frame-accent"></div>
            </div>
            <p class="blank-s">拖入或粘贴图片</p>
            <button
              class="btn btn-quiet editor-empty-open"
              type="button"
              :disabled="locked"
              @click="pick"
            >
              <AppIcon name="i-upload" />打开图片
            </button>
          </div>
          <RegionAnnotator v-if="selecting && selectionHost" ref="selection" :embedded="selectionHost" :toolbar="annotationToolbar" />
          <div class="editor-cursor" id="editorCursor" hidden></div>
          <div v-if="layerOpen && !coCreate" class="editor-info layer-canvas-info">
            <div ref="layerHeadHome" class="layer-head-host" :inert="canvasPaused"></div>
            <div ref="layerViewHome" class="layer-view-host" :inert="canvasPaused"></div>
          </div>
          <div
            class="editor-info"
            :class="{ 'canvas-recede-hide': coCreate }"
            :hidden="!view.viewed || layerOpen"
            :data-compare="comparing ? 'on' : 'off'"
          >
            <p class="editor-info-meta">
              <b :title="shown ? editor.reference(shown) : undefined">{{ unsavedPreview ? "预览" : shown ? editor.label(shown) : "" }}<span class="editor-info-kind"> · {{ unsavedPreview ? "蒙版替换" : label(shown) }}</span></b
              ><span class="mono">{{ facts }}</span>
            </p>
            <div v-if="variants.length" class="seg director-variants" role="radiogroup" aria-label="去背景结果">
              <label v-for="v in variants" :key="v.id"><input type="radio" name="editorDirectorVariant" :value="v.id" :checked="s.viewId === v.id" :disabled="locked" @change="editor.view(v.id)" /><span>{{ directorVariantNames[v.director!.variant!] }}</span></label>
            </div>
            <PopoverMenu id="editorSendMenu" label="发送图片" side="right" class="editor-send" pointer-focus="menu" orientation="horizontal" retain-on-close :menu-class="chatSource ? 'has-source' : undefined" @opened="void chat.start()">
              <template #trigger="{ open, toggle }">
                <button id="editorSend" class="editor-send-trigger" type="button" aria-haspopup="menu" aria-controls="editorSendMenu" :aria-expanded="open" :aria-label="sendCount ? `发送图片 · 含 ${sendCount} 处批注` : '发送图片'" :disabled="sendDisabled" @click="toggle">
                  <span class="editor-send-label">发送</span><span v-if="sendCount" class="editor-send-count mono">{{ sendCount }}</span><AppIcon name="i-chevron" class="editor-send-caret" />
                </button>
              </template>
              <template #default="{ close }">
                <div class="editor-send-actions" role="none">
                  <button class="menu-item" type="button" role="menuitem" aria-label="问 ASK" title="交给 ASK 看图" :disabled="sendDisabled" @click="close(); sendSelection('ask')">
                    <AppIcon name="i-ask" /><span>ASK</span>
                  </button>
                  <button v-if="chatSource" class="menu-item" type="button" role="menuitem" :aria-label="`CHAT 改图 · 来源对话 ${chatSource.title}`" :title="`在原会话继续改图：${chatSource.title}`" :disabled="sendDisabled" @click="close(); sendSelection('chat')">
                    <AppIcon name="i-chat" /><span>续改</span>
                  </button>
                  <span class="editor-send-divider" aria-hidden="true"></span>
                  <button class="menu-item editor-send-new" type="button" role="menuitem" aria-label="CHAT 改图 · 新对话" title="新对话改图" :disabled="sendDisabled" @click="close(); sendSelection('chat', true)">
                    <AppIcon :name="chatSource ? 'i-plus' : 'i-chat'" /><span v-if="!chatSource">新对话</span>
                  </button>
                </div>
                <p v-if="chatSource" class="editor-send-context" :title="chatSource.title">{{ chatSource.title }}</p>
              </template>
            </PopoverMenu>
          </div>
          <div
            class="editor-toolbar"
            :class="{ 'canvas-recede-hide': coCreate }"
            role="toolbar"
            aria-label="画布工具"
            :hidden="layerOpen || (!shown && !coCreate)"
          >
            <span v-if="comparison && (previewError || previewBusy || !comparison.compatible)" class="editor-comparison-note" role="status">{{ previewError || (previewBusy ? '准备预览…' : '画幅不一致，仅保留 AI 生成图') }}</span>
            <div v-show="selecting" ref="annotationToolbar"></div>
            <div class="editor-mask-tools editor-tool-capsule" role="group" aria-label="蒙版画笔" :hidden="!maskActive || selecting">
                <button class="ibtn" type="button" aria-label="导入黑白蒙版" data-tip="导入黑白蒙版"
                  :disabled="locked" @click="maskFile?.click()"><AppIcon name="i-upload" /></button>
                <button
                  class="ibtn"
                  type="button"
                  aria-label="画笔"
                  data-tip="画笔 · B"
                  :aria-pressed="!eraser && !focusTool"
                  @click="setBrush(false)"
                >
                  <AppIcon name="i-brush" /></button
                ><button
                  class="ibtn"
                  type="button"
                  aria-label="橡皮擦"
                  data-tip="橡皮擦 · E"
                  :aria-pressed="eraser && !focusTool"
                  @click="setBrush(true)"
                >
                  <AppIcon name="i-eraser" /></button
                ><button v-if="view.focusing" id="editorSelectFocus" class="ibtn" type="button" aria-label="框选聚焦范围" data-tip="聚焦范围 · F" :aria-pressed="focusTool" :disabled="locked || !view.focusAvailable" @click="focusTool ? setBrush(eraser) : selectFocus()"><AppIcon name="i-frame" /></button
                ><label class="editor-size"
                  ><input
                    v-model.number="brush"
                    type="range"
                    min="8"
                    max="256"
                    step="1"
                    aria-label="笔刷大小"
                    @input="paintBrush"
                  /><output class="mono">{{ brush }}</output></label
                ><button
                  class="ibtn"
                  type="button"
                  aria-label="撤销"
                  :disabled="locked || !undo"
                  @click="mask?.undo()"
                >
                  <AppIcon name="i-undo" /></button
                ><button
                  class="ibtn"
                  type="button"
                  aria-label="重做"
                  :disabled="locked || !redo"
                  @click="mask?.redo()"
                >
                  <AppIcon name="i-redo" /></button
                ><button
                  class="ibtn"
                  type="button"
                  aria-label="清空蒙版"
                  :disabled="locked"
                  @click="mask?.clear()"
                >
                  <AppIcon name="i-trash" /></button
                >
            </div>
            <EditComparisonTools v-if="comparison" v-show="!selecting" :mode="comparisonMode" :compact="coCreate && layout.compact.value" :color-match="colorMatch" :can-composite="!!comparison.info.mask && comparison.compatible" :busy="previewBusy" :locked="locked" :can-apply="unsavedPreview" :reason="!comparison.info.mask ? '本轮没有明确范围的蒙版' : !comparison.compatible ? '方向或宽高比不符，无法应用蒙版' : undefined" @select="showComparison" @color="toggleColorMatch" @fusion="openFusion" @apply="applyComparison" />
            <button v-show="coCreate" ref="versionToggle" class="edit-versions-toggle editor-tool-capsule" type="button" aria-label="浏览编辑版本" :aria-expanded="layout.compact.value ? versionBrowserOpen : rail" @click="toggleVersions"><AppIcon name="i-history" /><span>版本</span><b>{{ ordered.length }}</b><AppIcon name="i-chevron" /></button>
            <Teleport v-if="sheetMode" :to="layerPeekHost ?? 'body'" :disabled="!layerPeekHost">
            <div class="canvas-sheet-peek" role="group" aria-label="创作面板">
              <div class="canvas-peek-surface">
                <button class="canvas-sheet-grip canvas-peek-grip" type="button" data-sheet-grip aria-label="展开创作面板" title="上拉展开" @click="canvasSheet.tap()"></button>
                <div class="canvas-peek-entries">
                  <button type="button" :aria-label="layerOpen ? '打开分件' : '打开表单'" :title="layerOpen ? '分件' : '表单'" @click="selectPanel('context')"><AppIcon :name="layerOpen ? 'i-layers' : 'i-menu'" /></button>
                  <button type="button" aria-label="打开 ASK" title="ASK" @click="selectPanel('ask')"><AppIcon name="i-ask" /></button>
                </div>
              </div>
            </div>
            </Teleport>
            <div v-show="!selecting && !!shown" class="editor-tool-controls">
              <!-- One capsule, hairlines between purposes: edit modes, picture actions, view. -->
              <div class="editor-main-tools editor-tool-capsule">
                <div class="editor-tool-group editor-picture-ops" role="group" aria-label="编辑工具">
                  <EditToolMode id="editorAnnotate" label="批注" aria-label="批注工具" :icon="annotationTool.icon" :title="annotationTool.label" :active="selecting" :value="selecting ? selection?.tool ?? 'point' : 'point'" menu-label="批注方式" :options="annotationOptions" :disabled="locked || !shown || !!comparison" @toggle="selecting ? closeSelection() : annotate()" @select="value => annotate(value as AnnotationShape)" />
                  <EditToolMode ref="inpaintMode" class="inpaint-mode" id="editorInpaint" :label="view.generative ? '蒙版' : view.focusing ? '聚焦' : '重绘'" :aria-label="view.generative ? '蒙版' : view.focusing ? '聚焦重绘' : '重绘'" :icon="view.focusing ? 'i-frame' : 'i-mask'" :active="s.mode === 'inpaint'" :value="view.focusing ? 'focused' : 'ordinary'" menu-label="重绘方式" :options="inpaintOptions" :disabled="locked || !editorModels({ models: view.models }, 'inpaint').length" @toggle="changeInpaint()" @select="value => changeInpaint(value === 'focused')" />
                  <EditToolMode ref="upscaleMode" class="upscale-mode" id="editorUpscale" label="放大" icon="i-upscale" :title="upscaleTitle" :active="view.upscaleOpen" :value="upscaleKind" controls="editorUpscalePop" menu-label="放大方式" :options="upscaleOptions" :disabled="locked || !upModels.length" @toggle="editor.upscaleToggle(!view.upscaleOpen)" @select="changeUpscale" />
                  <DirectorTools ref="directorPanel" />
                </div>
                <div class="editor-tool-group editor-info-actions" :hidden="!view.viewed" role="group" aria-label="图片操作">
                  <EvolutionAction v-if="shown && shown.kind !== 'source'" :record-id="shown.recordId" :target="evolutionTarget('edit', editor.session.id)" :disabled="locked || unsavedPreview" />
                  <button v-if="view.viewed" class="ibtn" type="button"
                    :aria-label="editor.isFavorite(shown) ? '已收藏' : '收藏图片'" :data-tip="editor.isFavorite(shown) ? '已收藏' : '收藏'"
                    :aria-pressed="editor.isFavorite(shown)" :disabled="locked || unsavedPreview || view.saving || editor.isFavorite(shown)" @click="editor.saveFavorite(shown)">
                    <AppIcon name="i-star" />
                  </button>
                  <button
                    class="ibtn editor-wide-action"
                    type="button"
                    aria-label="设为底图"
                    data-tip="设为底图"
                    :hidden="!shown || shown === view.base || unsavedPreview"
                    :disabled="locked"
                    @click="shown && editor.setBase(shown.id)"
                  >
                    <AppIcon name="i-pin" /></button
                  ><button
                    class="ibtn editor-wide-action"
                    type="button"
                    aria-label="按住对比来源图"
                    data-tip="按住对比 · \"
                    :hidden="!parent"
                    @pointerdown.prevent="compare(true)"
                    @pointerup="compare(false)"
                    @pointerleave="compare(false)"
                    @pointercancel="compare(false)"
                    @blur="compare(false)"
                    @keydown.space.prevent="compare(true)"
                    @keydown.enter.prevent="compare(true)"
                    @keyup="compare(false)"
                  >
                    <AppIcon name="i-compare" /></button
                  ><a
                    class="ibtn"
                    aria-label="下载"
                    data-tip="下载"
                    :href="unsavedPreview ? undefined : shown?.url"
                    :download="shown?.name" :aria-disabled="unsavedPreview"
                    ><AppIcon name="i-download"
                  /></a>
                </div>
                <EditViewMenu @step="canvas?.step($event)" @fit="canvas?.fit()" @actual="canvas?.zoomTo(1)" @hand="canvas?.toggleHand()" />
                <div class="editor-tool-group editor-more-actions">
                  <PopoverMenu id="editorMoreActions" label="更多操作" side="up" compact menu-class="editor-flyout">
                    <template #trigger="{ open, toggle }"><button class="ibtn" type="button" aria-label="更多操作" data-tip="更多" aria-haspopup="menu" :aria-expanded="open" aria-controls="editorMoreActions" @click="toggle"><AppIcon name="i-more" /></button></template>
                    <template #default="{ close }">
                      <button v-if="view.viewed && shown && shown !== view.base && !unsavedPreview" class="menu-item" type="button" role="menuitem" :disabled="locked" @click="close(true); editor.setBase(shown.id)"><AppIcon name="i-pin" /><span class="menu-label">设为底图</span></button>
                      <button v-if="view.viewed && parent" class="menu-item" type="button" role="menuitem" aria-label="按住对比来源图" @pointerdown.prevent="compare(true)" @pointerup="compare(false)" @pointerleave="compare(false)" @pointercancel="compare(false)" @blur="compare(false)" @keydown.space.prevent="compare(true)" @keydown.enter.prevent="compare(true)" @keyup="compare(false)"><AppIcon name="i-compare" /><span class="menu-label">按住对比</span><span class="menu-meta">\</span></button>
                      <div v-if="view.viewed && (parent || shown && shown !== view.base && !unsavedPreview)" class="editor-menu-separator" role="separator"></div>
                      <button class="menu-item" type="button" role="menuitem" @click="close(true); canvas?.fit()"><AppIcon name="i-fit" /><span class="menu-label">适应窗口</span></button>
                      <button class="menu-item" type="button" role="menuitem" aria-label="缩放到 100%" @click="close(true); canvas?.zoomTo(1)"><span class="editor-menu-actual mono" aria-hidden="true">1:1</span><span class="menu-label">原始大小</span></button>
                    </template>
                  </PopoverMenu>
                </div>
              </div>
            </div>
            <div ref="goDock" v-show="coCreate" class="edit-canvas-run generation-form" :aria-busy="view.busy"></div>
          </div>
        </div>
      </section>
      <div v-show="coCreate && layout.panel.value && !layout.compact.value" ref="canvasSplitter" class="edit-canvas-splitter" role="separator" tabindex="0" aria-orientation="vertical" aria-label="调整编辑侧栏宽度" aria-valuemin="25" aria-valuemax="45" :aria-valuenow="Math.round(layout.ratio.value * 100)"></div>
      <Transition name="canvas-tray" :css="layout.trayMotion.value" :duration="layout.trayDuration.value" @after-leave="layout.settleTray()">
      <aside v-show="coCreate && layout.panel.value" ref="sheet" class="edit-canvas-sidebar canvas-sheet-tray" aria-label="编辑创作侧栏">
        <header v-show="layout.compact.value" class="edit-sidebar-head canvas-tray-head" :class="{ 'is-folded': layout.headFolded.value && !sheetMode }"><button v-if="sheetMode" class="canvas-sheet-grip" type="button" data-sheet-grip :aria-label="layout.detent.value === 'half' ? '展开到全屏' : '收回半屏'" title="拖动调整高度" @click="canvasSheet.tap()"></button><div class="canvas-sheet-actions"><button class="ibtn" type="button" aria-label="收起编辑面板" @click="layout.panel.value = null"><AppIcon name="i-close" /></button><button class="ibtn canvas-fold" type="button" aria-label="收起顶栏" @click="layout.toggleHead($event)"><AppIcon name="i-chevron" /></button></div><div ref="switchSide"></div><button v-show="layout.headFolded.value" class="canvas-head-handle" type="button" aria-label="展开顶栏" @click="layout.toggleHead($event)"></button></header>
        <div class="edit-sidebar-content canvas-sheet-content" :data-pane-motion="layout.paneMotion.value || undefined">
          <div ref="askHost" class="edit-canvas-ask canvas-sheet-ask" @focusin="canvasSheet.focus"></div>
          <section v-show="formShown" class="edit-canvas-form" aria-label="EDIT 表单" @focusin="(!layerOpen || ($event.target as HTMLElement)?.matches('textarea, input:not([type]), input[type=text], input[type=number]')) && canvasSheet.focus($event)"><div v-show="!layerOpen" class="edit-form-title"><AppIcon name="i-menu" />表单</div><div ref="formSide" class="edit-form-side"></div></section>
        </div>
      </aside>
      </Transition>
      <aside
        v-if="layerOpen && !coCreate"
        v-show="layerRail && layerState.hasProject"
        ref="layerRailHost"
        class="layer-rail"
        aria-label="正式图层栈栏"
      >
        <div
          class="layer-rail-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧图层栏宽度"
          tabindex="0"
          @pointerdown="startLayerRailResize"
          @dblclick="resetLayerRailWidth"
          @keydown="nudgeLayerRailWidth"
        ></div>
      </aside>
      <Teleport :to="versionTarget || 'body'" :disabled="!coCreate || !versionTarget">
      <aside v-show="!layerOpen" class="gallery editor-rail" :class="{ 'edit-canvas-versions': coCreate, 'mobile-versions': coCreate && layout.compact.value }" aria-label="版本">
        <div class="gallery-head">
          <span class="mono">{{ ordered.length }}</span>
        </div>
        <div class="tray" :class="{ 'mobile-tray': coCreate && layout.compact.value }">
          <button
            v-for="v in ordered"
            :key="v.id"
            class="tile"
            type="button"
            :data-version-id="v.id"
            :style="{ '--image-ratio': v.width / v.height }"
            :data-base="groupIsBase(v.id) || undefined"
            :aria-current="v.id === s.viewId"
            :title="`${editor.reference(v)} · 点击角标复制引用`"
            :aria-label="`${editor.label(v)} · ${label(v)} · ${v.width}×${v.height}${v.id === s.baseId ? ' · 底图' : ''}`"
            :draggable="!coCreate || !layout.compact.value"
            @dragstart="dragVersion(v.id, $event)"
            @click="browseVersion(v.id)"
            @dblclick="(!coCreate || !layout.compact.value) && editor.setBase(v.id)"
          >
            <img :src="versionsVisible ? v.thumbUrl : undefined" :width="v.width" :height="v.height" alt="" loading="lazy" decoding="async" draggable="false" /><span class="tile-id" role="button" tabindex="0" :aria-label="`复制 ${editor.reference(v)}`" @click.stop="copyReference(v)" @keydown.enter.stop.prevent="copyReference(v)" @keydown.space.stop.prevent="copyReference(v)">{{ editor.label(v) }}</span><span
              v-if="groupIsBase(v.id)"
              class="tile-pin"
              ><AppIcon name="i-pin" /></span
            ><span v-if="v.director" class="director-badge"><AppIcon :name="directorTools.find(t => t.id === v.director?.tool)?.icon ?? 'i-dt-wand'" /></span><span
              v-if="v.sequence !== 1 && !groupIsBase(v.id) && !view.busy"
              class="tile-x"
              role="button"
              aria-label="移除"
              @click.stop="editor.remove(v.id)"
              >×</span
            >
          </button>
        </div>
      </aside>
      </Teleport>
    </div>
    <Teleport :to="switchTarget || 'body'" :disabled="!switchTarget"><CanvasPanelSwitch v-show="switchShown" label="编辑侧栏内容" :options="panelOptions" :selected="layout.panel.value" @select="selectPanel($event as 'ask' | 'context')" /></Teleport>
    <dialog ref="versionBrowser" class="mobile-library edit-version-browser" aria-label="编辑版本" @cancel.prevent="versionBrowserOpen = false" @close="versionBrowserOpen = false" @click.self="versionBrowserOpen = false" @keydown.stop>
      <div class="mobile-library-bar"><div class="edit-browser-title"><AppIcon name="i-history" />版本 <b>{{ ordered.length }}</b></div><button class="ibtn mobile-library-close" type="button" aria-label="收起编辑版本" @click="versionBrowserOpen = false"><AppIcon name="i-close" /></button></div>
      <div ref="versionBrowserBody" class="mobile-library-scroll" :class="{ 'is-empty': !ordered.length }"><div v-if="!ordered.length" class="tray-empty"><AppIcon name="i-history" /><p>还没有编辑版本</p></div></div>
    </dialog>
    <div
      ref="pop"
      id="editorUpscalePop"
      class="menu editor-flyout editor-mini editor-upscale-panel"
      popover
      role="dialog"
      :aria-label="upscaleTitle"
      @toggle="upscaleToggle"
    >
      <div class="editor-mini-params"><div class="editor-mini-row"><span class="editor-mini-label">模型</span><span v-if="upscaleChoices.length === 1" class="editor-mini-value">{{ upscaleChoices[0].profileId === 'nai-official-v1' ? 'NovelAI Upscale' : upscaleChoices[0].name }}</span></div></div>
      <div v-if="upscaleChoices.length > 1" class="editor-pop-list" role="radiogroup" aria-label="放大模型">
          <label
            v-for="m in upscaleChoices"
            :key="m.id"
            class="menu-item editor-pop-item"
            ><input
              type="radio"
              name="editorUpscaleModel"
              :value="m.id"
              :checked="s.chosen.upscale === m.id"
              :disabled="locked"
              @change="editor.setModel(m.id, 'upscale')"
            /><span class="menu-label">{{ m.profileId === 'nai-official-v1' ? 'NovelAI Upscale' : m.name }}</span
            ><AppIcon class="menu-check" name="i-check" /></label
          >
        <span v-if="!upscaleChoices.length">暂无可用模型</span>
      </div>
      <div
        class="editor-pop-options"
        :hidden="
          view.upscaleModel?.provider === 'novelai' ||
          !Object.keys(view.upscaleModel?.fields || {}).length
        "
      >
        <div
          v-for="(field, key) in view.upscaleModel?.fields"
          :key="key"
          class="editor-pop-option"
        >
          <label :for="`editorOption-${key}`">{{
            field.label || optionLabels[key] || key
          }}</label
          ><ModelParameterInput
            :id="`editorOption-${key}`"
            :value="upOptions[key]"
            :field="field"
            :disabled="locked"
            @change="editor.setOption(key, $event)"
          />
        </div>
      </div>
      <textarea
        class="editor-pop-detail"
        rows="3"
        maxlength="24000"
        placeholder="细节描述（可选）"
        aria-label="细节描述"
        :hidden="!view.upscaleModel || view.upscaleModel.provider === 'novelai'"
        :value="s.fields.detail"
        :disabled="locked"
        @input="
          editor.patch({ detail: ($event.target as HTMLTextAreaElement).value })
        "
      ></textarea>
      <div v-if="view.upscaleWarning" class="quota-warning" role="status">
        <AppIcon name="i-alert" /><span>{{ view.upscaleWarning }}</span>
      </div>
      <div
        v-if="view.upscale.error"
        class="quota-warning editor-err"
        role="alert"
      >
        <AppIcon name="i-alert" /><span>{{ view.upscale.error }}</span
        ><button
          class="ibtn ibtn-xs"
          type="button"
          aria-label="重新报价"
          @click="editor.retry('upscale', true)"
        >
          <AppIcon name="i-retry" />
        </button>
      </div>
      <div class="editor-mini-run"><span class="editor-mini-facts"><template v-if="view.upscaleModel?.profileId === 'nai-official-v1' && view.viewed"><span class="editor-mini-cap mono">{{ NAI_OFFICIAL_UPSCALE.factor }}×</span><span class="editor-mini-cap mono">{{ view.viewed.width * NAI_OFFICIAL_UPSCALE.factor }}×{{ view.viewed.height * NAI_OFFICIAL_UPSCALE.factor }}</span></template></span><button
        class="btn btn-primary btn-go"
        id="editorUpscaleRun"
        type="button"
        :disabled="
          locked || !view.upscale.canRun || !shown || !!view.upscaleWarning
        "
        @click="editor.run('upscale')"
      >
        <AppIcon name="i-upscale" /><span>放大</span
        ><span v-if="view.upscale.quote && quoteLabel(view.upscale.quote)" class="cost-tag"
          ><AppIcon name="i-points" /><b>{{
            quoteLabel(view.upscale.quote)
          }}</b></span
        >
      </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.focus-region { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.focus-region[data-selecting="true"] { pointer-events: auto; cursor: crosshair; touch-action: none; }
.focus-region[hidden], .focus-box[hidden] { display: none; }
.focus-box { position: absolute; box-sizing: border-box; border: 1.5px solid #fff; box-shadow: 0 0 0 1px rgb(0 0 0 / 50%), 0 0 0 100vmax rgb(8 8 14 / 46%); }
.focus-box:focus-visible { outline: 2px solid var(--a); outline-offset: -4px; }
.focus-region[data-selecting="true"] .focus-box { cursor: move; }
.focus-label { position: absolute; top: 4px; left: 4px; padding: 2px 5px; max-width: calc(100% - 8px); overflow: hidden; color: #fff; background: rgb(14 12 22 / 78%); border-radius: 6px; font-size: var(--fz-2xs); line-height: 1.4; pointer-events: none; }
.editor-resolution output { font-size: var(--fz-2xs); color: var(--fg-3); }
.editor-resolution-input { position: relative; }
.editor-resolution-input input { padding-inline-end: 26px; }
.editor-resolution-input span { position: absolute; inset-inline-end: 10px; top: 50%; transform: translateY(-50%); color: var(--fg-3); pointer-events: none; }
.focus-handle { position: absolute; width: 8px; height: 8px; background: #fff; border: 1px solid rgb(0 0 0 / 55%); border-radius: 2px; display: none; }
.focus-region[data-selecting="true"] .focus-handle { display: block; }
.focus-handle[data-corner="nw"] { top: -1px; left: -1px; cursor: nwse-resize; }
.focus-handle[data-corner="ne"] { top: -1px; right: -1px; cursor: nesw-resize; }
.focus-handle[data-corner="sw"] { bottom: -1px; left: -1px; cursor: nesw-resize; }
.focus-handle[data-corner="se"] { bottom: -1px; right: -1px; cursor: nwse-resize; }
.focus-handle[data-corner="n"] { top: -1px; left: 50%; translate: -50% 0; cursor: ns-resize; }
.focus-handle[data-corner="s"] { bottom: -1px; left: 50%; translate: -50% 0; cursor: ns-resize; }
.focus-handle[data-corner="e"] { right: -1px; top: 50%; translate: 0 -50%; cursor: ew-resize; }
.focus-handle[data-corner="w"] { left: -1px; top: 50%; translate: 0 -50%; cursor: ew-resize; }
.editor[data-hand="on"] .focus-region { pointer-events: none; }
</style>
<style scoped src="../../shared/canvas-motion.css"></style>
<style scoped src="../../shared/canvas-surface.css"></style>
<style scoped src="../../shared/canvas-sheet.css"></style>
<style scoped>
.layer-host { display: grid; grid-template-rows: minmax(0, 1fr); overflow: hidden; }
.editor-mode-seg { flex: none; gap: 2px; height: 32px; align-items: center; }
.editor-mode-btn { display: inline-flex; align-items: center; justify-content: center; height: 24px; padding: 0 11px; border-radius: var(--r1); font-size: var(--fz-xs); color: var(--seg-ink); white-space: nowrap; transition: background var(--t1) var(--e), color var(--t1) var(--e); }
.editor-mode-btn:not(:disabled, [aria-pressed="true"]):hover { color: var(--fg-2); background: var(--seg-hover-bg); }
.editor-mode-btn[aria-pressed="true"] { background: var(--seg-active-bg); color: var(--seg-active-ink); font-weight: var(--seg-active-weight); box-shadow: var(--seg-active-shadow); }
.editor-mode-btn:disabled { opacity: 0.45; pointer-events: none; }
.layer-canvas-info { justify-content: flex-start; gap: 12px; padding-right: 60px; }
.layer-canvas-info:not(:has(> :not(:empty))) { display: none; }
.editor[data-layer]:not(.edit-collaboration) { --editor-rail: var(--layer-rail, 248px); }
.editor[data-layer][data-rail="off"]:not(.edit-collaboration) { --editor-rail: 0px; }
.editor[data-layer][data-layer-empty]:not(.edit-collaboration) { --editor-panel: 0px; --editor-rail: 0px; }
.editor[data-layer][data-layer-empty]:not(.edit-collaboration) .layer-host { border-right-color: transparent; pointer-events: none; }
.editor[data-layer][data-layer-empty]:not(.edit-collaboration) #editorSplitter { visibility: hidden; pointer-events: none; }
.editor[data-layer] .editor-bar-end .ibtn[aria-pressed="true"] { color: var(--a); }
.layer-rail { position: relative; grid-column: 4; grid-row: 1; display: grid; grid-template-rows: minmax(0, 1fr); min-width: 0; min-height: 0; background: var(--chrome); border-left: 1px solid var(--line); }
.layer-rail-splitter { position: absolute; top: 0; bottom: 0; left: -4px; z-index: 6; width: 8px; cursor: col-resize; touch-action: none; }
.layer-rail-splitter::after { content: ''; position: absolute; top: 0; bottom: 0; left: 3px; width: 2px; background: transparent; transition: background var(--t1) var(--e); }
.layer-rail-splitter:is(:hover, :focus-visible)::after,
.editor[data-drag="on"] .layer-rail-splitter::after { background: var(--a); }
.edit-canvas-head[data-layer] > .popover-menu-host { margin-left: auto; }
.edit-canvas-head[data-layer] .edit-switch-home { margin-left: 0; }
.edit-canvas-head .layer-entry { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 5px; width: auto; padding-inline: 10px; white-space: nowrap; font-size: var(--fz-xs); font-weight: var(--fw-medium); --ico: var(--ico-sm); }
.layer-head-host { display: flex; flex: 0 1 auto; align-items: center; min-width: 0; }
.layer-view-host { display: flex; flex: none; align-items: center; min-width: 0; }
.layer-head-host:empty,
.layer-view-host:empty,
.layer-empty-host:empty { display: none; }
.layer-empty-host { position: absolute; inset: 0; z-index: 4; pointer-events: none; }
@container editor-mat (max-width: 520px) {
  .edit-canvas-head[data-layer] .layer-entry { width: 36px; padding-inline: 0; }
  .edit-canvas-head[data-layer] .layer-entry-label { display: none; }
  .layer-tools-host { padding-inline: 6px; }
}
.layer-tools-host { position: absolute; z-index: 5; inset: 0; display: flex; align-items: flex-end; justify-content: center; padding: 0 12px 14px; pointer-events: none; transition: opacity var(--t1) var(--e), visibility 0s; }
.editor[data-layer] .editor-viewport { padding-top: 56px; padding-bottom: 84px; }
.edit-collaboration[data-layer] .editor-viewport { padding-top: 62px; }
.layer-peek-host { position: absolute; right: 0; bottom: max(16px, env(safe-area-inset-bottom)); left: 0; z-index: 6; display: flex; justify-content: center; pointer-events: none; }
.layer-peek-host .canvas-sheet-peek { pointer-events: auto; }
.editor.canvas-sheet[data-layer]:not([data-sheet-pane]) .layer-tools-host { padding-bottom: max(38px, calc(env(safe-area-inset-bottom) + 26px)); }
.editor.canvas-sheet[data-layer][data-sheet-pane] .layer-tools-host { bottom: var(--sheet-cover, 0px); padding-bottom: 8px; }
.editor.canvas-sheet[data-layer][data-sheet-pane="ask"] .layer-tools-host { opacity: 0; visibility: hidden; pointer-events: none; }
.editor.canvas-sheet[data-layer][data-sheet-pane] .editor-viewport { padding-bottom: 102px; }
.editor.canvas-sheet[data-layer][data-sheet-pane="context"] .edit-canvas-form { bottom: 0; }
</style>
<style scoped src="./edit-canvas.css"></style>
<style scoped src="../../shared/canvas-history.css"></style>
