import { test } from "node:test";
import assert from "node:assert/strict";

import { useAskFixture, askSettings, open, bind, askText, attachImage, openConversations, heading, reloadAsk, drawer } from "./helpers/ask-fixture.mjs";

// H2: every non-empty ASK conversation is written to history/ask/ of the history target, listed through
// history/index.json, reopened from its file, deleted with its folder, and kept in memory while the target is off.
useAskFixture();

async function ready(page) {
  await bind(page);
  await page.evaluate(() => {
    window.opfsPath = async (path, kind = 'file') => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop();
      try { for (const p of parts) dir = await dir.getDirectoryHandle(p); return kind === 'file' ? await (await (await dir.getFileHandle(name)).getFile()).text() : [...await Array.fromAsync(( await dir.getDirectoryHandle(name)).keys())]; }
      catch { return null; }
    };
    window.opfsRemove = async path => { let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop(); for (const p of parts) dir = await dir.getDirectoryHandle(p); await dir.removeEntry(name, { recursive: true }); };
  });
  await page.waitForFunction(() => ask.favoritesReady.value && !!bridge.historyRoot().projectId);
}
const file = (page, path, kind) => page.evaluate(([path, kind]) => opfsPath(path, kind), [path, kind]);
async function until(page, path, check = v => v !== null, kind = 'file') {
  const end = Date.now() + 12000; let last;
  while (Date.now() < end) { last = await file(page, path, kind); if (check(last)) return last; await page.waitForTimeout(80); }
  assert.fail(`${path} never matched: ${JSON.stringify(last)?.slice(0, 300)}`);
}
const index = async (page, root = 'koma-default') => JSON.parse(await until(page, `${root}/history/index.json`)).ask;
const fresh = page => page.evaluate(() => ask.newConversation());

test('H2 conversations are written to history/, reopen after a reload, continue and delete with their folder', { timeout: 90000 }, async () => {
  const { page, context, llm, errors } = await open('/#/image', { ready: '.brand-button', ask: askSettings() });
  try {
    await ready(page);
    await attachImage(page);
    await askText(page, llm, '第一个问题\n第二行', '第一个回答');
    const id = await page.evaluate(() => ask.conversationId.value);
    const saved = JSON.parse(await until(page, `koma-default/history/ask/${id}.json`));
    assert.equal(saved.schema, 'koma.ask.conversation.v1');
    assert.deepEqual(saved.connection, { name: '推理 Chat', model: 'reasoning-a' });
    for (const word of ['baseUrl', 'credentialRef', 'blob:', 'synthetic-chat', 'chat.example.test']) assert.ok(!JSON.stringify(saved).includes(word), word);
    const blobs = await until(page, `koma-default/history/ask/${id}`, v => v?.length === 1, 'dir');
    assert.match(blobs[0], /^[0-9a-f]{64}\.png$/);
    assert.deepEqual((await index(page)).map(s => [s.id, s.title, s.messages, s.connection, s.model]), [[id, '第一个问题', 1, '推理 Chat', 'reasoning-a']]);

    // A reload keeps only favorites in memory; the list reads the index and the row reopens the file.
    await reloadAsk(page); await ready(page);
    assert.notEqual(await page.evaluate(() => ask.conversationId.value), id);
    const menu = await openConversations(page);
    await menu.getByText(/自动保存到 默认企划/).waitFor();
    await menu.getByRole('menuitemradio', { name: '第一个问题' }).click();
    await page.waitForFunction(id => ask.conversationId.value === id, id);
    assert.equal(await heading(page), '第一个问题');
    assert.equal(await drawer(page).locator('.ask-turn').count(), 1);
    assert.equal(await page.evaluate(() => ask.entries.value[0].turn.attachments.length), 1);
    await askText(page, llm, '继续问', '继续答');
    await until(page, 'koma-default/history/index.json', v => JSON.parse(v).ask[0]?.messages === 2);

    await page.evaluate(id => ask.deleteConversation(id), id);
    await until(page, `koma-default/history/ask/${id}.json`, v => v === null);
    await until(page, `koma-default/history/ask/${id}`, v => v === null, 'dir');
    assert.deepEqual(await index(page), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('H2 more than 20 conversations: older ones leave memory, the list pages and reopens them from files', { timeout: 120000 }, async () => {
  const { page, context, llm, errors } = await open('/#/image', { ready: '.brand-button', ask: askSettings() });
  try {
    await ready(page);
    for (let i = 1; i <= 23; i++) {
      if (i > 1) assert.equal(await fresh(page), true);
      await askText(page, llm, `问题 ${i}`, `回答 ${i}`);
      await page.waitForFunction(() => ask.historyStatus.value.pending === 0);
    }
    assert.equal((await index(page)).length, 23);
    const menu = await openConversations(page);
    assert.equal(await menu.locator('.ask-conv-row').count(), 20);
    await menu.getByRole('menuitem', { name: '显示更多（还有 3 个）' }).click();
    assert.equal(await menu.locator('.ask-conv-row').count(), 23);
    await menu.getByRole('menuitemradio', { name: '问题 1', exact: true }).click();
    await page.waitForFunction(() => ask.entries.value.length === 1 && ask.heading.value.title === '问题 1');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('H2 a favorite stays in IndexedDB and 另存到企划 writes it as a history file', { timeout: 90000 }, async () => {
  const { page, context, llm, errors } = await open('/#/image', { ready: '.brand-button', ask: askSettings() });
  try {
    await ready(page);
    await askText(page, llm, '收藏的问题', '收藏的回答');
    await page.evaluate(() => ask.toggleFavorite());
    const id = await page.evaluate(() => ask.conversationId.value);
    await until(page, `koma-default/history/ask/${id}.json`);
    // An older favorite that never had a file.
    await page.evaluate(async id => { await opfsRemove(`koma-default/history/ask/${id}.json`); await opfsRemove('koma-default/history/index.json'); }, id);
    await reloadAsk(page); await ready(page);
    assert.equal(await page.evaluate(() => ask.conversationId.value), id);
    const menu = await openConversations(page);
    await menu.getByRole('menuitem', { name: '另存到企划' }).click();
    await until(page, `koma-default/history/ask/${id}.json`);
    assert.deepEqual((await index(page)).map(s => s.id), [id]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('H2 an occupied or read-only target keeps history in memory, says so, and writes it once the lock is free', { timeout: 90000 }, async () => {
  const { page, context, llm, errors } = await open('/#/image', { ready: '.brand-button', ask: askSettings() });
  try {
    await ready(page);
    const second = await context.newPage(); second.on('pageerror', e => errors.push(e.message));
    await second.goto(page.url()); await second.waitForSelector('.brand-button'); await bind(second);
    await second.waitForFunction(() => ask.favoritesReady.value && bridge.defaultProject.value.phase === 'occupied');
    await askText(second, llm, '等待锁的问题', '回答');
    const id = await second.evaluate(() => ask.conversationId.value);
    await second.waitForTimeout(600);
    await second.evaluate(() => { window.opfsPath = async path => { let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop(); try { for (const p of parts) dir = await dir.getDirectoryHandle(p); return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch { return null; } }; });
    assert.equal(await file(second, `koma-default/history/ask/${id}.json`), null);
    assert.equal(await second.evaluate(() => ask.historyStatus.value.pending), 1);
    const menu = await openConversations(second);
    assert.match(await menu.locator('.ask-conv-note').textContent(), /^另一个标签页正在使用默认企划，本页历史不写盘。关闭本页会丢失未写入的历史（1 个会话）$/);
    await second.keyboard.press('Escape');
    // The first tab goes away; the second takes the lock and writes what waited.
    await page.close();
    await until(second, `koma-default/history/ask/${id}.json`);
    await second.waitForFunction(() => ask.historyStatus.value.pending === 0);

    // A read-only project: history stays off disk and the list says why.
    await second.addInitScript(() => {
      FileSystemHandle.prototype.queryPermission = async function ({ mode }) { return this.name === 'project-r' && mode === 'readwrite' ? 'prompt' : 'granted'; };
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('project-r', { create: true });
    });
    await second.reload(); await second.waitForSelector('.brand-button'); await bind(second);
    await second.waitForFunction(() => ask.favoritesReady.value);
    await second.evaluate(() => bridge.mount());
    await second.waitForFunction(() => bridge.phase.value === 'readonly' && !!bridge.historyRoot().issue);
    await askText(second, llm, '只读时的问题', '回答');
    await second.waitForTimeout(600);
    assert.equal(await second.evaluate(() => ask.historyStatus.value.pending), 1);
    const readonly = await openConversations(second);
    assert.match(await readonly.locator('.ask-conv-note').textContent(), /^历史不写盘：企划目录只有只读权限.*关闭本页会丢失未写入的历史/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('H2 a history replace that fails mid-batch leaves the previous file whole and nothing new behind', { timeout: 60000 }, async () => {
  const { page, context, errors } = await open('/#/image', { ready: '.brand-button', ask: askSettings() });
  try {
    await ready(page);
    const result = await page.evaluate(async () => {
      const write = files => bridge.writeProjectFiles('koma-default', files).then(() => 'ok', e => e.name || e.message);
      await write([{ path: 'history/ask/x.json', value: 'old', replace: true }]);
      // A File whose source changed after it was taken fails while it is being written.
      const root = await navigator.storage.getDirectory(), handle = await root.getFileHandle('stale.bin', { create: true });
      let w = await handle.createWritable(); await w.write('aaaa'); await w.close();
      const stale = await handle.getFile();
      w = await handle.createWritable(); await w.write('bbbbbbbb'); await w.close();
      return write([{ path: 'history/ask/x.json', value: 'new', replace: true }, { path: 'history/ask/y.json', value: 'y', replace: true }, { path: 'history/ask/x/z.png', value: stale, replace: true }]);
    });
    assert.notEqual(result, 'ok');
    assert.equal(await file(page, 'koma-default/history/ask/x.json'), 'old');
    assert.equal(await file(page, 'koma-default/history/ask/y.json'), null);
    assert.equal(await file(page, 'koma-default/history/ask/x/z.png'), null);
    // Removal names only history files or one record folder.
    assert.match(await page.evaluate(() => bridge.writeProjectFiles('koma-default', [{ path: 'history/ask', remove: true }]).then(() => 'ok', e => e.message)), /只能删除/);
    assert.match(await page.evaluate(() => bridge.writeProjectFiles('koma-default', [{ path: 'history/ask/x', remove: true }, { path: 'history/ask/a.json', value: '1' }]).then(() => 'ok', e => e.message)), /删除不能与写入/);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
