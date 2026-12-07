import { object } from "../domain/value.ts";
import type { ConnectionContext } from "../services/connections.ts";
import { hasOptionalImageCatalog, profileFor, profilePath } from "./profile.ts";
import { catalogLimitedStatus, imageCatalogStatus, manualImageCatalogStatus, publicImageCatalogStatus } from "./connection-status.ts";
import type { ConnectionStatus } from "./connection-status.ts";
import { endpoint, authHeaders, errorMessage } from "./transport.ts";
import { nativeCatalog, novelaiConnectionLabel } from "./native-protocols.ts";
export async function testConnection(
  context: ConnectionContext,
  fetcher: typeof fetch,
  timeout = 10_000,
): Promise<ConnectionStatus> {
  const profile = profileFor(context.connection);
  context.assertCurrent();
  if (context.connection.imageChannel && !profile.transport.paths.catalog) return manualImageCatalogStatus;
  const url = endpoint(
      context.connection.baseUrl,
      profilePath(profile, "catalog"),
      profile,
    );
  const manualImageSource = hasOptionalImageCatalog(profile);
  try {
    const response = await fetcher(url, {
      headers: {
        Accept: "application/json",
        ...authHeaders(context, profile),
      },
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(timeout),
    });
    context.assertCurrent();
    const data = await response.json().catch(() => null);
    if (response.status === 401)
      return { s: "err", text: "鉴权失败（401），请检查 API Key" };
    if (response.status === 403)
      return { s: "err", text: object(data).cloudflare_error === true
        ? errorMessage(data) : "访问被拒绝（403），请检查 Key 权限" };
    if (response.status >= 500)
      return { s: "warn", text: `供应商暂时不可用（${response.status}）` };
    if (response.status === 404 || !data) return manualImageSource
      ? catalogLimitedStatus("模型目录不可用，可手动填写模型 ID；生成能力尚未验证")
      : { s: "err", text: "地址错误" };
    if (!response.ok)
      return { s: "err", text: `请求失败（${response.status}）` };
    if (profile.protocol && profile.protocol !== "standard") {
      try {
        const catalog = nativeCatalog(profile, data);
        if (profile.catalog.public) return context.connection.imageChannel ? imageCatalogStatus : publicImageCatalogStatus;
        return { s: "ok", text: profile.protocol === "novelai" ? novelaiConnectionLabel(catalog)
          : `可用，共 ${Object.keys(catalog.models).length} 个模型 ID${profile.reasoning ? " · 推理尚未实测" : ""}` };
      } catch (error) {
        return { s: "err", text: error instanceof Error ? error.message : "接口协议不匹配" };
      }
    }
    const count = Object.keys(object(object(data).models)).length,
      features = object(object(data).studio_features);
    if (
      !count ||
      (profile.catalog.requireCostCeiling && features.max_cost !== true) ||
      !(Number(features.version) >= profile.catalog.minimumVersion)
    )
      return { s: "err", text: "该地址不支持所需的网关报价保护协议" };
    return { s: "ok", text: `可用，共 ${count} 个模型` };
  } catch (error) {
    context.assertCurrent();
    if (error instanceof DOMException && error.name === "TimeoutError")
      return { s: "warn", text: "连接超时" };
    if (context.localToken)
      return { s: "err", text: "本地代理连接失败，请检查服务端配置" };
    try {
      await fetcher(url, {
        method: "HEAD",
        mode: "no-cors",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        // no-cors requires follow. This reachability probe carries no Key or body;
        // the authenticated request above still rejects every redirect.
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      context.assertCurrent();
      return { s: "err", text: "连接失败，请检查网络、地址或浏览器跨域限制" };
    }
    context.assertCurrent();
    if (manualImageSource)
      return catalogLimitedStatus("模型目录跨域受限，可手动填写模型 ID；生成能力尚未验证");
    return { s: "err", text: profile.protocol && profile.protocol !== "standard"
      ? "该地址未允许网页跨域调用，需要支持此协议的转发服务"
      : "该地址不允许网页直接调用，可改用本地代理" };
  }
}
