import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { createServer } from './helpers/vite.mjs';
import { chromium } from 'playwright';

let server, browser, origin;
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } }); await server.listen();
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await server?.close(); });

// Synthetic 1×1 PNG card with a ccv3 text chunk; no real character card is used.
const table = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = bytes => { let c = 0xffffffff; for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length); return out;
}
function cardPng(card) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  const text = Buffer.concat([Buffer.from('ccv3'), Buffer.from([0]), Buffer.from(Buffer.from(JSON.stringify(card)).toString('base64'))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', text),
    chunk('IDAT', deflateSync(Buffer.from([0, 120, 140, 200, 255]))), chunk('IEND', Buffer.alloc(0))]);
}
const card = cardPng({ spec: 'chara_card_v3', spec_version: '3.0', data: { name: '雪见', nickname: '小雪', description: '雪山来的旅人。\n\n第二段。',
  personality: '冷静', first_mes: '你好，{{user}}。', alternate_greetings: ['甲'], tags: ['冰'],
  character_book: { entries: [{ keys: ['雪山'], content: '终年积雪。', comment: '雪山', insertion_order: 10 }] } } });
const book = Buffer.from(JSON.stringify({ entries: { 0: { uid: 0, key: ['城门'], keysecondary: [], comment: '城门', content: '城门在北。', disable: false, order: 100 },
  1: { uid: 1, key: ['钟楼'], comment: '钟楼', content: '<script>alert(1)</script>', disable: true, order: 50 } } }));

async function setup(readwrite = 'granted') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }), errors = [];
  await context.addInitScript(readwrite => {
    if (location.protocol === 'about:') return;
    FileSystemHandle.prototype.queryPermission = async ({ mode }) => mode === 'readwrite' ? readwrite : 'granted';
    FileSystemHandle.prototype.requestPermission = async ({ mode }) => mode === 'readwrite' ? readwrite : 'granted';
    window.projectDir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('import-project', { create: true });
    window.showDirectoryPicker = () => window.projectDir();
    window.projectFile = async (path, text) => {
      let dir = await window.projectDir(); const parts = path.split('/'), name = parts.pop();
      for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: text !== undefined });
      const handle = await dir.getFileHandle(name, { create: text !== undefined });
      if (text === undefined) return handle.getFile();
      const w = await handle.createWritable(); await w.write(text); await w.close();
    };
    window.listDir = async path => {
      const out = []; let root = await window.projectDir();
      try { for (const part of path.split('/')) root = await root.getDirectoryHandle(part); } catch { return out; }
      async function walk(dir, prefix) { for await (const [name, h] of dir.entries()) { if (h.kind === 'directory') await walk(h, `${prefix}${name}/`); else out.push(prefix + name); } }
      await walk(root, `${path}/`); return out.sort();
    };
  }, readwrite);
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(12000);
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin + '/#/sprites');
  await page.waitForFunction(() => document.body.__vue_app__ && document.querySelector('[data-workspace-root=sprites]'));
  await page.evaluate(async () => {
    const p = document.body.__vue_app__._instance.provides;
    window.bridge = p[Object.getOwnPropertySymbols(p).find(k => k.description === 'bridge')];
    await bridge.restored;
    await projectFile('project.json', JSON.stringify({ title: '导入企划' }));
    await projectFile('characters/guard/char.json', JSON.stringify({ name: '守卫' }));
  });
  await page.getByRole('button', { name: '挂载企划目录', exact: true }).dispatchEvent('click');
  await page.waitForFunction(() => bridge.project.value?.characters.length === 1 && !bridge.busy.value);
  await page.evaluate(() => bridge.openProject());
  const panel = page.getByRole('dialog', { name: '企划集', exact: true });
  await panel.waitFor();
  return { page, context, errors, panel };
}
async function poll(page, predicate, arg) {
  const until = Date.now() + 12000;
  while (Date.now() < until) { if (await page.evaluate(predicate, arg)) return; await page.waitForTimeout(60); }
  throw new Error('Timed out polling async state');
}
const tab = (panel, name) => panel.locator('.project-nav nav').getByRole('button', { name: new RegExp(name) }).click();
const upload = (panel, name, buffer, mimeType) => panel.locator('.project-import input[type=file]').setInputFiles({ name, mimeType, buffer });

test('企划集：导入合成 PNG 人物卡与世界书 → 角色、设定、refs_index、立绘角色列表与资料读取均可见；重名三选一', async t => {
  const { page, context, errors, panel } = await setup();
  t.after(() => context.close());
  await tab(panel, '角色');
  await upload(panel, '雪见.png', card, 'image/png');
  await panel.getByText(/已导入角色「雪见」到 characters\/雪见\/，内嵌世界书 1 条写入 lore\/雪见-世界书\/.*TAG/).waitFor();
  assert.deepEqual(await page.evaluate(() => listDir('characters/雪见')), ['characters/雪见/brief.md', 'characters/雪见/char.json', 'characters/雪见/portrait.png', 'characters/雪见/profile.md']);
  const manifest = JSON.parse(await page.evaluate(async () => (await projectFile('characters/雪见/char.json')).text()));
  assert.deepEqual([manifest.name, manifest.aliases, manifest.profile, manifest.portrait, manifest.source.kind, manifest.source.spec], ['雪见', ['小雪'], 'profile.md', 'portrait.png', 'st-card', 'chara_card_v3']);
  const portrait = await page.evaluate(async () => [...new Uint8Array(await (await projectFile('characters/雪见/portrait.png')).arrayBuffer())]);
  assert.deepEqual(Buffer.from(portrait), card, 'portrait is the card bytes');
  // Index refreshed: the panel, refs_index and the sprite workspace all see the character.
  await panel.locator('.project-list').getByText('雪见').first().waitFor();
  const index = await page.evaluate(() => bridge.refs.value);
  const imported = index.characters.find(c => c.id === '雪见');
  assert.equal(imported.brief, '雪山来的旅人。');
  assert.ok(index.lore.some(f => f.path === 'lore/雪见-世界书/001-雪山.md'));

  await tab(panel, '设定');
  await upload(panel, '王都.json', book, 'application/json');
  await panel.getByText('已导入世界书「王都」2 条到 lore/王都/。').waitFor();
  assert.deepEqual(await page.evaluate(() => listDir('lore/王都')), ['lore/王都/001-城门.md', 'lore/王都/002-钟楼.md', 'lore/王都/index.md']);
  // The same snapshot reader read_ref uses can read the lore file; script text stays plain text.
  const read = await page.evaluate(async () => {
    const { referenceSnapshot } = await import('/src/bridge/refs.ts');
    const snap = referenceSnapshot(await projectDir(), { files: bridge.refFiles.value, limited: false, project: bridge.project.value }, new AbortController().signal);
    return (await snap.read('lore/王都/002-钟楼.md', new AbortController().signal, 1 << 20)).file.text();
  });
  assert.match(read, /- 禁用：是\n- 顺序：50\n\n---\n\n<script>alert\(1\)<\/script>/);
  assert.equal(await page.evaluate(() => typeof window.alert1), 'undefined');
  assert.equal(await page.locator('script', { hasText: 'alert(1)' }).count(), 0);

  // Same book again: three choices, cancel writes nothing, rename takes the suffix.
  await upload(panel, '王都.json', book, 'application/json');
  const confirm = panel.getByRole('alertdialog', { name: '世界书已存在' });
  await confirm.getByText('世界书「王都」已存在：lore/王都/').waitFor();
  for (const name of ['覆盖', '另存为新世界书（lore/王都-2/）', '取消']) await confirm.getByRole('button', { name, exact: true }).waitFor();
  await confirm.getByRole('button', { name: '取消' }).click();
  assert.equal(await confirm.count(), 0);
  assert.deepEqual(await page.evaluate(() => listDir('lore/王都-2')), []);
  await upload(panel, '王都.json', book, 'application/json');
  await confirm.getByRole('button', { name: '另存为新世界书（lore/王都-2/）' }).click();
  await panel.getByText('已导入世界书「王都」2 条到 lore/王都-2/。').waitFor();

  // Same card again: overwrite keeps non-imported char.json fields.
  await page.evaluate(async () => { const m = JSON.parse(await (await projectFile('characters/雪见/char.json')).text()); await projectFile('characters/雪见/char.json', JSON.stringify({ ...m, tags: { prompt: 'white hair' } })); });
  await tab(panel, '角色');
  await upload(panel, '雪见.png', card, 'image/png');
  const again = panel.getByRole('alertdialog', { name: '角色已存在' });
  await again.getByText('角色「雪见」已存在：characters/雪见/').waitFor();
  await again.getByRole('button', { name: '另存为新角色（characters/雪见-2/）' }).waitFor();
  await again.getByRole('button', { name: '覆盖', exact: true }).click();
  await panel.getByText(/已导入角色「雪见」到 characters\/雪见\//).waitFor();
  const merged = JSON.parse(await page.evaluate(async () => (await projectFile('characters/雪见/char.json')).text()));
  assert.deepEqual([merged.tags, merged.profile], [{ prompt: 'white hair' }, 'profile.md']);
  await upload(panel, '雪见.png', card, 'image/png');
  await again.getByRole('button', { name: '另存为新角色（characters/雪见-2/）' }).click();
  await panel.getByText(/已导入角色「雪见」到 characters\/雪见-2\/，内嵌世界书 1 条写入 lore\/雪见-2-世界书\//).waitFor();

  // Invalid file: error, nothing written.
  await upload(panel, 'bad.json', Buffer.from('{oops'), 'application/json');
  await panel.getByRole('alert').getByText('角色卡不是有效的 JSON').waitFor();

  await page.evaluate(() => bridge.closeProject());
  await page.getByLabel('角色').locator('option', { hasText: '雪见' }).first().waitFor({ state: 'attached' });
  assert.ok((await page.getByLabel('角色').locator('option').allTextContents()).some(s => s.includes('雪见')));
  assert.deepEqual(errors, []);
});

test('企划集：只读挂载时导入按钮禁用并说明原因', async t => {
  const { context, panel, errors } = await setup('denied');
  t.after(() => context.close());
  await tab(panel, '角色');
  const button = panel.getByRole('button', { name: '导入角色卡' });
  assert.equal(await button.isDisabled(), true);
  await panel.locator('.project-import').getByText('只读浏览时不能导入，请先「启用读写同步」。').waitFor();
  assert.deepEqual(errors, []);
});

const formOf = (panel, name) => panel.getByRole('region', { name });
async function fillNew(panel, { name, prompt, negative = '', outfit }) {
  await panel.getByRole('button', { name: '新建角色' }).click();
  const form = formOf(panel, '新建角色');
  await form.getByLabel('名称', { exact: true }).fill(name);
  await form.getByLabel('别名', { exact: true }).fill('甲、乙');
  await form.getByLabel(/^简介/).fill('一行简介');
  await form.getByLabel('共同 TAG', { exact: true }).fill(prompt);
  if (negative) await form.getByLabel('共同负面 TAG', { exact: true }).fill(negative);
  if (outfit) {
    await form.getByRole('button', { name: '添加服装' }).click();
    await form.getByLabel('服装名称', { exact: true }).fill(outfit.label);
    await form.getByLabel('服装 TAG', { exact: true }).fill(outfit.prompt);
  }
  await form.getByLabel('完整档案', { exact: true }).fill('# 档案\n\n正文');
  return form;
}

test('企划集：新建角色 → 写入 char.json／brief／profile，立绘工作区可选并带出 TAG；同名目录提示改名或另存', async t => {
  const { page, context, errors, panel } = await setup();
  t.after(() => context.close());
  const form = await fillNew(panel, { name: '新人', prompt: '1girl, black hair', negative: 'lowres', outfit: { label: '制服', prompt: 'uniform' } });
  await form.getByRole('button', { name: '保存' }).click();
  await panel.getByRole('region', { name: '角色详情' }).getByRole('heading', { name: '新人' }).waitFor();
  assert.deepEqual(await page.evaluate(() => listDir('characters/新人')), ['characters/新人/brief.md', 'characters/新人/char.json', 'characters/新人/profile.md']);
  const m = JSON.parse(await page.evaluate(async () => (await projectFile('characters/新人/char.json')).text()));
  assert.deepEqual(m, { name: '新人', aliases: ['甲', '乙'], brief_file: 'brief.md', profile: 'profile.md',
    tags: { prompt: '1girl, black hair', negative: 'lowres', outfits: [{ id: '制服', label: '制服', prompt: 'uniform', negative: '' }] } });
  assert.equal((await page.evaluate(() => bridge.refs.value)).characters.find(c => c.id === '新人').brief, '一行简介');

  // Same name again: no overwrite; rename or take the suffix.
  const again = await fillNew(panel, { name: '新人', prompt: 'x' });
  await again.getByRole('button', { name: '保存' }).click();
  const clash = panel.getByRole('alertdialog', { name: '角色目录已存在' });
  await clash.getByText('characters/新人/ 已存在。').waitFor();
  await clash.getByRole('button', { name: '改名' }).click();
  assert.equal(await clash.count(), 0);
  await again.getByRole('button', { name: '保存' }).click();
  await clash.getByRole('button', { name: '另存为 新人-2' }).click();
  await panel.getByRole('region', { name: '角色详情' }).getByRole('heading', { name: '新人' }).waitFor();
  assert.equal(JSON.parse(await page.evaluate(async () => (await projectFile('characters/新人-2/char.json')).text())).tags.prompt, 'x');
  assert.equal(JSON.parse(await page.evaluate(async () => (await projectFile('characters/新人/char.json')).text())).tags.prompt, '1girl, black hair', 'original untouched');

  await page.evaluate(() => bridge.closeProject());
  await page.getByLabel('角色').selectOption('新人');
  await page.getByRole('radio', { name: '制服' }).waitFor({ state: 'attached' });
  assert.equal(await page.getByLabel('固定外观（共同 TAG + 服装）').inputValue(), '1girl, black hair, uniform');
  assert.equal(await page.getByLabel('负面词').inputValue(), 'lowres');
  assert.deepEqual(errors, []);
});

test('企划集：编辑导入的卡补 TAG → 立绘 DNA 外观更新；外部修改时提示覆盖／重新载入', async t => {
  const { page, context, errors, panel } = await setup();
  t.after(() => context.close());
  await upload(panel, '雪见.png', card, 'image/png');
  await panel.getByRole('status').getByRole('button', { name: '编辑资料' }).click();
  let form = formOf(panel, '编辑角色资料');
  await poll(page, () => document.querySelector('.character-form input')?.value === '雪见');
  assert.equal(await form.getByLabel('名称', { exact: true }).inputValue(), '雪见');
  assert.equal(await form.getByLabel('别名', { exact: true }).inputValue(), '小雪');
  assert.equal(await form.getByLabel(/^简介/).inputValue(), '雪山来的旅人。');
  assert.match(await form.getByLabel('完整档案', { exact: true }).inputValue(), /## 开场白\n\n你好，\{\{user\}\}。/);
  await form.getByLabel('共同 TAG', { exact: true }).fill('1girl, white hair');
  await form.getByRole('button', { name: '保存' }).click();
  await panel.getByRole('region', { name: '角色详情' }).getByRole('heading', { name: '雪见' }).waitFor();
  const m = JSON.parse(await page.evaluate(async () => (await projectFile('characters/雪见/char.json')).text()));
  assert.deepEqual([m.tags, m.source.kind, m.portrait, m.brief_file], [{ prompt: '1girl, white hair', negative: '', outfits: [] }, 'st-card', 'portrait.png', 'brief.md']);

  // DNA follows the saved TAG while the sprite workspace has this character selected.
  await page.evaluate(() => bridge.closeProject());
  await page.getByLabel('角色').selectOption('雪见');
  const appearance = page.getByLabel('固定外观（共同 TAG + 服装）');
  await poll(page, () => document.querySelector('[data-workspace-root=sprites] textarea')?.value === '1girl, white hair');
  await page.evaluate(() => bridge.openProject());
  await panel.waitFor();
  await panel.locator('.project-list').getByText('雪见').first().click();
  await panel.getByRole('region', { name: '角色详情' }).getByRole('button', { name: '编辑资料' }).click();
  form = formOf(panel, '编辑角色资料');
  await form.getByLabel('共同 TAG', { exact: true }).fill('1girl, white hair, blue eyes');
  await form.getByRole('button', { name: '添加服装' }).click();
  await form.getByLabel('服装名称', { exact: true }).fill('和服');
  await form.getByLabel('服装 TAG', { exact: true }).fill('kimono');
  await form.getByRole('button', { name: '保存' }).click();
  await panel.getByRole('region', { name: '角色详情' }).waitFor();
  await page.evaluate(() => bridge.closeProject());
  await poll(page, () => document.querySelector('[data-workspace-root=sprites] textarea')?.value === '1girl, white hair, blue eyes, kimono');
  assert.equal(await appearance.inputValue(), '1girl, white hair, blue eyes, kimono');

  // External change after opening the form.
  await page.evaluate(() => bridge.openProject());
  await panel.locator('.project-list').getByText('雪见').first().click();
  await panel.getByRole('region', { name: '角色详情' }).getByRole('button', { name: '编辑资料' }).click();
  form = formOf(panel, '编辑角色资料');
  await form.getByLabel('名称', { exact: true }).waitFor();
  await poll(page, () => !!document.querySelector('.character-form textarea.profile')?.value);
  await page.evaluate(() => projectFile('characters/雪见/profile.md', '外部改写的档案'));
  await form.getByLabel('完整档案', { exact: true }).fill('表单里的档案');
  await form.getByRole('button', { name: '保存' }).click();
  const external = panel.getByRole('alertdialog', { name: '资料已被外部修改' });
  await external.getByText('已被外部修改：characters/雪见/profile.md').waitFor();
  assert.equal(await page.evaluate(async () => (await projectFile('characters/雪见/profile.md')).text()), '外部改写的档案', 'not overwritten silently');
  await external.getByRole('button', { name: '重新载入' }).click();
  await poll(page, () => document.querySelector('.character-form textarea.profile')?.value === '外部改写的档案');
  await form.getByLabel('完整档案', { exact: true }).fill('表单里的档案');
  await page.evaluate(() => projectFile('characters/雪见/profile.md', '又被改了'));
  await form.getByRole('button', { name: '保存' }).click();
  await external.getByRole('button', { name: '覆盖' }).click();
  await panel.getByRole('region', { name: '角色详情' }).waitFor();
  assert.equal(await page.evaluate(async () => (await projectFile('characters/雪见/profile.md')).text()), '表单里的档案');
  assert.deepEqual(errors, []);
});

test('企划集：只读挂载时新建与编辑资料禁用并说明原因', async t => {
  const { page, context, panel, errors } = await setup('denied');
  t.after(() => context.close());
  const create = panel.getByRole('button', { name: '新建角色' });
  assert.equal(await create.isDisabled(), true);
  assert.equal(await create.getAttribute('title'), '企划目录只有只读权限，启用读写同步后才能写入。');
  const edit = panel.getByRole('region', { name: '角色详情' }).getByRole('button', { name: '编辑资料' });
  assert.equal(await edit.isDisabled(), true);
  assert.equal(await edit.getAttribute('title'), '企划目录只有只读权限，启用读写同步后才能写入。');
  assert.equal(await page.evaluate(() => listDir('characters/guard')).then(l => l.length), 1);
  assert.deepEqual(errors, []);
});

test('企划集：表单有未保存改动时，切换栏目、切换角色或关闭先问「放弃改动／继续编辑」', async t => {
  const { page, context, errors, panel } = await setup();
  t.after(() => context.close());
  await panel.getByRole('button', { name: '新建角色' }).click();
  const form = formOf(panel, '新建角色');
  // Untouched form leaves without asking.
  await tab(panel, '设定');
  assert.equal(await form.count(), 0);
  await tab(panel, '角色');
  await panel.getByRole('button', { name: '新建角色' }).click();
  await form.getByLabel('名称', { exact: true }).fill('草稿');
  const ask = panel.getByRole('alertdialog', { name: '有未保存的改动' });
  await tab(panel, '设定');
  await ask.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '继续编辑', 'the danger button is not the default focus');
  await ask.getByRole('button', { name: '继续编辑' }).click();
  assert.equal(await form.getByLabel('名称', { exact: true }).inputValue(), '草稿');
  await panel.locator('.project-list').getByText('守卫').first().click();
  await ask.getByRole('button', { name: '继续编辑' }).click();
  await panel.getByRole('button', { name: '关闭企划集' }).click();
  await ask.waitFor();
  await ask.getByRole('button', { name: '继续编辑' }).click();
  assert.equal(await page.evaluate(() => bridge.projectOpen.value), true);
  await form.getByRole('button', { name: '取消' }).click();
  await ask.getByRole('button', { name: '放弃改动' }).click();
  await panel.getByRole('region', { name: '角色详情' }).waitFor();
  assert.deepEqual(await page.evaluate(() => listDir('characters/草稿')), []);
  assert.deepEqual(errors, []);
});
