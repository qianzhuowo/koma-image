import { hostOf, trustedHosts } from "./trust.ts";

/**
 * Desktop network exit. Inside the Tauri shell, cross-origin http(s) requests are sent by
 * the Rust HTTP client (no CORS); same-origin assets and data:/blob: stay on the WebView fetch.
 * `redirect: "error"` keeps its browser meaning: nothing is followed and a 3xx fails the request,
 * so credential-bearing requests never reach another endpoint. Invalid certificates are accepted
 * only for hosts the user trusted explicitly; hostname verification stays on.
 */
export type RustFetch = (
  input: URL | Request | string,
  init?: RequestInit & { maxRedirections?: number; danger?: { acceptInvalidCerts: boolean; acceptInvalidHostnames: boolean } },
) => Promise<Response>;

export function isDesktop(scope: object = globalThis): boolean {
  return "__TAURI_INTERNALS__" in scope;
}

export function createDesktopFetch(
  origin: string,
  native: typeof fetch,
  rust: RustFetch,
  trusted: (host: string) => boolean = () => false,
): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), origin);
    if (url.origin === origin || (url.protocol !== "https:" && url.protocol !== "http:"))
      return native(input, init);
    const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : "follow");
    const response = await rust(input, {
      ...init,
      ...(redirect === "follow" ? {} : { maxRedirections: 0 }),
      ...(trusted(hostOf(url)) ? { danger: { acceptInvalidCerts: true, acceptInvalidHostnames: false } } : {}),
    });
    if (redirect === "error" && response.status >= 300 && response.status < 400)
      throw new TypeError("请求被重定向，已拒绝跟随");
    return response;
  };
}

/** Loaded only in the desktop shell, so the static build never pulls the Tauri client. */
export async function loadDesktopFetch(storage: Pick<Storage, "getItem" | "setItem"> = localStorage): Promise<typeof fetch> {
  const { fetch: rust } = await import("@tauri-apps/plugin-http");
  return createDesktopFetch(location.origin, fetch.bind(globalThis), rust, (host) => trustedHosts(storage).has(host));
}
