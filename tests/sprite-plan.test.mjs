import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_SCHEMA, applyChanges, changeProblems, clampStrength, freeMoodName, parsePlan, planItemProblem, planPath, planRequestText, planSummary, planSystem, readPlan, serializePlan } from '../src/sprites/plan.ts';
import { MOODS_SCHEMA, initialMoods, moodsPath, readMoods, serializeMoods } from '../src/sprites/moods.ts';
import { createSaver } from '../src/sprites/autosave.ts';
import { MOOD_EMOTION, MOOD_TAGS } from '../src/sprites/dna.ts';
import { directorEmotions } from '../src/domain/director-tools.ts';

const current = [
  { name: '平和', tags: 'calm, light smile', emotion: 'neutral' },
  { name: '喜悦', tags: 'smile, happy', emotion: 'happy', strength: 0.4, defry: 1 },
  { name: '愤怒', tags: 'angry, frown', emotion: 'angry' },
  { name: '悲伤', tags: 'sad, frown', emotion: 'sad' },
];
const input = { name: '白鸟', aliases: ['小白', ' '], brief: '图书管理员', profile: '安静，喜欢推眼镜。', common: '1girl, white hair, glasses', outfit: { label: '制服', tags: 'school uniform' }, mode: 'emotion', current };
const ctx = (over = {}) => ({ mode: 'emotion', current, appearance: input.common, ...over });
const reply = items => JSON.stringify({ items });

test('a new character starts from the built-in preset; moods.json round-trips and rejects broken files', () => {
  const first = initialMoods();
  assert.deepEqual(first.map(m => m.name), Object.keys(MOOD_TAGS));
  assert.deepEqual(first.find(m => m.name === '害羞'), { name: '害羞', tags: MOOD_TAGS.害羞, emotion: MOOD_EMOTION.害羞 });
  assert.notEqual(initialMoods(), first, 'each character gets its own copy');
  assert.equal(moodsPath('characters/guard'), 'characters/guard/expressions/moods.json');
  const text = serializeMoods('guard', current), data = JSON.parse(text);
  assert.equal(data.schema, MOODS_SCHEMA);
  assert.deepEqual(readMoods(text, 'guard'), { moods: current, issues: [] });
  assert.throws(() => readMoods('{', 'guard'), /不是有效的 JSON/);
  assert.throws(() => readMoods(text, 'other'), /属于其他角色/);
  assert.throws(() => readMoods(JSON.stringify({ ...data, schema: 'x' }), 'guard'), /schema/);
  const partial = readMoods(JSON.stringify({ ...data, moods: [...data.moods, { name: '喜悦', tags: 'x' }, { name: 'a/b', tags: 'x' }, { name: '空', tags: '' }, { name: '强', tags: 'x', strength: 3, defry: 9, emotion: 'sleepy' }] }), 'guard');
  assert.equal(partial.issues.length, 3);
  assert.deepEqual(partial.moods.at(-1), { name: '强', tags: 'x', emotion: 'neutral' });
});

test('plan request carries the profile fields, the current list with mode strength, and a truncation note', () => {
  const { text, truncated } = planRequestText(input, 1000), data = JSON.parse(text);
  assert.equal(truncated, false);
  assert.deepEqual(Object.keys(data).sort(), ['appearance', 'character', 'current', 'emotions', 'mode']);
  assert.deepEqual(data.character, { name: '白鸟', aliases: ['小白'], brief: '图书管理员', profile: '安静，喜欢推眼镜。' });
  assert.deepEqual(data.appearance, { common: '1girl, white hair, glasses', outfit: { label: '制服', tags: 'school uniform' } });
  assert.deepEqual(data.current[1], { name: '喜悦', tags: 'smile, happy', emotion: 'happy', strength: 1 });
  assert.deepEqual(JSON.parse(planRequestText({ ...input, mode: 'img2img' }, 1000).text).current[1].strength, 0.4);
  assert.equal(JSON.parse(planRequestText({ ...input, mode: 'seed' }, 1000).text).current[1].strength, undefined);
  assert.deepEqual(data.emotions.map(e => e.id), directorEmotions.map(([id]) => id));
  const long = planRequestText({ ...input, profile: '长'.repeat(30), outfit: null }, 10), cut = JSON.parse(long.text);
  assert.equal(long.truncated, true);
  assert.equal(cut.character.profile, '长'.repeat(10));
  assert.match(cut.character.profile_truncated, /共 30 字.*前 10 字/);
  for (const s of [text, long.text, planSystem]) assert.doesNotMatch(s, /https?:|api[-_ ]?key|credential|Bearer/i);
  assert.match(planSystem, /keep[\s\S]*edit[\s\S]*remove[\s\S]*add/);
});

test('each op becomes a reviewable change; partial edits keep the other fields', () => {
  const r = parsePlan('```json\n' + reply([
    { op: 'keep', from: '平和' },
    { op: 'edit', from: '喜悦', tags: 'shy smile, white hair', note: '更含蓄' },
    { op: 'edit', from: '愤怒', name: '生闷气', strength: 9 },
    { op: 'remove', from: '悲伤', note: '不符合' },
    { op: 'add', name: '推眼镜', tags: ['adjusting eyewear', 'smug'], emotion: 'smug', strength: 2 },
  ]) + '\n```', ctx());
  assert.equal(r.kept, 1);
  assert.deepEqual(r.dropped, []);
  assert.deepEqual(r.changes.map(c => [c.kind, c.from, c.after?.name ?? null]), [['edit', '喜悦', '喜悦'], ['edit', '愤怒', '生闷气'], ['remove', '悲伤', null], ['add', null, '推眼镜']]);
  assert.deepEqual(r.changes[0].after, { name: '喜悦', tags: 'shy smile', emotion: 'happy', strength: 1 }, 'appearance TAG removed, emotion and strength kept');
  assert.equal(r.changes[1].after.tags, 'angry, frown');
  assert.equal(r.changes[1].after.strength, 5, 'clamped');
  assert.equal(r.changes[3].after.tags, 'adjusting eyewear, smug');
  assert.equal(r.changes[2].note, '不符合');
  // Applying keeps order and the other mode's strength.
  const next = applyChanges(current, r.changes, 'emotion');
  assert.deepEqual(next.map(m => m.name), ['平和', '喜悦', '生闷气', '推眼镜']);
  assert.deepEqual(next[1], { name: '喜悦', tags: 'shy smile', emotion: 'happy', strength: 0.4, defry: 1 });
  assert.deepEqual(next[3], { name: '推眼镜', tags: 'adjusting eyewear, smug', emotion: 'smug', defry: 2 });
  // Undoing a change leaves that entry as it was.
  const undone = r.changes.map((c, i) => i === 2 ? { ...c, on: false } : c);
  assert.deepEqual(applyChanges(current, undone, 'emotion').map(m => m.name), ['平和', '喜悦', '生闷气', '悲伤', '推眼镜']);
  assert.deepEqual(planSummary(current, undone, 'emotion'), { add: 1, edit: 2, remove: 0, total: 5 });
});

test('invalid ops, unknown or repeated originals and bad fields are dropped with reasons; the rest is kept', () => {
  const r = parsePlan(reply([
    'x', { op: 'rename', from: '喜悦' }, { op: 'edit', from: '不存在', tags: 'smile' }, { op: 'remove', from: '悲伤' }, { op: 'edit', from: '悲伤', tags: 'crying' },
    { op: 'add', name: 'a/b', tags: 'smile', emotion: 'happy' }, { op: 'add', name: '发呆', tags: 'blank stare', emotion: 'sleepy' }, { op: 'add', name: '缺表情', tags: 'blank stare' },
    { op: 'add', name: '只外观', tags: 'white hair, Glasses, 微笑', emotion: 'happy' }, { op: 'add', name: '推眼镜', tags: 'adjusting eyewear', emotion: 'smug' },
  ]), ctx());
  assert.deepEqual(r.changes.map(c => c.kind), ['remove', 'add']);
  const why = r.dropped.join('\n');
  assert.equal(r.dropped.length, 8);
  assert.match(why, /第 1 条：不是对象/);
  assert.match(why, /op「rename」无效/);
  assert.match(why, /现有列表里没有「不存在」/);
  assert.match(why, /「悲伤」已被前面的条目处理/);
  assert.match(why, /表情名不能/);
  assert.match(why, /emotion「sleepy」不是官方表情/);
  assert.match(why, /emotion 缺失/);
  assert.match(why, /没有可用的英文表情 TAG/);
  // emotion is only enforced for the emotion tool.
  const img = parsePlan(reply([{ op: 'add', name: '发呆', tags: 'blank stare', emotion: 'sleepy', strength: 2 }]), ctx({ mode: 'img2img' }));
  assert.deepEqual(img.changes[0].after, { name: '发呆', tags: 'blank stare', emotion: 'neutral', strength: 0.9 });
  // An edit that changes nothing counts as keep.
  assert.equal(parsePlan(reply([{ op: 'edit', from: '平和', tags: 'calm, light smile' }]), ctx()).kept, 1);
});

test('non-JSON and empty replies give readable errors', () => {
  assert.throws(() => parsePlan('抱歉，我无法完成', ctx()), /没有返回可解析的 JSON/);
  assert.throws(() => parsePlan('{"plan":[]}', ctx()), /没有 items 数组/);
  assert.throws(() => parsePlan(reply([{ op: 'add', name: 'x' }]), ctx({ mode: 'img2img' })), /方案里没有可用的条目：第 1 条（add）：没有可用的英文表情 TAG/);
});

test('strength clamps to the mode; clashing names get suffixes; removed names are free again', () => {
  assert.deepEqual([clampStrength('emotion', 9), clampStrength('emotion', -1), clampStrength('emotion', 2.4)], [5, 0, 2]);
  assert.deepEqual([clampStrength('img2img', 2), clampStrength('img2img', 0), clampStrength('img2img', 0.33)], [0.9, 0.1, 0.35]);
  assert.deepEqual([clampStrength('seed', 0.5), clampStrength('img2img', '0.5')], [null, null]);
  const r = parsePlan(reply([
    { op: 'add', name: '喜悦', tags: 'grin', emotion: 'happy' }, { op: 'edit', from: '平和', name: '愤怒' },
    { op: 'remove', from: '悲伤' }, { op: 'add', name: '悲伤', tags: 'teary eyes', emotion: 'sad' },
  ]), ctx());
  assert.deepEqual(r.changes.map(c => c.after?.name ?? c.from), ['愤怒2', '悲伤', '喜悦2', '悲伤']);
  assert.match(r.notes.join('\n'), /「喜悦」与已有表情重名，改为「喜悦2」/);
  assert.match(r.notes.join('\n'), /不在建议的 6–16 条内/);
  assert.equal(freeMoodName('一'.repeat(24), ['一'.repeat(24)]), '一'.repeat(23) + '2');
  assert.equal(planItemProblem({ name: 'x', tags: ' ', emotion: 'happy', strength: null }, 'seed'), '缺少表情 TAG');
});

test('review edits are re-checked on the resulting list, including originals that disappeared', () => {
  const r = parsePlan(reply([{ op: 'add', name: '推眼镜', tags: 'adjusting eyewear', emotion: 'smug' }, { op: 'edit', from: '愤怒', tags: 'pout' }]), ctx());
  const renamed = r.changes.map(c => c.kind === 'add' ? { ...c, after: { ...c.after, name: '喜悦' } } : c);
  assert.deepEqual(changeProblems(current, renamed, 'emotion'), ['', '表情「喜悦」已存在']);
  assert.deepEqual(changeProblems(current, renamed.map(c => ({ ...c, on: false })), 'emotion'), ['', '']);
  const gone = current.filter(m => m.name !== '愤怒');
  assert.deepEqual(changeProblems(gone, r.changes, 'emotion'), ['原表情「愤怒」已不在列表里', '']);
  assert.deepEqual(applyChanges(gone, r.changes, 'emotion').map(m => m.name), ['平和', '喜悦', '悲伤', '推眼镜']);
});

test('plan.json round-trips with status, base and changes but no connection address or key', () => {
  const changes = parsePlan(reply([{ op: 'edit', from: '喜悦', tags: 'grin', note: '理由' }, { op: 'remove', from: '悲伤' }, { op: 'add', name: '推眼镜', tags: 'adjusting eyewear', emotion: 'smug', strength: 2 }]), ctx()).changes;
  const plan = { character: { id: 'shiratori', name: '白鸟' }, createdAt: '2026-12-03T00:00:00.000Z', connection: '我的 OpenAI', model: 'gpt-test', mode: 'emotion',
    status: 'pending', base: current.map(m => m.name), changes: changes.map((c, i) => i === 1 ? { ...c, on: false } : c) };
  const text = serializePlan(plan), data = JSON.parse(text);
  assert.equal(planPath('characters/shiratori'), 'characters/shiratori/expressions/plan.json');
  assert.equal(data.schema, PLAN_SCHEMA);
  assert.deepEqual(data.changes.map(c => c.op), ['edit', 'remove', 'add']);
  assert.doesNotMatch(text, /https?:|baseUrl|key|credential/i);
  assert.deepEqual(readPlan(text, 'shiratori'), plan);
  assert.equal(readPlan(serializePlan({ ...plan, status: 'applied' }), 'shiratori').status, 'applied');
  assert.throws(() => readPlan(text, 'other'), /属于其他角色/);
  assert.throws(() => readPlan('{', 'shiratori'), /不是有效的 JSON/);
  assert.throws(() => readPlan(JSON.stringify({ ...data, status: 'x' }), 'shiratori'), /status/);
});

test('autosave: immediate saves write at once, review edits coalesce into one later write, writes never overlap', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const writes = [], gate = []; let active = 0, overlap = false;
    const saver = createSaver(async text => { active++; overlap ||= active > 1; writes.push(text); await new Promise(r => gate.push(r)); active--; }, { delay: 800 });
    const first = saver.now('parsed');
    await Promise.resolve(); await Promise.resolve();
    assert.deepEqual(writes, ['parsed'], 'written right after parsing');
    saver.later('edit 1'); saver.later('edit 2'); saver.later('edit 3');
    assert.equal(saver.scheduled, true);
    mock.timers.tick(799);
    assert.deepEqual(writes, ['parsed']);
    mock.timers.tick(1);
    gate.shift()(); await first;
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.deepEqual(writes, ['parsed', 'edit 3'], 'only the newest edit, after the previous write finished');
    saver.later('edit 4');
    const applied = saver.now('applied');
    gate.shift()();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    gate.shift()(); await applied;
    mock.timers.tick(1000);
    assert.deepEqual(writes, ['parsed', 'edit 3', 'applied'], 'apply replaces a scheduled edit save');
    assert.equal(overlap, false);
    saver.later('dropped'); saver.cancel(); mock.timers.tick(1000); await saver.flush();
    assert.equal(writes.length, 3);
    const failures = [], failing = createSaver(async () => { throw new Error('只读'); }, { failed: e => failures.push(e.message) });
    await failing.now('x');
    assert.deepEqual(failures, ['只读']);
  } finally { mock.timers.reset(); }
});
