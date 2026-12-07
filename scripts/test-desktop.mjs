// 桌面壳检查（K0）：启动 Tauri debug 构建，经 WebView2 远程调试连接，
// 验证 App Shell 挂载、无页面错误，以及从桌面源嵌入官方 Photopea iframe 可完成握手。
// 用法：node scripts/test-desktop.mjs [exe 路径]
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

// Mock upstream without CORS headers: the WebView must be blocked, the Rust exit must not.
const upstream = createServer((req, res) => {
  if (req.url === "/redirect") return void res.writeHead(302, { Location: "/models" }).end();
  res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, auth: req.headers.authorization ?? null }));
});
await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

// OpenAI-compatible streaming mock without CORS: the WebView would stop at OPTIONS, the Rust exit posts directly.
// Three SSE parts flushed 700ms apart, so the body must arrive part by part for the answer to grow in steps.
const sseParts = ["第一段。", "第二段。", "第三段。"], sseSeen = [];
const sse = createServer(async (req, res) => {
  sseSeen.push(`${req.method} ${req.url}`);
  if (req.method !== "POST") return void res.writeHead(405).end();
  for await (const _ of req);
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  for (const part of sseParts) {
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: part } }] })}\n\n`);
    await new Promise((r) => setTimeout(r, 700));
  }
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 6 } })}\n\n`);
  res.end("data: [DONE]\n\n");
});
await new Promise((r) => sse.listen(0, "127.0.0.1", r));
const sseUrl = `http://127.0.0.1:${sse.address().port}/v1`;
const httpChunk = readdirSync("dist/assets").find((name) => name.endsWith(".js") && readFileSync(join("dist/assets", name), "utf8").includes("plugin:http|fetch"));

// Self-signed HTTPS upstream for 127.0.0.1: refused by default, accepted only with the per-site exemption.
const openssl = ["openssl", "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"].find((cmd) => spawnSync(cmd, ["version"]).status === 0);
if (!openssl) throw new Error("需要 openssl 生成自签名证书");
const certDir = mkdtempSync(join(tmpdir(), "koma-desktop-"));
spawnSync(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1",
  "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", join(certDir, "key.pem"), "-out", join(certDir, "cert.pem")]);
if (!existsSync(join(certDir, "cert.pem"))) throw new Error("自签名证书生成失败");
const secure = createHttpsServer({ key: readFileSync(join(certDir, "key.pem")), cert: readFileSync(join(certDir, "cert.pem")) },
  (req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end('{"tls":true}'));
await new Promise((r) => secure.listen(0, "127.0.0.1", r));
const secureUrl = `https://127.0.0.1:${secure.address().port}`;

// Default working folder (K7 H6): point the app at a temporary folder for this run; the user's choice is restored.
const configFile = join(process.env.APPDATA ?? "", "app.koma.image", "workdir.json");
const savedConfig = existsSync(configFile) ? readFileSync(configFile) : null;
const workdir = mkdtempSync(join(tmpdir(), "koma-workdir-"));
writeFileSync(configFile, JSON.stringify({ path: workdir }));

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

  const tls = await page.evaluate(async ([base, chunk]) => {
    const { fetch: rust } = await import(`/assets/${chunk}`);
    const strict = await rust(`${base}/`).then(() => "accepted", (e) => `refused: ${String(e).slice(0, 80)}`);
    const exempt = await rust(`${base}/`, { danger: { acceptInvalidCerts: true, acceptInvalidHostnames: false } }).then((r) => r.json(), (e) => String(e));
    return { strict, exempt };
  }, [secureUrl, httpChunk]);
  check("未信任的自签名证书被拒绝", tls.strict.startsWith("refused"), tls.strict);
  check("逐站点豁免后自签名站点可连接", tls.exempt?.tls === true, JSON.stringify(tls.exempt));

  // Keychain vault round trip; the existing record is restored afterwards.
  const vault = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const before = await invoke("vault_read");
    const probe = JSON.stringify({ version: 1, epoch: "desktop-test", keys: { "key-desktop-test": "probe-secret-value" } });
    try {
      await invoke("vault_write", { text: probe });
      const after = await invoke("vault_read");
      return { before: before.text, roundTrip: after.text === probe, stored: localStorage.getItem("koma.credentials.v1") };
    } finally {
      if (before.text === null) await invoke("vault_clear"); else await invoke("vault_write", { text: before.text });
    }
  });
  check("系统钥匙串凭据往返", vault.roundTrip);
  check("桌面版 Key 不写入 WebView localStorage", vault.stored === null, String(vault.stored));
  const appData = join(process.env.APPDATA ?? "", "app.koma.image", "credentials.bin");
  if (vault.before !== null) check("凭据文件为密文", !readFileSync(appData).includes("version"));

  // The default working folder: history reaches it through the native driver, inside the folder only.
  // The page's default project takes the folder lock by itself; then the same commands the driver uses run here.
  const native = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke, out = {};
    const write = (path, text) => invoke("workdir_write", new TextEncoder().encode(text), { headers: { "x-koma-path": encodeURIComponent(path) } });
    for (let i = 0; i < 80; i++) { out.held = await invoke("workdir_list", { path: "history", folders: false }).then(() => "ok", (e) => String(e)); if (out.held === "ok") break; await new Promise((r) => setTimeout(r, 100)); }
    out.state = await invoke("workdir_state");
    await write("history/ask/图 probe.json", '{"v":1}');
    await write("history/ask/图 probe.json", '{"v":2}');
    out.read = await invoke("workdir_read", { path: "history/ask/图 probe.json", limit: 1000 });
    out.list = await invoke("workdir_list", { path: "history/ask", folders: false });
    out.escape = await invoke("workdir_read", { path: "../outside.json", limit: 1000 }).then(() => "read", (e) => String(e));
    await invoke("workdir_remove", { path: "history/ask", recursive: true });
    out.removed = await invoke("workdir_kind", { path: "history/ask" });
    // A stale page token cannot release the lock this page holds.
    await invoke("workdir_unlock", { token: "stale-page" });
    out.stillHeld = await invoke("workdir_kind", { path: "history" }).then(() => "ok", (e) => String(e));
    return out;
  });
  check("默认企划自动占用本机文件夹", native.held === "ok" && native.state.error === "", `${native.held} ${JSON.stringify(native.state)}`);
  check("原生驱动整份替换写入", native.read?.text === '{"v":2}', JSON.stringify(native.read));
  check("目录内无残留临时文件", JSON.stringify(native.list) === '["图 probe.json"]', JSON.stringify(native.list));
  check("超出工作目录的路径被拒绝", native.escape.includes("超出默认工作目录"), native.escape);
  check("递归删除只删目标", native.removed === "none" && existsSync(join(workdir, "history")));
  check("旧页面的解锁不影响当前页面", native.stillHeld === "ok", native.stillHeld);
  check("写入锁文件位于工作目录", existsSync(join(workdir, ".koma-writer.lock")));
  // The first-use prompt is remembered in WebView localStorage, which outlives this run: an earlier run or the
  // user's own first launch leaves it set, so the flag alone proves nothing. Clear it, reload with the folder
  // configured, and watch what the user would see; the user's value is written back afterwards.
  const promptedBefore = await page.evaluate(() => localStorage.getItem("koma.workdir.prompted.v1"));
  try {
    await page.evaluate(() => localStorage.removeItem("koma.workdir.prompted.v1"));
    await page.reload();
    await page.waitForFunction(() => document.body.hasAttribute("data-v-app"), null, { timeout: 20000 });
    const first = await page.evaluate(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      // The reloaded page takes the folder lock over once the bridge has restored; the prompt decision runs then.
      for (let i = 0; i < 80; i++) { if (await invoke("workdir_list", { path: "history", folders: false }).then(() => true, () => false)) break; await new Promise((r) => setTimeout(r, 100)); }
      // Absence has to be watched for a while: give the post-restore prompt 1.5s to show up.
      for (let i = 0; i < 15; i++) {
        const shown = [...document.querySelectorAll("dialog[open]")].some((d) => d.textContent.includes("选择默认工作目录"));
        if (shown || localStorage.getItem("koma.workdir.prompted.v1") !== null) return { shown, flag: localStorage.getItem("koma.workdir.prompted.v1") };
        await new Promise((r) => setTimeout(r, 100));
      }
      return { shown: false, flag: null };
    });
    check("已有工作目录时不弹首次提示", !first.shown && first.flag === null, JSON.stringify(first));
  } finally {
    await page.evaluate((v) => { v === null ? localStorage.removeItem("koma.workdir.prompted.v1") : localStorage.setItem("koma.workdir.prompted.v1", v); }, promptedBefore);
  }

  // ASK goes through the shared exit: a streaming reply from a CORS-less local mock arrives part by part.
  // The user's connections and ASK settings are snapshotted and written back; the Key is session-only.
  const kept = await page.evaluate(() => Object.fromEntries(["koma.routing.v1", "koma.ask.v1"].map((k) => [k, localStorage.getItem(k)])));
  try {
    // The release build exposes no component instances: settings go through the app-level services, the rest
    // through the visible ASK UI.
    await page.evaluate(async (base) => {
      const p = document.body.__vue_app__._context.provides;
      const services = p[Object.getOwnPropertySymbols(p).find((k) => k.description === "application-services")];
      const routing = structuredClone(services.connections.configuration);
      routing.connections["desktop-sse"] = { id: "desktop-sse", name: "桌面流式模拟", baseUrl: base, profileId: "openai-chat-v1", credentialRef: "desktop-sse-key", revision: "probe" };
      await services.connections.save(routing);
      await services.vault.saveSession("desktop-sse-key", "synthetic-desktop");
      const s = services.preferences.get("koma.ask.v1", {}) ?? {};
      await services.preferences.set("koma.ask.v1", { ...s, version: 1, autoNaming: false, connectionId: "desktop-sse", model: "sse-model", models: { ...(s.models ?? {}), "desktop-sse": ["sse-model"] } });
    }, sseUrl);
    // HOME hosts ASK in its own input; IMAGE shows the floating launcher.
    await page.evaluate(() => { location.hash = "#/image"; });
    await page.locator("#prompt").waitFor({ timeout: 10000 });
    if (!(await page.locator("#askPrompt").isVisible())) {
      if (await page.locator("#askLauncher").isVisible()) await page.locator("#askLauncher").click();
      else await page.keyboard.press("Control+j");
    }
    await page.locator("#askPrompt").waitFor({ timeout: 10000 });
    await page.locator("#askPrompt").fill("流式探针");
    // Sample the answer every 50ms from the page itself while the reply streams.
    const sampling = page.evaluate(() => new Promise((done) => {
      const seen = [], started = Date.now();
      let finished = 0;
      const tick = () => {
        const turn = [...document.querySelectorAll("#askDrawer .ask-turn")].at(-1);
        const text = turn?.innerText ?? "";
        if (text && seen.at(-1) !== text) seen.push(text);
        if (text.includes("第三段")) finished ||= Date.now();
        if ((finished && Date.now() - finished > 600) || Date.now() - started > 20000) return done(seen);
        setTimeout(tick, 50);
      };
      tick();
    }));
    await page.locator("#askPrompt").press("Enter");
    const seen = await sampling;
    const partial = seen.filter((t) => t.includes("第一段") && !t.includes("第三段"));
    const steps = new Set(partial.map((t) => (t.includes("第二段") ? 2 : 1)));
    check("ASK 推理经 Rust 出口：只有 POST、没有 OPTIONS", sseSeen.length === 1 && sseSeen[0] === "POST /v1/chat/completions", sseSeen.join(", "));
    check("流式回复逐段出现（至少两次中间状态）", steps.size >= 2, JSON.stringify(seen.map((t) => t.slice(-40))));
    check("流式回复完整结束", seen.at(-1)?.includes("第一段。第二段。第三段。") ?? false, seen.at(-1)?.slice(-80));
  } finally {
    await page.evaluate((kept) => { for (const [k, v] of Object.entries(kept)) v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); }, kept);
  }

  // `<a download>` exports use the WebView default: saved into Downloads, renamed rather than overwritten.
  // Playwright takes over downloads on connect, so the default is restored and real clicks are used.
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
  const downloadName = `koma-desktop-test-${Date.now()}.txt`;
  const downloadDir = join(process.env.USERPROFILE ?? "", "Downloads");
  await page.evaluate((name) => {
    let n = 0;
    const button = document.createElement("button");
    button.id = "koma-desktop-download-probe";
    button.style.cssText = "position:fixed;left:16px;top:16px;width:80px;height:40px;z-index:2147483647";
    button.onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([++n === 1 ? "first" : "second"]));
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
    };
    document.body.append(button);
  }, downloadName);
  const landed = [];
  for (const [body, file] of [["first", downloadName], ["second", downloadName.replace(".txt", " (1).txt")]]) {
    await page.mouse.click(56, 36);
    const expected = join(downloadDir, file);
    for (let i = 0; i < 40 && !(existsSync(expected) && readFileSync(expected, "utf8") === body); i++) await new Promise((r) => setTimeout(r, 250));
    landed.push(existsSync(expected) && readFileSync(expected, "utf8") === body ? expected : "");
  }
  await page.evaluate(() => document.getElementById("koma-desktop-download-probe")?.remove());
  check("导出下载存入「下载」文件夹", !!landed[0], landed[0]);
  check("同名导出不覆盖、另存为 (1)", !!landed[1] && readFileSync(landed[0], "utf8") === "first", landed[1]);
  for (const file of landed) if (file) rmSync(file);
  check("无页面错误", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("执行", false, String(error?.message ?? error));
} finally {
  await browser?.close().catch(() => {});
  child.kill();
  upstream.close();
  sse.close();
  secure.close();
  rmSync(certDir, { recursive: true, force: true });
  await new Promise((r) => setTimeout(r, 500));
  if (savedConfig) writeFileSync(configFile, savedConfig); else rmSync(configFile, { force: true });
  rmSync(workdir, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} 项失败` : "\n桌面壳检查通过");
process.exit(failed ? 1 : 0);
