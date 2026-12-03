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
    out.prompted = localStorage.getItem("koma.workdir.prompted.v1");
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
  check("已有工作目录时不弹首次提示", native.prompted === null, String(native.prompted));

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
  secure.close();
  rmSync(certDir, { recursive: true, force: true });
  await new Promise((r) => setTimeout(r, 500));
  if (savedConfig) writeFileSync(configFile, savedConfig); else rmSync(configFile, { force: true });
  rmSync(workdir, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} 项失败` : "\n桌面壳检查通过");
process.exit(failed ? 1 : 0);
