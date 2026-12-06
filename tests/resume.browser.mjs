import { test } from "node:test";
import assert from "node:assert/strict";

import { useAskFixture, askSettings, open, bind, askText, reloadAsk, hosts, openConversations, drawer } from "./helpers/ask-fixture.mjs";

// H5: a reopened conversation says which connection it last used (never switching on its own); IMAGE records
// fill their recipe back into the current or a new board without generating; HOME's 继续 offers both.
useAskFixture();

const bar = page => page.getByRole("navigation", { name: "活动栏" });
const sidebar = page => page.locator("#navigationSidebar");
async function view(page, name) { const b = bar(page).getByRole("button", { name, exact: true }); if (await b.getAttribute("aria-pressed") !== "true") await b.click(); }
async function ready(page) {
  await bind(page);
  await page.evaluate(() => {
    window.opfsText = async path => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split("/"), name = parts.pop();
      try { for (const p of parts) dir = await dir.getDirectoryHandle(p); return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch { return null; }
    };
    window.opfsWrite = async (path, data) => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split("/"), name = parts.pop();
      for (const p of parts) dir = await dir.getDirectoryHandle(p, { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close();
    };
  });
  await page.waitForFunction(() => !!bridge.historyRoot().projectId && ask.favoritesReady.value && drawing.snapshot().models.length > 0);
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
  await page.evaluate(prompt => drawing.patch({ prompt }), prompt);
  await page.evaluate(() => drawing.run());
  const id = await page.evaluate(() => drawing.snapshot().history[0].id);
  await page.waitForFunction(id => drawing.historySaved(id) && drawing.historyPending.value === 0, id);
  return id;
}
const generations = f => f.requests.filter(r => r.path.endsWith("/generate")).length;
const day = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
const hint = page => drawer(page).getByRole("status", { name: "上次使用的连接" });

test("H5 a reopened conversation names its last connection: switch over or keep the current one, nothing sent", { timeout: 90000 }, async () => {
  const f = await open("/#/image", { ready: ".brand-button", ask: askSettings({ models: { chat: ["reasoning-a", "reasoning-b"] } }), standard: true });
  const { page } = f;
  try {
    await ready(page);
    await askText(page, f.llm, "上次的问题", "上次的回答");
    const id = await page.evaluate(() => ask.conversationId.value);
    await page.waitForFunction(() => ask.historyStatus.value.pending === 0);
    assert.equal(await hint(page).count(), 0, "a live conversation has no hint");
    await page.evaluate(() => ask.useModel("chat", "reasoning-b"));

    await reloadAsk(page); await ready(page);
    const before = f.calls.length;
    const menu = await openConversations(page);
    await menu.getByRole("menuitemradio", { name: "上次的问题" }).click();
    await page.waitForFunction(id => ask.conversationId.value === id, id);
    await hint(page).waitFor();
    assert.match(await hint(page).textContent(), /这段对话上次用的是 推理 Chat · reasoning-a/);
    assert.equal(await page.evaluate(() => ask.settings.value.model), "reasoning-b", "never switched on its own");
    await hint(page).getByRole("button", { name: "切换过去", exact: true }).click();
    await page.waitForFunction(() => ask.settings.value.model === "reasoning-a" && ask.settings.value.connectionId === "chat");
    await hint(page).waitFor({ state: "detached" });
    assert.equal(f.calls.length, before, "switching sends nothing");

    // 保持当前 keeps the current model.
    await page.evaluate(() => ask.useModel("chat", "reasoning-b"));
    await reloadAsk(page); await ready(page);
    await page.evaluate(id => ask.openConversation(id), id);
    await hint(page).waitFor();
    await hint(page).getByRole("button", { name: "保持当前", exact: true }).click();
    await hint(page).waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => ask.settings.value.model), "reasoning-b");

    // A connection no longer present is only explained.
    const path = `koma-default/history/ask/${id}.json`;
    const saved = JSON.parse(await page.evaluate(p => opfsText(p), path));
    saved.connection = { name: "已删除的连接", model: "reasoning-a" };
    await page.evaluate(([p, t]) => opfsWrite(p, t), [path, JSON.stringify(saved)]);
    await reloadAsk(page); await ready(page);
    await page.evaluate(id => ask.openConversation(id), id);
    await hint(page).waitFor();
    assert.match(await hint(page).textContent(), /已删除的连接.*找不到它，继续使用当前设置/s);
    assert.equal(await hint(page).getByRole("button", { name: "切换过去" }).count(), 0);
    assert.equal(f.calls.length, before);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("H5 refill from the side bar into a new board and the current one: recipe restored, references read from refs/, nothing generated", { timeout: 120000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings({ images: false }), standard: true });
  const { page } = f;
  try {
    await ready(page);
    await serve(f);
    await page.evaluate(() => drawing.patch({ negative: "refill negative", steps: 23, seed: "4321", width: 832, height: 1216 }));
    const id = await generate(page, "refill recipe prompt");
    // The recipe gains a Vibe stored in refs/ and one whose source is gone.
    const asset = await page.evaluate(async () => {
      const c = new OffscreenCanvas(32, 32); c.getContext("2d").fillRect(0, 0, 16, 16);
      const blob = await c.convertToBlob({ type: "image/png" });
      const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, "0")).join("");
      await opfsWrite(`koma-default/history/images/refs/${sha}.png`, blob);
      return sha;
    });
    const path = `koma-default/history/images/${day()}/${id}.json`;
    const recipe = JSON.parse(await page.evaluate(p => opfsText(p), path));
    recipe.params.naiReferences = { active: "vibe", normalize: false, precise: [],
      vibe: [{ id: "v1", assetId: asset, strength: 0.5 }, { id: "v2", assetId: "b".repeat(64) }] };
    await page.evaluate(([p, t]) => opfsWrite(p, t), [path, JSON.stringify(recipe)]);
    await page.reload(); await page.waitForSelector("#prompt"); await ready(page);
    await page.waitForFunction(id => drawing.snapshot().history.some(r => r.id === id), id);
    const boards = await page.evaluate(() => drawing.snapshot().boards.length);
    const sent = generations(f);

    await view(page, "生图历史");
    const tile = sidebar(page).locator(`.nav-tile[data-id='${id}']`);
    await tile.hover();
    await tile.getByRole("button", { name: "回填参数" }).click();
    await page.getByRole("menuitem", { name: "回填到新画板" }).click();
    await page.waitForFunction(n => drawing.snapshot().boards.length === n + 1, boards);
    await page.locator(".toast-text").filter({ hasText: "已回填" }).waitFor();
    assert.match(await page.locator(".toast-text").filter({ hasText: "已回填" }).textContent(), /新画板，未生成.*参考图缺失，已跳过：Vibe 第 2 张/);
    const form = await page.evaluate(() => drawing.snapshot().form);
    const p = recipe.params;
    assert.equal(form.prompt, p.basePrompt ?? p.prompt); assert.equal(form.negative, p.baseNegative ?? p.negative_prompt);
    assert.equal(form.model, p.model); assert.equal(form.sampler, p.sampler);
    assert.equal(form.steps, 23); assert.equal(form.width, 832); assert.equal(form.height, 1216); assert.equal(String(form.seed), "4321");
    assert.deepEqual(form.naiReferences.vibe.map(r => [r.assetId, r.strength]), [[asset, 0.5]]);
    assert.equal(generations(f), sent, "refill does not generate");

    // The current board now holds an edit not generated: refilling asks first; cancel keeps it.
    await page.evaluate(() => drawing.patch({ prompt: "typed but not generated" }));
    await view(page, "生图历史");
    await tile.hover();
    await tile.getByRole("button", { name: "回填参数" }).click();
    await page.getByRole("menuitem", { name: "回填到当前画板" }).click();
    await page.waitForSelector("#confirmSheet[open]");
    await page.locator("#confirmSheet").getByRole("button", { name: "取消", exact: true }).click();
    await page.waitForSelector("#confirmSheet[open]", { state: "hidden" });
    assert.equal(await page.evaluate(() => drawing.snapshot().form.prompt), "typed but not generated");
    await view(page, "生图历史");
    await tile.hover();
    await tile.getByRole("button", { name: "回填参数" }).click();
    await page.getByRole("menuitem", { name: "回填到当前画板" }).click();
    await page.locator("#confirmSheet").getByRole("button", { name: "覆盖并回填", exact: true }).click();
    await page.waitForFunction(prompt => drawing.snapshot().form.prompt === prompt, p.basePrompt ?? p.prompt);
    assert.equal(await page.evaluate(() => drawing.snapshot().boards.length), boards + 1, "no further board");
    assert.equal(generations(f), sent);
    assert.deepEqual(f.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await f.context.close(); }
});

test("H5 HOME 继续 opens the newest history conversation and IMAGE record", { timeout: 90000 }, async () => {
  const f = await open("/#/image", { ready: "#prompt", ask: askSettings({ images: false }), standard: true });
  const { page } = f;
  try {
    await ready(page);
    await serve(f);
    const id = await generate(page, "home resume prompt");
    await askText(page, f.llm, "首页继续的问题", "回答");
    const conversation = await page.evaluate(() => ask.conversationId.value);
    await page.waitForFunction(() => ask.historyStatus.value.pending === 0);
    await page.evaluate(() => ask.newConversation());
    await page.evaluate(() => ask.hide());
    await page.reload(); await page.waitForSelector("#prompt"); await ready(page);
    await page.evaluate(() => app_shell.router.switchWorkspace("home"));
    const resume = page.getByRole("group", { name: "接着上次" });
    await resume.waitFor();
    const sent = generations(f), calls = f.calls.length;
    await resume.getByRole("button", { name: /^打开最近对话 · 首页继续的问题/ }).click();
    await page.waitForFunction(id => ask.conversationId.value === id && ask.entries.value.length > 0, conversation);
    assert.equal(await page.locator("#askDrawer").isVisible(), true);
    await page.evaluate(() => ask.hide());
    await page.evaluate(() => app_shell.router.switchWorkspace("home"));
    await resume.getByRole("button", { name: /^打开最近生图 · home resume prompt/ }).click();
    await page.waitForSelector("#prompt:visible");
    await page.waitForFunction(id => drawing.original(id) !== undefined, id);
    assert.equal(generations(f), sent); assert.equal(f.calls.length, calls);
    assert.deepEqual(f.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await f.context.close(); }
});
