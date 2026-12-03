import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './helpers/vite.mjs';
import { chromium } from 'playwright';

let server, browser, origin;
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } }); await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await server?.close(); });

const character = { name: '守卫', aliases: ['阿守'], brief: '城门守卫', tags: { prompt: '1girl, silver hair, red eyes', negative: '', outfits: [{ id: 'uniform', label: '制服', prompt: 'uniform, red cape' }] } };
const profile = '沉默寡言，紧张时会握紧剑柄。';
const plan = { items: [
  { name: '握剑', tags: 'hand on hilt, serious, silver hair', strength: 2, note: '紧张时的习惯动作' },
  { name: '喜悦', tags: 'small smile, looking away', strength: 0.3 },
  { name: '叹气', tags: 'sigh, closed eyes' },
  { name: 'bad/name', tags: 'smile' },
] };
const sse = text => ['data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }),
  'data: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } }), 'data: [DONE]'].join('\n\n') + '\n\n';

/** Synthetic project in OPFS, a mocked image gateway (img2img capable) and a mocked openai-chat text service. */
async function setup({ llm = true, readwrite = 'granted' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }), errors = [], texts = [], images = [];
  await context.addInitScript(({ llm, readwrite }) => {
    if (location.protocol === 'about:') return;
    if (!localStorage.getItem('koma.routing.v1')) {
      localStorage.setItem('koma.routing.v1', JSON.stringify({ version: 1, links: {}, connections: {
        image: { id: 'image', name: '模拟图像', baseUrl: 'https://plan-image.example.test', profileId: 'koma-standard-v1', credentialRef: 'image-key', revision: 'r1' },
        ...(llm ? { text: { id: 'text', name: '模拟文本', baseUrl: 'https://plan-text.example.test/v1', profileId: 'openai-chat-v1', credentialRef: 'text-key', revision: 'r1' } } : {}) } }));
      localStorage.setItem('koma.prefs.v1', JSON.stringify({ tagSuggest: false }));
      if (llm) localStorage.setItem('koma.ask.v1', JSON.stringify({ version: 1, connectionId: 'text', model: 'test-model', models: { text: ['test-model'] }, images: false }));
    }
    sessionStorage.setItem('koma.session.keys', JSON.stringify({ 'image-key': 'synthetic-only', 'text-key': 'synthetic-only' }));
    FileSystemHandle.prototype.queryPermission = async ({ mode }) => mode === 'readwrite' ? readwrite : 'granted';
    FileSystemHandle.prototype.requestPermission = async ({ mode }) => mode === 'readwrite' ? readwrite : 'granted';
    window.projectDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('plan-project', { create: true });
    window.showDirectoryPicker = () => window.projectDir();
    window.projectFile = async (path, text) => {
      let dir = await window.projectDir(); const parts = path.split('/'), name = parts.pop();
      try { for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: text !== undefined }); } catch { return null; }
      if (text === undefined) { try { return await (await dir.getFileHandle(name)).getFile().then(f => f.text()); } catch { return null; } }
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close();
    };
  }, { llm, readwrite });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (url.hostname === 'plan-text.example.test' && url.pathname.endsWith('/chat/completions')) { texts.push(request.postDataJSON()); return route.fulfill({ contentType: 'text/event-stream', body: sse(JSON.stringify(plan)) }); }
    if (url.hostname !== 'plan-image.example.test') { errors.push(`Unexpected upstream ${url}`); return route.abort(); }
    if (url.pathname.endsWith('/image/models')) return route.fulfill({ json: { studio_features: { version: 2, max_cost: true }, valid_samplers: ['k_euler_ancestral'],
      models: { 'nai-diffusion-5-full': { name: 'NAI V5', provider: 'novelai', max_resolution: 2200000, quota_group: 'novelai', operations: ['generate', 'edit'], tools: ['img2img'] } } } });
    if (url.pathname.endsWith('/token_stats_data')) return route.fulfill({ json: {} });
    if (url.pathname.endsWith('/media/quota')) return route.fulfill({ json: { credits: { remaining: 100 }, images: { novelai: { used: 0, remaining: 100, limit: 100 } } } });
    if (url.pathname.endsWith('/estimate')) return route.fulfill({ json: { cost: 0 } });
    images.push(url.pathname); return route.fulfill({ status: 500, json: { error: 'no image expected' } });
  });
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(12000);
  await open(page);
  await page.evaluate(async ({ data, profile }) => {
    await projectFile('project.json', JSON.stringify({ title: '方案企划' }));
    await projectFile('characters/guard/char.json', JSON.stringify(data)); await projectFile('characters/guard/profile.md', profile);
  }, { data: character, profile });
  return { page, context, errors, texts, images };
}
async function open(page) {
  await page.goto(origin + '/#/sprites');
  await page.waitForFunction(() => document.body.__vue_app__ && document.querySelector('[data-workspace-root=sprites]'));
  await page.evaluate(async () => {
    const p = document.body.__vue_app__._instance.provides;
    for (const name of ['drawing', 'bridge']) window[name] = p[Object.getOwnPropertySymbols(p).find(k => k.description === name)];
    await bridge.restored;
  });
  await page.waitForFunction(() => drawing.snapshot().models.length > 0);
}
async function chooseGuard(page) {
  if (!await page.evaluate(() => !!bridge.project.value?.characters.length)) {
    await page.getByRole('button', { name: '挂载企划目录', exact: true }).click();
    await page.waitForFunction(() => bridge.project.value?.characters.length === 1);
    await page.evaluate(() => bridge.closeProject());
  }
  await page.getByLabel('角色').selectOption('guard');
  await page.getByRole('radio', { name: '制服' }).waitFor({ state: 'attached' });
  await page.getByRole('region', { name: '差分模式' }).getByText('图生图').waitFor();
}
const region = page => page.getByRole('region', { name: '表情方案' });

test('表情方案：模拟文本服务返回方案 → 审阅修改 → 加入自定义表情 → 写 plan.json → 重进可载入', async t => {
  const { page, context, errors, texts, images } = await setup();
  t.after(() => context.close());
  await chooseGuard(page);
  const plans = region(page);
  await plans.getByText('图生图只适合改脸部与小动作').waitFor();
  await plans.getByRole('button', { name: '按人设生成表情方案' }).click();
  const list = plans.getByRole('list', { name: '待审阅的表情方案' });
  await list.waitFor();
  // One tool-free request carrying only the character material.
  assert.equal(texts.length, 1);
  const body = texts[0], sent = JSON.parse(body.messages.at(-1).content.map?.(c => c.text).join('') ?? body.messages.at(-1).content);
  assert.equal(body.model, 'test-model');
  assert.ok(!body.tools?.length);
  assert.deepEqual(sent.character, { name: '守卫', aliases: ['阿守'], brief: '城门守卫', profile });
  assert.deepEqual(sent.appearance, { common: '1girl, silver hair, red eyes', outfit: { label: '制服', tags: 'uniform, red cape' } });
  assert.equal(sent.mode, 'img2img');
  assert.doesNotMatch(JSON.stringify(body), /example\.test|synthetic-only/);
  // Validation: clashing built-in name renamed, appearance TAG removed, bad name dropped, strength clamped.
  await plans.getByText('「喜悦」与已有表情重名，改为「喜悦2」').waitFor();
  await plans.getByText(/已丢弃 第 4 条「bad\/name」/).waitFor();
  const names = list.getByRole('textbox', { name: '方案表情名' });
  assert.deepEqual(await names.evaluateAll(els => els.map(e => e.value)), ['握剑', '喜悦2', '叹气']);
  assert.equal(await list.getByRole('textbox', { name: '方案表情 TAG' }).first().inputValue(), 'hand on hilt, serious');
  assert.equal(await list.getByRole('spinbutton', { name: '方案图生图强度' }).first().inputValue(), '0.9');
  await plans.getByText('紧张时的习惯动作').waitFor();
  // Review edits: rename, retag, uncheck one, delete one.
  await names.nth(1).fill('喜悦');
  await plans.getByText('表情「喜悦」已存在').waitFor();
  assert.equal(await plans.getByRole('button', { name: /加入自定义表情/ }).isDisabled(), true);
  await names.nth(1).fill('偷笑');
  await list.getByRole('textbox', { name: '方案表情 TAG' }).nth(1).fill('covering mouth, small smile');
  await list.getByRole('button', { name: '删除方案表情 叹气' }).click();
  await list.getByRole('checkbox', { name: '采用 握剑' }).uncheck();
  await plans.getByRole('button', { name: '加入自定义表情（1）' }).click();
  await plans.getByText('已加入 1 个自定义表情，方案已保存到 characters/guard/expressions/plan.json').waitFor();
  const moods = page.getByRole('group', { name: '差分表情' });
  assert.equal(await moods.getByRole('checkbox', { name: '偷笑' }).isChecked(), true);
  assert.equal(await moods.getByRole('checkbox', { name: '握剑' }).count(), 0);
  const saved = JSON.parse(await page.evaluate(() => projectFile('characters/guard/expressions/plan.json')));
  assert.equal(saved.schema, 'koma.sprite.plan.v1');
  assert.deepEqual([saved.character.id, saved.connection, saved.model, saved.mode], ['guard', '模拟文本', 'test-model', 'img2img']);
  assert.deepEqual(saved.items.map(i => [i.name, i.on]), [['握剑', false], ['偷笑', true]]);
  assert.equal(saved.items[1].tags, 'covering mouth, small smile');
  assert.doesNotMatch(JSON.stringify(saved), /example\.test|synthetic-only|credential/);
  assert.deepEqual(images, []);
  // Re-enter: the last plan can be loaded without a new request.
  await open(page);
  await chooseGuard(page);
  await region(page).getByRole('button', { name: '载入上次方案' }).click();
  await region(page).getByText('已载入上次方案').waitFor();
  assert.deepEqual(await region(page).getByRole('textbox', { name: '方案表情名' }).evaluateAll(els => els.map(e => e.value)), ['握剑', '偷笑']);
  assert.equal(await region(page).getByRole('checkbox', { name: '采用 握剑' }).isChecked(), false);
  assert.equal(texts.length, 1);
  assert.deepEqual(errors, []);
});

test('表情方案：未配置文本连接时提示去配置、不发请求；只读时只留在本页不写盘', async t => {
  const none = await setup({ llm: false });
  t.after(() => none.context.close());
  await chooseGuard(none.page);
  await region(none.page).getByRole('button', { name: '按人设生成表情方案' }).click();
  await region(none.page).getByRole('alert').getByText('未配置文本连接').waitFor();
  await region(none.page).getByRole('button', { name: '去配置' }).waitFor();
  assert.equal(none.texts.length, 0);
  assert.deepEqual(none.errors, []);

  const ro = await setup({ readwrite: 'denied' });
  t.after(() => ro.context.close());
  await chooseGuard(ro.page);
  await region(ro.page).getByRole('button', { name: '按人设生成表情方案' }).click();
  await region(ro.page).getByRole('list', { name: '待审阅的表情方案' }).waitFor();
  await region(ro.page).getByRole('button', { name: '加入自定义表情（3）' }).click();
  await region(ro.page).getByText(/已加入 3 个自定义表情。.*方案只留在本页、未写入 plan\.json/).waitFor();
  assert.equal(await ro.page.getByRole('group', { name: '差分表情' }).getByRole('checkbox', { name: '握剑' }).isChecked(), true);
  assert.equal(await ro.page.evaluate(() => projectFile('characters/guard/expressions/plan.json')), null);
  assert.deepEqual(ro.images, []);
  assert.deepEqual(ro.errors, []);
});
