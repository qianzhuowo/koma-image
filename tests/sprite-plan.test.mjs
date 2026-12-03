import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_SCHEMA, clampStrength, freeMoodName, parsePlan, planItemProblem, planMood, planPath, planRequestText, planSystem, readPlan, serializePlan } from '../src/sprites/plan.ts';
import { MOOD_TAGS } from '../src/sprites/dna.ts';
import { directorEmotions } from '../src/domain/director-tools.ts';

const input = { name: '白鸟', aliases: ['小白', ' '], brief: '图书管理员', profile: '安静，喜欢推眼镜。', common: '1girl, white hair, glasses', outfit: { label: '制服', tags: 'school uniform' }, mode: 'emotion' };
const taken = Object.keys(MOOD_TAGS);
const item = (over = {}) => ({ name: '推眼镜', tags: 'adjusting eyewear, light smile', emotion: 'smug', strength: 2, note: '习惯动作', ...over });

test('plan request carries only the listed fields, the official emotions and a truncation note', () => {
  const { text, truncated } = planRequestText(input, 1000);
  const data = JSON.parse(text);
  assert.equal(truncated, false);
  assert.deepEqual(Object.keys(data).sort(), ['appearance', 'character', 'emotions', 'mode']);
  assert.deepEqual(data.character, { name: '白鸟', aliases: ['小白'], brief: '图书管理员', profile: '安静，喜欢推眼镜。' });
  assert.deepEqual(data.appearance, { common: '1girl, white hair, glasses', outfit: { label: '制服', tags: 'school uniform' } });
  assert.equal(data.mode, 'emotion');
  assert.deepEqual(data.emotions.map(e => e.id), directorEmotions.map(([id]) => id));
  const long = planRequestText({ ...input, profile: '长'.repeat(30), outfit: null }, 10), cut = JSON.parse(long.text);
  assert.equal(long.truncated, true);
  assert.equal(cut.character.profile, '长'.repeat(10));
  assert.match(cut.character.profile_truncated, /共 30 字.*前 10 字/);
  assert.deepEqual(cut.appearance, { common: '1girl, white hair, glasses' });
  for (const s of [text, long.text, planSystem]) assert.doesNotMatch(s, /https?:|api[-_ ]?key|credential|Bearer/i);
});

test('valid replies parse, including fenced JSON and bare arrays', () => {
  const reply = '```json\n' + JSON.stringify({ items: [item(), item({ name: '翻书', tags: ['looking down', 'holding book'], emotion: 'thinking', note: undefined })] }) + '\n```';
  const r = parsePlan(reply, { mode: 'emotion', taken, appearance: input.common });
  assert.deepEqual(r.items.map(i => i.name), ['推眼镜', '翻书']);
  assert.equal(r.items[1].tags, 'looking down, holding book');
  assert.deepEqual(r.dropped, []);
  assert.equal(parsePlan(JSON.stringify([item()]), { mode: 'seed', taken, appearance: '' }).items[0].strength, null);
});

test('partial replies keep valid entries and list why the others were dropped', () => {
  const r = parsePlan(JSON.stringify({ items: [item(), 'x', item({ name: 'a/b' }), item({ name: '发呆', emotion: 'sleepy' }), item({ name: '只外观', tags: 'white hair, Glasses, 微笑' }), item({ name: '' })] }),
    { mode: 'emotion', taken, appearance: input.common });
  assert.deepEqual(r.items.map(i => i.name), ['推眼镜']);
  assert.equal(r.dropped.length, 5);
  assert.match(r.dropped.join('\n'), /第 2 条：不是对象/);
  assert.match(r.dropped.join('\n'), /「a\/b」：表情名不能/);
  assert.match(r.dropped.join('\n'), /sleepy」不是官方表情/);
  assert.match(r.dropped.join('\n'), /只外观」：没有可用的英文表情 TAG/);
  const capped = parsePlan(JSON.stringify(Array.from({ length: 12 }, (_, i) => item({ name: `表情${i}` }))), { mode: 'emotion', taken, appearance: '' });
  assert.equal(capped.items.length, 10);
  assert.match(capped.dropped[0], /超过 10 条上限/);
});

test('non-JSON and empty replies give readable errors', () => {
  assert.throws(() => parsePlan('抱歉，我无法完成', { mode: 'emotion', taken, appearance: '' }), /没有返回可解析的 JSON/);
  assert.throws(() => parsePlan('{"plan":[]}', { mode: 'emotion', taken, appearance: '' }), /没有 items 数组/);
  assert.throws(() => parsePlan('{"items":[{"name":"x"}]}', { mode: 'img2img', taken, appearance: '' }), /方案里没有可用的表情：第 1 条「x」：没有可用的英文表情 TAG/);
});

test('strength is clamped to the current mode and emotion is enforced only for the emotion tool', () => {
  assert.equal(clampStrength('emotion', 9), 5);
  assert.equal(clampStrength('emotion', -1), 0);
  assert.equal(clampStrength('emotion', 2.4), 2);
  assert.equal(clampStrength('img2img', 2), 0.9);
  assert.equal(clampStrength('img2img', 0), 0.1);
  assert.equal(clampStrength('img2img', 0.33), 0.35);
  assert.equal(clampStrength('seed', 0.5), null);
  assert.equal(clampStrength('img2img', '0.5'), null);
  const r = parsePlan(JSON.stringify([item({ emotion: 'sleepy', strength: 3 })]), { mode: 'img2img', taken, appearance: '' });
  assert.deepEqual([r.items[0].emotion, r.items[0].strength], ['neutral', 0.9]);
  assert.equal(planItemProblem({ ...r.items[0], emotion: 'sleepy' }, 'emotion'), '表情工具模式需要选择一种官方表情');
  assert.equal(planItemProblem(item({ tags: ' ' }), 'seed'), '缺少表情 TAG');
});

test('names that clash with built-in, custom or earlier entries get a suffix', () => {
  const r = parsePlan(JSON.stringify([item({ name: '喜悦' }), item({ name: '推眼镜' }), item({ name: '推眼镜' })]), { mode: 'emotion', taken: [...taken, '推眼镜'], appearance: '' });
  assert.deepEqual(r.items.map(i => i.name), ['喜悦2', '推眼镜2', '推眼镜3']);
  assert.equal(r.renamed.length, 3);
  assert.match(r.renamed[0], /「喜悦」与已有表情重名，改为「喜悦2」/);
  assert.equal(freeMoodName('一'.repeat(24), ['一'.repeat(24)]), '一'.repeat(23) + '2');
  assert.equal(planItemProblem(item({ name: '喜悦' }), 'emotion', taken), '表情「喜悦」已存在');
});

test('a plan entry becomes the existing custom mood structure with the mode-specific strength', () => {
  assert.deepEqual(planMood(item(), 'emotion'), { name: '推眼镜', tags: 'adjusting eyewear, light smile', emotion: 'smug', defry: 2 });
  assert.deepEqual(planMood(item({ strength: 0.6 }), 'img2img'), { name: '推眼镜', tags: 'adjusting eyewear, light smile', emotion: 'smug', strength: 0.6 });
  assert.deepEqual(planMood(item({ strength: null }), 'seed'), { name: '推眼镜', tags: 'adjusting eyewear, light smile', emotion: 'smug' });
});

test('plan.json round-trips without connection addresses or keys', () => {
  const plan = { character: { id: 'shiratori', name: '白鸟' }, createdAt: '2026-12-03T00:00:00.000Z', connection: '我的 OpenAI', model: 'gpt-test', mode: 'emotion',
    items: [{ ...item(), on: true }, { ...item({ name: '翻书', strength: null, note: '' }), on: false }] };
  const text = serializePlan(plan), data = JSON.parse(text);
  assert.equal(planPath('characters/shiratori'), 'characters/shiratori/expressions/plan.json');
  assert.equal(data.schema, PLAN_SCHEMA);
  assert.deepEqual(Object.keys(data).sort(), ['character', 'connection', 'created_at', 'items', 'mode', 'model', 'schema']);
  assert.doesNotMatch(text, /https?:|baseUrl|key|credential/i);
  assert.deepEqual(readPlan(text, 'shiratori'), plan);
  assert.throws(() => readPlan(text, 'other'), /属于其他角色/);
  assert.throws(() => readPlan('{', 'shiratori'), /不是有效的 JSON/);
  assert.throws(() => readPlan(JSON.stringify({ ...data, schema: 'x' }), 'shiratori'), /schema/);
});
