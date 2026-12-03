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
  { op: 'keep', from: '平和' },
  { op: 'edit', from: '喜悦', tags: 'small smile, looking away', strength: 0.3 },
  { op: 'edit', from: '愤怒', name: '握剑', tags: 'hand on hilt, serious, silver hair', strength: 2, note: '紧张时的习惯动作' },
  { op: 'remove', from: '悲伤', note: '很少流露' },
  { op: 'remove', from: '大笑' },
  { op: 'add', name: '叹气', tags: 'sigh, closed eyes' },
  { op: 'add', name: 'bad/name', tags: 'smile' },
  { op: 'rename', from: '思考' },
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
  // Same-URL hash navigation would not reload; re-entering means a fresh page.
  if (page.url().startsWith(origin)) await page.reload(); else await page.goto(origin + '/#/sprites');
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
const file = (page, path) => page.evaluate(path => projectFile(path), path);
const json = async (page, path) => JSON.parse(await file(page, path));
const moodNames = page => page.getByRole('group', { name: '差分表情' }).getByRole('checkbox').evaluateAll(els => els.map(e => e.parentElement.textContent.replace('×', '').trim()));
async function until(check) { const end = Date.now() + 8000; for (;;) { try { return await check(); } catch (e) { if (Date.now() > end) throw e; await new Promise(r => setTimeout(r, 100)); } } }

test('表情方案：初始为内置预设并存 moods.json → 差异方案自动保存 → 接受／撤销 → 重进自动恢复 → 应用后列表持久化', async t => {
  const { page, context, errors, texts, images } = await setup();
  t.after(() => context.close());
  await chooseGuard(page);
  // First visit: the built-in preset becomes the character's own list on disk.
  const builtin = await moodNames(page);
  assert.equal(builtin.length, 26);
  await page.getByText('「守卫」的表情列表保存在 characters/guard/expressions/moods.json').waitFor();
  const first = await until(() => json(page, 'characters/guard/expressions/moods.json'));
  assert.deepEqual([first.schema, first.character, first.moods.map(m => m.name)], ['koma.sprite.moods.v1', 'guard', builtin]);
  const plans = region(page);
  await plans.getByText('图生图只适合改脸部与小动作').waitFor();
  await plans.getByRole('button', { name: '按人设调整表情列表' }).click();
  const list = plans.getByRole('list', { name: '待审阅的表情方案' });
  await list.waitFor();
  // One tool-free request with the character material and the current list.
  assert.equal(texts.length, 1);
  const body = texts[0], sent = JSON.parse(body.messages.at(-1).content.map?.(c => c.text).join('') ?? body.messages.at(-1).content);
  assert.equal(body.model, 'test-model');
  assert.ok(!body.tools?.length);
  assert.deepEqual(sent.character, { name: '守卫', aliases: ['阿守'], brief: '城门守卫', profile });
  assert.deepEqual(sent.appearance, { common: '1girl, silver hair, red eyes', outfit: { label: '制服', tags: 'uniform, red cape' } });
  assert.equal(sent.mode, 'img2img');
  assert.deepEqual(sent.current.map(m => m.name), builtin);
  assert.doesNotMatch(JSON.stringify(body), /example\.test|synthetic-only/);
  // Saved as unapplied the moment it parses.
  const pending = await until(async () => { const p = await json(page, 'characters/guard/expressions/plan.json'); assert.equal(p.status, 'pending'); return p; });
  assert.deepEqual(pending.changes.map(c => [c.op, c.from ?? c.name]), [['edit', '喜悦'], ['edit', '愤怒'], ['remove', '悲伤'], ['remove', '大笑'], ['add', '叹气']]);
  assert.doesNotMatch(JSON.stringify(pending), /example\.test|synthetic-only|credential/);
  // Review shows kind, before → after, dropped entries.
  for (const name of ['修改 喜悦', '修改 握剑', '删除 悲伤', '删除 大笑', '新增 叹气']) await list.getByRole('listitem', { name, exact: true }).waitFor();
  const grip = list.getByRole('listitem', { name: '修改 握剑', exact: true });
  await grip.locator('del', { hasText: '愤怒' }).waitFor(); await grip.locator('ins', { hasText: '握剑' }).waitFor();
  assert.equal(await grip.getByRole('textbox', { name: '方案表情 TAG' }).inputValue(), 'hand on hilt, serious');
  assert.equal(await grip.getByRole('spinbutton', { name: '方案图生图强度' }).inputValue(), '0.9');
  await grip.getByText('紧张时的习惯动作').waitFor();
  await plans.getByText(/已丢弃 第 7 条（add）：表情名不能/).waitFor();
  await plans.getByText(/已丢弃 第 8 条：op「rename」无效/).waitFor();
  // Undo one removal, edit an addition, clash a name: autosave keeps up.
  await list.getByRole('checkbox', { name: '接受删除 大笑' }).uncheck();
  const sigh = list.getByRole('listitem', { name: '新增 叹气', exact: true });
  await sigh.getByRole('textbox', { name: '方案表情名' }).fill('喜悦');
  await list.getByRole('listitem', { name: '新增 喜悦', exact: true }).getByText('表情「喜悦」已存在').waitFor();
  assert.equal(await plans.getByRole('button', { name: /应用到表情列表/ }).isDisabled(), true);
  await list.getByRole('listitem', { name: '新增 喜悦', exact: true }).getByRole('textbox', { name: '方案表情名' }).fill('叹气');
  await list.getByRole('listitem', { name: '新增 叹气', exact: true }).getByRole('textbox', { name: '方案表情 TAG' }).fill('sigh, looking down');
  await until(async () => { const p = await json(page, 'characters/guard/expressions/plan.json');
    assert.equal(p.changes.find(c => c.from === '大笑').on, false); assert.equal(p.changes.find(c => c.op === 'add').tags, 'sigh, looking down'); });
  // Re-enter without applying: the unapplied plan comes back by itself.
  await open(page); await chooseGuard(page);
  await region(page).getByText(/已恢复上次未应用的方案/).waitFor();
  const back = region(page).getByRole('list', { name: '待审阅的表情方案' });
  assert.equal(await back.getByRole('checkbox', { name: '接受删除 大笑' }).isChecked(), false);
  assert.equal(await back.getByRole('listitem', { name: '新增 叹气', exact: true }).getByRole('textbox', { name: '方案表情 TAG' }).inputValue(), 'sigh, looking down');
  await region(page).getByText('接受的：新增 1 · 修改 2 · 删除 1').waitFor();
  await region(page).getByRole('button', { name: '应用到表情列表（4）' }).click();
  await region(page).getByText('已应用：新增 1、修改 2、删除 1，现共 26 条，方案已标为已应用').waitFor();
  const after = await moodNames(page);
  assert.ok(after.includes('握剑') && after.includes('叹气') && after.includes('大笑'));
  assert.ok(!after.includes('悲伤') && !after.includes('愤怒'));
  const group = page.getByRole('group', { name: '差分表情' });
  assert.equal(await group.getByRole('checkbox', { name: '握剑' }).isChecked(), true);
  assert.equal(await group.getByRole('checkbox', { name: '叹气' }).isChecked(), true);
  const stored = await until(async () => { const m = await json(page, 'characters/guard/expressions/moods.json'); assert.deepEqual(m.moods.map(x => x.name), after); return m; });
  assert.deepEqual(stored.moods.find(m => m.name === '握剑'), { name: '握剑', tags: 'hand on hilt, serious', emotion: 'angry', strength: 0.9 });
  assert.deepEqual(stored.moods.find(m => m.name === '喜悦'), { name: '喜悦', tags: 'small smile, looking away', emotion: 'happy', strength: 0.3 });
  await until(async () => assert.equal((await json(page, 'characters/guard/expressions/plan.json')).status, 'applied'));
  // Re-enter after applying: no plan shown, the list comes from moods.json.
  await open(page); await chooseGuard(page);
  assert.deepEqual(await moodNames(page), after);
  assert.equal(await region(page).getByRole('list', { name: '待审阅的表情方案' }).count(), 0);
  assert.equal(texts.length, 1);
  assert.deepEqual(images, []);
  assert.deepEqual(errors, []);
});

test('表情方案：未配置文本连接时提示去配置、不发请求；只读时列表与方案只留在本页、不写盘', async t => {
  const none = await setup({ llm: false });
  t.after(() => none.context.close());
  await chooseGuard(none.page);
  await region(none.page).getByRole('button', { name: '按人设调整表情列表' }).click();
  await region(none.page).getByRole('alert').getByText('未配置文本连接').waitFor();
  await region(none.page).getByRole('button', { name: '去配置' }).waitFor();
  assert.equal(none.texts.length, 0);
  assert.deepEqual(none.errors, []);

  const ro = await setup({ readwrite: 'denied' });
  t.after(() => ro.context.close());
  await chooseGuard(ro.page);
  await ro.page.getByText(/「守卫」的表情列表只保存在本页/).waitFor();
  await region(ro.page).getByRole('button', { name: '按人设调整表情列表' }).click();
  await region(ro.page).getByRole('list', { name: '待审阅的表情方案' }).waitFor();
  await region(ro.page).getByText(/方案只留在本页、未写入 plan\.json/).waitFor();
  await region(ro.page).getByRole('button', { name: '应用到表情列表（5）' }).click();
  await region(ro.page).getByText(/已应用：新增 1、修改 2、删除 2.*方案只留在本页/).waitFor();
  assert.equal(await ro.page.getByRole('group', { name: '差分表情' }).getByRole('checkbox', { name: '握剑' }).isChecked(), true);
  assert.equal(await file(ro.page, 'characters/guard/expressions/plan.json'), null);
  assert.equal(await file(ro.page, 'characters/guard/expressions/moods.json'), null);
  assert.deepEqual(ro.images, []);
  assert.deepEqual(ro.errors, []);
});
