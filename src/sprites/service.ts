// 立绘工作区的应用级服务：持有底图任务、原图字节与 Object URL，KeepAlive 切换不影响在途任务。
import { markRaw, shallowRef } from 'vue';
import type { ApplicationServices } from '../services/application.ts';
import type { Drawing } from '../services/drawing.ts';
import type { Bridge } from '../bridge/service.ts';
import type { Ui } from '../app/ui.ts';
import { message } from '../app/ui.ts';
import { collect, drawingPayload, sizeProblem } from '../domain/drawing.ts';
import type { DrawingForm } from '../domain/drawing.ts';
import { emptyReferences } from '../domain/nai-references.ts';
import { validateNaiText } from '../domain/nai-input.ts';
import { createCostNotice } from '../domain/quote.ts';
import { consumeImage } from '../services/image-response.ts';
import { BASE_MOOD, buildSpritePrompt, dnaProblem, variantSeed } from './dna.ts';
import type { SpriteDna } from './dna.ts';
import { baseFiles, spriteDirectory } from './batch.ts';
import type { SpriteRecipe } from './batch.ts';
import { variantMode } from './variant-mode.ts';
import type { VariantMode } from './variant-mode.ts';

export interface SpriteSubject { character: { id: string; name: string }; outfit: { id: string; label: string } | null }
export interface SpriteResult extends SpriteSubject {
  id: string; url: string; blob: Blob; width: number; height: number;
  dna: SpriteDna; attempt: number; seed: number; params: Record<string, unknown>;
  connection: string; modelName: string; createdAt: number;
  /** Frozen at generation: later writes never follow a different project. */
  projectId: string | null;
  written: { batch: string; image: string } | null;
}
export interface SpritesState {
  busy: boolean; writing: boolean; label: string; error: string; writeError: string;
  result: SpriteResult | null;
  variant: { mode: VariantMode; connection: string } | null; variantError: string;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
async function asPng(blob: Blob) {
  const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (PNG.every((b, i) => head[i] === b)) return blob.type === 'image/png' ? blob : new Blob([blob], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally { bitmap.close(); }
}

export function createSprites(deps: { services: ApplicationServices; drawing: Drawing; bridge: Bridge; ui: Pick<Ui, 'toast'> }) {
  const { services, drawing, bridge, ui } = deps;
  const state = shallowRef<SpritesState>({ busy: false, writing: false, label: '', error: '', writeError: '', result: null, variant: null, variantError: '' });
  const set = (patch: Partial<SpritesState>) => { state.value = { ...state.value, ...patch }; };
  let abort: AbortController | undefined, disposed = false, variantKey = '', variantRead: AbortController | undefined;

  /** Capability of the connection the next (or last) base image uses; read from its cached catalog only. */
  async function refreshVariant(connection = state.value.result?.connection ?? drawing.snapshot().model?.connection ?? '', retry = false) {
    if (!connection) { variantKey = ''; variantRead?.abort(); set({ variant: null, variantError: '未配置可用的图像连接' }); return; }
    // A failed read is retried only on explicit request (workspace activation), never per drawing update.
    if (connection === variantKey && (!retry || state.value.variant)) return;
    variantKey = connection; variantRead?.abort();
    const own = variantRead = new AbortController();
    try {
      const catalog = await services.gateway(connection).catalog(false, own.signal);
      if (own.signal.aborted || disposed) return;
      set({ variant: { mode: variantMode(catalog.models, connection), connection }, variantError: '' });
    } catch (e) {
      if (own.signal.aborted || disposed) return;
      set({ variant: null, variantError: `无法读取连接能力：${message(e)}` });
    }
  }
  const stopDrawing = drawing.subscribe(() => { if (!state.value.result && (drawing.snapshot().model?.connection ?? '') !== variantKey) void refreshVariant(); });

  function replaceResult(next: SpriteResult | null) {
    const previous = state.value.result;
    if (previous && previous.url !== next?.url) URL.revokeObjectURL(previous.url);
    set({ result: next, writeError: '' });
  }

  async function write(batch: string) {
    const result = state.value.result;
    if (!result || result.written || state.value.writing) return;
    // The page shows bridge.projectWriteIssue itself; nothing is written and nothing is stored elsewhere.
    if (bridge.projectWriteIssue.value) return;
    if (!result.projectId || result.projectId !== bridge.projectId()) {
      set({ writeError: '这张底图生成时挂载的不是当前企划（或尚未挂载），不能写入；请在当前企划中重画。' }); return;
    }
    let paths: ReturnType<typeof baseFiles>, name: string;
    try { name = batch.trim(); paths = baseFiles(spriteDirectory(result.character.id, name), result.seed); }
    catch (e) { set({ writeError: message(e) }); return; }
    const recipe: SpriteRecipe = {
      schema: 'koma.sprite.recipe.v1', kind: 'base', mood: BASE_MOOD, character: result.character, outfit: result.outfit,
      dna: result.dna, attempt: result.attempt, seed: result.seed, image: paths.image.split('/').at(-1)!, params: result.params,
      created_at: new Date(result.createdAt).toISOString(),
    };
    set({ writing: true, writeError: '' });
    try {
      await bridge.writeProjectFiles(result.projectId, [
        { path: paths.image, value: result.blob },
        { path: paths.recipe, value: JSON.stringify(recipe, null, 2) },
      ]);
      if (state.value.result?.id === result.id) set({ result: markRaw({ ...result, written: { batch: name, image: paths.image } }) });
      ui.toast(`已写入 ${paths.image}`, 'ok');
    } catch (e) {
      if (state.value.result?.id === result.id) set({ writeError: message(e) });
    } finally { set({ writing: false }); }
  }

  /** One request through the IMAGE pipeline. attempt only offsets the DNA seed; nothing is retried. */
  async function generate(subject: SpriteSubject, dna: SpriteDna, attempt: number, batch: string) {
    if (state.value.busy) { ui.toast('底图正在生成，请稍候或先取消'); return; }
    const d = drawing.snapshot(), model = d.model;
    if (!model) { set({ error: d.catalogError || '请先在设置中配置图像供应商和 API Key' }); return; }
    const problem = dnaProblem(dna) || (sizeProblem(dna.width, dna.height, model.maxPixels).fatal ? sizeProblem(dna.width, dna.height, model.maxPixels).message : '');
    if (problem) { set({ error: problem }); return; }
    const seed = variantSeed(dna.seed, attempt);
    // IMAGE board settings (model, sampler, steps, guidance, quality presets) with the DNA's
    // prompt/negative/seed/size; no characters or references, single image.
    const form: DrawingForm = { ...d.form, prompt: buildSpritePrompt(dna, BASE_MOOD), negative: dna.negative, seed: String(seed), width: dna.width, height: dna.height,
      batchCount: 1, characters: [], naiReferences: emptyReferences(), transparentBg: false };
    let params: ReturnType<typeof collect>, payload: ReturnType<typeof drawingPayload>;
    try { params = collect(form, model, 1); payload = drawingPayload(params); validateNaiText(payload); }
    catch (e) { set({ error: message(e) }); return; }
    const projectId = bridge.projectId(), frozen = structuredClone({ subject, dna });
    const own = abort = new AbortController();
    set({ busy: true, label: attempt ? `重画中（第 ${attempt} 次）` : '生成底图中', error: '', writeError: '' });
    try {
      const run = await services.runTask({ id: crypto.randomUUID(), workspace: 'image', sessionId: `sprites:${subject.character.id}`, snapshot: { ...params, sprite: { mood: BASE_MOOD, attempt } } }, async task => {
        let modelName = model.name;
        const out = await task.execute(model, payload, (r, native, s) => consumeImage(r, native, s, payload, params.optimize), {
          notice: createCostNotice(null), onNotice: text => ui.toast(text), signal: task.signal,
          onSource: source => { modelName = source.model.name; },
        });
        const blob = await asPng(out.value.blob);
        task.signal.throwIfAborted();
        return { blob, size: out.value.size, connection: out.via.connection, modelName };
      }, own.signal);
      if (run.status !== 'completed') { set({ error: run.status === 'busy' ? '其他工作区或标签页正在生成，请稍后再试' : '数据维护中，请稍后重试' }); return; }
      if (disposed) return;
      const { blob, size, connection, modelName } = run.value;
      replaceResult(markRaw({ id: crypto.randomUUID(), url: URL.createObjectURL(blob), blob, ...size, ...frozen.subject, dna: frozen.dna, attempt, seed,
        params: { ...params, modelName }, connection, modelName, createdAt: Date.now(), projectId, written: null }));
      void refreshVariant(connection);
      // Results land in the batch directory as soon as the project is writable; otherwise the reason stays visible.
      await write(batch);
    } catch (e) {
      if (!disposed) set({ error: own.signal.aborted ? '已取消' : message(e) });
    } finally {
      if (abort === own) abort = undefined;
      if (!disposed) set({ busy: false, label: '' });
    }
  }

  return {
    state,
    generate,
    write,
    refreshVariant,
    cancel: () => abort?.abort(new DOMException('已取消', 'AbortError')),
    dispose() {
      disposed = true; abort?.abort(); variantRead?.abort(); stopDrawing();
      const url = state.value.result?.url; if (url) URL.revokeObjectURL(url);
    },
  };
}
export type Sprites = ReturnType<typeof createSprites>;
