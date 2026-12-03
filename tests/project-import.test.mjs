import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { IMPORT_LIMITS, parseCardFile, parseCardJson, parseWorldBook, parseWorldBookFile } from '../src/bridge/project/st-card.ts';
import { BRIEF_LIMIT, briefOf, characterId, characterImport, entryFileName, folderName, loreFiles, nextFree, profileOf } from '../src/bridge/project/st-import.ts';

// Synthetic cards only: a 1×1 PNG with text chunks built here; no real character card is used or committed.
const table = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = bytes => { let c = 0xffffffff; for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
const text = (key, value) => chunk('tEXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0]), Buffer.from(value, 'latin1')]));
const itext = (key, value) => chunk('iTXt', Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(value, 'utf8')]));
const b64 = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
function png(...extra) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...extra,
    chunk('IDAT', deflateSync(Buffer.from([0, 255, 255, 255, 255]))), chunk('IEND', Buffer.alloc(0))], { type: 'image/png' });
}
const json = value => new Blob([JSON.stringify(value)], { type: 'application/json' });
const v2 = (data) => ({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: '雪见', description: '', personality: '', scenario: '', first_mes: '', mes_example: '', ...data } });
const v3 = (data) => ({ spec: 'chara_card_v3', spec_version: '3.0', data: { name: '雪见', ...data } });

test('PNG cards: chara (V2) and ccv3 (V3), ccv3 wins when both exist; the portrait is the original bytes', async () => {
  const chara = png(text('chara', b64(v2({ description: '来自 chara' }))));
  const a = await parseCardFile(chara);
  assert.deepEqual([a.card.spec, a.card.name, a.card.description], ['chara_card_v2', '雪见', '来自 chara']);
  assert.deepEqual(new Uint8Array(await a.portrait.arrayBuffer()), new Uint8Array(await chara.arrayBuffer()));
  const v3only = await parseCardFile(png(itext('ccv3', b64(v3({ nickname: '小雪', description: '来自 ccv3' })))));
  assert.deepEqual([v3only.card.spec, v3only.card.nickname, v3only.card.description], ['chara_card_v3', '小雪', '来自 ccv3']);
  const both = await parseCardFile(png(text('chara', b64(v2({ description: '旧' }))), text('ccv3', b64(v3({ description: '新' })))));
  assert.deepEqual([both.card.spec, both.card.description], ['chara_card_v3', '新']);
  // V1 JSON inside a chara chunk is accepted too.
  assert.equal((await parseCardFile(png(text('chara', b64({ name: '旧卡', description: 'v1' }))))).card.spec, 'chara_card_v1');
  await assert.rejects(parseCardFile(png(text('Comment', '{}'))), /没有角色卡数据/);
  await assert.rejects(parseCardFile(png(text('chara', '***'))), /base64|JSON/);
  await assert.rejects(parseCardFile(png(text('chara', Buffer.from('not json').toString('base64')))), /不是有效的 JSON/);
});

test('JSON cards V1/V2/V3 normalise to the same fields; world books and junk are rejected', async () => {
  const v1 = (await parseCardFile(json({ name: '老卡', description: 'd', personality: 'p', scenario: 's', first_mes: 'hi {{user}}', mes_example: '<START>', creatorcomment: '作者注', tags: ['a', 'b'] }))).card;
  assert.deepEqual([v1.spec, v1.first_mes, v1.creator_notes, v1.tags, v1.alternate_greetings], ['chara_card_v1', 'hi {{user}}', '作者注', ['a', 'b'], []]);
  const full = parseCardJson(v2({ creator_notes: '注', system_prompt: 'sys', post_history_instructions: 'post', alternate_greetings: ['g1', ' ', 'g2'],
    tags: ['x'], creator: 'me', character_version: '1.2', extensions: { depth_prompt: { prompt: '深度', depth: 4 } } }));
  assert.deepEqual([full.spec, full.system_prompt, full.post_history_instructions, full.alternate_greetings, full.depth_prompt, full.creator, full.character_version],
    ['chara_card_v2', 'sys', 'post', ['g1', 'g2'], '深度', 'me', '1.2']);
  // A V2 export with the V1 mirror on top reads data, not the mirror.
  assert.equal(parseCardJson({ ...v2({ name: '新名' }), name: '旧名' }).name, '新名');
  const third = parseCardJson(v3({ nickname: '小雪', group_only_greetings: ['群'] }));
  assert.deepEqual([third.spec, third.nickname, third.group_only_greetings], ['chara_card_v3', '小雪', ['群']]);
  assert.throws(() => parseCardJson({ spec: 'chara_card_v2' }), /缺少 data/);
  assert.throws(() => parseCardJson(v2({ name: ' ' })), /缺少名称/);
  assert.throws(() => parseCardJson({ entries: {} }), /这是世界书/);
  assert.throws(() => parseCardJson([]), /JSON 对象/);
  await assert.rejects(parseCardFile(new Blob(['{oops'])), /不是有效的 JSON/);
  await assert.rejects(parseCardFile(new Blob([new Uint8Array([0xff, 0xfe, 0x00])])), /不是 UTF-8/);
});

test('size limits: oversized cards and world books are refused before parsing', async () => {
  const big = n => new Blob([new Uint8Array(n)]);
  await assert.rejects(parseCardFile(big(IMPORT_LIMITS.jsonCard + 1)), /超过 5 MiB/);
  const head = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  await assert.rejects(parseCardFile(new Blob([head, new Uint8Array(IMPORT_LIMITS.pngCard)])), /超过 20 MiB/);
  await assert.rejects(parseWorldBookFile(big(IMPORT_LIMITS.worldBook + 1), 'x'), /超过 10 MiB/);
  assert.throws(() => parseWorldBook({ entries: Array.from({ length: IMPORT_LIMITS.entries + 1 }, () => ({})) }, 'x'), /超过 500 条/);
});

test('world books: object and array entries, ST and character_book field names', async () => {
  const st = { entries: { 0: { uid: 0, key: ['城门', '北门'], keysecondary: ['夜'], comment: '城门', content: '城门在北。', disable: false, order: 100, constant: true },
    1: { uid: 1, key: 'a, b', comment: '', content: 'x', disable: true, order: 5 } } };
  const book = await parseWorldBookFile(json(st), '王都');
  assert.equal(book.name, '王都');
  assert.deepEqual(book.entries, [
    { title: '城门', keys: ['城门', '北门'], secondary: ['夜'], content: '城门在北。', disabled: false, constant: true, order: 100 },
    { title: 'a', keys: ['a', 'b'], secondary: [], content: 'x', disabled: true, constant: false, order: 5 }]);
  const card = parseWorldBook({ name: '卡内书', entries: [{ keys: ['k'], secondary_keys: ['s'], name: '名', content: 'c', enabled: false, insertion_order: 7 }] }, 'fallback');
  assert.deepEqual([card.name, card.entries[0]], ['卡内书', { title: '名', keys: ['k'], secondary: ['s'], content: 'c', disabled: true, constant: false, order: 7 }]);
  assert.throws(() => parseWorldBook({ entries: 3 }, 'x'), /entries/);
  assert.throws(() => parseWorldBook({ entries: [1] }, 'x'), /第 1 条不是对象/);
  await assert.rejects(parseWorldBookFile(json(v2({})), 'x'), /这是角色卡/);
  const files = loreFiles(book, 'lore/王都', '世界书文件「王都.json」');
  assert.deepEqual(files.map(f => f.path), ['lore/王都/001-城门.md', 'lore/王都/002-a.md', 'lore/王都/index.md']);
  assert.equal(files[0].value, '# 城门\n\n- 关键词：城门、北门\n- 次关键词：夜\n- 禁用：否\n- 顺序：100\n- 常驻：是\n\n---\n\n城门在北。\n');
  assert.match(files[1].value, /- 次关键词：（无）\n- 禁用：是\n- 顺序：5\n\n---/);
  assert.match(files[2].value, /^# 王都\n\n来源：世界书文件「王都\.json」。共 2 条/);
  assert.match(files[2].value, /- 002-a\.md · a · 关键词：a、b · 已禁用/);
  assert.equal(entryFileName({ title: '../a:b*?', keys: [] }, 9), '010-a-b--.md');
  assert.equal(entryFileName({ title: '', keys: [] }, 0), '001-条目.md');
});

test('char_id and folder names: CJK kept, unsafe characters replaced, stable, never hidden; suffixes for duplicates', () => {
  assert.equal(characterId('雪见'), '雪见');
  assert.equal(characterId('  Alice / Bob: "v2"  '), 'Alice - Bob- -v2-');
  assert.equal(characterId('...hidden'), 'hidden');
  assert.equal(characterId('CON'), 'CON-');
  assert.equal(characterId('?*'), 'character');
  assert.equal(characterId('a\u0000b\nc'), 'a-b-c');
  assert.equal([...characterId('长'.repeat(80))].length, 48);
  assert.equal(characterId('雪见'), characterId('雪见'));
  assert.equal(folderName('', '世界书'), '世界书');
  assert.equal(nextFree('雪见', c => c === '雪见-2'), '雪见-3');
});

test('character import files: char.json fields, brief rule, profile sections, embedded book, portrait only for PNG', () => {
  const card = parseCardJson(v3({ nickname: '小雪', description: `第一段  有\n换行。\n\n第二段`, personality: '冷静', scenario: '雪山', first_mes: '你好，{{user}}。我是{{char}}。',
    alternate_greetings: ['甲', '乙', '丙', '丁'], group_only_greetings: ['群'], mes_example: '<START>\n{{user}}: 嗨', creator_notes: '',
    system_prompt: 'sys', post_history_instructions: 'post', tags: ['冰', '雪'], creator: 'synthetic', character_version: '1',
    character_book: { entries: [{ keys: ['雪山'], content: '终年积雪。', comment: '雪山' }] } }));
  assert.equal(briefOf(card), '第一段 有 换行。');
  assert.equal(briefOf({ creator_notes: ' 注释优先 \n\n其余', description: '描述' }), '注释优先');
  const long = briefOf({ creator_notes: '字'.repeat(300), description: '' });
  assert.equal([...long].length, BRIEF_LIMIT); assert.ok(long.endsWith('…'));
  const plan = characterImport(card, null, { characters: 'cast', lore: 'world' }, '雪见', 't0');
  assert.deepEqual([plan.dir, plan.lore], ['cast/雪见', 'world/雪见-世界书']);
  assert.deepEqual(plan.files.map(f => f.path), ['cast/雪见/brief.md', 'cast/雪见/profile.md', 'world/雪见-世界书/001-雪山.md', 'world/雪见-世界书/index.md']);
  assert.deepEqual(JSON.parse(plan.manifest(null)), { name: '雪见', aliases: ['小雪'], brief_file: 'brief.md', profile: 'profile.md',
    source: { kind: 'st-card', spec: 'chara_card_v3', imported_at: 't0' } });
  const profile = plan.files[1].value;
  for (const part of ['# 雪见', '来源：SillyTavern 角色卡（chara_card_v3） · 创建者：synthetic · 版本：1', '内嵌世界书已导入 world/雪见-世界书/（1 条）', '## 描述', '## 性格\n\n冷静',
    '## 场景\n\n雪山', '## 开场白\n\n你好，{{user}}。我是{{char}}。', '## 备用开场白\n\n共 4 条，下列前 3 条，其余请查看原卡。', '### 备用开场白 3\n\n丙',
    '## 群聊开场白\n\n共 1 条，未收录', '## 示例对话\n\n<START>\n{{user}}: 嗨', '## 系统提示\n\nsys', '## 历史后指令（post_history）\n\npost', '## 标签\n\n冰、雪'])
    assert.ok(profile.includes(part), part);
  assert.ok(!profile.includes('丁') && !profile.includes('## 作者备注'), 'fourth greeting and empty sections are left out');
  // Overwrite keeps non-imported fields (TAG, refs) and drops an inline brief that would shadow brief.md.
  const merged = JSON.parse(plan.manifest(JSON.stringify({ name: '旧', brief: '旧简介', tags: { prompt: 'silver hair' }, refs: [{ file: 'extra/a.png' }] })));
  assert.deepEqual([merged.name, merged.brief, merged.brief_file, merged.tags, merged.refs.length], ['雪见', undefined, 'brief.md', { prompt: 'silver hair' }, 1]);
  assert.equal(JSON.parse(plan.manifest('{broken')).name, '雪见');
  const withPortrait = characterImport(parseCardJson(v2({})), new Blob(['png']), { characters: 'characters', lore: 'lore' }, '雪见', 't');
  assert.deepEqual(withPortrait.files.map(f => f.path), ['characters/雪见/profile.md', 'characters/雪见/portrait.png']);
  assert.equal(JSON.parse(withPortrait.manifest(null)).portrait, 'portrait.png');
  assert.equal(JSON.parse(withPortrait.manifest(null)).brief_file, undefined, 'no brief.md without notes or description');
  assert.equal(profileOf(parseCardJson(v2({})), null), '# 雪见\n\n来源：SillyTavern 角色卡（chara_card_v2）\n');
});
