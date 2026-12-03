import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './helpers/vite.mjs';
import { chromium } from 'playwright';

// H1: where history goes. The default project (browser storage or a chosen default folder) while nothing is
// mounted, the user's project once mounted, and visible reasons whenever history cannot be written.
let server, browser, origin;
before(async () => { server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } }); await server.listen(); origin = `http://127.0.0.1:${server.httpServer.address().port}`; browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); await server?.close(); });

async function context() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => {
    localStorage.setItem('koma.prefs.v1', JSON.stringify({ tagSuggest: false }));
    // Scripted permissions per directory name and mode; survive reloads of this tab.
    const perms = () => JSON.parse(sessionStorage.getItem('perm') || '{}');
    FileSystemHandle.prototype.queryPermission = async function ({ mode }) { return perms()[this.name]?.[mode] ?? 'granted'; };
    FileSystemHandle.prototype.requestPermission = async function ({ mode }) { const p = perms(); p[this.name] = { ...p[this.name], [mode]: 'granted', read: 'granted' }; sessionStorage.setItem('perm', JSON.stringify(p)); return 'granted'; };
    window.pickName = 'project-a';
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.pickName, { create: true });
    window.opfsText = async path => { let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop(); for (const p of parts) dir = await dir.getDirectoryHandle(p); return (await (await dir.getFileHandle(name)).getFile()).text(); };
  });
  await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  return ctx;
}
async function open(ctx, perm) {
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(12000);
  if (perm) await page.addInitScript(perm => sessionStorage.setItem('perm', JSON.stringify(perm)), perm);
  await page.goto(origin + '/#/image');
  await bind(page);
  return { page, errors };
}
async function bind(page) {
  await page.waitForSelector('#prompt');
  await page.evaluate(async () => {
    const p = document.body.__vue_app__._instance.provides;
    window.bridge = p[Object.getOwnPropertySymbols(p).find(k => k.description === 'bridge')];
    window.ask = p[Object.getOwnPropertySymbols(p).find(k => k.description === 'ask')];
    await bridge.restored;
  });
}
const chipTitle = async page => { await page.evaluate(() => ask.show()); return page.getByRole('button', { name: '挂载企划目录', exact: true }).getAttribute('title'); };
const target = page => page.evaluate(() => ({ ...bridge.historyRoot(), phase: bridge.defaultProject.value.phase }));
async function until(page, check) {
  const end = Date.now() + 12000; let last;
  while (Date.now() < end) { last = await target(page); if (check(last)) return last; await page.waitForTimeout(60); }
  assert.fail(`history target never matched: ${JSON.stringify(last)}`);
}
const write = (page, projectId, path) => page.evaluate(([id, path]) => bridge.writeProjectFiles(id, [{ path, value: '{"ok":1}', replace: true }]).then(() => 'ok', e => e.message), [projectId, path]);

test('H1 default project in browser storage mounts by itself; a second tab waits; a user project takes over and gives it back', async t => {
  const ctx = await context(); t.after(() => ctx.close());
  const { page, errors } = await open(ctx);
  const first = await until(page, h => h.projectId);
  assert.deepEqual(first, { projectId: 'koma-default', source: 'browser', label: '默认企划（浏览器存储）', issue: '', phase: 'active' });
  assert.equal(await page.evaluate(() => bridge.directory.value), '');
  assert.equal(await write(page, 'koma-default', 'history/index.json'), 'ok');
  assert.equal(await page.evaluate(() => opfsText('koma-default/history/index.json')), '{"ok":1}');
  assert.match(await write(page, 'koma-default', 'history/notes/a.json'), /历史只能写入/);
  // The chip and the settings say where history goes.
  assert.match(await chipTitle(page), /历史写入 默认企划（浏览器存储）/);
  await page.evaluate(() => ask.openSettings());
  const settings = page.getByRole('region', { name: '外部协同' });
  await settings.getByText('默认企划（浏览器存储）').first().waitFor();
  await page.keyboard.press('Escape');

  // Same lock rules as a mounted project: a second tab of this origin waits and does not write.
  const { page: second } = await open(ctx);
  const waiting = await until(second, h => h.phase === 'occupied');
  assert.equal(waiting.projectId, null); assert.match(waiting.issue, /另一个标签页正在使用默认企划/);
  assert.match(await write(second, 'koma-default', 'history/index.json'), /已切换或没有读写权限/);

  // Mounting a project of the user's releases the default project; the waiting tab takes it over.
  await page.evaluate(() => bridge.mount());
  const mounted = await until(page, h => h.source === 'project');
  assert.equal(mounted.projectId, await page.evaluate(() => bridge.projectId()));
  assert.deepEqual([mounted.issue, mounted.phase], ['', 'off']);
  assert.match(await write(page, 'koma-default', 'history/index.json'), /已切换或没有读写权限/);
  assert.equal(await write(page, mounted.projectId, 'history/ask/c1.json'), 'ok');
  assert.equal(await page.evaluate(() => opfsText('project-a/history/ask/c1.json')), '{"ok":1}');
  await until(second, h => h.projectId === 'koma-default');
  await second.close();

  // Unmounting returns history to the default project.
  await page.evaluate(() => bridge.unmount());
  await until(page, h => h.projectId === 'koma-default');
  assert.deepEqual(errors, []);
});

test('H1 a read-only project keeps history off disk and says so; it does not fall back to the default project', async t => {
  const ctx = await context(); t.after(() => ctx.close());
  const { page, errors } = await open(ctx, { 'project-r': { readwrite: 'prompt', read: 'granted' } });
  await until(page, h => h.projectId === 'koma-default');
  await page.evaluate(() => { window.pickName = 'project-r'; return bridge.mount(undefined, true); });
  await page.waitForFunction(() => bridge.phase.value === 'readonly');
  const h = await until(page, h => h.source === 'project');
  assert.equal(h.projectId, null);
  assert.match(h.issue, /^历史不写盘：企划目录只有只读权限/);
  assert.equal(h.phase, 'off');
  await page.getByRole('dialog', { name: '企划集' }).getByText('只读浏览 · 历史不写盘').waitFor();
  assert.deepEqual(errors, []);
});

test('H1 a chosen default folder is used; without permission history falls back to browser storage visibly, re-authorizing restores it', async t => {
  const ctx = await context(); t.after(() => ctx.close());
  const { page, errors } = await open(ctx);
  await until(page, h => h.projectId === 'koma-default');
  await page.evaluate(() => ask.openSettings());
  const settings = page.getByRole('region', { name: '外部协同' });
  await page.evaluate(() => { window.pickName = 'work'; });
  await settings.getByRole('button', { name: '选择文件夹' }).click();
  const folder = await until(page, h => h.source === 'folder');
  assert.deepEqual([folder.label, folder.issue], ['默认工作目录 · work', '']);
  assert.equal(await write(page, folder.projectId, 'history/index.json'), 'ok');
  assert.equal(await page.evaluate(() => opfsText('work/history/index.json')), '{"ok":1}');
  // The default folder is not the restored mount.
  assert.equal(await page.evaluate(() => bridge.directory.value), '');

  // Permission lost: fall back, and say so in a toast, the settings and the chip.
  await page.evaluate(() => sessionStorage.setItem('perm', JSON.stringify({ work: { readwrite: 'prompt', read: 'prompt' } })));
  await page.reload(); await bind(page);
  const back = await until(page, h => h.projectId);
  assert.deepEqual([back.source, back.projectId], ['browser', 'koma-default']);
  const notice = '默认工作目录「work」需要重新授权，已回退到浏览器存储';
  const toast = page.locator('.toast, [role="status"], [role="alert"]').filter({ hasText: notice }).first();
  await toast.waitFor();
  assert.match(await chipTitle(page), new RegExp(notice));
  await page.evaluate(() => ask.openSettings());
  await settings.getByText(notice).waitFor();
  await settings.getByRole('button', { name: '重新授权' }).click();
  const restored = await until(page, h => h.source === 'folder');
  assert.equal(restored.label, '默认工作目录 · work');
  await settings.getByRole('button', { name: '改用浏览器存储' }).click();
  await until(page, h => h.source === 'browser' && h.projectId === 'koma-default');
  await settings.getByRole('button', { name: '选择文件夹' }).waitFor();
  assert.deepEqual(errors, []);
});
