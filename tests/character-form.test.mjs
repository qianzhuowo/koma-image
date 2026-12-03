import test from 'node:test';
import assert from 'node:assert/strict';
import { characterPlaces, characterSource, characterWrites, ExternalChange, formFromSource, formIssue, manifestPathOf, moveTagsInline, newSource, outfitIds, tagsValue } from '../src/bridge/project/character-form.ts';
import { parseProjectTags } from '../src/bridge/project/model.ts';

const paths = { characters: 'characters', lore: 'lore' };
const dir = 'characters/guard';
/** Disk as a map; `apply` runs writes the way writeProjectFiles plans them: every update reads first, then all are written. */
function disk(files) {
  const map = new Map(Object.entries(files));
  return {
    map, exists: p => map.has(p),
    source() { const texts = new Map(); for (const [k, v] of map) texts.set(k, v); return characterSource(dir, texts, p => map.has(p), paths); },
    open() {
      const first = characterSource(dir, new Map([[manifestPathOf(dir), map.get(manifestPathOf(dir)) ?? null]]), p => map.has(p), paths);
      const texts = new Map([[manifestPathOf(dir), map.get(manifestPathOf(dir)) ?? null]]);
      for (const p of [first.places.brief, first.places.profile, first.places.tags]) if (p.kind === 'file') texts.set(p.path, map.get(p.path) ?? null);
      return characterSource(dir, texts, p => map.has(p), paths);
    },
    apply(writes) {
      const plan = writes.map(w => {
        if ('update' in w) return [w.path, w.update(map.get(w.path) ?? null)];
        if (map.has(w.path) && !w.replace) throw new Error(`${w.path} 已存在，未覆盖`);
        return [w.path, w.value];
      });
      for (const [p, v] of plan) map.set(p, v);
    },
  };
}
const manifest = d => JSON.parse(d.map.get(manifestPathOf(dir)));

test('round trip: inline TAG with outfits, negative and aliases; unknown fields kept', () => {
  const d = disk({ [manifestPathOf(dir)]: JSON.stringify({ name: '守卫', aliases: ['夜巡者'], portrait: 'portrait.png', source: { kind: 'st-card' }, refs: [{ file: 'extra/a.png' }],
    tags: { prompt: 'silver hair', negative: 'blurry', extra: 1, outfits: [{ id: 'uniform', label: '制服', prompt: 'uniform', negative: 'armor', note: 'keep' }] } }),
    [`${dir}/brief.md`]: '谨慎的守卫。', [`${dir}/profile.md`]: '# 守卫\n\n档案' });
  const source = d.open();
  assert.deepEqual(source.places, { brief: { kind: 'file', path: `${dir}/brief.md` }, profile: { kind: 'file', path: `${dir}/profile.md` }, tags: { kind: 'inline' } });
  const form = formFromSource(source, 'guard');
  assert.deepEqual(form, { name: '守卫', aliases: '夜巡者', brief: '谨慎的守卫。', profile: '# 守卫\n\n档案', prompt: 'silver hair', negative: 'blurry',
    outfits: [{ id: 'uniform', label: '制服', prompt: 'uniform', negative: 'armor' }] });
  assert.deepEqual(characterWrites(form, source), [], 'unchanged form writes nothing');
  form.aliases = '夜巡者、 银发, 夜巡者'; form.negative = 'blurry, lowres';
  form.outfits.push({ id: '', label: '便服', prompt: 'hoodie', negative: '' });
  form.outfits.reverse();
  const writes = characterWrites(form, source);
  assert.deepEqual(writes.map(w => w.path), [manifestPathOf(dir)], 'only char.json changes');
  d.apply(writes);
  const m = manifest(d);
  assert.deepEqual([m.name, m.aliases, m.portrait, m.source, m.refs], ['守卫', ['夜巡者', '银发'], 'portrait.png', { kind: 'st-card' }, [{ file: 'extra/a.png' }]]);
  assert.equal(m.tags.extra, 1); assert.equal(m.tags.outfits[1].note, 'keep');
  // The scanner's own parser reads back exactly the form.
  assert.deepEqual(parseProjectTags(m.tags), { prompt: 'silver hair', negative: 'blurry, lowres',
    outfits: [{ id: '便服', label: '便服', prompt: 'hoodie', negative: '' }, { id: 'uniform', label: '制服', prompt: 'uniform', negative: 'armor' }] });
  assert.deepEqual(formFromSource(d.open(), 'guard').outfits.map(o => o.id), ['便服', 'uniform']);
});

test('TAG place follows the scanner: inline first, then tags_file, then tags.txt; a string stays a string', () => {
  const exists = p => p === `${dir}/tags.txt`;
  assert.deepEqual(characterPlaces(dir, { tags: 'a' }, exists, paths).tags, { kind: 'inline' });
  assert.deepEqual(characterPlaces(dir, { tags_file: 'tag.md' }, exists, paths).tags, { kind: 'file', path: `${dir}/tag.md` });
  assert.deepEqual(characterPlaces(dir, {}, exists, paths).tags, { kind: 'file', path: `${dir}/tags.txt` });
  assert.deepEqual(characterPlaces(dir, {}, () => false, paths).tags, { kind: 'inline' });
  assert.equal(characterPlaces(dir, { tags_file: 'sub/t.txt' }, () => false, paths).tags.kind, 'locked');
  assert.equal(characterPlaces(dir, { profile: 3 }, () => false, paths).profile.kind, 'locked');
  assert.equal(characterPlaces(dir, { brief: '内嵌' }, () => true, paths).brief.kind, 'inline');
  assert.equal(tagsValue({ prompt: 'x', negative: '', outfits: [] }, 'old'), 'x');
  assert.deepEqual(tagsValue({ prompt: 'x', negative: 'n', outfits: [] }, 'old'), { prompt: 'x', negative: 'n', outfits: [] });
  assert.equal(tagsValue({ prompt: ' ', negative: '', outfits: [] }, { prompt: 'a' }), undefined);
});

test('tags.txt is written back as plain text; negative／outfits need an explicit move to char.json', () => {
  const d = disk({ [manifestPathOf(dir)]: JSON.stringify({ name: '守卫' }), [`${dir}/tags.txt`]: 'silver hair' });
  const source = d.open(), form = formFromSource(source, 'guard');
  form.prompt = 'silver hair, red eyes';
  d.apply(characterWrites(form, source));
  assert.equal(d.map.get(`${dir}/tags.txt`), 'silver hair, red eyes');
  assert.equal(manifest(d).tags, undefined, 'not written twice');
  form.negative = 'armor';
  assert.match(formIssue(form, source.places), /tags\.txt 只能保存共同 TAG/);
  const moved = moveTagsInline(d.open());
  d.apply(characterWrites({ ...form, outfits: [{ id: '', label: '制服', prompt: 'uniform', negative: '' }] }, moved));
  assert.deepEqual(manifest(d).tags, { prompt: 'silver hair, red eyes', negative: 'armor', outfits: [{ id: '制服', label: '制服', prompt: 'uniform', negative: '' }] });
  assert.equal(d.map.get(`${dir}/tags.txt`), 'silver hair, red eyes', 'the old file is left on disk, no longer read');
});

test('inline brief stays inline; a missing default file is created with its pointer; empty TAG drops the key', () => {
  const d = disk({ [manifestPathOf(dir)]: JSON.stringify({ name: '守卫', brief: '旧', tags: { prompt: 'a' }, tags_file: 'tags.txt' }) });
  const source = d.open(), form = formFromSource(source, 'guard');
  assert.equal(form.brief, '旧');
  form.brief = ' 新简介 '; form.profile = '档案'; form.prompt = '';
  d.apply(characterWrites(form, source));
  const m = manifest(d);
  assert.deepEqual([m.brief, m.profile, m.tags, m.tags_file], ['新简介', 'profile.md', undefined, 'tags.txt']);
  assert.equal(d.map.get(`${dir}/profile.md`), '档案');
  assert.equal(d.map.has(`${dir}/brief.md`), false);
});

test('external change between open and save is refused for any touched file, overwrite merges into the current disk', () => {
  const d = disk({ [manifestPathOf(dir)]: JSON.stringify({ name: '守卫' }), [`${dir}/profile.md`]: '原档案' });
  const source = d.open(), form = formFromSource(source, 'guard');
  form.profile = '我的档案'; form.prompt = 'silver hair';
  d.map.set(`${dir}/profile.md`, '外部改过');
  assert.throws(() => d.apply(characterWrites(form, source)), e => e instanceof ExternalChange && e.paths[0] === `${dir}/profile.md`);
  assert.equal(d.map.get(`${dir}/profile.md`), '外部改过', 'nothing written');
  d.map.set(manifestPathOf(dir), JSON.stringify({ name: '守卫', portrait: 'p.png' }));
  assert.throws(() => d.apply(characterWrites(form, source)), e => e instanceof ExternalChange && e.paths[0] === manifestPathOf(dir));
  // A file appearing after open counts too.
  const other = disk({ [manifestPathOf(dir)]: '{}' }), s2 = other.open(), f2 = formFromSource(s2, 'guard'); f2.brief = 'b';
  other.map.set(`${dir}/brief.md`, '外部新建');
  assert.throws(() => other.apply(characterWrites(f2, s2)), ExternalChange);
  d.apply(characterWrites(form, source, { force: true }));
  assert.equal(d.map.get(`${dir}/profile.md`), '我的档案');
  assert.deepEqual(manifest(d), { name: '守卫', portrait: 'p.png', aliases: [], tags: { prompt: 'silver hair', negative: '', outfits: [] } });
});

test('create writes plain values that never overwrite; validation rules', () => {
  const d = disk({});
  const form = { name: ' 新角色 ', aliases: '', brief: '简介', profile: '', prompt: 'p', negative: '', outfits: [] };
  const writes = characterWrites(form, newSource(dir), { create: true });
  assert.deepEqual(writes.map(w => [w.path, 'value' in w, w.replace]), [[manifestPathOf(dir), true, undefined], [`${dir}/brief.md`, true, undefined]]);
  d.apply(writes);
  assert.deepEqual(manifest(d), { name: '新角色', aliases: [], brief_file: 'brief.md', tags: { prompt: 'p', negative: '', outfits: [] } });
  assert.throws(() => d.apply(characterWrites(form, newSource(dir), { create: true })), /已存在，未覆盖/);
  const places = newSource(dir).places;
  assert.equal(formIssue({ ...form, name: ' ' }, places), '名称必填');
  assert.equal(formIssue({ ...form, brief: '字'.repeat(160) }, places), '');
  assert.equal(formIssue({ ...form, brief: '字'.repeat(161) }, places), '简介最多 160 字');
  assert.equal(formIssue({ ...form, outfits: [{ id: '', label: '', prompt: '', negative: '' }] }, places), '服装名称必填');
  assert.match(formIssue({ ...form, outfits: [{ id: '', label: 'a', prompt: '', negative: '' }, { id: '', label: 'a', prompt: '', negative: '' }] }, places), /重复/);
  assert.deepEqual(outfitIds([{ id: 'a', label: 'x', prompt: '', negative: '' }, { id: '', label: 'a', prompt: '', negative: '' }, { id: '', label: '', prompt: '', negative: '' }]).map(o => o.id), ['a', 'a-2', 'outfit']);
});

test('broken char.json or TAG locks editing instead of guessing', () => {
  assert.throws(() => disk({ [manifestPathOf(dir)]: '{oops' }).open(), /不是有效 JSON/);
  const s = disk({ [manifestPathOf(dir)]: JSON.stringify({ name: 'x', tags: { outfits: 'bad' } }) }).open();
  assert.equal(s.places.tags.kind, 'locked');
  const form = formFromSource(s, 'guard'); form.name = 'y';
  const d = disk({ [manifestPathOf(dir)]: JSON.stringify({ name: 'x', tags: { outfits: 'bad' } }) });
  d.apply(characterWrites(form, d.open()));
  assert.deepEqual(manifest(d).tags, { outfits: 'bad' }, 'locked TAG is left as is');
});
