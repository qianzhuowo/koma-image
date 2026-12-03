import test from 'node:test';
import assert from 'node:assert/strict';
import { shallowRef, nextTick } from 'vue';
import { createConversationHistory, encodeConversation, decodeConversation, parseIndex, indexWith, indexWithout, rebuiltIndex, summaryOf,
  conversationFile, attachmentFolder } from '../src/ask/history-files.ts';
import { HistoryIndexError, HISTORY_INDEX } from '../src/history/index-file.ts';
import { ASK_CONVERSATION_SCHEMA } from '../src/ask/favorites.ts';
import { removableProjectPath, writableProjectPath } from '../src/bridge/project/paths.ts';

const png = (byte = 1) => new Blob([new Uint8Array([137, 80, 78, 71, byte])], { type: 'image/png' });
const record = (id = 'c1', extra = {}) => ({
  version: 1, schema: ASK_CONVERSATION_SCHEMA, updatedAt: 2000, connection: { name: '我的 Claude', model: 'claude-x' },
  id, title: '标题', named: false, origin: null, createdAt: 1000,
  scope: { id: 's', labels: { history: [], favorites: [] } },
  session: { turns: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, nextTurnId: 1 },
  entries: [{ type: 'turn', id: 1, turn: { question: 'q', attachments: [{ id: '#a1', name: 'a.png', kind: 'image' }] } }],
  input: '', anchor: null, tray: [],
  attachments: [{ id: '#a1', kind: 'image', name: 'a.png', blob: png(), sent: { type: 'image', mime: 'image/png', data: 'AAAA' } },
    { id: '#a2', kind: 'image', name: 'b.png', blob: png() }],
  draft: null, ...extra,
});

test('编码往返：Blob 以 sha256 文件名外置、同内容只出一个文件', async () => {
  const { text, files } = await encodeConversation(record());
  assert.equal(files.length, 1);
  assert.match(files[0].name, /^[0-9a-f]{64}\.png$/);
  const back = await decodeConversation(text, async name => name === files[0].name ? files[0].blob : null, 'c1');
  assert.ok(back.attachments[0].blob instanceof Blob);
  assert.equal(back.attachments[0].blob.type, 'image/png');
  assert.deepEqual(new Uint8Array(await back.attachments[1].blob.arrayBuffer()), new Uint8Array([137, 80, 78, 71, 1]));
  assert.equal(back.connection.model, 'claude-x');
  await assert.rejects(decodeConversation(text, async () => null), /缺失/);
  await assert.rejects(decodeConversation(text.replace(ASK_CONVERSATION_SCHEMA, 'x'), async () => null), /版本/);
  await assert.rejects(encodeConversation(record('c1', { input: new Map() })), /无法写入/);
});

test('文件不含 URL、Key、凭据、调试正文、Object URL、撤销记录、自由创作开关', async () => {
  const { text } = await encodeConversation(record());
  for (const word of ['url', 'baseUrl', 'apiKey', 'key"', 'credential', 'blob:', 'debug', 'receipt', 'undo', 'adult', 'http'])
    assert.ok(!text.includes(word), word);
});

test('索引读改写保留其他小节、按更新时间排序，损坏时报 HistoryIndexError', () => {
  const a = summaryOf(record('a')), b = { ...summaryOf(record('b')), updatedAt: 5000 };
  assert.deepEqual(a, { id: 'a', title: '标题', createdAt: 1000, updatedAt: 2000, messages: 1, connection: '我的 Claude', model: 'claude-x', fork: false, images: [] });
  let text = indexWith(null, a);
  text = indexWith(text.replace('"ask"', '"images": [{"id":"i"}], "ask"'), b);
  assert.deepEqual(parseIndex(text).map(s => s.id), ['b', 'a']);
  assert.deepEqual(JSON.parse(text).images, [{ id: 'i' }], 'the images section is kept');
  text = indexWith(text, { ...a, title: '新', updatedAt: 9000 });
  assert.deepEqual(parseIndex(text).map(s => s.title), ['新', '标题']);
  assert.deepEqual(parseIndex(indexWithout(text, 'a')).map(s => s.id), ['b']);
  assert.throws(() => parseIndex('{"schema":'), HistoryIndexError);
  assert.throws(() => parseIndex('{"schema":"x","ask":[]}'), HistoryIndexError);
  assert.throws(() => parseIndex('{"schema":"koma.history.index.v1","ask":[{"id":1}]}'), HistoryIndexError);
  assert.equal(parseIndex('{"schema":"koma.history.index.v1","images":[]}'), undefined, 'an absent section is rebuilt by its owner');
  const rebuilt = rebuiltIndex(text, [a, b]);
  assert.deepEqual(parseIndex(rebuilt).map(s => s.id), ['b', 'a']);
  assert.deepEqual(JSON.parse(rebuilt).images, [{ id: 'i' }]);
  assert.deepEqual(Object.keys(JSON.parse(rebuiltIndex('{bad', [a]))), ['schema', 'ask'], 'a damaged file keeps only the rebuilt section');
  // #h references are listed so IMAGE capacity cleanup leaves those records alone.
  const ref = { tag: '#h2', record_id: 'img-1', entity_key: 'sha256:x', scope: { kind: 'page', id: 'p' } };
  const withRef = record('r', { scope: { id: 's', labels: { history: ['img-0'], favorites: [] } }, session: { turns: [{ targets: ['#h2', '#f1'], pictureRefs: { '#h2': ref, '#f1': { ...ref, tag: '#f1', record_id: 'fav', scope: { kind: 'favorites', id: 'f' } } } }], usage: {}, nextTurnId: 2 } });
  assert.deepEqual(summaryOf(withRef).images, ['img-1'], 'label tables are not references');
  const bound = { ...withRef, session: { ...withRef.session, turns: [{ ...withRef.session.turns[0], targets: [] }] },
    entries: [{ type: 'turn', id: 1, turn: { question: '看看 #h2。', attachments: [], items: [], pictureRefs: { '#h2': ref, '#h3': { ...ref, tag: '#h3', record_id: 'img-3' } } } }] };
  assert.deepEqual(summaryOf(bound).images, ['img-1'], 'only tags in use count, not the whole binding table');
});

test('路径：只能写/删 history/ask 下本会话的文件与目录', () => {
  assert.equal(conversationFile('c-1'), 'history/ask/c-1.json');
  assert.throws(() => conversationFile('../x'), /id/);
  writableProjectPath(`${attachmentFolder('c1')}/${'a'.repeat(64)}.gif`);
  assert.deepEqual(removableProjectPath('history/ask/c1'), ['history', 'ask', 'c1']);
  removableProjectPath('history/ask/c1.json');
  for (const bad of ['history', 'history/ask', 'history/index.json', 'assets/x.png', 'history/other/c1'])
    assert.throws(() => removableProjectPath(bad), /只能删除/, bad);
});

/** A project in memory with the write semantics of bridge.writeProjectFiles. */
function fakePort(projectId = 'p') {
  const files = new Map(), writes = [];
  const target = shallowRef({ projectId, source: 'browser', label: '默认企划', issue: '' });
  let fail = null;
  return { files, writes, target, set fail(v) { fail = v; },
    async write(id, batch) {
      assert.equal(id, target.value.projectId);
      if (fail) { const e = fail; fail = null; throw e; }
      writes.push(batch.map(f => f.path));
      const next = new Map(files);
      for (const f of batch) {
        if (f.remove) { for (const k of [...next.keys()]) if (k === f.path || k.startsWith(`${f.path}/`)) next.delete(k); continue; }
        if ('update' in f) next.set(f.path, f.update(next.has(f.path) ? next.get(f.path) : null));
        else { if (next.has(f.path) && !f.replace) throw new Error('exists'); next.set(f.path, f.value); }
      }
      files.clear(); next.forEach((v, k) => files.set(k, v));
    },
    async read(_, path) { const v = files.get(path); return v === undefined ? null : v instanceof Blob ? v : new Blob([v]); },
    async list(_, dir) { return [...files.keys()].filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/')).map(k => k.slice(dir.length + 1)); },
  };
}
const settle = async () => { for (let i = 0; i < 5; i++) { await nextTick(); await new Promise(r => setTimeout(r, 0)); } };

test('待写排队：issue 时留在内存，可写后补写；附件只写一次', async () => {
  const port = fakePort(), records = new Map([['c1', record('c1')], ['c2', record('c2')]]);
  port.target.value = { projectId: null, source: 'browser', label: '默认企划', issue: '历史不写盘：另一个标签页正在写' };
  const h = createConversationHistory({ record: id => records.get(id) ?? null, delay: 0, retry: 10_000 });
  h.connect(port);
  h.mark('c1'); h.mark('c2');
  await h.flush(); await settle();
  assert.equal(port.writes.length, 0); assert.equal(h.pending.value, 2);
  port.target.value = { projectId: 'p', source: 'browser', label: '默认企划', issue: '' };
  await settle(); await h.flush();
  assert.equal(h.pending.value, 0);
  assert.ok(port.files.has('history/ask/c1.json') && port.files.has('history/ask/c2.json'));
  assert.deepEqual(h.summaries.value.map(s => s.id).sort(), ['c1', 'c2']);
  const blobWrites = port.writes.flat().filter(p => p.endsWith('.png'));
  assert.equal(blobWrites.length, 2); // one per conversation folder, not per attachment
  h.mark('c1'); await h.flush();
  assert.equal(port.writes.at(-1).filter(p => p.endsWith('.png')).length, 0);
  assert.ok(h.saved('c1'));
  const opened = await h.open('c1');
  assert.equal(opened.attachments[0].blob.type, 'image/png');
});

test('写失败保持待写并稍后重试；空会话不写', async () => {
  const port = fakePort(), records = new Map([['c1', record('c1')], ['empty', record('empty', { entries: [] })]]);
  let failures = 0;
  const h = createConversationHistory({ record: id => { const r = records.get(id); return r?.entries.length ? r : null; }, failed: () => failures++, delay: 0, retry: 20 });
  h.connect(port); await settle();
  port.fail = new Error('busy');
  h.mark('c1'); h.mark('empty');
  await assert.rejects(h.flush(), /busy/);
  assert.equal(failures, 1); assert.equal(h.pending.value, 2);
  await new Promise(r => setTimeout(r, 60)); await settle();
  assert.equal(h.pending.value, 0);
  assert.ok(port.files.has('history/ask/c1.json'));
  assert.ok(!port.files.has('history/ask/empty.json'));
});

test('索引损坏时扫描 history/ask/ 重建；删除只删本会话文件', async () => {
  const port = fakePort(), records = new Map([['c1', record('c1')], ['c2', record('c2')]]);
  const h = createConversationHistory({ record: id => records.get(id) ?? null, delay: 0 });
  h.connect(port); await settle();
  h.mark('c1'); h.mark('c2'); await h.flush();
  port.files.set(HISTORY_INDEX, '{broken');
  port.files.set('history/ask/notes.txt', 'keep');
  port.files.set('history/images/x.json', 'keep');
  records.set('c1', record('c1', { title: '改名', updatedAt: 9000 }));
  h.mark('c1'); await h.flush();
  assert.deepEqual(parseIndex(port.files.get(HISTORY_INDEX)).map(s => [s.id, s.title]), [['c1', '改名'], ['c2', '标题']]);
  await h.remove('c1');
  assert.ok(![...port.files.keys()].some(k => k.startsWith('history/ask/c1')));
  for (const keep of ['history/ask/c2.json', 'history/ask/notes.txt', 'history/images/x.json']) assert.ok(port.files.has(keep), keep);
  assert.ok([...port.files.keys()].some(k => k.startsWith('history/ask/c2/')));
  assert.deepEqual(parseIndex(port.files.get(HISTORY_INDEX)).map(s => s.id), ['c2']);
  assert.deepEqual(h.summaries.value.map(s => s.id), ['c2']);
  // A fresh page with a missing index rebuilds from the files.
  port.files.delete(HISTORY_INDEX);
  const again = createConversationHistory({ record: () => null });
  again.connect(port); await settle();
  assert.deepEqual(again.summaries.value.map(s => s.id), ['c2']);
});
