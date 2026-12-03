import test from 'node:test';
import assert from 'node:assert/strict';
import { fileDriver } from '../src/bridge/fs-driver.ts';
import { nativeDriver, createNativeWorkdir } from '../src/desktop/workdir.ts';
import { createDefaultProject, historyRoot } from '../src/bridge/default-project.ts';

const missing = () => new DOMException('missing', 'NotFoundError');
/** In-memory File System Access directory with the calls fileDriver uses. */
function handle(name = 'root') {
  const entries = new Map();
  return { name, kind: 'directory', entries,
    async *entries() { yield* entries.entries(); },
    async getDirectoryHandle(key, { create = false } = {}) {
      if (!entries.has(key) && create) entries.set(key, handle(key));
      const e = entries.get(key); if (!e) throw missing(); if (e.kind !== 'directory') throw new DOMException('file', 'TypeMismatchError'); return e;
    },
    async getFileHandle(key, { create = false } = {}) {
      if (!entries.has(key) && create) entries.set(key, { kind: 'file', blob: new Blob([]), async getFile() { return new File([this.blob], key); },
        async createWritable() { const file = this; let next = new Blob([]); return { async write(v) { next = new Blob([v]); }, async close() { file.blob = next; }, async abort() {} }; } });
      const e = entries.get(key); if (!e) throw missing(); if (e.kind !== 'file') throw new DOMException('dir', 'TypeMismatchError'); return e;
    },
    async removeEntry(key, { recursive = false } = {}) {
      const e = entries.get(key); if (!e) throw missing(); if (e.kind === 'directory' && e.entries.size && !recursive) throw new DOMException('not empty', 'InvalidModificationError'); entries.delete(key);
    },
  };
}
/** The Rust commands of src-tauri/src/workdir.rs over a path → bytes map. */
function rust() {
  const files = new Map(), calls = [];
  const under = dir => [...files.keys()].filter(k => k.startsWith(dir + '/'));
  const invoke = async (command, args, options) => {
    calls.push({ command, args, options });
    const path = args instanceof Uint8Array ? decodeURIComponent(options.headers['x-koma-path']) : args?.path;
    switch (command) {
      case 'workdir_read': { const b = files.get(path); return b ? { text: new TextDecoder().decode(b), version: `0:${b.length}` } : null; }
      case 'workdir_kind': return files.has(path) ? 'file' : under(path).length ? 'dir' : 'none';
      case 'workdir_bytes': { const b = files.get(path); if (!b) throw 'NotFound'; return b.slice().buffer; }
      case 'workdir_list': return under(path).map(k => k.slice(path.length + 1)).filter(k => !k.includes('/')).sort();
      case 'workdir_write': files.set(path, new Uint8Array(args)); return null;
      case 'workdir_remove': files.delete(path); if (args.recursive) for (const k of under(path)) files.delete(k); return null;
      default: throw new Error(`unknown ${command}`);
    }
  };
  return { files, calls, invoke };
}

for (const [name, make] of [['File System Access', () => fileDriver(handle())], ['desktop folder', () => nativeDriver(rust().invoke)]]) {
  test(`H6 driver contract (${name}): write, replace, read, list, snapshot, remove`, async () => {
    const driver = make(), signal = new AbortController().signal;
    assert.equal(await driver.read('history/index.json'), null);
    assert.equal(await driver.snapshot('history/index.json'), null);
    assert.deepEqual(await driver.list('history/ask'), []);
    await driver.write('history/ask/a.json', '{"v":1}', signal);
    await driver.write('history/ask/a.json', new Blob(['{"v":2}']), signal);
    await driver.write('history/ask/a/图.png', new Blob([new Uint8Array([1, 2, 3])]), signal);
    assert.equal((await driver.read('history/ask/a.json')).text, '{"v":2}');
    assert.equal(await driver.exists('history/ask/a.json'), true);
    assert.equal(await driver.exists('history/ask/a'), true, 'a folder occupies its path');
    assert.equal(await driver.exists('history/ask/b.json'), false);
    assert.deepEqual(await driver.list('history/ask'), ['a.json']);
    assert.deepEqual([...new Uint8Array(await (await driver.snapshot('history/ask/a/图.png')).arrayBuffer())], [1, 2, 3]);
    await driver.remove('history/ask/a.json', signal);
    await driver.remove('history/ask/a.json', signal);
    assert.equal(await driver.read('history/ask/a.json'), null);
    await driver.remove('history/ask/a', signal, true);
    assert.deepEqual(await driver.list('history/ask/a'), []);
    for (const bad of ['../x.json', 'history//a.json', 'C:/x', 'a\\b']) await assert.rejects(driver.write(bad, 'x', signal), /协同路径无效/);
    const stopped = new AbortController(); stopped.abort();
    await assert.rejects(driver.write('history/ask/c.json', 'x', stopped.signal));
    assert.equal(await driver.exists('history/ask/c.json'), false);
  });
}

test('H6 desktop driver: bytes go as the raw body, the path as an encoded header, paths are checked before Rust', async () => {
  const fake = rust(), driver = nativeDriver(fake.invoke);
  await driver.write('history/ask/图 1.json', 'x', new AbortController().signal);
  const call = fake.calls.at(-1);
  assert.equal(call.command, 'workdir_write'); assert.ok(call.args instanceof Uint8Array);
  assert.equal(call.options.headers['x-koma-path'], encodeURIComponent('history/ask/图 1.json'));
  const before = fake.calls.length;
  await assert.rejects(driver.read('../outside.json'));
  await assert.rejects(driver.list('history/../..'));
  assert.equal(fake.calls.length, before, 'an invalid path never reaches Rust');
  // A Rust error string becomes an Error.
  const failing = nativeDriver(async () => { throw '默认工作目录未被本窗口占用'; });
  await assert.rejects(failing.read('history/index.json'), { message: '默认工作目录未被本窗口占用' });
});

function native(initial = { path: null, name: '', error: '' }) {
  let chosen = initial, free = true, picks = [];
  const fake = rust(), log = [];
  return { fake, log, set free(v) { free = v; }, picks, workdir: { ...createNativeWorkdir(fake.invoke),
    state: async () => chosen,
    pick: async () => { const next = picks.shift() ?? null; if (next) chosen = next; return next; },
    forget: async () => { chosen = { path: null, name: '', error: '' }; },
    reveal: async () => { log.push('reveal'); },
    lock: async () => { log.push('lock'); return free; },
    unlock: async () => { log.push('unlock'); },
  } };
}
const noStore = { read: async () => { throw new Error('desktop never reads the web folder'); }, put: async () => { throw new Error('no'); }, remove: async () => { throw new Error('no'); }, register: async () => { throw new Error('no'); } };

test('H6 desktop default project: no folder chosen means no writes and no browser storage', async () => {
  let opened = 0;
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => { opened++; return handle('opfs'); } } });
  const n = native(), project = createDefaultProject(noStore, n.workdir);
  await project.load(); await project.start();
  assert.equal(project.state.value.phase, 'unset'); assert.equal(project.id(), null); assert.equal(opened, 0);
  const root = historyRoot({ directory: '', projectId: null, projectLabel: '', projectIssue: '', fallback: project.state.value, fallbackId: project.id() });
  assert.equal(root.projectId, null); assert.match(root.issue, /桌面版尚未选择默认工作目录，历史不写盘/);
  assert.equal(await project.reauthorize(), false);
  // Cancelling the native dialog keeps it unset.
  assert.equal(await project.chooseNative(), false); assert.equal(project.state.value.phase, 'unset');
  n.picks.push({ path: 'D:\\Koma\\Work', name: 'Work', error: '' });
  assert.equal(await project.chooseNative(), true);
  assert.deepEqual([project.state.value.phase, project.state.value.kind, project.state.value.label], ['active', 'folder', '默认工作目录 · Work']);
  const id = project.id();
  assert.match(id, /^workdir-[0-9a-f]+$/); assert.ok(!id.includes('Koma'), 'the absolute path stays out of ids');
  assert.equal(project.session(id).driver, n.workdir.driver);
  await project.reveal(); assert.deepEqual(n.log.filter(x => x === 'reveal'), ['reveal']);
  await project.forget();
  assert.equal(project.state.value.phase, 'unset'); assert.equal(project.id(), null); assert.ok(n.log.includes('unlock'));
  await project.dispose();
});

test('H6 desktop default project: another window or process holding the folder lock means occupied until it lets go', async () => {
  const n = native({ path: 'D:\\Work', name: 'Work', error: '' }), project = createDefaultProject(noStore, n.workdir, { retryMs: 10 });
  n.free = false;
  const starting = project.start();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(project.state.value.phase, 'occupied'); assert.equal(project.id(), null);
  assert.match(historyRoot({ directory: '', projectId: null, projectLabel: '', projectIssue: '', fallback: project.state.value, fallbackId: null }).issue, /正在使用默认企划/);
  n.free = true; await starting;
  assert.equal(project.state.value.phase, 'active');
  await project.stop(); assert.equal(n.log.at(-1), 'unlock');
  // A missing folder is an error, not a silent fallback.
  const gone = createDefaultProject(noStore, native({ path: 'D:\\Gone', name: 'Gone', error: '文件夹不存在' }).workdir);
  await gone.start();
  assert.equal(gone.state.value.phase, 'error'); assert.match(gone.state.value.error, /「Gone」无法访问（文件夹不存在）/); assert.equal(gone.id(), null);
  await project.dispose(); await gone.dispose();
});
