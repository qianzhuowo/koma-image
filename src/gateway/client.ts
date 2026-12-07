import { channelCatalogEntry } from "./image-channel-models.ts";
import { countNaiTokens } from "../native/nai-tokenizer.ts";
import { validateNaiText } from "../domain/nai-input.ts";
import { readEncoding } from "../native/reference-images.ts";
import { referenceSource, vibeModel } from "../domain/nai-references.ts";
import { normalizeCatalog, validateCatalog } from "../domain/catalog.ts";
import type { Catalog } from "../domain/catalog.ts";
import { normalizeQuota } from "../domain/quota.ts";
import { createCostNotice, validateQuote } from "../domain/quote.ts";
import type { Quote } from "../domain/quote.ts";
import type { ConnectionContext } from "../services/connections.ts";
import type { ReservationPort } from "../services/scheduler.ts";
import { hasOptionalImageCatalog, profileFor, profilePath, STANDARD_PROFILE_ID } from "./profile.ts";
import type { GatewayProfile } from "./profile.ts";
import { createTransport, readJson, errorMessage } from "./transport.ts";
import { executionRoute, toNativePayload, toStandardPayload } from "./routes.ts";
import type { GatewayImageResponse, ImagePayload } from "./routes.ts";
import { nativeCatalog, nativeMappedCatalog, nativeRequest } from "./native-protocols.ts";
import { naiCost } from "../domain/nai-cost.ts";
import { requestOptions } from "../domain/model-parameters.ts";
import { imageChannelFor } from "./image-channels.ts";
import { channelImageRequest } from "./image-channel.ts";
import { isImg2ImgScale, naiImg2ImgPixelLimit, supportsStandardNaiImg2ImgScale } from "../domain/nai-img2img.ts";
import { NAI_OFFICIAL_MAX_PIXELS } from "../domain/nai-parameters.ts";
import { resizeImg2ImgInput } from "../native/edit-input.ts";

export class QuoteUnsupported extends Error {
  constructor() {
    super("连接未声明报价能力");
  }
}
const timedSignal = (ms: number, signal?: AbortSignal) =>
  signal
    ? AbortSignal.any([signal, AbortSignal.timeout(ms)])
    : AbortSignal.timeout(ms);

/** Connection-scoped metadata and successful upstream IDs; model mappings remain context-bound. */
export interface GatewayCatalogCache {
  raw?: Record<string, unknown>;
  fetchedAt?: number;
  successfulModels?: Set<string>;
}

/** A client is bound to one connection/configuration/key revision. */
export function createGateway(
  context: ConnectionContext,
  fetcher: typeof fetch,
  profile: GatewayProfile = profileFor(context.connection),
  catalogCache: GatewayCatalogCache = {},
  onSuccess?: () => void,
) {
  const transport = createTransport(context, profile, fetcher);
  const channel = imageChannelFor(profile);
  let cached: Catalog | undefined;
  let mappedRaw: Record<string, unknown> | undefined;
  let scaledInput: { image: string; width: number; height: number; encoded: Promise<string> } | undefined;
  async function rawCatalog(force = false, signal?: AbortSignal) {
    context.assertCurrent();
    if (catalogCache.raw && !force) return catalogCache.raw;
    signal?.throwIfAborted();
    if (context.connection.imageChannel && !profile.transport.paths.catalog) {
      // Channel schemas provide local templates. Native schemas also accept manual mappings.
      return (catalogCache.raw = { models: Object.fromEntries((profile.channelModels ?? []).map(binding =>
        [binding.generate, channelCatalogEntry(binding)])) });
    }
    const readSignal = timedSignal(15_000, signal);
    const source = await readJson(await transport.request(profilePath(profile, "catalog"), { signal: readSignal }));
    const raw = validateCatalog(profile.protocol && profile.protocol !== "standard" ? nativeCatalog(profile, source) : source, profile);
    context.assertCurrent();
    catalogCache.raw = raw;
    catalogCache.fetchedAt = Date.now();
    cached = undefined;
    return raw;
  }
  async function catalog(
    force = false,
    signal?: AbortSignal,
  ): Promise<Catalog> {
    context.assertCurrent();
    if (cached && !force && mappedRaw === catalogCache.raw) return cached;
    let raw: Record<string, unknown>;
    try { raw = await rawCatalog(force, signal); }
    catch (error) {
      signal?.throwIfAborted();
      context.assertCurrent();
      // Standard gateways must still advertise their quote-protection contract before use.
      if (!hasOptionalImageCatalog(profile)) throw error;
      // A user's manual image mapping can run without discovery; rawCatalog still reports its error to settings.
      const manual = nativeMappedCatalog(profile, { models: {} }, context.routing, context.connection.id);
      if (!Object.keys(manual.models as object).length) throw error;
      raw = { models: {} };
    }
    const mapped = nativeMappedCatalog(profile, raw, context.routing, context.connection.id);
    cached = normalizeCatalog(mapped, context.routing, context.connection.id, profile);
    // Cache manual-only resolution too; discovery failures must not repeat on every quote or submission.
    mappedRaw = catalogCache.raw;
    return cached;
  }
  function wire(payload: ImagePayload): ImagePayload {
    const model = cached?.models.find((m) => m.id === payload.model);
    if (payload.markup_image !== undefined && !model?.markup) throw new Error("此模型来源未启用原生标注，请检查来源参数");
    const fields = payload.layerDecomposition && model?.splitFields ? model.splitFields : model?.fields;
    const options = fields && payload.image_options ? requestOptions(fields, payload.image_options) : undefined;
    if (options && (!profile.protocol || profile.protocol === "standard") && payload.tool === "image-edit" && model?.family === "gemini" && typeof options.image_size === "string") {
      // Studio's edit endpoint uses output_size; keep logical options unchanged until the source is chosen.
      options.output_size = options.image_size.toLowerCase();
      delete options.image_size;
    }
    return {
      ...structuredClone(payload),
      model: model?.upstreamId ?? payload.model,
      ...(options ? { image_options: options } : {}),
    };
  }
  async function prepareWire(input: ImagePayload, signal?: AbortSignal): Promise<ImagePayload> {
    if (channel && !(await catalog(false, signal)).models.some(m => m.id === input.model))
      throw new Error("此图像来源未启用该模型");
    if (input.referencePlan || input.preparedReferences) {
      if (profile.protocol !== "novelai") throw new Error("此连接未声明参考生成协议");
      const model = (cached ?? await catalog(false, signal)).models.find(m => m.id === input.model);
      if (!model || !referenceSource(model)) throw new Error("当前来源不支持参考生成或型号映射不匹配");
    }
    if (profile.id !== STANDARD_PROFILE_ID || input.tool !== "img2img" || input.img2imgScale === undefined)
      return wire(input);
    signal?.throwIfAborted();
    const model = (await catalog(false, signal)).models.find(m => m.id === input.model);
    signal?.throwIfAborted();
    if (!model || !supportsStandardNaiImg2ImgScale(model) || !isImg2ImgScale(input.img2imgScale) || input.enhance || input.mask_image)
      throw new Error("当前来源或操作不支持 NAI 普通图生图倍率");
    const { init_image: image, width, height } = input;
    const limit = Math.min(naiImg2ImgPixelLimit(model), NAI_OFFICIAL_MAX_PIXELS);
    if (typeof image !== "string" || typeof width !== "number" || typeof height !== "number" ||
      !Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < 64 || width % 64 || height % 64)
      throw new Error("图生图底图或目标尺寸无效");
    if (width * height > limit) throw new Error(`图生图输出最多 ${limit.toLocaleString()} 像素，请降低倍率`);

    // The tools route can derive its canvas from the input image. Reuse the same
    // encoded input for the preview quote, fresh quote, and single generation.
    if (scaledInput?.image !== image || scaledInput.width !== width || scaledInput.height !== height) {
      const prepared = { image, width, height, encoded: resizeImg2ImgInput(image, width, height) };
      scaledInput = prepared;
      void prepared.encoded.catch(() => { if (scaledInput === prepared) scaledInput = undefined; });
    }
    const init_image = await scaledInput.encoded;
    signal?.throwIfAborted();
    context.assertCurrent();
    return wire({ ...input, init_image });
  }
  async function estimateWire(
    payload: ImagePayload,
    signal?: AbortSignal,
  ): Promise<Quote | null> {
    if (profile.quote.local && profile.protocol === "novelai") {
      if (payload.tool === "upscale") return naiCost(payload, undefined);
      const balance = await quota(undefined, signal).catch(() => { signal?.throwIfAborted(); context.assertCurrent(); return null; });
      return naiCost(payload, balance?.media.subscription);
    }
    if (!profile.quote.supported) throw new QuoteUnsupported();
    const quote = validateQuote(
      await readJson(
        await transport.request(
          profilePath(profile, payload.tool ? "toolEstimate" : "estimate"),
          { body: !profile.protocol || profile.protocol === "standard" ? toStandardPayload(payload) : payload, signal: timedSignal(30_000, signal) },
        ),
      ),
    );
    context.assertCurrent();
    return quote;
  }
  async function quota(quotaGroup?: string, signal?: AbortSignal) {
    if (profile.protocol !== "novelai") throw new Error("此账户读取仅适用于 NovelAI");
    const subscription = await readJson(await transport.request(profilePath(profile, "quota"), { signal: timedSignal(10_000, signal) }));
    context.assertCurrent();
    const steps = subscription.trainingStepsLeft as Record<string, unknown> | undefined;
    const fixed = steps?.fixedTrainingStepsLeft, purchased = steps?.purchasedTrainingSteps;
    const remaining = typeof fixed === "number" && typeof purchased === "number" && Number.isFinite(fixed) && Number.isFinite(purchased) ? fixed + purchased : null;
    return normalizeQuota(profile, { credits: { remaining }, subscription }, null, quotaGroup);
  }
  return {
    profile,
    catalog,
    rawCatalog,
    fetchedAt: () => catalogCache.fetchedAt ?? 0,
    successfulModels: () => [...(catalogCache.successfulModels ?? [])],
    estimate: async (payload: ImagePayload, signal?: AbortSignal) =>
      estimateWire(await prepareWire(payload, signal), signal),
    async quota(quotaGroup?: string, signal?: AbortSignal) {
      if (profile.quotaPolicy.supported === false) {
        context.assertCurrent();
        signal?.throwIfAborted();
        if (profile.protocol !== "novelai") return normalizeQuota(profile, {}, null, quotaGroup);
        return quota(quotaGroup, signal);
      }
      const results = await Promise.allSettled([
        transport
          .request(profilePath(profile, "quota"), {
            signal: timedSignal(10_000, signal),
          })
          .then(readJson),
        transport
          .request(profilePath(profile, "stats"), {
            signal: timedSignal(8_000, signal),
            stats: true,
          })
          .then(readJson),
      ]);
      signal?.throwIfAborted();
      context.assertCurrent();
      const media = results[0].status === "fulfilled" ? results[0].value : null;
      const stats = results[1].status === "fulfilled" ? results[1].value : null;
      if (!media && !stats) throw new Error("额度暂不可用");
      return normalizeQuota(profile, media, stats, quotaGroup);
    },
    async encodeVibe(model: string, image: string, information: number, signal: AbortSignal) {
      if (profile.protocol !== "novelai" || !vibeModel(model)) throw new Error("此连接不支持 Vibe 编码");
      if (!image || !Number.isFinite(information) || information < 0 || information > 1) throw new Error("Vibe 编码参数无效");
      const upstream = wire({model}).model.replace(/@local$/, "");
      if (!vibeModel(upstream) || upstream !== model.replace(/@local$/, "")) throw new Error("Vibe 编码模型映射无效");
      const bounded = timedSignal(120_000, signal);
      const response = await transport.request(profilePath(profile, "encodeVibe"), { body:{ image, information_extracted:information, model:upstream }, signal:bounded });
      if (!response.ok) throw new Error(errorMessage(await response.json().catch(()=>null), `Vibe 编码失败 (${response.status})`));
      if (/json|text\//i.test(response.headers.get("content-type") ?? "")) throw new Error(errorMessage(await response.json().catch(()=>null), "Vibe 编码未返回二进制结果"));
      // Keep a completed paid receipt even if settings changed while it was in flight.
      // Further requests still assert this captured context before submission.
      return readEncoding(response, bounded);
    },
    /** The caller consumes/validates the response inside the task and timeout scope. */
    async execute<T>(
      input: ImagePayload,
      consume: (
        response: GatewayImageResponse,
        native: boolean,
        signal: AbortSignal,
      ) => Promise<T>,
      options: {
        signal?: AbortSignal;
        beforeSubmit?: (quote: Quote | null) => void | Promise<void>;
        onQuote?: (quote: Quote) => void;
        onNotice?: (notice: string) => void;
        notice?: ReturnType<typeof createCostNotice>;
        shownCost?: number | null;
        reservation?: { port: ReservationPort; taskId: string; pool: string };
      } = {},
    ) {
      const controller = new AbortController();
      const abort = () => controller.abort(options.signal?.reason);
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) abort();
      const timer = setTimeout(
        () =>
          controller.abort(
            new DOMException(
              "请求超时；上游可能仍在处理，请勿重复提交",
              "TimeoutError",
            ),
          ),
        240_000,
      );
      const signal = controller.signal,
        start = performance.now();
      let reservation:
        | Awaited<ReturnType<ReservationPort["reserve"]>>
        | undefined;
      let submitted = false,
        acknowledged = false;
      try {
        const payload = await prepareWire(input, signal);
        validateNaiText(payload);
        const model = cached?.models.find(m => m.id === input.model);
        const channelRequest = channel && channelImageRequest(profile, payload, model);
        const adapted = !channel && profile.protocol && profile.protocol !== "standard" ? await nativeRequest(profile, payload, model) : null;
        if (profile.protocol === "novelai" && payload.tool !== "upscale" && payload.tool !== "director") {
          const counts = await countNaiTokens(payload).catch(() => null);
          if (counts && [counts.prompt, counts.negative].some(parts => parts.reduce((a, b) => a + b, 0) > counts.tokens))
            options.onNotice?.(`提示词超过当前型号的 ${counts.tokens} token 预算，超出部分可能被上游截断`);
        }
        // A declared ceiling needs a fresh quote; estimateWire rejects when quotes are unsupported.
        const quote =
          profile.quote.supported || profile.quote.local || profile.costCeiling
            ? await estimateWire(payload, signal)
            : null;
        if (options.beforeSubmit) await options.beforeSubmit(quote);
        if (quote) {
          options.onQuote?.(quote);
          const notice = (
            options.notice ?? createCostNotice(options.shownCost ?? null)
          )(quote);
          if (notice) options.onNotice?.(notice);
        }
        signal.throwIfAborted();
        context.assertCurrent();
        const route = adapted ? { path: adapted.path } : executionRoute(payload, quote, profile),
          native = adapted ? adapted.native : "kind" in route && route.kind === "native";
        if (native) {
          try {
            new DecompressionStream("deflate-raw");
          } catch {
            throw new Error("浏览器不支持原生图片包解压，请更新浏览器后生成");
          }
        }
        // Without a quote there is no ceiling to reserve.
        if (options.reservation && quote)
          reservation = await options.reservation.port.reserve({
            taskId: options.reservation.taskId,
            requestId: crypto.randomUUID(),
            connectionId: context.connection.id,
            credentialRevision: context.credentialRevision,
            pool: options.reservation.pool,
            maxCost: quote.cost,
            signal,
          });
        signal.throwIfAborted();
        context.assertCurrent();
        const body =
          quote && profile.costCeiling
            ? { ...payload, [profile.costCeiling.field]: quote.cost }
            : payload;
        const requestBody = channel ? undefined : adapted ? adapted.body : native ? toNativePayload(body) : toStandardPayload(body);
        submitted = true;
        const response = channel && channelRequest
          ? await channel.execute(channelRequest, { profile, transport, fetcher, signal })
          : await transport.request(route.path, {
            body: requestBody,
            signal,
            native,
            model: adapted && "model" in adapted ? adapted.model : undefined,
          });
        signal.throwIfAborted();
        context.assertCurrent();
        if (response instanceof Response && !response.ok)
          throw new Error(
            errorMessage(
              await response.json().catch(() => null),
              `请求失败 (${response.status})`,
            ),
          );
        const value = await consume(response, native, signal);
        signal.throwIfAborted();
        acknowledged = true;
        (catalogCache.successfulModels ??= new Set()).add(payload.model);
        onSuccess?.();
        return {
          value,
          quote,
          native,
          ms: performance.now() - start,
          via: { connection: context.connection.id, upstreamId: channelRequest?.upstreamId ?? payload.model },
        };
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        await reservation?.finish(
          acknowledged
            ? "acknowledged"
            : submitted
              ? "uncertain"
              : "not-submitted",
        );
      }
    },
  };
}
