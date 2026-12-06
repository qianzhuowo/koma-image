import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionDifference } from '../src/ask/connection-hint.ts';
import { refillFields, recipeReferenceIds, unsavedBoardEdits, referenceLabel } from '../src/domain/refill.ts';
import { DEFAULTS, boardForm, prepareDrawingFields } from '../src/domain/drawing.ts';

const connections = [{ id: 'a', name: '推理甲' }, { id: 'b', name: '推理乙' }];
const picks = id => ({ a: ['m-1'], b: ['m-2', 'm-3'] })[id] ?? [];

test('同名同模型不提示，未记录连接也不提示', () => {
  assert.equal(connectionDifference({ name: '推理甲', model: 'm-1' }, { name: '推理甲', model: 'm-1' }, connections, picks), null);
  assert.equal(connectionDifference(null, { name: '推理甲', model: 'm-1' }, connections, picks), null);
  assert.equal(connectionDifference({ name: '', model: '' }, { name: '推理甲', model: 'm-1' }, connections, picks), null);
});
test('模型不同：找到连接且模型在其选用列表里才可切换', () => {
  assert.deepEqual(connectionDifference({ name: '推理乙', model: 'm-3' }, { name: '推理甲', model: 'm-1' }, connections, picks),
    { name: '推理乙', model: 'm-3', target: { connectionId: 'b', model: 'm-3' }, reason: null });
  assert.deepEqual(connectionDifference({ name: '推理甲', model: 'm-9' }, { name: '推理甲', model: 'm-1' }, connections, picks),
    { name: '推理甲', model: 'm-9', target: null, reason: 'model' });
});
test('连接不存在或重名：只说明，不给切换目标', () => {
  assert.deepEqual(connectionDifference({ name: '已删除', model: 'm-1' }, { name: '推理甲', model: 'm-1' }, connections, picks),
    { name: '已删除', model: 'm-1', target: null, reason: 'connection' });
  const twins = [...connections, { id: 'c', name: '推理乙' }];
  assert.equal(connectionDifference({ name: '推理乙', model: 'm-2' }, { name: '推理甲', model: 'm-1' }, twins, picks).reason, 'connection');
});

const sha = c => c.repeat(64);
const recipe = {
  tool: 'generate', prompt: 'final, 1girl', basePrompt: '1girl', negative_prompt: 'final bad', baseNegative: 'bad', model: 'nai-diffusion-4-5-full', modelName: 'NAI 4.5',
  sampler: 'k_euler', steps: 28, width: 832, height: 1216, scale: 5, seed: 1234, batchCount: 1,
  localCharacters: [{ id: 'c1', on: true, prompt: 'girl', negative: '', centers: [] }], placement: 'auto',
  naiReferences: { active: 'vibe', normalize: false, vibe: [{ id: 'v1', assetId: sha('a') }, { id: 'v2', assetId: sha('b') }], precise: [{ id: 'p1', assetId: sha('c') }] },
};
const models = [{ id: 'nai-diffusion-4-5-full', name: 'NAI 4.5', connection: 'x', profileId: 'nai-official-v1' }];

test('配方映射到表单：提示词、负面、模型、采样、步数、尺寸、种子、角色、参考图', () => {
  const { fields, missing } = refillFields(recipe, () => true);
  assert.deepEqual(missing, []);
  const { changes } = prepareDrawingFields(fields, models, ['k_euler']);
  assert.equal(changes.prompt, '1girl'); assert.equal(changes.negative, 'bad');
  assert.equal(changes.model, 'nai-diffusion-4-5-full'); assert.equal(changes.sampler, 'k_euler');
  assert.equal(changes.steps, 28); assert.equal(changes.width, 832); assert.equal(changes.height, 1216); assert.equal(String(changes.seed), '1234');
  assert.equal(changes.characters.length, 1); assert.equal(changes.characters[0].prompt, 'girl');
  assert.deepEqual(changes.naiReferences.vibe.map(r => r.id), ['v1', 'v2']);
  assert.deepEqual(recipeReferenceIds(recipe).map(r => r.kind), ['vibe', 'vibe', 'precise']);
});
test('模型不在当前连接：其他参数照常回填', () => {
  const { fields } = refillFields(recipe, () => true);
  const { changes } = prepareDrawingFields(fields, [], ['k_euler']);
  assert.equal('model' in changes, false);
  assert.equal(changes.prompt, '1girl'); assert.equal(changes.steps, 28);
});
test('参考图缺失：跳过并列出，空掉的列表不再是当前类型', () => {
  const { fields, missing } = refillFields(recipe, id => id === sha('c'));
  assert.deepEqual(missing, [{ kind: 'vibe', index: 1 }, { kind: 'vibe', index: 2 }]);
  assert.deepEqual(missing.map(referenceLabel), ['Vibe 第 1 张', 'Vibe 第 2 张']);
  assert.equal(fields.naiReferences.vibe.length, 0); assert.equal(fields.naiReferences.precise.length, 1);
  assert.equal(fields.naiReferences.active, null);
});
test('未生成改动判定', () => {
  const empty = boardForm({ ...DEFAULTS, characters: [] });
  assert.equal(unsavedBoardEdits(empty, null), false);
  assert.equal(unsavedBoardEdits({ ...empty, prompt: 'x' }, null), true);
  const generated = prepareDrawingFields(refillFields(recipe, () => true).fields, models, ['k_euler']).changes;
  const same = { ...empty, ...structuredClone(generated) };
  assert.equal(unsavedBoardEdits(same, generated), false);
  assert.equal(unsavedBoardEdits({ ...same, seed: '99' }, generated), false);
  assert.equal(unsavedBoardEdits({ ...same, steps: 30 }, generated), true);
});
