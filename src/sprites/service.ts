// 立绘工作区的应用级服务：持有底图、差分、透明版的原图字节与 Object URL，KeepAlive 切换不影响在途任务。
// 所有生成逐张经应用级 runTask：并发 1、不自动重试；写盘只经 Bridge writeProjectFiles。
import { markRaw, shallowRef } from 'vue';
import type { ApplicationServices } from '../services/application.ts';
import type { Drawing } from '../services/drawing.ts';
import type { Bridge, ProjectWrite } from '../bridge/service.ts';
import type { Ui } from '../app/ui.ts';
import { message } from '../app/ui.ts';
import { collect, drawingPayload, sizeProblem } from '../domain/drawing.ts';
import type { DrawingForm } from '../domain/drawing.ts';
import type { CatalogModel } from '../domain/catalog.ts';
import { buildNAIEditPayload, naiEditModels } from '../domain/media.ts';
import { directorSize } from '../domain/director-tools.ts';
import type { ImagePayload } from '../gateway/routes.ts';
import { naiPrompt } from '../gateway/routes.ts';
import { emptyReferences } from '../domain/nai-references.ts';
import { validateNaiText } from '../domain/nai-input.ts';
import { createCostNotice } from '../domain/quote.ts';
import { consumeImage } from '../services/image-response.ts';
import { dataUrl } from '../services/assets.ts';
import { prepareDirectorImage, consumeDirector } from '../native/director-tools.ts';
import { BASE_MOOD, buildSpritePrompt, builtinMood, dnaProblem, variantSeed } from './dna.ts';
import type { MoodSpec, SpriteDna } from './dna.ts';
import { baseFiles, cutoutFiles, expressionFiles, mergeExpressions, spriteDirectory, variantFiles } from './batch.ts';
import type { ExpressionEntry, SpriteRecipe } from './batch.ts';
import { STRENGTH, variantMode } from './variant-mode.ts';
import { writeWhenIdle } from './project-saver.ts';
import type { VariantMode } from './variant-mode.ts';
import { cutoutBlob, cutoutProblem, DEFAULT_CUTOUT } from './cutout.ts';
import type { CutoutOptions } from './cutout.ts';

export interface SpriteSubject { character: { id: string; name: string }; outfit: { id: string; label: string } | null }
export interface SpritePicture { url: string; blob: Blob; width: number; height: number }
export interface SpriteCutout { picture: SpritePicture; options: CutoutOptions; written: string | null }
/** Fields shared by the base and every difference: one picture, its batch files and its review choice. */
interface Shot {
  id: string; mood: MoodSpec; seed: number; attempt: number; params: Record<string, unknown>; createdAt: number;
  written: { batch: string; image: string; recipe: string } | null; writeError: string;
  cutout: SpriteCutout | null; cutoutError: string;
  /** expressions/ slot this picture becomes; null when not adopted. */
  slot: string | null;
  /** Write the transparent version to expressions/ when one exists. */
  transparent: boolean;
}
export interface SpriteResult extends Shot, SpriteSubject {
  kind: 'base'; picture: SpritePicture; dna: SpriteDna; connection: string; modelName: string;
  /** Frozen at generation: later writes never follow a different project. */
  projectId: string | null;
  /** The IMAGE board settings and model the base used; differences reuse them. */
  form: DrawingForm; model: CatalogModel;
}
export type VariantStatus = 'queued' | 'running' | 'done' | 'failed' | 'skipped';
export interface SpriteVariant extends Shot {
  kind: 'variant'; picture: SpritePicture | null; status: VariantStatus; error: string;
  mode: VariantMode; strength: number; defry: number;
}
export type SpriteShot = SpriteResult | SpriteVariant;
export interface VariantOptions { strength: number; defry: number }
export interface SpritesState {
  busy: boolean; writing: boolean; label: string; error: string; writeError: string;
  result: SpriteResult | null; variants: SpriteVariant[];
  variant: { mode: VariantMode; connection: string } | null; variantError: string;
  cutout: CutoutOptions & { auto: boolean };
  expressions: { writing: boolean; error: string; done: string; confirm: { existing: string[] } | null };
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
const picture = (blob: Blob, size: { width: number; height: number }): SpritePicture => markRaw({ url: URL.createObjectURL(blob), blob, width: size.width, height: size.height });
const nameOf = (path: string) => path.split('/').at(-1)!;
const stripImages = (payload: ImagePayload) => { const { init_image: _i, mask_image: _m, referencePlan: _r, preparedReferences: _p, ...rest } = payload; return rest as Record<string, unknown>; };
const stopped = (run: { status: string }) => run.status === 'busy' ? '其他工作区或标签页正在生成，请稍后再试' : '数据维护中，请稍后重试';

export function createSprites(deps: { services: ApplicationServices; drawing: Drawing; bridge: Bridge; ui: Pick<Ui, 'toast'> }) {
  const { services, drawing, bridge, ui } = deps;
  const state = shallowRef<SpritesState>({ busy: false, writing: false, label: '', error: '', writeError: '', result: null, variants: [],
    variant: null, variantError: '', cutout: { ...DEFAULT_CUTOUT, auto: true }, expressions: { writing: false, error: '', done: '', confirm: null } });
  const set = (patch: Partial<SpritesState>) => { state.value = { ...state.value, ...patch }; };
  let abort: AbortController | undefined, disposed = false, variantKey = '', variantRead: AbortController | undefined;

  /** Capability of the connection the next (or last) base image uses; read from its catalog without forcing a refresh. */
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

  const release = (shot: Shot & { picture: SpritePicture | null }) => { if (shot.picture) URL.revokeObjectURL(shot.picture.url); if (shot.cutout) URL.revokeObjectURL(shot.cutout.picture.url); };
  const shots = (): SpriteShot[] => [...(state.value.result ? [state.value.result] : []), ...state.value.variants];
  const find = (id: string) => shots().find(s => s.id === id);
  /** Replace one shot immutably; a shot that has been replaced by a newer run is left alone. */
  function patch(id: string, change: Partial<SpriteResult> | Partial<SpriteVariant>) {
    const s = state.value;
    if (s.result?.id === id) set({ result: markRaw({ ...s.result, ...change } as SpriteResult) });
    else if (s.variants.some(v => v.id === id)) set({ variants: s.variants.map(v => v.id === id ? markRaw({ ...v, ...change } as SpriteVariant) : v) });
  }
  function replaceResult(next: SpriteResult) {
    const previous = state.value.result;
    if (previous) release(previous);
    // Differences of another character no longer belong to this base.
    const keep = previous?.character.id === next.character.id;
    if (!keep) for (const v of state.value.variants) release(v);
    set({ result: next, variants: keep ? state.value.variants : [], writeError: '', expressions: { ...state.value.expressions, confirm: null, done: '' } });
  }
  const writable = (base: SpriteResult) => !bridge.projectWriteIssue.value && !!base.projectId && base.projectId === bridge.projectId();

  /** Write one shot (and its transparent version) into the batch; the batch directory is the draft area. */
  async function write(batch: string, id = state.value.result?.id ?? '') {
    const base = state.value.result, shot = find(id);
    if (!base || !shot || !shot.picture || state.value.writing) return;
    // The page shows bridge.projectWriteIssue itself; nothing is written and nothing is stored elsewhere.
    if (bridge.projectWriteIssue.value) return;
    if (!base.projectId || base.projectId !== bridge.projectId()) {
      patch(id, { writeError: '这张图生成时挂载的不是当前企划（或尚未挂载），不能写入；请在当前企划中重画。' }); return;
    }
    const files: ProjectWrite[] = [];
    let written = shot.written;
    if (!written) {
      let paths: { image: string; recipe: string }, name: string;
      try { name = batch.trim(); const dir = spriteDirectory(base.character.id, name); paths = shot.kind === 'base' ? baseFiles(dir, shot.seed) : variantFiles(dir, shot.mood.name, shot.seed); }
      catch (e) { patch(id, { writeError: message(e) }); return; }
      const common = { schema: 'koma.sprite.recipe.v1' as const, mood: shot.mood.name, character: base.character, outfit: base.outfit, dna: base.dna,
        attempt: shot.attempt, seed: shot.seed, image: nameOf(paths.image), params: shot.params, created_at: new Date(shot.createdAt).toISOString() };
      const recipe: SpriteRecipe = shot.kind === 'base' ? { ...common, kind: 'base' }
        : { ...common, kind: 'variant', mode: shot.mode, mood_tags: shot.mood.tags, base: { image: base.written?.image ?? null, seed: base.seed } };
      files.push({ path: paths.image, value: shot.picture.blob }, { path: paths.recipe, value: JSON.stringify(recipe, null, 2) });
      written = { batch: name, ...paths };
    }
    const cut = shot.cutout && !shot.cutout.written ? { cutout: shot.cutout, paths: cutoutFiles(written.image, shot.cutout.options) } : null;
    if (cut) {
      const recipe: SpriteRecipe = { schema: 'koma.sprite.recipe.v1', kind: 'cutout', source: nameOf(written.image), image: nameOf(cut.paths.image),
        tolerance: cut.cutout.options.tolerance, feather: cut.cutout.options.feather, created_at: new Date().toISOString() };
      files.push({ path: cut.paths.image, value: cut.cutout.picture.blob }, { path: cut.paths.recipe, value: JSON.stringify(recipe, null, 2) });
    }
    if (!files.length) return;
    set({ writing: true }); patch(id, { writeError: '' });
    try {
      await writeWhenIdle(bridge, base.projectId, files);
      const current = find(id);
      if (current) patch(id, { written, ...(cut && current.cutout === cut.cutout ? { cutout: { ...cut.cutout, written: cut.paths.image } } : {}) });
      ui.toast(`已写入 ${cut ? cut.paths.image : written.image}`, 'ok');
    } catch (e) {
      if (find(id)) patch(id, { writeError: message(e) });
    } finally { set({ writing: false }); }
  }

  /** Local solid-background cutout; the original stays, the transparent PNG is saved beside it. */
  async function cutout(id: string, batch: string) {
    const shot = find(id), options = { tolerance: state.value.cutout.tolerance, feather: state.value.cutout.feather };
    if (!shot?.picture) return;
    const problem = cutoutProblem(options);
    if (problem) { patch(id, { cutoutError: problem }); return; }
    if (shot.cutout && shot.cutout.options.tolerance === options.tolerance && shot.cutout.options.feather === options.feather) return;
    try {
      const blob = await cutoutBlob(shot.picture.blob, options);
      const current = find(id);
      if (disposed || !current || current.picture !== shot.picture) return;
      if (current.cutout) URL.revokeObjectURL(current.cutout.picture.url);
      patch(id, { cutout: { picture: picture(blob, shot.picture), options, written: null }, cutoutError: '' });
    } catch (e) { patch(id, { cutoutError: `抠图失败：${message(e)}` }); return; }
    if (state.value.result && writable(state.value.result) && find(id)?.written) await write(batch, id);
  }
  async function afterPicture(id: string, batch: string) {
    if (state.value.result && writable(state.value.result)) await write(batch, id);
    if (state.value.cutout.auto) await cutout(id, batch);
  }

  /** One request through the IMAGE pipeline. attempt only offsets the DNA seed; nothing is retried. */
  async function generate(subject: SpriteSubject, dna: SpriteDna, attempt: number, batch: string) {
    if (state.value.busy) { ui.toast('立绘正在生成，请稍候或先取消'); return; }
    const d = drawing.snapshot(), model = d.model;
    if (!model) { set({ error: d.catalogError || '请先在设置中配置图像供应商和 API Key' }); return; }
    const problem = dnaProblem(dna) || (sizeProblem(dna.width, dna.height, model.maxPixels).fatal ? sizeProblem(dna.width, dna.height, model.maxPixels).message : '');
    if (problem) { set({ error: problem }); return; }
    const seed = variantSeed(dna.seed, attempt);
    // IMAGE board settings (model, sampler, steps, guidance, quality presets) with the DNA's
    // prompt/negative/seed/size; no characters or references, single image.
    const form: DrawingForm = { ...structuredClone(d.form), prompt: buildSpritePrompt(dna, BASE_MOOD), negative: dna.negative, seed: String(seed), width: dna.width, height: dna.height,
      batchCount: 1, characters: [], naiReferences: emptyReferences(), transparentBg: false };
    let params: ReturnType<typeof collect>, payload: ReturnType<typeof drawingPayload>;
    try { params = collect(form, model, 1); payload = drawingPayload(params); validateNaiText(payload); }
    catch (e) { set({ error: message(e) }); return; }
    const projectId = bridge.projectId(), frozen = structuredClone({ subject, dna });
    const own = abort = new AbortController();
    set({ busy: true, label: attempt ? `重画底图中（第 ${attempt} 次）` : '生成底图中', error: '', writeError: '' });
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
      if (run.status !== 'completed') { set({ error: stopped(run) }); return; }
      if (disposed) return;
      const { blob, size, connection, modelName } = run.value, id = crypto.randomUUID();
      replaceResult(markRaw({ kind: 'base', id, picture: picture(blob, size), ...frozen.subject, dna: frozen.dna, mood: builtinMood(BASE_MOOD), attempt, seed,
        params: { ...params, modelName }, connection, modelName, createdAt: Date.now(), projectId, form, model,
        written: null, writeError: '', cutout: null, cutoutError: '', slot: null, transparent: true }));
      void refreshVariant(connection);
      // Results land in the batch directory as soon as the project is writable; otherwise the reason stays visible.
      await afterPicture(id, batch);
    } catch (e) {
      if (!disposed) set({ error: own.signal.aborted ? '已取消' : message(e) });
    } finally {
      if (abort === own) abort = undefined;
      if (!disposed) set({ busy: false, label: '' });
    }
  }

  /** Submit one difference as one task. Returns '' on success, or the reason the queue must stop. */
  async function runVariant(id: string, batch: string, signal: AbortSignal): Promise<string> {
    const base = state.value.result, item = state.value.variants.find(v => v.id === id);
    if (!base || !item) return '底图已更换';
    const seed = variantSeed(base.seed, item.attempt), mood = item.mood;
    patch(id, { status: 'running', error: '', seed });
    let model: CatalogModel, payload: ImagePayload, params: Record<string, unknown>, consume: (r: Parameters<typeof consumeImage>[0], native: boolean, s: AbortSignal) => Promise<{ blob: Blob; size: { width: number; height: number } }>;
    try {
      const form: DrawingForm = { ...base.form, prompt: buildSpritePrompt(base.dna, mood), seed: String(seed) };
      const drawn = collect(form, base.model, 1);
      if (item.mode === 'seed') {
        model = base.model; payload = drawingPayload(drawn);
        params = { ...drawn, modelName: base.modelName };
      } else {
        const catalog = await services.gateway(base.connection).catalog(false, signal);
        if (item.mode === 'img2img') {
          const candidates = naiEditModels(catalog).filter(m => m.connection === base.connection);
          const edit = candidates.find(m => m.id === base.model.id) ?? candidates[0];
          if (!edit) throw new Error('当前连接已不再声明图生图，请重新进入工作区确认差分模式');
          model = edit;
          payload = buildNAIEditPayload(edit, 'img2img', await dataUrl(base.picture.blob), {
            prompt: naiPrompt(drawn.prompt), negative_prompt: drawn.negative_prompt, sampler: drawn.sampler, steps: drawn.steps, scale: drawn.scale,
            cfgRescale: drawn.cfgRescale, noiseSchedule: drawn.noiseSchedule, varietyPlus: drawn.varietyPlus, seed, strength: item.strength, noise: 0,
          }, null, catalog.samplers) as ImagePayload;
          params = { ...stripImages(payload), modelName: edit.name };
        } else {
          const director = catalog.models.find(m => m.connection === base.connection && m.profileId === 'nai-official-v1' && m.tools.includes('director'));
          if (!director) throw new Error('当前连接已不再声明表情工具，请重新进入工作区确认差分模式');
          model = director;
          payload = { model: director.id, tool: 'director', directorTool: 'emotion', ...directorSize(base.picture), emotion: mood.emotion, prompt: mood.tags, defry: item.defry };
          Object.assign(payload, await prepareDirectorImage(base.picture.blob, base.picture));
          params = { ...stripImages(payload), modelName: '表情工具' };
        }
      }
      if (item.mode !== 'emotion') validateNaiText(payload);
      consume = item.mode === 'emotion'
        ? async (r, _native, s) => {
          if (!(r instanceof Response)) throw new Error('来源未返回 Director Tools 图片包');
          const [image] = await consumeDirector(r, 'emotion', s);
          return { blob: image!.blob, size: { width: image!.width, height: image!.height } };
        }
        : (r, native, s) => consumeImage(r, native, s, payload, false);
    } catch (e) {
      const reason = signal.aborted ? '已取消' : message(e);
      patch(id, { status: 'failed', error: reason }); return reason;
    }
    try {
      const run = await services.runTask({ id: crypto.randomUUID(), workspace: 'image', sessionId: `sprites:${base.character.id}`,
        snapshot: { ...params, sprite: { mood: mood.name, attempt: item.attempt, mode: item.mode } } }, async task => {
        const out = await task.execute(model, payload, consume, { notice: createCostNotice(null), onNotice: text => ui.toast(text), signal: task.signal });
        const blob = await asPng(out.value.blob);
        task.signal.throwIfAborted();
        return { blob, size: out.value.size };
      }, signal);
      if (run.status !== 'completed') { const reason = stopped(run); patch(id, { status: 'failed', error: reason }); return reason; }
      if (disposed) return '已关闭';
      if (!state.value.variants.some(v => v.id === id)) return '底图已更换';
      patch(id, { status: 'done', picture: picture(run.value.blob, run.value.size), params, createdAt: Date.now() });
      await afterPicture(id, batch);
      return '';
    } catch (e) {
      const reason = signal.aborted ? '已取消' : message(e);
      if (!disposed) patch(id, { status: 'failed', error: reason });
      return reason;
    }
  }

  function variantProblem(base: SpriteResult | null) {
    if (!base) return '请先画底图';
    if (!state.value.variant || state.value.variant.connection !== base.connection) return state.value.variantError || '正在读取连接能力';
    return '';
  }
  /** Generate the chosen moods one by one. A cancel, busy slot or failure stops the queue; the rest are not submitted. */
  async function generateVariants(moods: readonly MoodSpec[], options: VariantOptions, batch: string) {
    if (state.value.busy) { ui.toast('立绘正在生成，请稍候或先取消'); return; }
    const base = state.value.result, problem = variantProblem(base);
    if (problem || !base) { set({ error: problem }); return; }
    if (!moods.length) { set({ error: '请至少选择一个表情' }); return; }
    if (!(options.strength >= STRENGTH.min && options.strength <= STRENGTH.max)) { set({ error: `图生图强度须为 ${STRENGTH.min}–${STRENGTH.max}` }); return; }
    const mode = state.value.variant!.mode, previous = new Map(state.value.variants.map(v => [v.mood.name, v]));
    const fresh = moods.map((mood): SpriteVariant => {
      const old = previous.get(mood.name);
      return markRaw({ kind: 'variant', id: crypto.randomUUID(), mood: structuredClone(mood), seed: base.seed, attempt: old ? old.attempt + 1 : 0, params: {}, createdAt: Date.now(),
        written: null, writeError: '', cutout: null, cutoutError: '', slot: null, transparent: true,
        picture: null, status: 'queued', error: '', mode, strength: mood.strength ?? options.strength, defry: mood.defry ?? options.defry });
    });
    // A new run of a mood replaces its previous picture; other moods stay for review.
    for (const mood of moods) { const old = previous.get(mood.name); if (old) release(old); }
    set({ variants: [...state.value.variants.filter(v => !moods.some(m => m.name === v.mood.name)), ...fresh], error: '' });
    await queue(fresh.map(v => v.id), batch);
  }
  /** Redraw one difference: same mood, attempt + 1. */
  async function rerollVariant(id: string, batch: string) {
    if (state.value.busy) { ui.toast('立绘正在生成，请稍候或先取消'); return; }
    const base = state.value.result, item = state.value.variants.find(v => v.id === id), problem = variantProblem(base);
    if (!item) return;
    if (problem) { set({ error: problem }); return; }
    release(item);
    patch(id, { picture: null, cutout: null, cutoutError: '', written: null, writeError: '', attempt: item.picture || item.status === 'failed' ? item.attempt + 1 : item.attempt, status: 'queued', error: '' });
    await queue([id], batch);
  }
  async function queue(ids: readonly string[], batch: string) {
    const own = abort = new AbortController();
    set({ busy: true, error: '' });
    try {
      for (const [i, id] of ids.entries()) {
        const item = state.value.variants.find(v => v.id === id);
        if (!item) continue;
        set({ label: `差分 ${i + 1}/${ids.length} · ${item.mood.name}` });
        const reason = own.signal.aborted ? '已取消' : await runVariant(id, batch, own.signal);
        if (reason) {
          for (const rest of ids.slice(i + 1)) if (state.value.variants.find(v => v.id === rest)?.status === 'queued')
            patch(rest, { status: 'skipped', error: own.signal.aborted ? '已取消，未提交' : '前一张未完成，未提交' });
          if (!own.signal.aborted && reason !== '底图已更换') set({ error: `差分「${item.mood.name}」未完成：${reason}` });
          break;
        }
      }
    } finally {
      if (abort === own) abort = undefined;
      if (!disposed) set({ busy: false, label: '' });
    }
  }

  function review(id: string, change: { slot?: string | null; transparent?: boolean }) {
    if (!find(id)) return;
    patch(id, change);
    set({ expressions: { ...state.value.expressions, error: '', done: '', confirm: null } });
  }
  /** Adopted pictures become characters/<id>/expressions/<slot>.png plus the sprites.json registry.
   * Existing slots are kept unless the user confirms replacing them (or chooses to write only new ones). */
  async function writeExpressions(existing?: 'replace' | 'skip') {
    const base = state.value.result, ex = state.value.expressions;
    if (!base || ex.writing) return;
    const fail = (error: string) => set({ expressions: { ...state.value.expressions, error, done: '', confirm: null } });
    const chosen = shots().filter((s): s is SpriteShot & { slot: string; picture: SpritePicture } => !!s.slot && !!s.picture);
    if (!chosen.length) return fail('还没有采用任何图片');
    const slots = chosen.map(s => s.slot), duplicate = slots.find((s, i) => slots.indexOf(s) !== i);
    if (duplicate) return fail(`表情「${duplicate}」选了多张图，每个表情只能有一张正式图`);
    if (bridge.projectWriteIssue.value) return fail(bridge.projectWriteIssue.value);
    if (!base.projectId || base.projectId !== bridge.projectId()) return fail('这些图生成时挂载的不是当前企划，不能写入表情');
    const character = bridge.project.value?.characters.find(c => c.id === base.character.id);
    if (!character) return fail(`企划中已没有角色 ${base.character.id}`);
    const targets = chosen.map(s => ({ shot: s, ...expressionFiles(character.path, s.slot) }));
    set({ expressions: { ...ex, writing: true, error: '', done: '', confirm: null } });
    try {
      const found = new Set(await bridge.existingProjectFiles(base.projectId, targets.map(t => t.image)));
      if (found.size && !existing) {
        set({ expressions: { ...state.value.expressions, writing: false, confirm: { existing: targets.filter(t => found.has(t.image)).map(t => t.shot.slot) } } });
        return;
      }
      const writing = existing === 'skip' ? targets.filter(t => !found.has(t.image)) : targets;
      if (!writing.length) { set({ expressions: { ...state.value.expressions, writing: false, done: '没有新的表情需要写入' } }); return; }
      const now = new Date().toISOString(), entries: Record<string, ExpressionEntry> = {};
      const files: ProjectWrite[] = writing.map(t => {
        const cut = t.shot.transparent && t.shot.cutout ? t.shot.cutout : null;
        entries[t.shot.slot] = { file: nameOf(t.image), source: cut ? cut.written : t.shot.written?.image ?? null, recipe: t.shot.written?.recipe ?? null,
          batch: t.shot.written?.batch ?? '', transparent: !!cut, updated_at: now };
        return { path: t.image, value: (cut ?? t.shot).picture.blob, replace: found.has(t.image) };
      });
      files.push({ path: targets[0]!.registry, update: previous => mergeExpressions(previous, base.character.id, entries) });
      await writeWhenIdle(bridge, base.projectId, files);
      const done = `已写入 ${writing.length} 个表情到 ${character.path}/expressions/`;
      set({ expressions: { ...state.value.expressions, writing: false, done } });
      ui.toast(done, 'ok');
    } catch (e) {
      set({ expressions: { ...state.value.expressions, writing: false, error: message(e) } });
    }
  }

  return {
    state,
    generate,
    generateVariants,
    rerollVariant,
    write,
    cutout,
    setCutout(change: Partial<SpritesState['cutout']>) { set({ cutout: { ...state.value.cutout, ...change } }); },
    review,
    writeExpressions,
    cancelExpressions() { set({ expressions: { ...state.value.expressions, confirm: null } }); },
    refreshVariant,
    cancel: () => abort?.abort(new DOMException('已取消', 'AbortError')),
    dispose() {
      disposed = true; abort?.abort(); variantRead?.abort(); stopDrawing();
      for (const shot of shots()) release(shot);
    },
  };
}
export type Sprites = ReturnType<typeof createSprites>;
