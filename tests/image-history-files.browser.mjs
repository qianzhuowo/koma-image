import { test } from "node:test";
import assert from "node:assert/strict";

import { useAskFixture, askSettings, open, bind, askText, reloadAsk, hosts } from "./helpers/ask-fixture.mjs";

// H3: every generated IMAGE record is written to history/images/ of the history target, comes back after a
// reload (newest originals, older thumbnails with the original on demand), keeps #h of ASK conversations
// resolvable, follows the capacity setting and waits in memory while the target is off.
useAskFixture();

async function ready(page) {
  await bind(page);
  await page.evaluate(() => {
    window.opfsFile = async path => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop();
      try { for (const p of parts) dir = await dir.getDirectoryHandle(p); return await (await dir.getFileHandle(name)).getFile(); } catch { return null; }
    };
    window.opfsWrite = async (path, text) => {
      let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop();
      for (const p of parts) dir = await dir.getDirectoryHandle(p);
      const w = await (await dir.getFileHandle(name)).createWritable(); await w.write(text); await w.close();
    };
  });
  await page.waitForFunction(() => !!bridge.historyRoot().projectId && drawing.snapshot().models.length > 0);
}
/** A generation service answering with one fixed PNG (bytes known to the test). */
async function serve(f) {
  const png = Buffer.from(await f.page.evaluate(async () => {
    const c = new OffscreenCanvas(64, 96), g = c.getContext('2d'); g.fillStyle = '#5a3c7d'; g.fillRect(0, 0, 64, 96); g.fillStyle = '#e0c070'; g.fillRect(8, 8, 30, 40);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  }));
  await f.context.route(`https://${hosts.image}/**`, route => new URL(route.request().url()).pathname.endsWith('/generate')
    ? route.fulfill({ contentType: 'image/png', body: png }) : route.fallback());
  return png;
}
async function generate(page, prompt) {
  await page.evaluate(prompt => drawing.patch({ prompt }), prompt);
  await page.evaluate(() => drawing.run());
  return page.evaluate(() => drawing.snapshot().history[0].id);
}
const day = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
const root = `koma-default/history/images/${day()}`;
const saved = (page, id) => page.waitForFunction(id => drawing.historySaved(id) && drawing.historyPending.value === 0, id);
const bytes = (page, path) => page.evaluate(async path => { const f = await opfsFile(path); return f ? [...new Uint8Array(await f.arrayBuffer())] : null; }, path);
async function poll(page, fn, arg, check) {
  const end = Date.now() + 15000; let last;
  while (Date.now() < end) { last = await page.evaluate(fn, arg); if (check(last)) return last; await page.waitForTimeout(80); }
  assert.fail(`never matched: ${JSON.stringify(last)?.slice(0, 400)}`);
}
const index = async page => JSON.parse(await page.evaluate(async () => (await opfsFile('koma-default/history/index.json'))?.text() ?? 'null'));

test('H3 generated originals are written byte for byte, come back after a reload and open their original', { timeout: 90000 }, async () => {
  const f = await open('/#/image', { ready: '#prompt', ask: askSettings({ images: false }), standard: true });
  try {
    await ready(f.page);
    const png = await serve(f);
    const first = await generate(f.page, 'first saved prompt');
    await saved(f.page, first);
    assert.deepEqual(await bytes(f.page, `${root}/${first}.png`), [...png], 'the original is written as received');
    const recipe = JSON.parse(await f.page.evaluate(async p => (await opfsFile(p)).text(), `${root}/${first}.json`));
    assert.equal(recipe.schema, 'koma.history.image.v1');
    assert.equal(recipe.params.prompt, 'first saved prompt');
    assert.equal(recipe.connection.name, '图像连接');
    assert.equal(recipe.params.via, undefined, 'no routing data');
    for (const word of ['synthetic-image', hosts.image, 'credentialRef', 'blob:']) assert.ok(!JSON.stringify(recipe).includes(word), word);
    assert.ok(await bytes(f.page, `${root}/${first}.thumb.webp`));
    assert.equal(await f.page.evaluate(() => drawing.hasUnsaved()), false, 'nothing to lose: no leave prompt');
    const second = await generate(f.page, 'second saved prompt');
    await saved(f.page, second);
    assert.deepEqual((await index(f.page)).images.map(r => [r.id, r.prompt]), [[second, 'second saved prompt'], [first, 'first saved prompt']]);

    await f.page.evaluate(() => drawing.patch({ historyLimit: 1 }));
    await f.page.reload(); await f.page.waitForSelector('#prompt'); await ready(f.page);
    await poll(f.page, () => ({ ids: drawing.snapshot().history.map(r => r.id), target: drawing.historyTarget.value, rows: drawing.historyPending.value }), null, v => v.ids.join() === [second, first].join());
    await f.page.waitForFunction(id => !!drawing.original(id), second);
    assert.equal(await f.page.evaluate(id => !!drawing.original(id), first), false, 'older records come back as thumbnails');
    await f.page.evaluate(id => drawing.show(drawing.snapshot().history.find(r => r.id === id), true), first);
    await f.page.waitForFunction(id => !!drawing.original(id), first);
    const shown = await f.page.evaluate(async id => [...new Uint8Array(await drawing.original(id).blob.arrayBuffer())], first);
    assert.deepEqual(shown, [...png], 'opening reads the original back from the file');
    assert.equal(await f.page.evaluate(() => drawing.hasUnsaved()), false);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test('H3 capacity cleanup drops old originals but keeps favorites and #h of ASK conversations; #h shows after a reload', { timeout: 90000 }, async () => {
  const f = await open('/#/image', { ready: '#prompt', ask: askSettings({ images: false }), standard: true });
  try {
    await ready(f.page);
    await serve(f);
    const asked = await generate(f.page, 'asked about');
    const favorite = await generate(f.page, 'favorite');
    await f.page.evaluate(() => drawing.toggleFavorite());
    const plain = await generate(f.page, 'plain old');
    await saved(f.page, plain);
    const label = await f.page.evaluate(id => ask.externalSnapshot().library.find(p => p.id === id).label, asked);
    await askText(f.page, f.llm, `看看 ${label}`, '看过了');
    const conversation = await f.page.evaluate(() => ask.conversationId.value);
    await poll(f.page, async () => JSON.parse((await (await opfsFile('koma-default/history/index.json'))?.text()) ?? '{}').ask ?? null, null, v => v?.some(s => s.id === conversation));
    const listed = await index(f.page);
    assert.deepEqual(listed.ask?.[0]?.images, [asked], `the conversation lists the records it refers to: ${JSON.stringify(listed.ask)} ${label}`);
    await f.page.waitForFunction(id => drawing.historySaved(id) && drawing.historyPending.value === 0, favorite);

    // Age every record by 40 days in the index, reload, then keep originals only 30 days.
    const doc = await index(f.page);
    doc.images = doc.images.map(r => ({ ...r, createdAt: r.createdAt - 40 * 86_400_000 }));
    await f.page.evaluate(text => opfsWrite('koma-default/history/index.json', text), JSON.stringify(doc));
    await reloadAsk(f.page); await ready(f.page);
    await f.page.waitForFunction(n => drawing.snapshot().history.length === n, 3);
    await f.page.evaluate(() => drawing.patch({ historyCapacity: '30d' }));
    // An async predicate would make waitForFunction return at once; poll OPFS inside the page instead.
    await f.page.evaluate(async p => { while (await opfsFile(p)) await new Promise(r => setTimeout(r, 20)); }, `${root}/${plain}.png`);
    assert.ok(await bytes(f.page, `${root}/${plain}.thumb.webp`), 'thumbnail and recipe stay');
    assert.ok(await bytes(f.page, `${root}/${plain}.json`));
    assert.ok(await bytes(f.page, `${root}/${favorite}.png`), 'favorite untouched');
    assert.ok(await bytes(f.page, `${root}/${asked}.png`), 'referenced by an ASK conversation: untouched');
    assert.equal((await index(f.page)).images.find(r => r.id === plain).file, null);

    // The conversation reopened after the reload still resolves its #h to the history record.
    await f.page.evaluate(id => ask.openConversation(id), conversation);
    await f.page.waitForFunction(id => ask.conversationId.value === id, conversation);
    const refs = await f.page.evaluate(() => ask.entries.value.find(e => e.type === 'turn').turn.pictureRefs);
    const tag = Object.keys(refs).find(t => refs[t].record_id === asked);
    assert.ok(tag, 'the turn refers to the record id');
    await f.page.waitForFunction(([tag, refs]) => ask.pictureInfo(tag, refs)?.thumbnailOnly === false, [tag, refs]);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test('H3 a second tab does not write while the first holds history, says so, and writes once it can', { timeout: 90000 }, async () => {
  const f = await open('/#/image', { ready: '#prompt', ask: askSettings({ images: false }), standard: true });
  try {
    await ready(f.page);
    const second = await f.context.newPage(); second.setDefaultTimeout(12000);
    const errors = []; second.on('pageerror', e => errors.push(e.message));
    await second.goto(f.page.url()); await second.waitForSelector('#prompt'); await bind(second);
    await second.evaluate(() => { window.opfsFile = async path => { let dir = await navigator.storage.getDirectory(); const parts = path.split('/'), name = parts.pop(); try { for (const p of parts) dir = await dir.getDirectoryHandle(p); return await (await dir.getFileHandle(name)).getFile(); } catch { return null; } }; });
    await second.waitForFunction(() => !!bridge.historyRoot().issue && drawing.snapshot().models.length > 0);
    await f.context.route(`https://${hosts.image}/**`, async route => {
      if (!new URL(route.request().url()).pathname.endsWith('/generate')) return route.fallback();
      const body = Buffer.from(await second.evaluate(async () => { const c = new OffscreenCanvas(8, 8); c.getContext('2d').fillRect(0, 0, 8, 8); return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; }));
      return route.fulfill({ contentType: 'image/png', body });
    });
    const id = await generate(second, 'waiting record');
    await second.waitForTimeout(600);
    assert.equal(await second.evaluate(() => drawing.historyPending.value), 1, 'kept in memory');
    assert.match(await second.evaluate(() => drawing.historyTarget.value.issue), /标签页/);
    assert.equal(await second.evaluate(() => drawing.hasUnsaved()), true, 'the leave prompt stays while nothing is on disk');
    assert.equal(await bytes(second, `${root}/${id}.png`), null);
    await f.page.close();
    await second.waitForFunction(id => drawing.historySaved(id) && drawing.historyPending.value === 0, id, { timeout: 20000 });
    assert.ok(await bytes(second, `${root}/${id}.png`));
    assert.equal(await second.evaluate(() => drawing.hasUnsaved()), false);
    assert.deepEqual([...f.errors, ...errors], []);
  } finally { await f.context.close(); }
});
