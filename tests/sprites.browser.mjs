import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './helpers/vite.mjs';
import { createArchive } from '../src/storage/backup-archive.ts';
import { chromium } from 'playwright';

let server, browser, origin;
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } }); await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await server?.close(); });

const character = { name: '守卫', tags: { prompt: '1girl, silver hair, red eyes', negative: '', outfits: [
  { id: 'uniform', label: '制服', prompt: 'uniform, red cape', negative: 'armor' }, { id: 'casual', label: '便服', prompt: 'hoodie' }] } };
async function poll(page, predicate, arg) {
  const until = Date.now() + 12000;
  while (Date.now() < until) { if (await page.evaluate(predicate, arg)) return; await page.waitForTimeout(60); }
  throw new Error('Timed out polling async state');
}

/** Synthetic project in Chromium OPFS, scripted permissions and a mocked standard gateway. No real provider. */
async function setup({ readwrite = 'granted', tools = ['img2img'], failAt = 0 } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }), errors = [], generations = [];
  await context.addInitScript(({ readwrite }) => {
    if (location.protocol === 'about:') return;
    if (!localStorage.getItem('koma.routing.v1')) {
      localStorage.setItem('koma.routing.v1', JSON.stringify({ version: 1, links: {}, connections: { image: { id: 'image', name: '模拟图像', baseUrl: 'https://sprite-image.example.test', profileId: 'koma-standard-v1', credentialRef: 'image-key', revision: 'r1' } } }));
      localStorage.setItem('koma.prefs.v1', JSON.stringify({ tagSuggest: false }));
    }
    sessionStorage.setItem('koma.session.keys', JSON.stringify({ 'image-key': 'synthetic-only' }));
    FileSystemHandle.prototype.queryPermission = async ({ mode }) => mode === 'readwrite' ? readwrite : 'granted';
    FileSystemHandle.prototype.requestPermission = async ({ mode }) => mode === 'readwrite' ? readwrite : 'granted';
    window.projectDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('sprite-project', { create: true });
    window.showDirectoryPicker = () => window.projectDir();
    window.projectFile = async (path, text) => {
      let dir = await window.projectDir(); const parts = path.split('/'), name = parts.pop();
      for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: text !== undefined });
      const handle = await dir.getFileHandle(name, { create: text !== undefined });
      if (text === undefined) return handle.getFile();
      const w = await handle.createWritable(); await w.write(text); await w.close();
    };
    window.listSprites = async () => {
      const out = []; let root;
      try { root = await (await (await window.projectDir()).getDirectoryHandle('assets')).getDirectoryHandle('sprites'); } catch { return out; }
      async function walk(dir, prefix) { for await (const [name, h] of dir.entries()) { if (h.kind === 'directory') await walk(h, `${prefix}${name}/`); else out.push(prefix + name); } }
      await walk(root, 'assets/sprites/'); return out.sort();
    };
  }, { readwrite });
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(12000);
  await page.goto('about:blank');
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 832; c.height = 1216; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 832, 1216); x.fillStyle = '#8a7fd0'; x.fillRect(300, 200, 232, 900);
    return c.toDataURL().split(',')[1];
  }), 'base64');
  const zip = Buffer.from(await (await createArchive([['image.png', new Blob([png])]])).arrayBuffer());
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname !== 'sprite-image.example.test') { errors.push(`Unexpected upstream ${url}`); return route.abort(); }
    if (url.pathname.endsWith('/image/models')) return route.fulfill({ json: { studio_features: { version: 2, max_cost: true }, valid_samplers: ['k_euler_ancestral'],
      models: { 'nai-diffusion-5-full': { name: 'NAI V5', provider: 'novelai', max_resolution: 2200000, quota_group: 'novelai', operations: ['generate', 'edit'], tools } } } });
    if (url.pathname.endsWith('/token_stats_data')) return route.fulfill({ json: {} });
    if (url.pathname.endsWith('/media/quota')) return route.fulfill({ json: { credits: { remaining: 100 }, images: { novelai: { used: 0, remaining: 100, limit: 100 } } } });
    if (url.pathname.endsWith('/estimate')) return route.fulfill({ json: { cost: 0 } });
    generations.push({ path: url.pathname, body: route.request().postData() ?? '' });
    if (failAt === generations.length) return route.fulfill({ status: 500, json: { error: 'synthetic failure' } });
    return route.fulfill({ contentType: url.pathname.endsWith('generate-image') ? 'application/octet-stream' : 'image/png', body: url.pathname.endsWith('generate-image') ? zip : png });
  });
  await page.goto(origin + '/#/sprites');
  await page.waitForFunction(() => document.body.__vue_app__ && document.querySelector('[data-workspace-root=sprites]'));
  await page.evaluate(async () => {
    const p = document.body.__vue_app__._instance.provides;
    for (const name of ['drawing', 'bridge', 'sprites']) window[name] = p[Object.getOwnPropertySymbols(p).find(k => k.description === name)];
    await bridge.restored;
  });
  await page.waitForFunction(() => drawing.snapshot().models.length > 0);
  await page.evaluate(async data => { await projectFile('project.json', JSON.stringify({ title: '立绘企划' })); await projectFile('characters/guard/char.json', JSON.stringify(data)); }, character);
  return { page, context, errors, generations };
}
async function mount(page) {
  await page.getByRole('button', { name: '挂载企划目录', exact: true }).click();
  await page.waitForFunction(() => bridge.project.value?.characters.length === 1);
  await page.evaluate(() => bridge.closeProject());
}
const seedOf = body => Number(/"seed":(\d+)/.exec(body)?.[1]);

test('立绘：选角色与服装 → 画底图 → 写入批次目录，重画只偏移种子', async t => {
  const { page, context, errors, generations } = await setup();
  t.after(() => context.close());
  await mount(page);
  await page.getByLabel('角色').selectOption('guard');
  await page.getByRole('radio', { name: '制服' }).waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('radio', { name: '制服' }).isChecked(), true);
  assert.equal(await page.getByLabel('固定外观（共同 TAG + 服装）').inputValue(), '1girl, silver hair, red eyes, uniform, red cape');
  assert.equal(await page.getByLabel('负面词').inputValue(), 'armor');
  // The difference mode comes from the connection catalog; this gateway declares img2img, not Director Tools.
  await page.getByRole('region', { name: '差分模式' }).getByText('图生图').waitFor();
  await page.getByLabel('种子').fill('12345'); await page.getByLabel('种子').blur();
  await page.getByRole('textbox', { name: '批次' }).fill('第一轮');
  await page.getByRole('button', { name: '画底图' }).click();
  await page.getByRole('region', { name: '批次目录' }).getByText('已写入 assets/sprites/guard/第一轮/base-12345.png').waitFor();
  assert.equal(generations.length, 1);
  const body = generations[0].body;
  assert.equal(seedOf(body), 12345);
  for (const part of ['1girl, silver hair, red eyes, uniform, red cape, calm, light smile, closed mouth, solo, standing, cowboy shot, looking at viewer, simple background, white background', 'armor'])
    assert.ok(body.includes(part), `request includes ${part}`);

  await page.getByRole('button', { name: '重画' }).click();
  await page.getByRole('region', { name: '批次目录' }).getByText(`已写入 assets/sprites/guard/第一轮/base-${12345 + 7919}.png`).waitFor();
  assert.equal(generations.length, 2);
  assert.equal(seedOf(generations[1].body), 12345 + 7919);
  assert.deepEqual(await page.evaluate(() => listSprites()), [
    'assets/sprites/guard/第一轮/base-12345.png', 'assets/sprites/guard/第一轮/base-12345.png.json',
    `assets/sprites/guard/第一轮/base-${12345 + 7919}.png`, `assets/sprites/guard/第一轮/base-${12345 + 7919}.png.json`]);
  const written = await page.evaluate(async () => {
    const image = await projectFile('assets/sprites/guard/第一轮/base-12345.png');
    const head = [...new Uint8Array(await image.slice(0, 8).arrayBuffer())];
    const bitmap = await createImageBitmap(image);
    return { head, width: bitmap.width, height: bitmap.height, recipe: JSON.parse(await (await projectFile('assets/sprites/guard/第一轮/base-12345.png.json')).text()),
      reroll: JSON.parse(await (await projectFile('assets/sprites/guard/第一轮/base-20264.png.json')).text()) };
  });
  assert.deepEqual(written.head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual([written.width, written.height], [832, 1216]);
  assert.equal(written.recipe.schema, 'koma.sprite.recipe.v1');
  assert.deepEqual([written.recipe.mood, written.recipe.character, written.recipe.outfit, written.recipe.seed, written.recipe.attempt], ['平和', { id: 'guard', name: '守卫' }, { id: 'uniform', label: '制服' }, 12345, 0]);
  assert.deepEqual(written.recipe.dna, { appearance: '1girl, silver hair, red eyes, uniform, red cape', composition: 'solo, standing, cowboy shot, looking at viewer, simple background, white background', negative: 'armor', seed: 12345, width: 832, height: 1216 });
  assert.equal(written.recipe.params.model, 'nai-diffusion-5-full');
  assert.deepEqual([written.reroll.dna.seed, written.reroll.seed, written.reroll.attempt], [12345, 20264, 1]);
  // The project index picks up the batch for the project panel's results.
  await poll(page, () => bridge.refFiles.value.some(f => f.path === 'assets/sprites/guard/第一轮/base-12345.png'));
  // KeepAlive: leaving and returning keeps the result and form.
  await page.evaluate(() => { location.hash = '#/image'; }); await page.waitForSelector('#prompt');
  await page.evaluate(() => { location.hash = '#/sprites'; });
  await page.getByRole('region', { name: '批次目录' }).getByText(`已写入 assets/sprites/guard/第一轮/base-20264.png`).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '批次' }).inputValue(), '第一轮');
  assert.deepEqual(errors, []);
});

test('立绘：只读或未挂载时提示原因、不写盘；失败不自动重试；无 img2img 时显示种子模式', async t => {
  const { page, context, errors, generations } = await setup({ readwrite: 'prompt', tools: [], failAt: 2 });
  t.after(() => context.close());
  await page.getByText('未挂载企划目录。').waitFor();
  await page.getByRole('region', { name: '差分模式' }).getByText('种子模式').waitFor();
  await mount(page);
  assert.equal(await page.evaluate(() => bridge.phase.value), 'readonly');
  await page.getByLabel('角色').selectOption('guard');
  await page.getByRole('radiogroup', { name: '服装' }).getByText('便服').click();
  assert.equal(await page.getByRole('radio', { name: '便服' }).isChecked(), true);
  assert.equal(await page.getByLabel('固定外观（共同 TAG + 服装）').inputValue(), '1girl, silver hair, red eyes, hoodie');
  assert.equal(await page.getByLabel('负面词').inputValue(), 'lowres, bad anatomy, bad hands, text, watermark, multiple views, cropped');
  await page.getByRole('button', { name: '画底图' }).click();
  await page.getByRole('img', { name: '守卫 底图' }).waitFor();
  await page.getByRole('region', { name: '批次目录' }).getByText('企划目录只有只读权限').waitFor();
  assert.equal(await page.getByRole('button', { name: '写入批次' }).isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => listSprites()), []);
  // A failed reroll reports once; the earlier picture stays and nothing is resubmitted.
  await page.getByRole('button', { name: '重画' }).click();
  await page.getByRole('alert').getByText(/synthetic failure|请求失败/).waitFor();
  await page.waitForTimeout(300);
  assert.equal(generations.length, 2);
  await page.getByRole('img', { name: '守卫 底图' }).waitFor();
  assert.deepEqual(await page.evaluate(() => listSprites()), []);
  assert.deepEqual(errors, []);
});
