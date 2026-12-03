import test from 'node:test';
import assert from 'node:assert/strict';
import { shallowRef, nextTick } from 'vue';
import { createImageHistory, encodeImage, decodeImage, parseImages, imagesWith, imagesWithout, summaryOf, dayOf, IMAGE_RECORD_SCHEMA } from '../src/services/image-history.ts';
import { capacityPlan, readHistoryCapacity } from '../src/domain/image-history.ts';
import { HISTORY_INDEX, HistoryIndexError } from '../src/history/index-file.ts';
import { indexWith, summaryOf as askSummary } from '../src/ask/history-files.ts';
import { writableProjectPath, removableProjectPath } from '../src/bridge/project/paths.ts';

const SHA = 'a'.repeat(64);
const bytes = (n, fill = 1) => new Blob([new Uint8Array(n).fill(fill)], { type: 'image/png' });
const at = new Date(2026, 11, 3, 10, 0, 0).getTime();
const record = (id, extra = {}) => ({
  id, entity_key: `sha256:${id}`, lineage: { via: 'image' }, createdAt: at, blob: bytes(100), thumbBlob: new Blob([new Uint8Array(10)], { type: 'image/webp' }),
  size: { width: 832, height: 1216 }, quote: null, ms: 1200,
  params: { prompt: `1girl ${id}`, negative: 'bad', model: 'nai-diffusion-4-5-full', modelName: 'NAI 4.5', seed: 42, width: 832, height: 1216,
    naiReferences: { active: 'vibe', vibe: [{ assetId: SHA, on: true, information: 1, strength: 0.6 }], precise: [] },
    via: { connection: 'conn-secret-id', upstreamId: 'up-1' } },
  ...extra,
});

test('配方：原图引用原扩展名，去掉路由信息，不含 URL/Key/自由创作', () => {
  const { saved, text } = encodeImage(record('r1'), { name: '我的 NAI', model: 'NAI 4.5' }, [{ kind: 'vibe', assetId: SHA, file: `refs/${SHA}.png` }]);
  assert.equal(saved.schema, IMAGE_RECORD_SCHEMA);
  assert.deepEqual(saved.original, { file: 'r1.png', type: 'image/png', bytes: 100 });
  assert.deepEqual(saved.thumb, { file: 'r1.thumb.webp', type: 'image/webp' });
  assert.equal(saved.params.seed, 42);
  assert.deepEqual(saved.connection, { name: '我的 NAI', model: 'NAI 4.5' });
  assert.equal(saved.params.via, undefined);
  for (const word of ['conn-secret-id', 'upstream', 'url', 'Url', 'apiKey', 'credential', 'blob:', 'adult', 'http']) assert.ok(!text.includes(word), word);
  assert.equal(decodeImage(text, 'r1').id, 'r1');
  assert.throws(() => decodeImage(text.replace(IMAGE_RECORD_SCHEMA, 'x')), /版本/);
  assert.throws(() => decodeImage(text, 'other'), /版本/);
  assert.throws(() => encodeImage(record('../x'), { name: '', model: '' }, []), /id/);
  assert.equal(dayOf(at), '20261203');
});

test('路径：记录、缩略图、refs 都在 history/images 白名单内', () => {
  for (const p of ['history/images/20261203/r1.png', 'history/images/20261203/r1.thumb.webp', 'history/images/20261203/r1.json', `history/images/refs/${SHA}.png`]) {
    writableProjectPath(p); removableProjectPath(p);
  }
});

test('索引 images 小节：与 ask 小节同一份读改写，按时间倒序，损坏报错', () => {
  const a = summaryOf(encodeImage(record('a'), { name: '', model: '' }, []).saved, false, { thumb: 10, recipe: 50 });
  const b = { ...a, id: 'b', createdAt: at + 1000 };
  assert.deepEqual({ ...a, bytes: undefined }, { id: 'a', createdAt: at, day: '20261203', width: 832, height: 1216, file: 'a.png', type: 'image/png', thumb: 'a.thumb.webp', prompt: '1girl a', favorite: false, bytes: undefined });
  let text = indexWith(null, askSummary({ version: 1, id: 'c', title: 't', createdAt: 1, updatedAt: 2, named: false, origin: null, scope: { id: 's', labels: { history: [], favorites: [] } }, session: { turns: [] }, entries: [] }));
  text = imagesWith(text, [a]); text = imagesWith(text, [b]);
  assert.deepEqual(parseImages(text).map(r => r.id), ['b', 'a']);
  assert.equal(JSON.parse(text).ask.length, 1, 'ask section kept');
  text = imagesWith(text, [{ ...a, favorite: true }]);
  assert.equal(parseImages(text).find(r => r.id === 'a').favorite, true);
  assert.deepEqual(parseImages(imagesWithout(text, ['b'])).map(r => r.id), ['a']);
  assert.equal(parseImages('{"schema":"koma.history.index.v1","ask":[]}'), undefined);
  assert.throws(() => parseImages('{"schema":"koma.history.index.v1","images":[{"id":1}]}'), HistoryIndexError);
  assert.throws(() => parseImages('{oops'), HistoryIndexError);
});

const GB = 1024 ** 3;
const row = (id, days, extra = {}) => ({ id, createdAt: at - days * 86_400_000, day: '20261203', width: 1, height: 1, file: `${id}.png`, type: 'image/png', thumb: `${id}.thumb.webp`, prompt: '', favorite: false, bytes: { original: GB, thumb: 1000, recipe: 1000 }, ...extra });

test('容量：先删旧原图留缩略图与配方，再按时间删整条；收藏与被引用的不动', () => {
  assert.equal(readHistoryCapacity('nope'), 'unlimited');
  const rows = [row('new', 0), row('mid', 1), row('old', 2), row('fav', 3, { favorite: true }), row('ref', 4)];
  assert.deepEqual(capacityPlan(rows, 'unlimited', new Set()), { dropOriginals: [], dropRecords: [] });
  // 5 GB of originals, limit 2 GB: the three oldest unprotected originals go, oldest first.
  assert.deepEqual(capacityPlan(rows, '2GB', new Set(['ref'])), { dropOriginals: ['old', 'mid', 'new'], dropRecords: [] });
  // Thumbnails and recipes alone over the limit: whole records go after the originals.
  const small = [row('x', 2, { file: null, bytes: { original: 0, thumb: GB, recipe: 0 } }), row('y', 1, { file: null, bytes: { original: 0, thumb: GB, recipe: 0 } }), row('z', 0, { file: null, bytes: { original: 0, thumb: GB, recipe: 0 } })];
  assert.deepEqual(capacityPlan(small, '2GB', new Set()), { dropOriginals: [], dropRecords: ['x'] });
  // Days: only originals older than the limit, never whole records.
  const days = capacityPlan([row('a', 40), row('b', 10), row('c', 40, { favorite: true }), row('d', 40)], '30d', new Set(['d']), at);
  assert.deepEqual(days, { dropOriginals: ['a'], dropRecords: [] });
});

function fakePort() {
  const files = new Map(), writes = [];
  const target = shallowRef({ projectId: 'p', source: 'browser', label: '默认企划', issue: '' });
  let fail = null;
  return { files, writes, target, set fail(v) { fail = v; },
    async write(id, batch) {
      assert.equal(id, target.value.projectId);
      if (fail) { const e = fail; fail = null; throw e; }
      writes.push(batch.map(f => f.path));
      for (const f of batch) writableProjectPath(f.path);
      const next = new Map(files);
      for (const f of batch) {
        if (f.remove) { next.delete(f.path); continue; }
        if ('update' in f) next.set(f.path, f.update(next.has(f.path) ? next.get(f.path) : null));
        else next.set(f.path, f.value);
      }
      files.clear(); next.forEach((v, k) => files.set(k, v));
    },
    async read(_, path) { const v = files.get(path); return v === undefined ? null : v instanceof Blob ? v : new Blob([v]); },
    async list(_, dir, folders) {
      const inside = [...files.keys()].filter(k => k.startsWith(`${dir}/`)).map(k => k.slice(dir.length + 1));
      return [...new Set(folders ? inside.filter(k => k.includes('/')).map(k => k.split('/')[0]) : inside.filter(k => !k.includes('/')))];
    },
  };
}
const settle = async () => { for (let i = 0; i < 5; i++) { await nextTick(); await new Promise(r => setTimeout(r, 0)); } };
function setup(port, records, extra = {}) {
  const restored = [], evicted = [];
  const h = createImageHistory({
    entry: id => records.has(id) ? { record: records.get(id), favorite: !!records.get(id).favorite } : null,
    connection: () => ({ name: '我的 NAI', model: 'NAI 4.5' }),
    reference: async id => id === SHA ? bytes(20, 7) : null,
    capacity: () => extra.capacity ?? 'unlimited',
    protectedIds: () => extra.protectedIds ?? new Set(),
    restored: list => restored.push(...list),
    evicted: change => evicted.push(change),
    written: () => {},
    delay: 0, retry: 10_000, ...extra.options,
  });
  h.connect(port);
  return { h, restored, evicted };
}

test('写入：原图字节原样、refs 只存一份；不可写时留在内存，可写后补写', async () => {
  const port = fakePort(), records = new Map([['r1', record('r1')], ['r2', record('r2')]]);
  port.target.value = { projectId: null, source: 'browser', label: '默认企划', issue: '历史不写盘：另一个标签页正在写' };
  const { h } = setup(port, records);
  h.mark('r1'); h.mark('r2'); await h.flush(); await settle();
  assert.equal(port.writes.length, 0); assert.equal(h.pending.value, 2);
  assert.ok(!h.saved('r1'));
  port.target.value = { projectId: 'p', source: 'browser', label: '默认企划', issue: '' };
  await settle(); await h.flush();
  assert.equal(h.pending.value, 0);
  const original = port.files.get('history/images/20261203/r1.png');
  assert.strictEqual(original, records.get('r1').blob, 'the original Blob is written as is');
  assert.ok(port.files.has('history/images/20261203/r1.thumb.webp') && port.files.has('history/images/20261203/r1.json'));
  assert.equal(port.writes.flat().filter(p => p.startsWith('history/images/refs/')).length, 1, 'one copy per reference');
  assert.equal(JSON.parse(port.files.get('history/images/20261203/r2.json')).references[0].file, `refs/${SHA}.png`);
  assert.deepEqual(parseImages(port.files.get(HISTORY_INDEX)).map(r => r.id).sort(), ['r1', 'r2']);
  assert.ok(h.saved('r1'));
  // Favorite flag: index-only update.
  records.get('r1').favorite = true; h.mark('r1'); await h.flush();
  assert.deepEqual(port.writes.at(-1), [HISTORY_INDEX]);
  assert.equal(parseImages(port.files.get(HISTORY_INDEX)).find(r => r.id === 'r1').favorite, true);
  assert.equal((await (await h.original('r1')).arrayBuffer()).byteLength, 100);
});

test('写失败稍后重试并只提示一次', async () => {
  const port = fakePort(), records = new Map([['r1', record('r1')]]), errors = [];
  const { h } = setup(port, records, { options: { failed: e => errors.push(e), retry: 20 } });
  await settle();
  port.fail = new Error('磁盘满');
  h.mark('r1');
  await assert.rejects(h.flush(), /磁盘满/);
  assert.equal(errors.length, 1); assert.equal(h.pending.value, 1);
  await new Promise(r => setTimeout(r, 60)); await settle();
  assert.equal(h.pending.value, 0);
});

test('启动恢复：新标签页从索引读回最近记录（缩略图），索引损坏时扫描重建', async () => {
  const port = fakePort(), records = new Map([['r1', record('r1')], ['r2', record('r2', { createdAt: at + 5000, thumbBlob: null })]]);
  const first = setup(port, records); await settle();
  first.h.mark('r1'); first.h.mark('r2'); await first.h.flush();
  first.h.dispose();
  port.files.set(HISTORY_INDEX, '{broken');
  const next = setup(fakePortFrom(port), new Map()); await settle(); await next.h.flush();
  assert.deepEqual(next.restored.map(r => r.id), ['r2', 'r1']);
  const [r2, r1] = next.restored;
  assert.ok(!r1.blob && r1.thumbBlob.type === 'image/webp' && r1.originalMime === 'image/png', 'thumb only; original on demand');
  assert.equal(r2.blob.size, 100, 'no thumbnail: the original is the picture');
  assert.equal(r1.params.via, undefined);
  assert.deepEqual(parseImages(port.files.get(HISTORY_INDEX)).map(r => r.id), ['r2', 'r1'], 'index rebuilt from the files');
  assert.ok(next.h.saved('r1'));
  assert.equal((await next.h.original('r1')).type, 'image/png');
});
function fakePortFrom(port) { return port; }

test('容量淘汰：被 ASK 会话文件引用的、收藏的不动；先删原图再删整条', async () => {
  const port = fakePort(), old = (id, days) => record(id, { createdAt: at - days * 86_400_000, blob: bytes(GB / 1024 / 1024) });
  const records = new Map([['a', old('a', 3)], ['b', old('b', 2)], ['c', old('c', 1)]]);
  // A conversation written before the images list existed: its file's page refs count, its label table does not.
  const refId = '11111111-2222-3333-4444-555555555555';
  records.set(refId, old(refId, 4));
  port.files.set(HISTORY_INDEX, JSON.stringify({ schema: 'koma.history.index.v1', ask: [{ id: 'c1', title: 't', updatedAt: 1, createdAt: 1 }, { id: 'c2', title: 't', updatedAt: 1, createdAt: 1, images: ['b'] }] }));
  port.files.set('history/ask/c1.json', JSON.stringify({ scope: { labels: { history: ['a', 'c'] } }, entries: [{ turn: { question: '#h1 呢', pictureRefs: { '#h1': { tag: '#h1', record_id: refId, scope: { kind: 'page', id: 'old' } }, '#h2': { tag: '#h2', record_id: 'a', scope: { kind: 'page', id: 'old' } } } } }] }));
  const { h, evicted } = setup(port, records, { capacity: '2GB', protectedIds: new Set() });
  await settle();
  // 4 KB of originals: under 2 GB, nothing goes.
  for (const id of records.keys()) h.mark(id);
  await h.flush();
  assert.equal(evicted.length, 0);
  // Pretend the originals are 1 GB each by editing the index sizes, then enforce.
  port.files.set(HISTORY_INDEX, JSON.stringify({ ...JSON.parse(port.files.get(HISTORY_INDEX)), images: parseImages(port.files.get(HISTORY_INDEX)).map(r => ({ ...r, bytes: { ...r.bytes, original: GB } })) }));
  const h2 = setup(port, new Map(), { capacity: '2GB' }); await settle();
  await h2.h.enforce();
  assert.deepEqual(h2.evicted, [{ originals: ['a', 'c'], records: [] }]);
  const rows = parseImages(port.files.get(HISTORY_INDEX));
  assert.equal(rows.find(r => r.id === 'a').file, null);
  assert.ok(!port.files.has('history/images/' + rows.find(r => r.id === 'a').day + '/a.png'));
  assert.ok(port.files.has('history/images/' + rows.find(r => r.id === 'a').day + '/a.thumb.webp'), 'thumbnail kept');
  assert.ok(rows.find(r => r.id === 'b').file && rows.find(r => r.id === refId).file, 'referenced records untouched');
  assert.equal(await h2.h.original('a'), null);
});

test('用户删除只删本记录文件与索引行', async () => {
  const port = fakePort(), records = new Map([['r1', record('r1')], ['r2', record('r2')]]);
  const { h } = setup(port, records); await settle();
  h.mark('r1'); h.mark('r2'); await h.flush();
  await h.remove(['r1']);
  assert.deepEqual([...port.files.keys()].filter(k => k.includes('/r1')), []);
  assert.ok(port.files.has('history/images/20261203/r2.png'));
  assert.deepEqual(parseImages(port.files.get(HISTORY_INDEX)).map(r => r.id), ['r2']);
});
