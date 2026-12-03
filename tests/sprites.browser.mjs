import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './helpers/vite.mjs';
import { readFile } from 'node:fs/promises';
import { createArchive, readArchive } from '../src/storage/backup-archive.ts';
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

/** Synthetic project in Chromium OPFS, scripted permissions and a mocked gateway. No real provider, no real key.
 * official=true swaps the standard gateway for a mocked NovelAI official connection (Director Tools). */
async function setup({ readwrite = 'granted', tools = ['img2img'], failAt = 0, official = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }), errors = [], generations = [];
  const control = { hold: null };
  await context.addInitScript(({ readwrite, official }) => {
    if (location.protocol === 'about:') return;
    if (!localStorage.getItem('koma.routing.v1')) {
      const connection = official
        ? { id: 'nai', name: '模拟官方', baseUrl: 'https://image.novelai.net', profileId: 'nai-official-v1', credentialRef: 'image-key', revision: 'r1' }
        : { id: 'image', name: '模拟图像', baseUrl: 'https://sprite-image.example.test', profileId: 'koma-standard-v1', credentialRef: 'image-key', revision: 'r1' };
      localStorage.setItem('koma.routing.v1', JSON.stringify({ version: 1, links: {}, connections: { [connection.id]: connection } }));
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
    window.listDir = async (path) => {
      const out = []; let root = await window.projectDir();
      try { for (const part of path.split('/')) root = await root.getDirectoryHandle(part); } catch { return out; }
      async function walk(dir, prefix) { for await (const [name, h] of dir.entries()) { if (h.kind === 'directory') await walk(h, `${prefix}${name}/`); else out.push(prefix + name); } }
      await walk(root, `${path}/`); return out.sort();
    };
    window.listSprites = () => window.listDir('assets/sprites');
    window.alphaAt = async (path, x = 0, y = 0) => {
      const bitmap = await createImageBitmap(await window.projectFile(path)), c = new OffscreenCanvas(bitmap.width, bitmap.height), g = c.getContext('2d');
      g.drawImage(bitmap, 0, 0); return g.getImageData(x, y, 1, 1).data[3];
    };
  }, { readwrite, official });
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(12000);
  await page.goto('about:blank');
  // White background with a coloured figure, like the white-background DNA composition; differences use another colour.
  const draw = color => page.evaluate(color => {
    const c = document.createElement('canvas'); c.width = 832; c.height = 1216; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 832, 1216); x.fillStyle = color; x.fillRect(300, 200, 232, 900);
    return c.toDataURL().split(',')[1];
  }, color).then(b64 => Buffer.from(b64, 'base64'));
  const png = await draw('#8a7fd0'), variant = await draw('#d07f8a');
  const zipOf = async image => Buffer.from(await (await createArchive([['image_0.png', new Blob([image])]])).arrayBuffer());
  const zip = await zipOf(png), variantZip = await zipOf(variant);
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    if (official) {
      if (url.hostname === 'image.novelai.net' && url.pathname === '/user/subscription')
        return route.fulfill({ json: { active: true, tier: 3, usage: { isNegative: false }, trainingStepsLeft: { fixedTrainingStepsLeft: 1000, purchasedTrainingSteps: 0 } } });
      if (url.hostname === 'image.novelai.net' && request.method() === 'POST' && ['/ai/generate-image', '/ai/augment-image'].includes(url.pathname)) {
        generations.push({ path: url.pathname, body: request.postData() ?? '' });
        return route.fulfill({ contentType: 'application/zip', body: url.pathname === '/ai/augment-image' ? variantZip : zip }).catch(() => {});
      }
      errors.push(`Unexpected upstream ${url}`); return route.abort();
    }
    if (url.hostname !== 'sprite-image.example.test') { errors.push(`Unexpected upstream ${url}`); return route.abort(); }
    if (url.pathname.endsWith('/image/models')) return route.fulfill({ json: { studio_features: { version: 2, max_cost: true }, valid_samplers: ['k_euler_ancestral'],
      models: { 'nai-diffusion-5-full': { name: 'NAI V5', provider: 'novelai', max_resolution: 2200000, quota_group: 'novelai', operations: ['generate', 'edit'], tools } } } });
    if (url.pathname.endsWith('/token_stats_data')) return route.fulfill({ json: {} });
    if (url.pathname.endsWith('/media/quota')) return route.fulfill({ json: { credits: { remaining: 100 }, images: { novelai: { used: 0, remaining: 100, limit: 100 } } } });
    if (url.pathname.endsWith('/estimate')) return route.fulfill({ json: { cost: 0 } });
    generations.push({ path: url.pathname, body: request.postData() ?? '' });
    if (control.hold && generations.length > 1) await control.hold;
    if (failAt === generations.length) return route.fulfill({ status: 500, json: { error: 'synthetic failure' } }).catch(() => {});
    return route.fulfill({ contentType: url.pathname.endsWith('generate-image') ? 'application/octet-stream' : 'image/png',
      body: url.pathname.endsWith('generate-image') ? (generations.length > 1 ? variantZip : zip) : variant }).catch(() => {});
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
  return { page, context, errors, generations, control };
}
/** Read a downloaded igs pack back with the same STORE reader as backups. */
async function packOf(download) {
  const archive = await readArchive(new Blob([await readFile(await download.path())]));
  return { pack: JSON.parse(await (await archive.read('pack.json')).text()), archive };
}
async function mount(page) {
  await page.getByRole('button', { name: '挂载企划目录', exact: true }).click();
  await page.waitForFunction(() => bridge.project.value?.characters.length === 1);
  await page.evaluate(() => bridge.closeProject());
}
const seedOf = body => Number(/"seed":(\d+)/.exec(body)?.[1]);
const batchRegion = page => page.getByRole('region', { name: '批次目录' });
async function drawBase(page, seed, batch) {
  await mount(page);
  await page.getByLabel('角色').selectOption('guard');
  await page.getByRole('radio', { name: '制服' }).waitFor({ state: 'attached' });
  await page.getByLabel('种子').fill(String(seed)); await page.getByLabel('种子').blur();
  await page.getByRole('textbox', { name: '批次' }).fill(batch);
  await page.getByRole('button', { name: '画底图' }).click();
  await batchRegion(page).getByText(`已写入 assets/sprites/guard/${batch}/base-${seed}.png`).waitFor();
}
/** Only these moods stay checked. */
async function chooseMoods(page, moods) {
  const group = page.getByRole('group', { name: '差分表情' });
  for (const box of await group.getByRole('checkbox').all()) await box.setChecked(false);
  for (const mood of moods) await group.getByRole('checkbox', { name: mood }).check();
}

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
  await batchRegion(page).getByText('已写入 assets/sprites/guard/第一轮/base-12345.png').waitFor();
  assert.equal(generations.length, 1);
  const body = generations[0].body;
  assert.equal(seedOf(body), 12345);
  for (const part of ['1girl, silver hair, red eyes, uniform, red cape, calm, light smile, closed mouth, solo, standing, cowboy shot, looking at viewer, simple background, white background', 'armor'])
    assert.ok(body.includes(part), `request includes ${part}`);

  await page.getByRole('region', { name: '底图' }).getByRole('button', { name: '重画' }).click();
  await batchRegion(page).getByText(`已写入 assets/sprites/guard/第一轮/base-${12345 + 7919}.png`).waitFor();
  assert.equal(generations.length, 2);
  assert.equal(seedOf(generations[1].body), 12345 + 7919);
  // Automatic local cutout saves a transparent copy beside each original.
  await poll(page, async () => (await listSprites()).length === 8);
  assert.deepEqual(await page.evaluate(() => listSprites()), [
    'assets/sprites/guard/第一轮/base-12345-cutout-40.png', 'assets/sprites/guard/第一轮/base-12345-cutout-40.png.json',
    'assets/sprites/guard/第一轮/base-12345.png', 'assets/sprites/guard/第一轮/base-12345.png.json',
    'assets/sprites/guard/第一轮/base-20264-cutout-40.png', 'assets/sprites/guard/第一轮/base-20264-cutout-40.png.json',
    'assets/sprites/guard/第一轮/base-20264.png', 'assets/sprites/guard/第一轮/base-20264.png.json']);
  const written = await page.evaluate(async () => {
    const image = await projectFile('assets/sprites/guard/第一轮/base-12345.png');
    const head = [...new Uint8Array(await image.slice(0, 8).arrayBuffer())];
    const bitmap = await createImageBitmap(image);
    return { head, width: bitmap.width, height: bitmap.height, recipe: JSON.parse(await (await projectFile('assets/sprites/guard/第一轮/base-12345.png.json')).text()),
      reroll: JSON.parse(await (await projectFile('assets/sprites/guard/第一轮/base-20264.png.json')).text()),
      cutout: JSON.parse(await (await projectFile('assets/sprites/guard/第一轮/base-12345-cutout-40.png.json')).text()),
      alpha: { original: await alphaAt('assets/sprites/guard/第一轮/base-12345.png'), cut: await alphaAt('assets/sprites/guard/第一轮/base-12345-cutout-40.png'),
        figure: await alphaAt('assets/sprites/guard/第一轮/base-12345-cutout-40.png', 400, 600) } };
  });
  assert.deepEqual(written.head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual([written.width, written.height], [832, 1216]);
  assert.equal(written.recipe.schema, 'koma.sprite.recipe.v1');
  assert.deepEqual([written.recipe.kind, written.recipe.mood, written.recipe.character, written.recipe.outfit, written.recipe.seed, written.recipe.attempt], ['base', '平和', { id: 'guard', name: '守卫' }, { id: 'uniform', label: '制服' }, 12345, 0]);
  assert.deepEqual(written.recipe.dna, { appearance: '1girl, silver hair, red eyes, uniform, red cape', composition: 'solo, standing, cowboy shot, looking at viewer, simple background, white background', negative: 'armor', seed: 12345, width: 832, height: 1216 });
  assert.equal(written.recipe.params.model, 'nai-diffusion-5-full');
  assert.deepEqual([written.reroll.dna.seed, written.reroll.seed, written.reroll.attempt], [12345, 20264, 1]);
  assert.deepEqual([written.cutout.kind, written.cutout.source, written.cutout.tolerance, written.cutout.feather], ['cutout', 'base-12345.png', 40, true]);
  assert.deepEqual(written.alpha, { original: 255, cut: 0, figure: 255 });
  // The project index picks up the batch for the project panel's results.
  await poll(page, () => bridge.refFiles.value.some(f => f.path === 'assets/sprites/guard/第一轮/base-12345.png'));
  // KeepAlive: leaving and returning keeps the result and form.
  await page.evaluate(() => { location.hash = '#/image'; }); await page.waitForSelector('#prompt');
  await page.evaluate(() => { location.hash = '#/sprites'; });
  await batchRegion(page).getByText(`已写入 assets/sprites/guard/第一轮/base-20264.png`).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '批次' }).inputValue(), '第一轮');
  assert.deepEqual(errors, []);
});

test('立绘差分（图生图）：逐张提交、单张重画、透明版，审阅后写入 expressions/，同名需确认', async t => {
  const { page, context, errors, generations } = await setup();
  t.after(() => context.close());
  await drawBase(page, 100, '差分');
  await chooseMoods(page, ['喜悦']);
  // A custom mood with its own prompt words; the name becomes the file name and slot.
  await page.getByLabel('自定义表情名').fill('困倦');
  await page.getByLabel('自定义表情提示词').fill('sleepy, half-closed eyes');
  await page.getByRole('button', { name: '添加表情' }).click();
  await page.getByLabel('自定义表情名').fill('a/b');
  await page.getByText('表情名不能以点开头').waitFor();
  await page.getByLabel('自定义表情名').fill('');
  await page.getByLabel('图生图强度').fill('0.4');
  await page.getByRole('button', { name: '生成差分（2 张）' }).click();
  for (const mood of ['喜悦', '困倦']) await page.getByRole('article', { name: `${mood} 差分` }).getByText(`批次：${mood}-100.png`).waitFor();
  const runs = generations.slice(1);
  assert.equal(runs.length, 2, 'one request per mood, no retry');
  for (const [run, words] of [[runs[0], 'smile, happy, open mouth'], [runs[1], 'sleepy, half-closed eyes']]) {
    assert.ok(!run.path.endsWith('generate-image'), run.path);
    const body = JSON.parse(run.body);
    const text = JSON.stringify(body);
    assert.ok(text.includes('"img2img"') && text.includes('"strength":0.4') && text.includes('"noise":0') && seedOf(text) === 100, text.slice(0, 300));
    assert.ok(text.includes(`1girl, silver hair, red eyes, uniform, red cape, ${words}, solo, standing`), 'only the mood words change');
    assert.ok(!text.includes('calm, light smile'), 'the base mood words are replaced');
    assert.ok(/data:image\/png;base64,/.test(text), 'the base picture is the img2img source');
  }
  const recipe = await page.evaluate(async () => JSON.parse(await (await projectFile('assets/sprites/guard/差分/喜悦-100.png.json')).text()));
  assert.deepEqual([recipe.kind, recipe.mode, recipe.mood, recipe.mood_tags, recipe.seed, recipe.attempt, recipe.base], ['variant', 'img2img', '喜悦', 'smile, happy, open mouth', 100, 0, { image: 'assets/sprites/guard/差分/base-100.png', seed: 100 }]);
  assert.equal(recipe.params.strength, 0.4);
  assert.equal(recipe.params.init_image, undefined, 'recipes never embed image data');

  // Redraw one difference: attempt 1 offsets its seed; the other mood is untouched.
  await page.getByRole('article', { name: '喜悦 差分' }).getByRole('button', { name: '重画' }).click();
  await page.getByRole('article', { name: '喜悦 差分' }).getByText('批次：喜悦-8019.png').waitFor();
  assert.equal(generations.length, 4);
  assert.equal(seedOf(generations[3].body), 8019);

  // Review: adopt 喜悦 (transparent by default) and make the base the 平和 slot.
  await page.getByRole('article', { name: '喜悦 差分' }).getByRole('button', { name: '采用' }).click();
  await page.getByLabel('底图的正式图槽位').selectOption('平和');
  await page.getByRole('button', { name: '写入表情（2）' }).click();
  await page.getByRole('region', { name: '写入表情' }).getByText('已写入 2 个表情到 characters/guard/expressions/').waitFor();
  assert.deepEqual(await page.evaluate(() => listDir('characters/guard/expressions')), [
    'characters/guard/expressions/moods.json', 'characters/guard/expressions/sprites.json', 'characters/guard/expressions/喜悦.png', 'characters/guard/expressions/平和.png']);
  const registry = await page.evaluate(async () => JSON.parse(await (await projectFile('characters/guard/expressions/sprites.json')).text()));
  assert.equal(registry.schema, 'koma.sprite.expressions.v1');
  assert.equal(registry.character, 'guard');
  assert.deepEqual({ ...registry.expressions.喜悦, updated_at: 0 }, { file: '喜悦.png', source: 'assets/sprites/guard/差分/喜悦-8019-cutout-40.png',
    recipe: 'assets/sprites/guard/差分/喜悦-8019.png.json', batch: '差分', transparent: true, updated_at: 0 });
  assert.equal(registry.expressions.平和.recipe, 'assets/sprites/guard/差分/base-100.png.json');
  assert.equal(await page.evaluate(() => alphaAt('characters/guard/expressions/喜悦.png')), 0);

  // Same names exist now: writing again asks first. "只写新表情" keeps both existing files.
  await page.getByRole('article', { name: '困倦 差分' }).getByRole('button', { name: '采用' }).click();
  const before = await page.evaluate(async () => (await projectFile('characters/guard/expressions/喜悦.png')).size);
  await page.getByRole('button', { name: '写入表情（3）' }).click();
  await page.getByRole('alertdialog', { name: '表情已存在' }).getByText('平和、喜悦').waitFor();
  await page.getByRole('button', { name: '只写新表情' }).click();
  await page.getByRole('region', { name: '写入表情' }).getByText('已写入 1 个表情到 characters/guard/expressions/').waitFor();
  assert.equal(await page.evaluate(async () => (await projectFile('characters/guard/expressions/喜悦.png')).size), before);
  // Opaque 喜悦 replaces the transparent one only after an explicit "替换已有".
  await page.getByRole('article', { name: '喜悦 差分' }).getByRole('checkbox', { name: '用透明版' }).uncheck();
  await page.getByRole('button', { name: '写入表情（3）' }).click();
  await page.getByRole('alertdialog', { name: '表情已存在' }).getByText('平和、喜悦、困倦').waitFor();
  await page.getByRole('button', { name: '取消' }).click();
  assert.equal(await page.evaluate(() => alphaAt('characters/guard/expressions/喜悦.png')), 0);
  await page.getByRole('button', { name: '写入表情（3）' }).click();
  await page.getByRole('button', { name: '替换已有' }).click();
  await page.getByRole('region', { name: '写入表情' }).getByText('已写入 3 个表情到 characters/guard/expressions/').waitFor();
  assert.equal(await page.evaluate(() => alphaAt('characters/guard/expressions/喜悦.png')), 255);
  const replaced = await page.evaluate(async () => JSON.parse(await (await projectFile('characters/guard/expressions/sprites.json')).text()));
  assert.deepEqual(Object.keys(replaced.expressions).sort(), ['喜悦', '困倦', '平和'].sort());
  assert.deepEqual([replaced.expressions.喜悦.transparent, replaced.expressions.喜悦.source], [false, 'assets/sprites/guard/差分/喜悦-8019.png']);
  // Two pictures cannot claim one slot.
  await page.getByLabel('困倦的正式图槽位').selectOption('喜悦');
  await page.getByRole('button', { name: '写入表情（3）' }).click();
  await page.getByText('表情「喜悦」选了多张图').waitFor();
  assert.equal(generations.length, 4);

  // Export: expressions/sprites.json is the only source; opaque and unmapped slots are listed first.
  const igs = page.getByRole('region', { name: '导出 igs 图包' });
  await igs.getByRole('button', { name: '导出图包（3 个表情）' }).waitFor();
  await igs.getByText('这些表情不是透明版：喜悦').waitFor();
  await igs.getByText('不在 ST-GaL 情绪组里、保留原名：困倦').waitFor();
  await igs.getByLabel('默认表情').selectOption('平和');
  await igs.getByText('默认表情尚未保存').waitFor();
  await igs.getByRole('button', { name: '保存为默认表情' }).click();
  await igs.getByText('已把「平和」设为默认表情').waitFor();
  const saved = await page.evaluate(async () => JSON.parse(await (await projectFile('characters/guard/expressions/sprites.json')).text()));
  assert.deepEqual([saved.default, Object.keys(saved.expressions)], ['平和', ['平和', '喜悦', '困倦']]);
  await igs.getByRole('cell', { name: '平和兼作默认' }).waitFor();
  await igs.getByLabel('角色卡名').fill('守卫卡');
  const [download] = await Promise.all([page.waitForEvent('download'), igs.getByRole('button', { name: '导出图包（3 个表情）' }).click()]);
  assert.equal(download.suggestedFilename(), '守卫卡-igs.zip');
  await igs.getByText('已导出 守卫卡-igs.zip：3 个表情').waitFor();
  const { pack, archive } = await packOf(download);
  assert.deepEqual([pack.format, pack.characterName], ['igs-character-card', '守卫卡']);
  assert.deepEqual(pack.library.characters, { 守卫: { 平和: 'igs-gen:koma-1', 喜悦: 'igs-gen:koma-2', 困倦: 'igs-gen:koma-3', 默认: 'igs-gen:koma-1' } });
  const exported = new Uint8Array(await (await archive.read('images/1-koma-2-dataUrl.png')).arrayBuffer());
  const onDisk = await page.evaluate(async () => [...new Uint8Array(await (await projectFile('characters/guard/expressions/喜悦.png')).arrayBuffer())]);
  assert.deepEqual([...exported], onDisk, 'the pack carries the expressions/ file bytes');
  assert.deepEqual(errors, []);
});

test('立绘差分（种子模式）：同种子只换表情词；取消后剩下的不提交；DNA 手改切换前先确认', async t => {
  const { page, context, errors, generations, control } = await setup({ tools: [] });
  t.after(() => context.close());
  await drawBase(page, 77, '种子');
  await page.getByRole('region', { name: '差分与审阅' }).getByText('当前模式：种子模式').waitFor();
  await chooseMoods(page, ['喜悦', '悲伤', '惊讶']);
  let release; control.hold = new Promise(r => { release = r; });
  await page.getByRole('button', { name: '生成差分（3 张）' }).click();
  while (generations.length < 2) await page.waitForTimeout(30);
  await page.getByRole('region', { name: '差分与审阅' }).getByRole('button', { name: '取消' }).click();
  release(); control.hold = null;
  await page.getByRole('article', { name: '悲伤 差分' }).getByText('已取消，未提交').waitFor();
  await page.getByRole('article', { name: '惊讶 差分' }).getByText('已取消，未提交').waitFor();
  await page.getByRole('article', { name: '喜悦 差分' }).getByText('已取消').waitFor();
  await page.waitForTimeout(300);
  assert.equal(generations.length, 2, 'nothing after the cancelled one is submitted');
  const text = generations[1].body;
  assert.ok(generations[1].path.endsWith('generate-image') && seedOf(text) === 77 && text.includes('smile, happy, open mouth') && !text.includes('init_image'));
  // A queued mood can still be started on its own.
  await page.getByRole('article', { name: '悲伤 差分' }).getByRole('button', { name: '生成' }).click();
  await page.getByRole('article', { name: '悲伤 差分' }).getByText('批次：悲伤-77.png').waitFor();
  assert.ok(generations[2].body.includes('sad, frown, downcast eyes') && seedOf(generations[2].body) === 77);

  // Manual DNA edits are not overwritten silently by a character/outfit switch.
  const appearance = page.getByLabel('固定外观（共同 TAG + 服装）');
  await appearance.fill('1girl, silver hair, red eyes, uniform, red cape, eyepatch');
  await page.getByRole('radiogroup', { name: '服装' }).getByText('便服').click();
  const ask = page.getByRole('alertdialog', { name: 'DNA 已手改' });
  await ask.getByText('切换到「守卫 · 便服」').waitFor();
  assert.equal(await appearance.inputValue(), '1girl, silver hair, red eyes, uniform, red cape, eyepatch');
  await ask.getByRole('button', { name: '保留手改' }).click();
  assert.equal(await appearance.inputValue(), '1girl, silver hair, red eyes, uniform, red cape, eyepatch');
  await page.getByRole('radiogroup', { name: '服装' }).getByText('制服').click();
  await ask.getByRole('button', { name: '用新 TAG 覆盖' }).click();
  assert.equal(await appearance.inputValue(), '1girl, silver hair, red eyes, uniform, red cape');
  // Unedited DNA follows the outfit directly.
  await page.getByRole('radiogroup', { name: '服装' }).getByText('便服').click();
  assert.equal(await appearance.inputValue(), '1girl, silver hair, red eyes, hoodie');
  assert.equal(await ask.count(), 0);

  // A project write that fails midway removes what it created and restores what it replaced.
  const rollback = await page.evaluate(async () => {
    await projectFile('characters/guard/expressions/old.png', 'old');
    const original = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (...args) { return this.name === 'boom.png' ? Promise.reject(new Error('synthetic disk failure')) : original.apply(this, args); };
    let error = '';
    try {
      await bridge.writeProjectFiles(bridge.projectId(), [{ path: 'characters/guard/expressions/old.png', value: new Blob(['new']), replace: true },
        { path: 'assets/sprites/guard/x/new.png', value: new Blob(['n']) }, { path: 'assets/sprites/guard/x/boom.png', value: new Blob(['b']) }]);
    } catch (e) { error = e.message; } finally { FileSystemFileHandle.prototype.createWritable = original; }
    return { error, old: await (await projectFile('characters/guard/expressions/old.png')).text(), left: await listDir('assets/sprites/guard/x') };
  });
  assert.deepEqual(rollback, { error: 'synthetic disk failure', old: 'old', left: [] });
  assert.deepEqual(errors, []);
});

test('立绘差分（表情工具）：官方连接用 augment-image emotion，带表情补充描述', async t => {
  const { page, context, errors, generations } = await setup({ official: true });
  t.after(() => context.close());
  await page.getByRole('region', { name: '差分模式' }).getByText('表情工具').waitFor();
  await drawBase(page, 5, '官方');
  await chooseMoods(page, ['害羞']);
  await page.getByLabel('表情强度').selectOption({ label: '稍弱' });
  await page.getByRole('button', { name: '生成差分（1 张）' }).click();
  await page.getByRole('article', { name: '害羞 差分' }).getByText('批次：害羞-5.png').waitFor();
  assert.deepEqual(generations.map(g => g.path), ['/ai/generate-image', '/ai/augment-image']);
  const body = JSON.parse(generations[1].body);
  assert.deepEqual([body.req_type, body.prompt, body.defry, body.width, body.height], ['emotion', 'shy;;blush, embarrassed, shy smile, looking away', 1, 832, 1216]);
  assert.ok(typeof body.image === 'string' && body.image.length > 100 && body.seed === undefined);
  const recipe = await page.evaluate(async () => JSON.parse(await (await projectFile('assets/sprites/guard/官方/害羞-5.png.json')).text()));
  assert.deepEqual([recipe.kind, recipe.mode, recipe.params.directorTool, recipe.params.emotion, recipe.params.defry], ['variant', 'emotion', 'emotion', 'shy', 1]);
  assert.deepEqual(errors, []);
});

test('立绘：只读或未挂载时提示原因、不写盘；失败不自动重试；无 img2img 时显示种子模式', async t => {
  const { page, context, errors, generations } = await setup({ readwrite: 'prompt', tools: [], failAt: 2 });
  t.after(() => context.close());
  await page.getByText('未挂载企划目录。').waitFor();
  await page.getByRole('region', { name: '差分模式' }).getByText('种子模式').waitFor();
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(4, 4), g = c.getContext('2d'); g.fillStyle = '#f00'; g.fillRect(0, 0, 4, 4);
    await projectFile('characters/guard/expressions/开心.png', await c.convertToBlob({ type: 'image/png' }));
    await projectFile('characters/guard/expressions/sprites.json', JSON.stringify({ schema: 'koma.sprite.expressions.v1', character: 'guard',
      expressions: { 开心: { file: '开心.png', transparent: true }, 丢失: { file: '丢失.png', transparent: true } } }));
  });
  await mount(page);
  assert.equal(await page.evaluate(() => bridge.phase.value), 'readonly');
  await page.getByLabel('角色').selectOption('guard');
  await page.getByRole('radiogroup', { name: '服装' }).getByText('便服').click();
  assert.equal(await page.getByRole('radio', { name: '便服' }).isChecked(), true);
  assert.equal(await page.getByLabel('固定外观（共同 TAG + 服装）').inputValue(), '1girl, silver hair, red eyes, hoodie');
  assert.equal(await page.getByLabel('负面词').inputValue(), 'lowres, bad anatomy, bad hands, text, watermark, multiple views, cropped');
  await page.getByRole('button', { name: '画底图' }).click();
  await page.getByRole('img', { name: '守卫 底图' }).waitFor();
  await batchRegion(page).getByText('企划目录只有只读权限').waitFor();
  assert.equal(await batchRegion(page).getByRole('button', { name: '写入批次' }).isDisabled(), true);
  // The local cutout still works on the page; nothing reaches the disk.
  await page.getByRole('article', { name: '底图' }).getByRole('img', { name: '平和 透明版' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '写入表情（0）' }).isDisabled(), true);
  assert.deepEqual(await page.evaluate(() => listSprites()), []);
  // A failed reroll reports once; the earlier picture stays and nothing is resubmitted.
  await page.getByRole('region', { name: '底图' }).getByRole('button', { name: '重画' }).click();
  await page.getByRole('alert').getByText(/synthetic failure|请求失败/).waitFor();
  await page.waitForTimeout(300);
  assert.equal(generations.length, 2);
  await page.getByRole('img', { name: '守卫 底图' }).waitFor();
  assert.deepEqual(await page.evaluate(() => listSprites()), []);
  // Exporting needs only read access; a missing image is reported and left out; the default cannot be saved.
  const igs = page.getByRole('region', { name: '导出 igs 图包' });
  await igs.getByText('「丢失」的 丢失.png 无法读取').waitFor();
  await igs.getByRole('cell', { name: '喜悦', exact: true }).waitFor();
  await igs.getByLabel('默认表情').selectOption('开心');
  await igs.getByText('企划目录只有只读权限').waitFor();
  assert.equal(await igs.getByRole('button', { name: '保存为默认表情' }).isDisabled(), true);
  const [download] = await Promise.all([page.waitForEvent('download'), igs.getByRole('button', { name: '导出图包（1 个表情）' }).click()]);
  assert.equal(download.suggestedFilename(), '守卫-igs.zip');
  const { pack } = await packOf(download);
  assert.deepEqual(pack.library, { characters: { 守卫: { 喜悦: 'igs-gen:koma-1' } }, characterAliases: {}, characterOutfits: {}, scenes: {} });
  assert.deepEqual(errors, []);
});
