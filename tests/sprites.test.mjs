import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_MOOD, COMPOSITION, DEFAULT_NEGATIVE, MOOD_TAGS, buildSpritePrompt, dnaFromTags, dnaProblem, variantSeed } from '../src/sprites/dna.ts';
import { baseFiles, batchNameProblem, defaultBatchName, spriteDirectory } from '../src/sprites/batch.ts';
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
