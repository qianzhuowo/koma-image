import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './helpers/vite.mjs';
import { chromium } from 'playwright';

// H6 on the web: the first visit offers a default working folder once; choosing one writes history there,
// skipping keeps browser storage, and neither asks again.
let server, browser, origin;
before(async () => { server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } }); await server.listen(); origin = `http://127.0.0.1:${server.httpServer.address().port}`; browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); await server?.close(); });

const OFFER = '可以选择一个本机文件夹作为默认工作目录，历史会写进去；跳过则继续使用浏览器存储。';
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => {
    localStorage.setItem('koma.prefs.v1', JSON.stringify({ tagSuggest: false }));
    FileSystemHandle.prototype.queryPermission = async () => 'granted';
    FileSystemHandle.prototype.requestPermission = async () => 'granted';
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('my-work', { create: true });
  });
  await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  return ctx;
}
async function open(page) {
  page.setDefaultTimeout(12000);
  await page.goto(origin + '/#/image');
  await page.waitForSelector('#prompt');
  await page.evaluate(async () => {
    const p = document.body.__vue_app__._instance.provides;
    window.bridge = p[Object.getOwnPropertySymbols(p).find(k => k.description === 'bridge')];
    await bridge.restored;
  });
}
const state = page => page.evaluate(() => ({ ...bridge.historyRoot(), phase: bridge.defaultProject.value.phase, folder: bridge.defaultProject.value.folder }));
async function until(page, check) {
  const end = Date.now() + 12000; let last;
  while (Date.now() < end) { last = await state(page); if (check(last)) return last; await page.waitForTimeout(60); }
  assert.fail(`never matched: ${JSON.stringify(last)}`);
}

test('H6 web first visit offers a default working folder; choosing it moves history there and the offer is not repeated', async t => {
  const ctx = await context(); t.after(() => ctx.close());
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await open(page);
  const offer = page.getByText(OFFER);
  await offer.waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('koma.workdir.prompted.v1')), 'true');
  await page.getByRole('button', { name: '选择文件夹', exact: true }).click();
  const chosen = await until(page, s => s.source === 'folder' && s.projectId);
  assert.deepEqual([chosen.folder, chosen.label, chosen.issue], ['my-work', '默认工作目录 · my-work', '']);
  await page.reload(); await open(page);
  await until(page, s => s.source === 'folder' && s.projectId);
  await page.waitForTimeout(600);
  assert.equal(await page.getByText(OFFER).count(), 0, 'asked once');
  assert.deepEqual(errors, []);
});

test('H6 web first visit can be skipped: history stays in browser storage and the offer does not come back', async t => {
  const ctx = await context(); t.after(() => ctx.close());
  const page = await ctx.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await open(page);
  await page.getByText(OFFER).waitFor();
  const skipped = await until(page, s => s.projectId);
  assert.deepEqual([skipped.source, skipped.projectId, skipped.folder], ['browser', 'koma-default', '']);
  await page.reload(); await open(page);
  await until(page, s => s.projectId === 'koma-default');
  await page.waitForTimeout(600);
  assert.equal(await page.getByText(OFFER).count(), 0, 'skipping is remembered');
  // A second tab of the same profile is not asked either.
  const other = await ctx.newPage(); await open(other); await other.waitForTimeout(600);
  assert.equal(await other.getByText(OFFER).count(), 0);
  assert.deepEqual(errors, []);
});
