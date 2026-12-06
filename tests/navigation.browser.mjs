import { test } from "node:test";
import assert from "node:assert/strict";

import { useAskFixture, askSettings, open, bind, askText, hosts } from "./helpers/ask-fixture.mjs";

// H4: the activity bar is the one workspace switch; its side bar browses projects, ASK conversations and IMAGE
// history of the history target, and a read-only project without the write lock.
useAskFixture();

const bar = page => page.getByRole("navigation", { name: "活动栏" });
const sidebar = page => page.locator("#navigationSidebar");
const icon = (page, name) => bar(page).getByRole("button", { name, exact: true });
/** Shows a view whether or not the saved side bar already does. */
async function view(page, name) { if (await icon(page, name).getAttribute("aria-pressed") !== "true") await icon(page, name).click(); }
async function ready(page) {
  await bind(page);
  await page.evaluate(() => {
    const p = document.body.__vue_app__._instance.provides;
    // window.navigation is the browser's Navigation API.
    window.nav = p[Object.getOwnPropertySymbols(p).find(k => k.description === "navigation")];
    window.opfsCopy = async (from, to) => {
      const root = await navigator.storage.getDirectory();
      const walk = async (dir, path) => { let d = dir; for (const p of path) d = await d.getDirectoryHandle(p, { create: true }); return d; };
      const copy = async (src, dst) => {
        for await (const [name, handle] of src.entries()) {
          if (handle.kind === "directory") await copy(handle, await dst.getDirectoryHandle(name, { create: true }));
          else { const w = await (await dst.getFileHandle(name, { create: true })).createWritable(); await w.write(await handle.getFile()); await w.close(); }
        }
      };
      await copy(await walk(root, from.split("/")), await walk(root, to.split("/")));
    };
    window.opfsText = async path => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split("/"), name = parts.pop();
      try { for (const p of parts) dir = await dir.getDirectoryHandle(p); return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch { return null; }
    };
    window.opfsWrite = async (path, text) => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split("/"), name = parts.pop();
      for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close();
    };
  });
  await page.waitForFunction(() => !!bridge.historyRoot().projectId && ask.favoritesReady.value);
}
async function serve(f) {
  const png = Buffer.from(await f.page.evaluate(async () => {
    const c = new OffscreenCanvas(64, 96), g = c.getContext("2d"); g.fillStyle = "#5a3c7d"; g.fillRect(0, 0, 64, 96);
    return [...new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer())];
  }));
  await f.context.route(`https://${hosts.image}/**`, route => new URL(route.request().url()).pathname.endsWith("/generate")
    ? route.fulfill({ contentType: "image/png", body: png }) : route.fallback());
}
async function generate(page, prompt) {
  await page.waitForFunction(() => drawing.snapshot().models.length > 0);
  await page.evaluate(prompt => drawing.patch({ prompt }), prompt);
  await page.evaluate(() => drawing.run());
  const id = await page.evaluate(() => drawing.snapshot().history[0].id);
  await page.waitForFunction(id => drawing.historySaved(id) && drawing.historyPending.value === 0, id);
  return id;
}
/** The workspace's left offset; reduced motion still runs a near-zero transition, so wait for it. */
const inset = (page, px) => page.waitForFunction(px => getComputedStyle(document.body).paddingLeft === `${px}px`, px);
const pref = page => page.evaluate(() => JSON.parse(localStorage.getItem("koma.sidebar.v1") || "null"));

test("[core] H4 the activity bar replaces the brand menu, keeps workspaces alive and remembers the side bar locally", { timeout: 60000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings() });
  const { page } = f;
  try {
    await ready(page);
    assert.equal(await page.locator(".switch-menu").count(), 0, "no workspace menu under the brand button");
    assert.equal(await page.locator(".brand-button:visible").getAttribute("aria-controls"), null, "the wide brand button is not a navigation control");
    assert.deepEqual(await bar(page).getByRole("button").evaluateAll(b => b.map(n => n.getAttribute("aria-label"))), ["工作区", "资源管理器", "历史对话", "生图历史"]);
    await inset(page, 48);
    await page.locator("#prompt").fill("kept while switching");

    await icon(page, "工作区").click();
    assert.equal(await icon(page, "工作区").getAttribute("aria-pressed"), "true");
    assert.equal(await sidebar(page).isVisible(), true);
    await inset(page, 328); // the workspace makes room for the side bar
    await sidebar(page).locator(".nav-workspaces a[href='#/chat']").click();
    await page.waitForSelector("[data-workspace-root='chat']:visible");
    assert.equal(await sidebar(page).isVisible(), true, "the wide side bar stays after switching");
    await sidebar(page).locator(".nav-workspaces a[href='#/image']").click();
    await page.waitForSelector("#prompt:visible");
    assert.equal(await page.locator("#prompt").inputValue(), "kept while switching");
    assert.equal(await sidebar(page).locator("[aria-current='page']").getAttribute("href"), "#/image");

    // The brand button keeps the brand and opens settings.
    await page.locator(".brand-button:visible").click();
    await page.waitForSelector("#settingsPanel[open]");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#settingsPanel[open]", { state: "hidden" });

    // Pressing the shown view folds the side bar; Ctrl+B brings it back.
    await icon(page, "工作区").click();
    assert.equal(await sidebar(page).isVisible(), false);
    await page.locator("body").press("Control+b");
    assert.equal(await sidebar(page).isVisible(), true);
    const handle = sidebar(page).getByRole("separator", { name: "调整导航侧栏宽度" });
    await handle.focus(); await page.keyboard.press("End");
    await page.waitForFunction(() => document.querySelector("#navigationSidebar").getBoundingClientRect().width === 480);
    await page.keyboard.press("Shift+ArrowLeft");
    await page.waitForFunction(() => document.querySelector("#navigationSidebar").getBoundingClientRect().width === 416);
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + 3, box.y + 200); await page.mouse.down(); await page.mouse.move(48 + 300, box.y + 200, { steps: 4 }); await page.mouse.up();
    assert.deepEqual(await pref(page), { view: "workspaces", open: true, width: 300 });
    await icon(page, "生图历史").click();
    assert.deepEqual(await pref(page), { view: "images", open: true, width: 300 });
    const backup = await page.evaluate(async () => {
      const { collectBackupPreferences } = await import("/src/storage/backup-schema.ts");
      return JSON.stringify(collectBackupPreferences(localStorage));
    }).catch(() => "");
    assert.doesNotMatch(backup, /sidebar/);

    await page.reload(); await page.waitForSelector("#prompt");
    assert.equal(await icon(page, "生图历史").getAttribute("aria-pressed"), "true");
    await page.waitForFunction(() => document.querySelector("#navigationSidebar").getBoundingClientRect().width === 300);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("H4 history views: open a conversation and continue it, page IMAGE history and open an original, favorite and delete", { timeout: 120000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings(), standard: true });
  const { page } = f;
  try {
    await ready(page);
    await serve(f);
    const first = await generate(page, "navigation original one");
    await generate(page, "navigation original two");
    await askText(page, f.llm, "侧栏里能找到的问题", "第一次回答");
    const conversation = await page.evaluate(() => ask.conversationId.value);
    await page.waitForFunction(() => ask.historyStatus.value.pending === 0);
    await page.evaluate(() => ask.newConversation());
    await askText(page, f.llm, "另一个问题", "另一个回答");
    await page.waitForFunction(() => ask.historyStatus.value.pending === 0);
    await page.evaluate(() => ask.hide());

    await icon(page, "历史对话").click();
    const rows = sidebar(page).locator(".nav-row");
    await page.waitForFunction(() => document.querySelectorAll("#navigationSidebar .nav-row").length === 2);
    assert.match(await rows.first().locator("small").textContent(), /\d+ 条消息 · reasoning-a/);
    await sidebar(page).getByRole("searchbox", { name: "搜索历史对话标题" }).fill("侧栏");
    await page.waitForFunction(() => document.querySelectorAll("#navigationSidebar .nav-row").length === 1);
    await rows.first().locator(".nav-open").click();
    await page.waitForFunction(id => ask.conversationId.value === id && ask.entries.value.length > 0, conversation);
    assert.equal(await page.locator("#askDrawer").isVisible(), true);
    await askText(page, f.llm, "接着问", "继续的回答");
    assert.equal(await page.evaluate(() => ask.conversationId.value), conversation, "the reopened conversation continues");
    const sent = f.calls.at(-1).body.messages.filter(m => m.role === "user").map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
    assert.match(sent, /侧栏里能找到的问题/);
    await page.evaluate(() => ask.hide());

    // Older IMAGE records beyond the first page: rows without files, appended to the index and read back on reload.
    await page.evaluate(async () => {
      const index = JSON.parse(await opfsText("koma-default/history/index.json"));
      const oldest = Math.min(...index.images.map(r => r.createdAt));
      for (let i = 0; i < 65; i++) index.images.push({ ...index.images[0], id: `old-${i}`, createdAt: oldest - 86400000 * (1 + Math.floor(i / 30)) - i, day: "20200101", file: null, thumb: null, favorite: false, prompt: `old ${i}` });
      for (const r of index.images.slice(2)) { const d = new Date(r.createdAt); r.day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; }
      await opfsWrite("koma-default/history/index.json", `${JSON.stringify(index, null, 2)}\n`);
    });
    await page.reload(); await page.waitForSelector("#prompt"); await ready(page);
    await icon(page, "生图历史").click();
    const tiles = sidebar(page).locator(".nav-tile");
    await page.waitForFunction(() => document.querySelectorAll("#navigationSidebar .nav-tile").length === 60);
    assert.ok(await sidebar(page).locator(".nav-day").count() >= 2, "grouped by day");
    await sidebar(page).getByRole("button", { name: /^加载更早的 7 张$/ }).click();
    await page.waitForFunction(() => document.querySelectorAll("#navigationSidebar .nav-tile").length === 67);
    assert.equal(await sidebar(page).getByRole("button", { name: /^加载更早/ }).count(), 0);

    await page.evaluate(() => app_shell.router.switchWorkspace("chat"));
    await page.waitForSelector("[data-workspace-root='chat']:visible");
    const tile = sidebar(page).locator(`.nav-tile[data-id='${first}']`);
    await tile.locator(".nav-thumb").click();
    await page.waitForSelector("#prompt:visible");
    await page.waitForFunction(id => drawing.original(id) !== undefined, first);
    await page.waitForFunction(() => !/仅缩略图/.test(document.querySelector("#stageSub")?.textContent ?? ""));
    assert.equal(await page.locator("#favoriteBtn").isDisabled(), false, "the original was read on demand");

    await tile.hover();
    await tile.getByRole("button", { name: "收藏", exact: true }).click();
    await page.waitForFunction(id => drawing.snapshot().favorites.some(r => r.id === id), first);
    assert.equal(await tile.getByRole("button", { name: "取消收藏" }).getAttribute("aria-pressed"), "true");
    const second = sidebar(page).locator(".nav-tile").nth(1), secondId = await second.getAttribute("data-id");
    await second.hover();
    await second.getByRole("button", { name: "删除", exact: true }).click();
    await second.getByRole("button", { name: "确认删除" }).click();
    await page.waitForFunction(id => !document.querySelector(`#navigationSidebar .nav-tile[data-id='${id}']`), secondId);
    await page.waitForFunction(id => !drawing.snapshot().history.some(r => r.id === id), secondId);
    assert.equal(await tiles.count(), 66);
    assert.deepEqual(f.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await f.context.close(); }
});

test("H4 explorer lists recent projects and the default project; a read-only project is browsed without its buttons", { timeout: 120000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings(), standard: true });
  const { page, context } = f;
  try {
    await ready(page);
    await serve(f);
    await generate(page, "kept in a read-only project");
    await askText(page, f.llm, "只读企划里的问题", "回答");
    await page.waitForFunction(() => ask.historyStatus.value.pending === 0);
    await page.evaluate(() => ask.hide());

    await view(page, "资源管理器");
    assert.match(await sidebar(page).textContent(), /还没有挂载过企划目录/);
    const fallback = sidebar(page).locator(".nav-project").filter({ hasText: "只读浏览" });
    await fallback.click();
    await sidebar(page).locator(".nav-tree").getByText("index.json").waitFor();
    assert.match(await sidebar(page).locator(".nav-tree").textContent(), /images/);
    assert.equal(await page.evaluate(() => bridge.defaultProject.value.phase), "active", "browsing takes no new lock");

    // The same history, in a project folder this page may only read.
    await page.evaluate(() => opfsCopy("koma-default/history", "project-r/history"));
    await context.addInitScript(() => {
      FileSystemHandle.prototype.queryPermission = async function ({ mode }) { return this.name === "project-r" && mode === "readwrite" ? "prompt" : "granted"; };
      FileSystemHandle.prototype.requestPermission = async function ({ mode }) { return this.name === "project-r" && mode === "readwrite" ? "denied" : "granted"; };
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("project-r", { create: true });
    });
    await page.reload(); await page.waitForSelector("#prompt"); await ready(page);
    await page.evaluate(() => bridge.mount());
    await page.waitForFunction(() => bridge.phase.value === "readonly");
    assert.equal(await page.evaluate(() => !!navigator.locks), true);
    const locks = await page.evaluate(async () => (await navigator.locks.query()).held.map(l => l.name).join(","));

    await view(page, "资源管理器");
    const mounted = sidebar(page).locator(".nav-project[aria-current='true']");
    await mounted.waitFor();
    assert.match(await mounted.textContent(), /project-r.*只读/);

    await view(page, "历史对话");
    await sidebar(page).locator(".nav-row").first().waitFor();
    assert.match(await sidebar(page).locator(".nav-note").first().textContent(), /^只读企划：/);
    const remove = sidebar(page).locator(".nav-delete").first();
    assert.equal(await remove.isDisabled(), true);
    assert.match(await remove.getAttribute("title"), /^只读企划：.+/);
    await sidebar(page).locator(".nav-open").first().click();
    await page.waitForFunction(() => ask.entries.value.some(e => e.type === "turn"));
    assert.match(await page.locator("#askDrawer").textContent(), /只读企划里的问题/);
    await page.evaluate(() => ask.hide());

    await view(page, "生图历史");
    const tile = sidebar(page).locator(".nav-tile").first();
    await tile.locator("img").waitFor();
    for (const name of ["收藏", "删除"]) {
      const button = tile.getByRole("button", { name, exact: true });
      assert.equal(await button.isDisabled(), true, name);
      assert.match(await button.getAttribute("title"), /^只读企划：/);
    }
    await tile.locator(".nav-thumb").click();
    const viewer = page.getByRole("dialog", { name: "原图" });
    await viewer.locator("img").waitFor();
    assert.match(await viewer.textContent(), /64×96 · 只读/);
    await page.keyboard.press("Escape");
    await viewer.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(async () => (await navigator.locks.query()).held.map(l => l.name).join(",")), locks, "reading took no lock");
    assert.equal(await page.evaluate(() => opfsText("project-r/.koma-writer.lock")), null);
    assert.deepEqual(f.errors, []);
  } finally { await context.close(); }
});

test("H4 narrow and canvas layouts float the bar: the side bar is a drawer that takes turns with ASK and the canvas panel", { timeout: 60000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings(), width: 900 });
  const { page } = f;
  try {
    await page.getByRole("button", { name: "继续桌面布局", exact: true }).click();
    await ready(page);
    assert.equal(await bar(page).count(), 0, "no fixed column below 1080px");
    await inset(page, 0);
    const island = page.locator(".brand-button:visible");
    assert.equal(await island.getAttribute("aria-controls"), "navigationSidebar");
    await page.locator("#prompt").fill("narrow draft");
    await island.click();
    await sidebar(page).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "工作区");
    await sidebar(page).locator(".nav-workspaces a[href='#/chat']").click();
    await sidebar(page).waitFor({ state: "hidden" });
    await page.waitForSelector("[data-workspace-root='chat']:visible");
    await island.click();
    await sidebar(page).getByRole("button", { name: "生图历史", exact: true }).click();
    assert.match(await sidebar(page).locator(".nav-title").textContent(), /生图历史/);
    await page.keyboard.press("Escape");
    await sidebar(page).waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("brand-button")), true, "focus returns to the island");
    await island.click();
    await sidebar(page).locator(".nav-workspaces a[href='#/image']").click().catch(async () => {
      await sidebar(page).getByRole("button", { name: "工作区", exact: true }).click();
      await sidebar(page).locator(".nav-workspaces a[href='#/image']").click();
    });
    await page.waitForSelector("#prompt:visible");
    assert.equal(await page.locator("#prompt").inputValue(), "narrow draft");
    assert.equal(await pref(page), null, "the drawer is not a saved preference");

    // Canvas collaboration: one panel at a time.
    await page.evaluate(() => ask_presentation.canvas.setEnabled(true));
    await page.waitForFunction(() => ask_presentation.canvas.enabled.value);
    await page.evaluate(() => { ask.show(); });
    await page.waitForFunction(() => ask_presentation.canvas.panel.value === "ask");
    await page.locator(".brand-button:visible").click();
    await sidebar(page).waitFor();
    assert.equal(await page.evaluate(() => ask_presentation.canvas.panel.value), null, "the drawer replaces the canvas panel");
    await page.evaluate(() => ask_presentation.selectCanvasPanel(ask_presentation.canvas, "context"));
    await sidebar(page).waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => nav.drawer.value), false, "the canvas panel replaces the drawer");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("H4 wide canvas collaboration also floats the bar and keeps clear of the ASK overlay", { timeout: 60000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings() });
  const { page } = f;
  try {
    await ready(page);
    await page.evaluate(() => ask_presentation.canvas.setEnabled(true));
    await page.waitForFunction(() => nav.floating.value);
    assert.equal(await bar(page).count(), 0);
    await inset(page, 0);
    await page.locator(".brand-button:visible").click();
    await sidebar(page).waitFor();
    await page.evaluate(() => ask_presentation.canvas.setEnabled(false));
    await bar(page).waitFor();
    await sidebar(page).waitFor({ state: "hidden" });
    await page.evaluate(() => ask.show());
    await icon(page, "历史对话").click();
    const askBox = await page.locator("#askDrawer").boundingBox(), sideBox = await sidebar(page).boundingBox();
    assert.ok(askBox && sideBox && askBox.x >= sideBox.x + sideBox.width - 1, "the ASK drawer stays right of the side bar");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});
