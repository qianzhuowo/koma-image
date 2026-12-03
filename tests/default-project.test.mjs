import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseDefault, historyRoot, defaultIssue, createDefaultProject, BROWSER_PROJECT, DEFAULT_FOLDER_KEY } from '../src/bridge/default-project.ts';
import { writableProjectPath, historyPath } from '../src/bridge/project/paths.ts';
import { scanRefs, referenceSnapshot } from '../src/bridge/refs.ts';
import { names } from '../src/storage/names.ts';

const missing = () => new DOMException('missing', 'NotFoundError');
function directory(name = 'root', permission = 'granted') {
  const entries = new Map();
  return { name, kind: 'directory', entries, permission, requested: 0,
    async *values() { yield* entries.values(); },
    async getDirectoryHandle(key, { create = false } = {}) { if (!entries.has(key) && create) entries.set(key, directory(key)); const e = entries.get(key); if (!e) throw missing(); return e; },
    async getFileHandle(key) { const e = entries.get(key); if (!e) throw missing(); return e; },
    async queryPermission() { if (this.permission instanceof Error) throw this.permission; return this.permission; },
    async requestPermission() { this.requested++; this.permission = 'granted'; return 'granted'; },
    file(key, text) { const item = { name: key, kind: 'file', async getFile() { return new File([text], key, { lastModified: 100 }); } }; entries.set(key, item); return item; },
  };
}
function store(values = {}) {
  const data = new Map(Object.entries(values));
  return { data, registered: [],
    async read(key) { return data.get(key); }, async put(key, value) { data.set(key, value); }, async remove(key) { data.delete(key); },
    async register(handle, _signal, active) { this.registered.push({ handle, active }); return { id: 'folder-id', handle }; } };
}
const browserRoot = directory('opfs');
Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => browserRoot } });
const off = { phase: 'off', kind: 'browser', label: '', folder: '', notice: '', error: '' };

test('H1 history whitelist: index, ask/ and images/ up to two folders deep, JSON and images only', () => {
  for (const ok of ['history/index.json', 'history/ask/c1.json', 'history/images/2026-12/a.png', 'history/images/2026/12/a.webp', 'history/ask/x/y/z.json', 'history/images/a.jpeg'])
    assert.doesNotThrow(() => writableProjectPath(ok), ok);
  for (const bad of ['history/other.json', 'history/ask', 'history/notes/a.json', 'history/ask/a.md', 'history/ask/a/b/c/d.json', 'history/ask/.hidden.json',
    'history/ask/credentials.json', 'history/images/id_rsa', 'history/../assets/a.png', 'history/.koma/a.json'])
    assert.throws(() => writableProjectPath(bad), undefined, bad);
  assert.throws(() => writableProjectPath('history/notes/a.json'), /history\/ask\//);
  // A mapped characters folder named history does not make arbitrary history paths writable.
  // ASK attachment originals keep their own image type (H2); other files stay out.
  assert.equal(historyPath(['history', 'ask', 'c1', 'a.gif']), true);
  assert.equal(historyPath(['history', 'images', 'a.txt']), false);
});

test('H1 the scanner and ASK project tools never enter history/', async () => {
  const root = directory();
  root.file('notes.md', 'root note');
  const h = await root.getDirectoryHandle('history', { create: true }); h.file('index.json', '{}');
  (await h.getDirectoryHandle('ask', { create: true })).file('c1.json', '{"secret":1}');
  (await root.getDirectoryHandle('assets', { create: true })).file('a.png', 'png');
  root.file('project.json', JSON.stringify({ paths: { lore: 'history', references: 'history/images' } }));
  const catalog = await scanRefs(root, new AbortController().signal);
  assert.deepEqual(catalog.files.map(f => f.path).filter(p => p.startsWith('history')), []);
  assert.ok(catalog.files.some(f => f.path === 'assets/a.png'));
  assert.ok(catalog.project.issues.some(i => i.includes('paths.lore')) && catalog.project.issues.some(i => i.includes('paths.references')));
  const snapshot = referenceSnapshot(root, catalog, new AbortController().signal);
  assert.throws(() => snapshot.list('history', 0), /不在本轮清单/);
  assert.throws(() => snapshot.resolve('history/ask/c1.json'), /不在本轮清单/);
  assert.throws(() => snapshot.resolve('index.json'), /不在本轮清单/);
});

test('H1 default choice: a granted folder wins, anything else falls back to browser storage and says why', () => {
  assert.deepEqual(chooseDefault(null, true), { kind: 'browser', notice: '' });
  assert.deepEqual(chooseDefault({ name: 'Work', permission: 'granted' }, true), { kind: 'folder', notice: '' });
  assert.deepEqual(chooseDefault({ name: 'Work', permission: 'prompt' }, true), { kind: 'browser', notice: '默认工作目录「Work」需要重新授权，已回退到浏览器存储' });
  assert.match(chooseDefault({ name: 'Work', error: 'gone' }, true).notice, /「Work」无法访问（gone），已回退到浏览器存储/);
  assert.deepEqual(chooseDefault(null, false), { kind: 'none', notice: '' });
  assert.match(chooseDefault({ name: 'Work', permission: 'denied' }, false).notice, /浏览器存储也不可用/);
});

test('H1 history root: a mounted project always decides; unmounted uses the default project or explains', () => {
  const active = { ...off, phase: 'active', label: BROWSER_PROJECT.label };
  assert.deepEqual(historyRoot({ directory: 'proj', projectId: 'p1', projectLabel: '企划', projectIssue: '', fallback: active, fallbackId: 'koma-default' }),
    { projectId: 'p1', source: 'project', label: '企划', issue: '' });
  const readonly = historyRoot({ directory: 'proj', projectId: null, projectLabel: '企划', projectIssue: '企划目录只有只读权限，启用读写同步后才能写入。', fallback: active, fallbackId: 'koma-default' });
  assert.equal(readonly.projectId, null); assert.match(readonly.issue, /^历史不写盘：企划目录只有只读权限/);
  assert.deepEqual(historyRoot({ directory: '', projectId: null, projectLabel: '', projectIssue: 'x', fallback: active, fallbackId: 'koma-default' }),
    { projectId: 'koma-default', source: 'browser', label: '默认企划（浏览器存储）', issue: '' });
  const busy = historyRoot({ directory: '', projectId: null, projectLabel: '', projectIssue: 'x', fallback: { ...active, phase: 'occupied' }, fallbackId: null });
  assert.equal(busy.projectId, null); assert.match(busy.issue, /另一个标签页正在使用默认企划/);
  assert.match(defaultIssue({ ...off, phase: 'unsupported' }), /浏览器不支持/);
});

test('H1 default project: chosen folder with permission, fallback with notice, re-authorize, forget', async () => {
  const folder = directory('Work', 'prompt'), s = store({ [DEFAULT_FOLDER_KEY]: { id: 'folder-id', handle: folder } });
  const project = createDefaultProject(s);
  await project.load();
  assert.equal(project.state.value.folder, 'Work');
  await project.start();
  assert.equal(project.state.value.phase, 'active'); assert.equal(project.state.value.kind, 'browser');
  assert.equal(project.id(), BROWSER_PROJECT.id); assert.match(project.state.value.notice, /「Work」需要重新授权，已回退到浏览器存储/);
  assert.ok(project.session(BROWSER_PROJECT.id)); assert.equal(project.session('folder-id'), null);
  assert.equal(await project.reauthorize(), true);
  assert.equal(folder.requested, 1);
  assert.deepEqual([project.state.value.kind, project.state.value.label, project.state.value.notice, project.id()], ['folder', '默认工作目录 · Work', '', 'folder-id']);
  await project.forget();
  assert.equal(s.data.has(DEFAULT_FOLDER_KEY), false);
  assert.deepEqual([project.state.value.kind, project.state.value.folder, project.id()], ['browser', '', BROWSER_PROJECT.id]);
  const other = directory('Other');
  await project.choose(Promise.resolve(other));
  assert.deepEqual(s.registered.map(r => r.active), [false]);
  assert.equal(project.id(), 'folder-id');
  await project.stop();
  assert.equal(project.state.value.phase, 'off'); assert.equal(project.id(), null);
  await project.dispose();
});

test('H1 default project waits for another tab and releases its lock on stop', async () => {
  const name = names.bridgeWriter(BROWSER_PROJECT.id);
  let release; const held = new Promise(r => { release = r; });
  let taken; const ready = new Promise(r => { taken = r; });
  const other = navigator.locks.request(name, async () => { taken(); await held; });
  await ready;
  const project = createDefaultProject(store());
  const starting = project.start();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(project.state.value.phase, 'occupied'); assert.equal(project.id(), null);
  release(); await other; await starting;
  assert.equal(project.state.value.phase, 'active');
  await project.stop();
  const free = await navigator.locks.request(name, { ifAvailable: true }, lock => !!lock);
  assert.equal(free, true);
  // Stopping while waiting abandons the queued request.
  let again; const hold = new Promise(r => { again = r; });
  let taken2; const ready2 = new Promise(r => { taken2 = r; });
  const blocker = navigator.locks.request(name, async () => { taken2(); await hold; });
  await ready2;
  const waiting = project.start();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(project.state.value.phase, 'occupied');
  await project.stop(); await waiting;
  again(); await blocker; await new Promise(r => setTimeout(r, 20));
  assert.equal(project.state.value.phase, 'off');
  assert.equal(await navigator.locks.request(name, { ifAvailable: true }, lock => !!lock), true);
  await project.dispose();
});
