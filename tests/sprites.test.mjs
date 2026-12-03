import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_MOOD, COMPOSITION, DEFAULT_MOODS, DEFAULT_NEGATIVE, MOOD_EMOTION, MOOD_TAGS, buildSpritePrompt, builtinMood, dnaFromTags, dnaProblem, moodNameProblem, variantSeed } from '../src/sprites/dna.ts';
import { EXPRESSIONS_SCHEMA, baseFiles, batchNameProblem, cutoutFiles, defaultBatchName, expressionFiles, mergeExpressions, spriteDirectory, variantFiles } from '../src/sprites/batch.ts';
import { DEFAULT_CUTOUT, cutoutProblem, removeBackground } from '../src/sprites/cutout.ts';
import { directorEmotions } from '../src/domain/director-tools.ts';
import { writableProjectPath } from '../src/bridge/project/paths.ts';
import { variantMode } from '../src/sprites/variant-mode.ts';
import { parseProjectTags } from '../src/bridge/project/model.ts';

const tags = parseProjectTags({ prompt: '1girl, silver hair, red eyes', negative: '', outfits: [
  { id: 'uniform', label: '制服', prompt: 'uniform, red cape, silver hair', negative: 'armor' },
  { id: 'casual', label: '便服', prompt: 'hoodie' },
] });

test('DNA fixes common TAG plus exactly one outfit, the ST-GaL composition and default negative', () => {
  const dna = dnaFromTags(tags, 'uniform', 42);
  assert.deepEqual(dna, { appearance: '1girl, silver hair, red eyes, uniform, red cape, silver hair', composition: COMPOSITION, negative: 'armor', seed: 42, width: 832, height: 1216 });
  assert.equal(dnaFromTags(tags, '', 1).appearance, '1girl, silver hair, red eyes');
  assert.equal(dnaFromTags(tags, 'casual', 1).negative, DEFAULT_NEGATIVE);
  assert.throws(() => dnaFromTags(tags, 'missing', 1), /服装已不存在/);
  // Appearance, then mood, then composition; duplicates and full-width commas collapse.
  assert.equal(buildSpritePrompt({ appearance: dna.appearance + '，solo', composition: dna.composition }, BASE_MOOD),
    '1girl, silver hair, red eyes, uniform, red cape, solo, calm, light smile, closed mouth, standing, cowboy shot, looking at viewer, simple background, white background');
  assert.equal(MOOD_TAGS[BASE_MOOD], 'calm, light smile, closed mouth');
  assert.equal(COMPOSITION, 'solo, standing, cowboy shot, looking at viewer, simple background, white background');
});

test('rerolls offset the DNA seed like ST-GaL and keep 0 as a valid seed', () => {
  assert.equal(variantSeed(100, 0), 100);
  assert.equal(variantSeed(100, 2), 100 + 2 * 7919);
  assert.equal(variantSeed(4294967294, 1), (4294967294 + 7919) % 4294967295);
  assert.equal(variantSeed(0, 0), 0);
  assert.equal(dnaProblem({ ...dnaFromTags(tags, '', 0) }), '');
  assert.match(dnaProblem({ ...dnaFromTags(tags, '', 0), appearance: ' , ' }), /外观标签为空/);
  assert.match(dnaProblem({ ...dnaFromTags(tags, '', 4294967295) }), /种子/);
  assert.match(dnaProblem({ ...dnaFromTags(tags, '', 1), width: 830 }), /64 的倍数/);
});

test('batch directories default to date-time, accept renames and stay inside assets/sprites/<char_id>/', () => {
  assert.equal(defaultBatchName(new Date(2026, 11, 3, 9, 5, 7)), '20261203-090507');
  assert.equal(batchNameProblem('第一轮 草稿'), '');
  for (const bad of ['', '   ', '.hidden', 'a/b', 'a\\b', '..', 'x:y', 'x'.repeat(65)]) assert.notEqual(batchNameProblem(bad), '', bad);
  const dir = spriteDirectory('guard', ' 第一轮 ');
  assert.equal(dir, 'assets/sprites/guard/第一轮');
  assert.deepEqual(baseFiles(dir, 0), { image: 'assets/sprites/guard/第一轮/base-0.png', recipe: 'assets/sprites/guard/第一轮/base-0.png.json' });
  assert.throws(() => spriteDirectory('../x', 'b'), /角色 ID 无效/);
  assert.throws(() => spriteDirectory('guard', '../b'), /批次名/);
});

test('difference mode follows the connection catalog: emotion tool, then img2img, then seed', () => {
  const model = (connection, extra) => ({ connection, provider: 'novelai', operations: ['generate'], tools: [], ...extra });
  const official = model('nai', { profileId: 'nai-official-v1', operations: ['generate', 'edit'], tools: ['img2img', 'upscale', 'director'] });
  // NAI 兼容代理: generate-image and img2img only; /ai/augment-image is 404.
  const img2img = model('gw', { profileId: 'koma-standard-v1', operations: ['generate', 'edit'], tools: ['img2img'] });
  const plain = model('plain', { profileId: 'koma-standard-v1' });
  const models = [official, img2img, plain];
  assert.equal(variantMode(models, 'nai'), 'emotion');
  assert.equal(variantMode(models, 'gw'), 'img2img');
  assert.equal(variantMode(models, 'plain'), 'seed');
  // A gateway that merely lists "director" is not the official Director Tools protocol.
  assert.equal(variantMode([model('gw', { profileId: 'koma-standard-v1', tools: ['director'] })], 'gw'), 'seed');
});

test('difference moods: every ST-GaL mood maps to an official emotion, custom names stay file-safe', () => {
  const official = new Set(directorEmotions.map(([id]) => id));
  assert.deepEqual(Object.keys(MOOD_EMOTION).sort(), Object.keys(MOOD_TAGS).sort());
  for (const emotion of Object.values(MOOD_EMOTION)) assert.ok(official.has(emotion), emotion);
  assert.ok(!DEFAULT_MOODS.includes(BASE_MOOD) && DEFAULT_MOODS.every(m => m in MOOD_TAGS));
  assert.deepEqual(builtinMood('喜悦'), { name: '喜悦', tags: 'smile, happy, open mouth', emotion: 'happy' });
  // Only the mood words change between differences.
  const dna = dnaFromTags(tags, 'uniform', 7);
  assert.equal(buildSpritePrompt(dna, { tags: 'sleepy, half-closed eyes' }),
    '1girl, silver hair, red eyes, uniform, red cape, sleepy, half-closed eyes, solo, standing, cowboy shot, looking at viewer, simple background, white background');
  assert.equal(moodNameProblem('困倦'), '');
  for (const bad of ['', ' ', '.x', 'a/b', 'a:b', 'sprites', 'SPRITES', 'x.json', 'x'.repeat(25)]) assert.notEqual(moodNameProblem(bad), '', bad);
  assert.match(moodNameProblem('喜悦', Object.keys(MOOD_TAGS)), /已存在/);
});

test('local cutout removes only the edge-connected white background and feathers its rim', () => {
  // 12×12 white canvas, a 4×4 dark subject in the middle, an enclosed white hole inside a ring on the right.
  const w = 12, h = 12, data = new Uint8ClampedArray(w * h * 4).fill(255);
  const paint = (x, y, rgb) => { const i = (y * w + x) * 4; data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; };
  for (let y = 4; y < 8; y++) for (let x = 2; x < 6; x++) paint(x, y, [40, 30, 90]);
  for (let y = 3; y < 8; y++) for (let x = 7; x < 10; x++) if (!(x === 8 && y === 5)) paint(x, y, [40, 30, 90]);
  paint(1, 5, [235, 235, 235]); // near-white rim pixel touching the subject
  const alpha = (x, y) => data[(y * w + x) * 4 + 3];
  const removed = removeBackground(data, w, h, { tolerance: 40, feather: true });
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(1, 5), 0, 'near-white within tolerance is background');
  assert.equal(alpha(3, 5), 255, 'subject stays opaque');
  assert.equal(alpha(8, 5), 255, 'white enclosed by the subject is not edge-connected and stays');
  assert.equal(removed, w * h - 16 - 14 - 1);
  // A rim pixel close to white becomes partly transparent with feathering, opaque without.
  const rim = () => { const d = new Uint8ClampedArray(w * h * 4).fill(255); for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) { const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = x === 4 ? 215 : 20; } return d; };
  const soft = rim(); removeBackground(soft, w, h, DEFAULT_CUTOUT);
  const hard = rim(); removeBackground(hard, w, h, { tolerance: 40, feather: false });
  const a = (d, x, y) => d[(y * w + x) * 4 + 3];
  assert.ok(a(soft, 4, 5) > 0 && a(soft, 4, 5) < 255, `feathered alpha ${a(soft, 4, 5)}`);
  assert.equal(a(soft, 6, 5), 255);
  assert.equal(a(hard, 4, 5), 255);
  // A higher threshold eats the light-grey rim entirely.
  const wide = rim(); removeBackground(wide, w, h, { tolerance: 160, feather: false });
  assert.equal(a(wide, 4, 5), 0);
  assert.throws(() => removeBackground(new Uint8ClampedArray(8), 3, 3), /尺寸不符/);
  assert.equal(cutoutProblem({ tolerance: 40, feather: true }), '');
  assert.match(cutoutProblem({ tolerance: 0, feather: true }), /阈值/);
});

test('difference, cutout and expressions files; the registry merges slots and refuses a broken file', () => {
  const dir = spriteDirectory('guard', '第一轮');
  assert.deepEqual(variantFiles(dir, '喜悦', 9), { image: `${dir}/喜悦-9.png`, recipe: `${dir}/喜悦-9.png.json` });
  assert.deepEqual(cutoutFiles(`${dir}/喜悦-9.png`, { tolerance: 40, feather: true }), { image: `${dir}/喜悦-9-cutout-40.png`, recipe: `${dir}/喜悦-9-cutout-40.png.json` });
  assert.equal(cutoutFiles(`${dir}/base-9.png`, { tolerance: 60, feather: false }).image, `${dir}/base-9-cutout-60-hard.png`);
  assert.deepEqual(expressionFiles('characters/guard', '喜悦'), { image: 'characters/guard/expressions/喜悦.png', registry: 'characters/guard/expressions/sprites.json' });
  const entry = (file, batch) => ({ file, source: null, recipe: null, batch, transparent: false, updated_at: 't' });
  const first = JSON.parse(mergeExpressions(null, 'guard', { 喜悦: entry('喜悦.png', 'a') }));
  assert.deepEqual(first, { schema: EXPRESSIONS_SCHEMA, character: 'guard', expressions: { 喜悦: entry('喜悦.png', 'a') } });
  const kept = JSON.parse(mergeExpressions(JSON.stringify({ ...first, note: '外部字段' }), 'guard', { 喜悦: entry('喜悦.png', 'b'), 悲伤: entry('悲伤.png', 'b') }));
  assert.equal(kept.note, '外部字段');
  assert.deepEqual(Object.keys(kept.expressions), ['喜悦', '悲伤']);
  assert.equal(kept.expressions.喜悦.batch, 'b');
  assert.throws(() => mergeExpressions('{oops', 'guard', {}), /不是有效 JSON/);
  assert.throws(() => mergeExpressions('[]', 'guard', {}), /JSON 对象/);
  assert.throws(() => mergeExpressions(JSON.stringify({ schema: 'other' }), 'guard', {}), /schema/);
  assert.throws(() => mergeExpressions(JSON.stringify({ expressions: [] }), 'guard', {}), /expressions/);
});

test('project writes are limited to assets/ and a character expressions/ directory', () => {
  for (const ok of ['assets/sprites/guard/b/x.png', 'characters/guard/expressions/喜悦.png', 'characters/guard/expressions/sprites.json'])
    assert.doesNotThrow(() => writableProjectPath(ok), ok);
  assert.doesNotThrow(() => writableProjectPath('cast/people/guard/expressions/a.png', 'cast/people'));
  for (const bad of ['assets', 'characters/guard/char.json', 'characters/guard/expressions/sub/a.png', 'characters/expressions/a.png',
    'refs/x.png', 'state.live.json', 'characters/guard/expressions/.hidden.png', 'characters/../x/expressions/a.png'])
    assert.throws(() => writableProjectPath(bad), undefined, bad);
  assert.throws(() => writableProjectPath('characters/guard/expressions/a.png', 'cast'));
});
