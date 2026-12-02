// 桌面壳检查（K0）：启动 Tauri debug 构建，经 WebView2 远程调试连接，
// 验证 App Shell 挂载、无页面错误，以及从桌面源嵌入官方 Photopea iframe 可完成握手。
// 用法：node scripts/test-desktop.mjs [exe 路径]
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

// Mock upstream without CORS headers: the WebView must be blocked, the Rust exit must not.
const upstream = createServer((req, res) => {
  if (req.url === "/redirect") return void res.writeHead(302, { Location: "/models" }).end();
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, auth: req.headers.authorization ?? null }));
});
await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;
const httpChunk = readdirSync("dist/assets").find((name) => name.endsWith(".js") && readFileSync(join("dist/assets", name), "utf8").includes("plugin:http|fetch"));

const exe = resolve(process.argv[2] || "src-tauri/target/debug/koma-image-desktop.exe");
const port = 9339;
const child = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: "ignore",
});
let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
};

let browser;
try {
  for (let i = 0; i < 60 && !browser; i++) {
    await new Promise((r) => setTimeout(r, 500));
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
  }
  if (!browser) throw new Error("无法连接 WebView2 调试端口");
  const page = await (async () => {
    for (let i = 0; i < 40; i++) {
      const found = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("about:"));
      if (found) return found;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("未找到应用页面");
  })();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.waitForLoadState("load");
  const origin = await page.evaluate(() => location.origin);
  check("桌面源", /^(http|https):\/\/tauri\.localhost$|^tauri:\/\/localhost$/.test(origin), origin);
  const mounted = await page.waitForFunction(() => document.body.hasAttribute("data-v-app"), null, { timeout: 20000 }).then(() => true, () => false);
  check("App Shell 已挂载", mounted, await page.title());

  const handshake = await page.evaluate(() => new Promise((done) => {
    const frame = document.createElement("iframe");
    const timer = setTimeout(() => { frame.remove(); done("timeout"); }, 60000);
    addEventListener("message", function onMessage(event) {
      if (event.source !== frame.contentWindow || event.origin !== "https://www.photopea.com") return;
      if (event.data !== "done") return;
      removeEventListener("message", onMessage);
      clearTimeout(timer);
      frame.remove();
      done("done");
    });
    frame.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;z-index:99999;border:0";
    frame.src = `https://www.photopea.com#${encodeURIComponent(JSON.stringify({ environment: { lang: "zh" } }))}`;
    document.body.append(frame);
  }));
  check("Photopea iframe 握手", handshake === "done", handshake);

  const network = await page.evaluate(async ([base, chunk]) => {
    const native = await fetch(`${base}/models`).then(() => "reachable", () => "blocked");
    const { fetch: rust } = await import(`/assets/${chunk}`);
    const data = await rust(`${base}/models`, { headers: { Authorization: "Bearer test" } }).then((r) => r.json());
    const redirect = (await rust(`${base}/redirect`, { maxRedirections: 0 })).status;
    return { native, data, redirect };
  }, [upstreamUrl, httpChunk]);
  check("WebView 原生 fetch 受 CORS 限制", network.native === "blocked", network.native);
  check("Rust 出口取回无 CORS 上游并带上请求头", network.data?.ok === true && network.data.auth === "Bearer test", JSON.stringify(network.data));
  check("禁止重定向时不跟随 302", network.redirect === 302, String(network.redirect));
  check("无页面错误", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("执行", false, String(error?.message ?? error));
} finally {
  await browser?.close().catch(() => {});
  child.kill();
  upstream.close();
}
console.log(failed ? `\n${failed} 项失败` : "\n桌面壳检查通过");
process.exit(failed ? 1 : 0);
