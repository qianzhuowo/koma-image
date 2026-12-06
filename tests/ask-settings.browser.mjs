import { test } from "node:test";
import assert from "node:assert/strict";
import { readAskSettings } from "../src/ask/settings.ts";

import { useAskFixture, submitAsk, hosts, reasoning, open, openai, text, tool, end, anthropic, askSettings, generation, drawer, route, stored } from "./helpers/ask-fixture.mjs";

useAskFixture();

test("ASK creation settings: independent import/export, duplicate merging, long lists and confirmed bulk clearing", async () => {
  const { page, context, requests, errors } = await open("/#/image/settings/ask", {
    ask: askSettings({ preference: "keep local preference", words: ["original word"], replacements: [{ from: "original", to: "substitute" }] }),
  });
  try {
    const creation = page.getByRole("region", { name: "创作", exact: true }),
      initial = await stored(page, "koma.ask.v1"), fileInput = creation.getByLabel("导入创作配置", { exact: true });
    const downloaded = page.waitForEvent("download");
    await creation.getByRole("button", { name: "导出", exact: true }).click();
    const download = await downloaded;
    assert.equal(download.suggestedFilename(), "koma-ask-creation.json");
    const stream = await download.createReadStream();
    let content = "";
    for await (const chunk of stream) content += chunk.toString();
    const file = JSON.parse(content);
    assert.deepEqual(file, { app: "koma-image", kind: "ask-creation", version: 1, settings: {
      words: ["original word"], wordEncoding: "alias", replacements: [{ from: "original", to: "substitute" }], alwaysCodec: false, responseMode: "text",
    } });
    const upload = (value) => fileInput.setInputFiles({ name: "creation.json", mimeType: "application/json", buffer: Buffer.from(typeof value === "string" ? value : JSON.stringify(value)) });
    await upload("invalid json");
    await page.getByText("创作配置不是有效的 JSON", { exact: true }).waitFor();
    await upload({ ...file, settings: { ...file.settings, replacements: [{ from: "A", to: "B" }, { from: "C", to: "B" }] } });
    await page.getByText("替换 2：替换文本已被其他规则使用", { exact: true }).waitFor();
    assert.deepEqual(await stored(page, "koma.ask.v1"), initial);
    const long = "用于验证长替换文本".repeat(80), imported = { ...file, settings: {
      words: Array.from({ length: 240 }, (_, i) => `word ${i}`), wordEncoding: "unicode", alwaysCodec: true, responseMode: "tool",
      replacements: [{ from: long, to: "long replacement" }, ...Array.from({ length: 240 }, (_, i) => ({ from: `source ${i}`, to: `target ${i}` }))],
      connectionId: "must-not-import", adult: true,
    } };
    const withDuplicates = { ...imported, settings: { ...imported.settings,
      words: [...imported.settings.words, "WORD_0", "word 1"],
      replacements: [...imported.settings.replacements, { from: "source 0", to: "updated target 0" }, { from: "source 1", to: "target 1" }],
    } };
    imported.settings.replacements[1] = { from: "source 0", to: "updated target 0" };
    await upload(withDuplicates);
    const confirm = page.locator("#confirmSheet");
    await confirm.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await stored(page, "koma.ask.v1"), initial);
    await upload(withDuplicates);
    await confirm.getByRole("button", { name: "导入", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.length === 241);
    assert.equal(await creation.getByRole("switch", { name: "自由创作", exact: true }).isChecked(), false);
    const saved = await stored(page, "koma.ask.v1"), { connectionId: _ignored, adult: _adult, ...creationSettings } = imported.settings;
    assert.deepEqual(saved, { ...readAskSettings(initial), ...creationSettings });
    await page.setViewportSize({ width: 390, height: 844 });
    await creation.locator('label[for="askAdult"]').click();
    const rules = creation.getByRole("list", { name: "文本替换", exact: true });
    await rules.waitFor();
    assert.equal(await rules.locator("li").count(), 241);
    await creation.getByRole("button", { name: `编辑替换 ${long}`, exact: true }).click();
    assert.equal(await creation.getByRole("textbox", { name: "原文 A", exact: true }).inputValue(), long);
    await creation.getByRole("textbox", { name: "替换为 B", exact: true }).fill("新的长替换".repeat(100));
    await creation.getByRole("button", { name: "保存替换", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.[0]?.to.length > 200);
    await creation.getByRole("button", { name: "删除替换 source 239", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.length === 240);
    await page.reload();
    await creation.getByRole("list", { name: "文本替换", exact: true }).waitFor();
    assert.equal((await stored(page, "koma.ask.v1")).replacements[0].to, "新的长替换".repeat(100));
    assert.equal((await stored(page, "koma.ask.v1")).words.length, 240);
    const beforeClear = await stored(page, "koma.ask.v1"), clearWords = creation.getByRole("button", { name: "清空词表", exact: true }),
      clearRules = creation.getByRole("button", { name: "清空文本替换", exact: true });
    await clearWords.click();
    await confirm.getByRole("heading", { name: "清空词表？", exact: true }).waitFor();
    assert.deepEqual(await stored(page, "koma.ask.v1"), beforeClear);
    await confirm.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await stored(page, "koma.ask.v1"), beforeClear);
    await clearWords.click();
    await confirm.getByRole("button", { name: "清空", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.words?.length === 0);
    assert.deepEqual(await stored(page, "koma.ask.v1"), { ...beforeClear, words: [] });
    assert.equal(await clearWords.isDisabled(), true);
    await creation.getByRole("button", { name: `编辑替换 ${long}`, exact: true }).click();
    await clearRules.click();
    await confirm.getByRole("heading", { name: "清空文本替换？", exact: true }).waitFor();
    await confirm.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual((await stored(page, "koma.ask.v1")).replacements, beforeClear.replacements);
    assert.equal(await creation.getByRole("textbox", { name: "原文 A", exact: true }).inputValue(), long);
    await clearRules.click();
    await confirm.getByRole("button", { name: "清空", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.length === 0);
    assert.equal(await creation.getByRole("textbox", { name: "原文 A", exact: true }).inputValue(), "");
    await page.reload();
    await clearRules.waitFor();
    assert.equal(await clearRules.isDisabled(), true);
    assert.equal(await clearWords.isDisabled(), true);
    assert.deepEqual(await stored(page, "koma.ask.v1"), { ...beforeClear, words: [], replacements: [] });
    assert.deepEqual(generation(requests), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("ASK settings: free creation off by default, empty vocabulary and replacement editor; add/edit/delete", async () => {
  const { page, context, requests, errors } = await open("/#/image/settings/ask");
  try {
    const nav = page.locator(".set-nav button", { hasText: "ASK" });
    assert.equal(await nav.getAttribute("aria-current"), "true");
    const options = await page.locator("#askConnection option").allTextContents();
    assert.deepEqual(options.map((o) => o.trim()), ["选择连接", "推理 Chat", "推理 Messages"]);
    assert.equal(await page.locator("#askAdult").isChecked(), false);
    // The word list lives in the adult group and stays absent until the gate is on.
    const adultGroup = page.getByRole("region", { name: "创作", exact: true });
    assert.equal(await page.getByRole("switch", { name: "自由创作", exact: true }).isChecked(), false);
    assert.equal(await adultGroup.locator("#askAlwaysCodec").count(), 0);
    assert.equal(await page.getByRole("list", { name: "内置词条" }).count(), 0);
    assert.equal(await page.locator("#askImages").isChecked(), true);
    assert.equal(await page.getByRole("switch", { name: "发送图片给模型" }).isChecked(), true);

    await page.locator("#askConnection").selectOption("claude");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.connectionId === "claude");
    // The selected connection shows its protocol and address like its card.
    assert.deepEqual((await page.locator("#askConnection").locator("xpath=ancestor::div[contains(@class,'s-row')]").locator(".s-meta span").allTextContents()).map((t) => t.trim()), ["Anthropic Messages", hosts.claude]);
    // The model list layout over the connection's catalog: a lamp per ID, the first one used becomes current.
    const act = (id) => `.lamp[aria-label$=" ${id}"]`, list = page.locator("#askModelDialog"), pick = (id) => list.locator(act(id));
    const tag = (id) => list.locator(".md-row", { has: page.locator(act(id)) }).locator(".md-miss");
    await page.getByRole("button", { name: "选择模型", exact: true }).click();
    await pick("reasoning-a").waitFor();
    assert.equal((await list.locator("#askModelTitle").textContent()).trim(), "推理 Messages 模型列表");
    assert.deepEqual(await list.locator(".md-row .md-id b").allTextContents(), ["reasoning-a", "reasoning-b"]);
    assert.deepEqual(await list.locator(".md-gtitle b").allTextContents(), ["其他"]);
    const fetched = requests.find((r) => r.host === hosts.claude);
    assert.equal(fetched.path, "/v1/models");
    assert.equal(fetched.headers["x-api-key"], "synthetic-claude");
    assert.equal(fetched.headers["anthropic-version"], "2023-06-01");
    await pick("reasoning-b").click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.model === "reasoning-b");
    await pick("reasoning-a").click();
    // An ID outside the list is typed into the search field and stays marked.
    const search = list.getByRole("searchbox", { name: "搜索或填写模型 ID" });
    await search.fill("Manual Model (Thinking)");
    await search.press("Enter");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.models?.claude?.length === 3);
    assert.equal(await tag("Manual Model (Thinking)").textContent(), "列表外");
    assert.equal(await tag("reasoning-b").count(), 0);
    assert.equal(await pick("reasoning-b").getAttribute("data-s"), "on");
    // Dropping the current one moves to the next.
    await list.getByRole("tab", { name: "已用", exact: true }).click();
    assert.equal(await list.locator(".md-row").count(), 3);
    await pick("reasoning-b").click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.model === "reasoning-a");
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#settingsPanel").evaluate((el) => el.open), true);
    // The row lists the picks with the current one checked; another row switches to it.
    const picks = page.getByRole("list", { name: "已选模型", exact: true }), current = picks.locator('[aria-current="true"] b');
    assert.deepEqual(await picks.locator("b").allTextContents(), ["reasoning-a", "Manual Model (Thinking)"]);
    assert.equal(await current.textContent(), "reasoning-a");
    assert.equal((await page.locator("#askModels").textContent()).trim(), "管理");
    await picks.getByRole("button", { name: "Manual Model (Thinking)", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.model === "Manual Model (Thinking)");
    assert.equal(await current.textContent(), "Manual Model (Thinking)");
    await picks.getByRole("button", { name: "reasoning-a", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.model === "reasoning-a");
    await page.locator('label[for="askImages"]').click();
    await page.locator("#askPreference").fill("先说结论");
    await page.locator("#askPreference").blur();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.preference === "先说结论");
    assert.deepEqual(await stored(page, "koma.ask.v1"), { version: 1, connectionId: "claude", model: "reasoning-a", autoNaming: false, models: { claude: ["reasoning-a", "Manual Model (Thinking)"] }, images: false, responseMode: "text", textAttachments: { chars: 50_000, totalChars: 100_000 }, compaction: { highWaterTokens: 220_000 }, preference: "先说结论", words: [], wordEncoding: "alias", replacements: [], alwaysCodec: false });

    await page.locator('label[for="askAdult"]').click();
    await page.waitForFunction(() => localStorage.getItem("koma.ask.adult.v1") === "true");
    const words = adultGroup;
    await words.getByRole("switch", { name: "始终启用词表混淆" }).waitFor({ state: "attached" });
    const encoding = words.getByRole("radiogroup", { name: "词条编码" });
    assert.equal(await encoding.getByRole("radio", { name: "代号" }).isChecked(), true);
    await encoding.getByText("Unicode", { exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.wordEncoding === "unicode");
    assert.equal(await words.getByRole("list", { name: "内置词条" }).count(), 0);
    assert.equal(await words.getByRole("list", { name: "自定义词条" }).count(), 0);
    assert.equal(await words.getByRole("list", { name: "文本替换", exact: true }).count(), 0);
    const add = words.getByRole("textbox", { name: "添加词条" });
    await add.fill("See_Through");
    await words.getByRole("button", { name: "添加", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.words?.[0] === "see through");
    assert.deepEqual((await stored(page, "koma.ask.v1")).words, ["see through"]);
    await words.getByRole("button", { name: "删除 see through", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.words?.length === 0);
    const from = words.getByRole("textbox", { name: "原文 A", exact: true }), to = words.getByRole("textbox", { name: "替换为 B", exact: true });
    assert.equal(await from.inputValue(), ""); assert.equal(await to.inputValue(), "");
    await from.fill("red coat"); await to.fill("azure dress");
    await words.getByRole("button", { name: "添加替换", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.[0]?.to === "azure dress");
    await words.getByRole("button", { name: "编辑替换 red coat", exact: true }).click();
    assert.equal(await from.inputValue(), "red coat");
    assert.equal(await from.evaluate(el => el === document.activeElement), true);
    await to.fill("amber dress");
    await words.getByRole("button", { name: "保存替换", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.[0]?.to === "amber dress");
    await words.getByRole("button", { name: "编辑替换 red coat", exact: true }).click();
    await to.fill("unsaved"); await words.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual((await stored(page, "koma.ask.v1")).replacements, [{ from: "red coat", to: "amber dress" }]);
    await words.getByRole("button", { name: "删除替换 red coat", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.length === 0);
    await from.fill("保留的服装描述与光影设定"); await to.fill("replacement_clothing_and_lighting");
    await words.getByRole("button", { name: "添加替换", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.replacements?.length === 1);
    await page.locator('label[for="askAdult"]').click();
    await page.waitForFunction(() => localStorage.getItem("koma.ask.adult.v1") === "false");
    assert.equal(await adultGroup.locator("#askAlwaysCodec").count(), 0);
    assert.equal(await page.getByRole("list", { name: "内置词条" }).count(), 0);

    await page.reload();
    await page.waitForSelector("#settingsPanel[open]");
    assert.equal(await current.textContent(), "reasoning-a");
    assert.equal(await page.locator("#askConnection").inputValue(), "claude");
    assert.equal(await page.locator("#askImages").isChecked(), false);
    await page.locator('label[for="askAdult"]').click();
    await words.getByRole("list", { name: "文本替换", exact: true }).waitFor();
    assert.equal(await encoding.getByRole("radio", { name: "Unicode" }).isChecked(), true);
    assert.deepEqual((await stored(page, "koma.ask.v1")).replacements, [{ from: "保留的服装描述与光影设定", to: "replacement_clothing_and_lighting" }]);

    await route(page, "#/image/settings/general");
    await page.locator("#historyLimit").waitFor();
    {
      const width = 1440;
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(80);
      const repository = page.getByRole("link", { name: "GitHub", exact: true });
      assert.equal(await repository.getAttribute("href"), "https://github.com/hasheeper/koma-image");
      assert.equal(await repository.getAttribute("rel"), "noopener noreferrer");
    }
    assert.deepEqual(errors, []);
    assert.ok(requests.every((r) => r.method === "GET" && r.path.endsWith("/v1/models")));
  } finally {
    await context.close();
  }
});

test("ASK compatibility: catalog and manual model IDs keep spaces/suffixes through the list, the quick switch, reload and tool turns", async () => {
  const modelIds = ["gemini-4", "Claude Sonnet 4.5 (Thinking)"];
  const { page, context, requests, errors, llm, calls } = await open("/#/image/settings/ask", { ask: askSettings() });
  try {
    await context.route(`https://${hosts.chat}/v1/models`, (route) => route.fulfill({ json: { data: modelIds.map((id) => ({ id })) } }));
    for (const id of [...modelIds, "vendor/Claude  Opus:thinking-预算"]) {
      await route(page, "#/image/settings/ask");
      await page.locator("#settingsPanel[open]").waitFor();
      await page.locator("#askModels").click();
      const list = page.locator("#askModelDialog");
      if (id === modelIds[0]) {
        // Catalogs carry no family: headings follow the ID, the hand-kept pick sits under 其他.
        await list.locator(`.lamp[aria-label="选用 ${id}"]`).waitFor();
        assert.deepEqual(await list.locator(".md-gtitle b").allTextContents(), ["Claude", "Gemini", "其他"]);
      }
      if (modelIds.includes(id)) await list.locator(`.lamp[aria-label="选用 ${id}"]`).click();
      else {
        await list.getByRole("searchbox", { name: "搜索或填写模型 ID" }).fill(id);
        await list.getByRole("searchbox", { name: "搜索或填写模型 ID" }).press("Enter");
      }
      await page.waitForFunction((id) => JSON.parse(localStorage.getItem("koma.ask.v1"))?.models?.chat?.includes(id), id);
      await page.keyboard.press("Escape");
      await list.waitFor({ state: "hidden" });
      await route(page, "#/image");
      await page.locator("#settingsPanel").waitFor({ state: "hidden" });
      if (!(await drawer(page).isVisible())) await page.keyboard.press("Control+j");
      await drawer(page).waitFor();
      // The composer's chip switches to the new pick; the title keeps exact spacing.
      await drawer(page).locator(".ask-model").click();
      await page.locator(`#askModelMenu [title="${id}"]`).click();
      await page.waitForFunction((id) => JSON.parse(localStorage.getItem("koma.ask.v1"))?.model === id, id);
      await page.reload();
      await page.waitForSelector(".brand-button");
      await page.keyboard.press("Control+j");
      await drawer(page).waitFor();
      assert.equal(await drawer(page).locator(".ask-model-name").evaluate((el) => el.textContent), id);
      llm.push(
        { body: openai(tool("compat_state", "get_state"), end("tool_calls")) },
        { body: openai(text("模拟工具轮次完成。"), end()) },
      );
      const start = calls.length;
      await page.locator("#askPrompt").fill("读取当前工作台状态");
      await submitAsk(page);
      await drawer(page).locator('.ask-turn[data-status="done"]').waitFor();
      assert.equal(calls.length, start + 2);
      for (const call of calls.slice(start)) {
        assert.equal(call.path, "/v1/chat/completions");
        assert.equal(call.body.model, id);
        assert.equal(call.body.tools.length, 16);
        assert.equal(/"uniqueItems"\s*:/.test(JSON.stringify(call.body.tools)), false);
      }
      assert.equal(calls.at(-1).body.messages.at(-1).role, "tool");
    }
    assert.deepEqual(generation(requests), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("ASK composer: model picks follow the selected supplier; a running turn keeps its model", async () => {
  const models = { chat: ["reasoning-a", "reasoning-b"], claude: ["reasoning-a", "claude-x"] };
  const { page, context, llm, calls, requests, errors } = await open("/#/image", { ready: ".brand-button", ask: askSettings({ models }) });
  let release;
  const messages = anthropic(
    { type: "message_start", message: { id: "synthetic", usage: { input_tokens: 50, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "Messages 回答。" } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 10 } },
    { type: "message_stop" },
  );
  try {
    await page.keyboard.press("Control+j");
    await drawer(page).waitFor();
    const chip = drawer(page).locator(".ask-model"), menu = page.locator("#askModelMenu");
    const send = async (question) => { await page.locator("#askPrompt").fill(question); await submitAsk(page); };
    const selectSupplier = async (id) => {
      await chip.click();
      await menu.getByRole("menuitem", { name: "管理模型" }).click();
      await page.locator("#askConnection").selectOption(id);
      await page.waitForFunction((id) => JSON.parse(localStorage.getItem("koma.ask.v1")).connectionId === id, id);
      await page.locator("#settingsPanel").getByRole("button", { name: "返回", exact: true }).click();
      await page.locator("#settingsPanel").waitFor({ state: "hidden" });
    };
    assert.equal((await chip.textContent()).trim(), "reasoning-a");
    await chip.click();
    // Saved picks on another supplier, including duplicate IDs, stay out of this menu.
    assert.deepEqual(await menu.getByRole("menuitemradio").allTextContents(), models.chat);
    assert.equal(await menu.getByRole("menuitemradio", { name: "reasoning-a" }).getAttribute("aria-checked"), "true");
    await menu.getByRole("menuitemradio", { name: "reasoning-b" }).click();
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem("koma.ask.v1")); return s.connectionId === "chat" && s.model === "reasoning-b"; });
    // Supplier changes happen in settings; both suppliers retain their model lists.
    await selectSupplier("claude");
    await chip.click();
    assert.deepEqual(await menu.getByRole("menuitemradio").allTextContents(), models.claude);
    await menu.getByRole("menuitemradio", { name: "claude-x" }).click();
    await menu.waitFor({ state: "detached" });
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem("koma.ask.v1")); return s.connectionId === "claude" && s.model === "claude-x"; });
    assert.equal((await chip.textContent()).trim(), "claude-x");
    // While a turn runs the picks are locked; the next turn uses the new one.
    llm.push({ body: messages, wait: new Promise((resolve) => { release = resolve; }) }, { body: openai(text("Chat 回答。"), end()) });
    const dispatched = page.waitForRequest((request) => reasoning.test(new URL(request.url()).pathname));
    await send("第一问");
    await dispatched;
    await chip.click();
    assert.deepEqual(await menu.getByRole("menuitemradio").allTextContents(), models.claude);
    for (const item of await menu.getByRole("menuitemradio").all()) assert.equal(await item.isDisabled(), true);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    release();
    await drawer(page).locator('.ask-turn[data-status="done"]').waitFor();
    await selectSupplier("chat");
    await chip.click();
    assert.deepEqual(await menu.getByRole("menuitemradio").allTextContents(), models.chat);
    await menu.getByRole("menuitemradio", { name: "reasoning-b" }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1")).model === "reasoning-b");
    await send("第二问");
    await drawer(page).locator('.ask-turn[data-status="done"]').nth(1).waitFor();
    assert.deepEqual(calls.map((c) => [c.host, c.body.model]), [[hosts.claude, "claude-x"], [hosts.chat, "reasoning-b"]]);
    // The last entry leads to the picks.
    await chip.click();
    await menu.getByRole("menuitem", { name: "管理模型" }).click();
    await page.waitForFunction(() => location.hash.endsWith("/settings/ask"));
    assert.deepEqual((await stored(page, "koma.ask.v1")).models, models);
    assert.deepEqual(generation(requests), []);
    assert.deepEqual(errors, []);
  } finally {
    release?.();
    await context.close();
  }
});

test("ASK menus toggle closed on repeated pointer clicks, touch taps and keyboard activation", async () => {
  for (const touch of [false, true]) {
    const { page, context, errors, calls } = await open("/#/image", {
      ready: ".brand-button", touch, width: touch ? 390 : 1440,
      ask: askSettings({ models: { chat: ["reasoning-a", "reasoning-b"] } }),
    });
    try {
      if (touch) await page.getByRole('button', { name: '继续桌面布局', exact: true }).click();
      await page.keyboard.press("Control+j");
      const window = drawer(page);
      const pairs = [
        [window.locator(".ask-model"), page.locator("#askModelMenu")],
        [window.locator(".ask-conv"), page.locator("#askConvMenu")],
        [window.getByRole("button", { name: "更多", exact: true }), page.locator("#askMoreMenu")],
      ];
      for (const [trigger, menu] of pairs) {
        const activate = () => touch ? trigger.tap() : trigger.click();
        await activate();
        await menu.waitFor({ state: "visible" });
        await activate();
        await menu.waitFor({ state: "hidden" });
        assert.equal(await trigger.getAttribute("aria-expanded"), "false");
        await activate();
        await menu.waitFor({ state: "visible" });
        await page.locator("#askPrompt").click();
        await menu.waitFor({ state: "hidden" });
        await trigger.focus();
        await trigger.press("Enter");
        await menu.waitFor({ state: "visible" });
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
        await trigger.press("Space");
        await menu.waitFor({ state: "visible" });
        await trigger.focus();
        await trigger.press("Space");
        await menu.waitFor({ state: "hidden" });
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(calls, []);
    } finally { await context.close(); }
  }
});

test("ASK HOME model menu: current supplier only; missing current picks open settings", async () => {
  for (const connectionId of ["chat", "", "removed"]) {
    const { page, context, requests, errors } = await open("/#/home", {
      ready: ".home-head",
      ask: askSettings({ connectionId, model: "", models: { claude: ["claude-x"] } }),
    });
    try {
      const chip = page.locator(".home-ask .ask-model"), menu = page.getByRole("menu", { name: "切换模型", exact: true });
      // Other suppliers' saved models cannot make an empty/unavailable selection switchable.
      assert.equal(await chip.getAttribute("aria-haspopup"), null);
      await chip.click();
      await page.locator("#settingsPanel[open]").waitFor();
      await page.locator("#askConnection").selectOption("claude");
      await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1")).connectionId === "claude");
      await page.locator("#settingsPanel").getByRole("button", { name: "返回", exact: true }).click();
      await page.locator("#settingsPanel").waitFor({ state: "hidden" });
      await chip.click();
      assert.deepEqual(await menu.getByRole("menuitemradio").allTextContents(), ["claude-x"]);
      assert.equal(await menu.getByRole("menuitemradio", { name: "claude-x" }).getAttribute("aria-checked"), "true");
      await chip.click();
      await menu.waitFor({ state: "hidden" });
      await chip.click();
      await menu.waitFor({ state: "visible" });
      assert.deepEqual(generation(requests), []);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test("unified connections: separate IDs, shared model uses, image ordering and ASK selection stay independent on mobile", async () => {
  const { page, context, requests, errors } = await open("/#/image/settings/connections", { width: 390, touch: true });
  const card = id => page.locator(`.conn-card[data-connection="${id}"]`);
  const cards = p => p.locator('.conn-card').evaluateAll(rows => rows.map(r => r.dataset.connection));
  try {
    await page.evaluate(async () => {
      const p = document.body.__vue_app__._context.provides;
      const services = p[Object.getOwnPropertySymbols(p).find(k => k.description === 'application-services')];
      const next = structuredClone(services.connections.configuration);
      // The same name and address still represent two independently configured connections.
      next.connections.duplicate = { ...next.connections.image, id: 'duplicate' };
      next.connections.image.profileId = 'openai-chat-images-v1';
      await services.connections.save(next);
    });
    await page.waitForFunction(() => document.querySelectorAll('.conn-card .st[data-s="ok"]').length === 4);
    const originalOrder = ['image', 'chat', 'claude', 'duplicate'];
    assert.deepEqual(await cards(page), originalOrder);
    assert.deepEqual(await card('image').locator('.conn-models').evaluateAll(rows => rows.map(r => r.dataset.kind)), ['image', 'llm']);
    assert.equal(await card('image').getByRole('button', { name: '测试连接', exact: true }).count(), 1);
    assert.equal(await card('duplicate').locator('[data-kind="llm"]').count(), 0);
    assert.equal(await card('claude').locator('[data-kind="image"]').count(), 0);
    await card('image').getByRole('button', { name: /文字模型/ }).tap();
    const textList = page.locator('#askModelDialog');
    // A multimodal ID may be picked for ASK as well as enabled for images.
    await textList.getByRole('button', { name: '选用 gpt-image-1.5', exact: true }).tap();
    await textList.getByRole('button', { name: '关闭', exact: true }).tap();
    assert.equal(await card('image').locator('[data-kind="llm"] .conn-model-count').textContent(), '1');
    assert.equal(await card('image').locator('[data-kind="image"] .conn-model-count').textContent(), '1');
    const askBefore = await stored(page, 'koma.ask.v1');
    const second = await context.newPage();
    await second.goto(page.url());
    await second.waitForFunction(() => document.querySelectorAll('.conn-card .st[data-s="ok"]').length === 4);
    const before = requests.length;
    const order = page.getByRole('dialog', { name: '生图顺序', exact: true });
    await page.getByRole('button', { name: '生图顺序', exact: true }).tap();
    assert.deepEqual(await order.locator('.order-row').evaluateAll(rows => rows.map(r => r.dataset.connection)), ['image', 'duplicate']);
    await order.locator('[data-connection="duplicate"]').getByRole('button', { name: /提高/ }).tap();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('koma.routing.v1')).order[0] === 'duplicate');
    await second.locator('.conn-card[data-connection="duplicate"]').getByTitle('生图顺序第 1 位', { exact: true }).waitFor();
    assert.deepEqual(await order.locator('.order-row').evaluateAll(rows => rows.map(r => r.dataset.connection)), ['duplicate', 'image']);
    assert.equal(requests.length, before, 'sorting reuses the catalogs on both pages');
    assert.deepEqual(await stored(page, 'koma.ask.v1'), askBefore);
    assert.deepEqual(await cards(second), originalOrder);
    await page.keyboard.press('Escape');
    await order.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#settingsPanel').evaluate(el => el.open), true);
    assert.equal(await page.getByRole('button', { name: '生图顺序', exact: true }).evaluate(el => el === document.activeElement), true);
    assert.deepEqual(await cards(page), originalOrder);
    await card('image').getByRole('button', { name: /图像模型/ }).tap();
    await page.locator('#modelListDialog[open]').waitFor();
    await page.locator('#modelListDialog').getByRole('button', { name: '关闭', exact: true }).tap();
    // A route change also dismisses the nested panel instead of leaving an invisible modal open.
    await page.getByRole('button', { name: '生图顺序', exact: true }).tap();
    await route(page, '#/image/settings/ask');
    await order.waitFor({ state: 'hidden' });
    await route(page, '#/image/settings/connections');
    await page.reload();
    await card('duplicate').getByTitle('生图顺序第 1 位', { exact: true }).waitFor();
    assert.deepEqual(await cards(page), originalOrder);
    assert.deepEqual(await stored(page, 'koma.ask.v1'), askBefore);
    assert.deepEqual(generation(requests), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("ASK settings leave image work alone: cards, model sources and the protocol list", async () => {
  const { page, context, requests, errors } = await open("/#/image/settings/connections");
  try {
    await page.waitForFunction(() => [...document.querySelectorAll(".conn-card .st")].every((s) => s.dataset.s === "ok"));
    const card = (name) => page.locator(".conn-card", { hasText: name });
    assert.deepEqual(await page.locator(".conn-card .conn-name b").allTextContents(), ["图像连接", "推理 Chat", "推理 Messages"]);
    assert.equal(await card("图像连接").locator('[data-kind="image"]').count(), 1);
    assert.equal(await page.locator('.conn-card [data-kind="llm"]').count(), 2);
    for (const name of ["推理 Chat", "推理 Messages"]) {
      assert.equal(await card(name).locator('[data-kind="image"]').count(), 0);
      assert.equal(await card(name).locator('.conn-meters').count(), 0);
    }

    assert.equal(await card("推理 Chat").locator(".conn-models").getAttribute("aria-label"), "文字模型，已选 0 个");
    // Every text entry counts picks, including the active ID; catalogs never become the count.
    await page.evaluate(() => localStorage.setItem("koma.ask.v1", JSON.stringify({ version: 1, connectionId: "claude", model: "reasoning-b", images: true, preference: "", words: [], alwaysCodec: false })));
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "koma.ask.v1" })));
    await page.waitForFunction(() => /ASK 当前使用：reasoning-b/.test([...document.querySelectorAll(".conn-card")].find((c) => c.textContent.includes("推理 Messages"))?.querySelector(".conn-models")?.getAttribute("title") ?? ""));
    assert.equal(await card("推理 Chat").locator(".conn-model-count").textContent(), "0");
    assert.equal(await card("图像连接").locator(".conn-model-count").textContent(), "1");
    // Like an image card, the row opens that connection's list, with ASK's picks ticked.
    await card("推理 Messages").locator(".conn-models").click();
    const list = page.locator("#askModelDialog");
    await list.locator(".lamp").first().waitFor();
    assert.equal((await list.locator("#askModelTitle").textContent()).trim(), "推理 Messages 模型列表");
    assert.deepEqual(await list.locator(".lamp").evaluateAll((lamps) => lamps.map((l) => l.dataset.s)), ["off", "on"]);
    await list.getByRole("button", { name: "选用 reasoning-a", exact: true }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("koma.ask.v1"))?.models?.claude?.length === 2);
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "hidden" });
    assert.equal(await card("推理 Messages").locator(".conn-model-count").textContent(), "2");
    assert.equal(await card("推理 Messages").locator(".conn-models").getAttribute("title"), "ASK 当前使用：reasoning-b");
    // A connection ASK does not use shows how many it picked there.
    await page.evaluate(() => localStorage.setItem("koma.ask.v1", JSON.stringify({ version: 1, connectionId: "claude", model: "reasoning-b", models: { chat: ["reasoning-a"] }, images: true, preference: "", words: [], alwaysCodec: false })));
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "koma.ask.v1" })));
    await page.waitForFunction(() => [...document.querySelectorAll(".conn-card")].find((c) => c.textContent.includes("推理 Chat"))?.querySelector(".conn-model-count")?.textContent === "1");
    // Expanded image models list their sources; reasoning connections are not among them.
    await route(page, "#/image/settings/models");
    await page.getByRole("button", { name: "展开 GPT Image 1.5 的来源", exact: true }).locator('.sm-chevron').click();
    await page.locator(".sm-lines .sm-conn").first().waitFor();
    assert.deepEqual([...new Set(await page.locator(".sm-lines .sm-conn").allTextContents())], ["图像连接"]);
    await route(page, "#/image/settings/connections");
    await page.getByRole("button", { name: "配置供应商", exact: true }).click();
    const labels = await page.locator("#connectionProtocol option").allTextContents();
    assert.ok(labels.includes("OpenAI 兼容") && labels.includes("Anthropic Messages · ASK"));
    assert.equal(labels.filter(label => label.startsWith("OpenAI")).length, 1);
    await page.keyboard.press("Escape");
    // The chat workspace catalog still comes only from the image connection.
    await route(page, "#/chat");
    await page.waitForFunction(() => !document.querySelector("#settingsPanel[open]"));
    await page.waitForTimeout(400);
    assert.deepEqual(errors, []);
    assert.ok(requests.every((r) => r.method === "GET" && r.path.endsWith("/v1/models")), JSON.stringify(requests));
    assert.equal(requests.some((r) => /chat\/completions|messages|images/.test(r.path)), false);
  } finally {
    await context.close();
  }
});
