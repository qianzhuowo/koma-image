// 角色资料表单 ↔ 企划文件（纯函数）。表单只改自己的字段，char.json 里其他字段原样保留；
// 简介、档案、TAG 都写回扫描时实际读取的位置（内嵌优先，其次显式路径，再其次约定文件），不在两处同时写。
import type { ProjectWrite } from '../service.ts';
import { parseProjectTags, projectObject } from './model.ts';
import type { ProjectTags } from './model.ts';
import { refPath, writableProjectPath } from './paths.ts';
import { folderName, nextFree } from './st-import.ts';

export const BRIEF_MAX = 160;
export interface OutfitForm { id: string; label: string; prompt: string; negative: string }
export interface CharacterForm { name: string; aliases: string; brief: string; profile: string; prompt: string; negative: string; outfits: OutfitForm[] }

/** Where one field lives. `file` may not exist yet; `pointer` is the char.json key to add when Koma creates it. */
export type Place =
  | { kind: 'inline' }
  | { kind: 'file'; path: string; pointer?: [key: string, value: string] }
  | { kind: 'locked'; reason: string };
export interface CharacterPlaces { brief: Place; profile: Place; tags: Place }
/** Disk state read when the form opened; saving compares every touched file against it. */
export interface CharacterSource {
  dir: string; manifest: Record<string, unknown>; texts: ReadonlyMap<string, string | null>; places: CharacterPlaces;
  /** TAG inline value as read, to keep a string a string and unknown keys in place. */
  tags: unknown; tagsIssue: string;
}

const splitAliases = (text: string) => [...new Set(text.split(/[、，,\n]/).map(s => s.trim()).filter(Boolean))];
export const aliasText = (aliases: readonly string[]) => aliases.join('、');
const chars = (s: string) => [...s].length;

/** Resolve the storage place of brief／profile／TAG the same way scan.ts reads them. */
export function characterPlaces(dir: string, manifest: Record<string, unknown>, exists: (path: string) => boolean, paths: { characters: string; lore: string }): CharacterPlaces {
  const writable = (path: string) => { try { writableProjectPath(path, paths); return true; } catch { return false; } };
  function file(key: string, defaults: string[]): Place {
    if (Object.hasOwn(manifest, key)) {
      const value = manifest[key];
      if (typeof value !== 'string') return { kind: 'locked', reason: `char.json 的 ${key} 不是文件路径，表单不改写` };
      try { refPath(value); } catch { return { kind: 'locked', reason: `char.json 的 ${key} 路径无效，表单不改写` }; }
      const path = `${dir}/${value}`;
      return writable(path) ? { kind: 'file', path } : { kind: 'locked', reason: `存放在 ${path}，表单只改写角色目录下一层的 .md／.txt` };
    }
    const found = defaults.map(name => `${dir}/${name}`).find(exists);
    return found ? { kind: 'file', path: found } : { kind: 'file', path: `${dir}/${defaults[0]}`, pointer: [key, defaults[0]!] };
  }
  const brief: Place = typeof manifest.brief === 'string' ? { kind: 'inline' }
    : manifest.brief !== undefined ? { kind: 'locked', reason: 'char.json 的 brief 不是文本，表单不改写' } : file('brief_file', ['brief.md', 'brief.txt']);
  const profile = file('profile', ['profile.md', 'profile.txt']);
  let tags: Place;
  if (manifest.tags !== undefined) tags = { kind: 'inline' };
  else if (Object.hasOwn(manifest, 'tags_file') || exists(`${dir}/tags.txt`)) tags = file('tags_file', ['tags.txt']);
  else tags = { kind: 'inline' };
  return { brief, profile, tags };
}

/** Form values from what was read. A TAG file is plain text: it only holds the common prompt. */
export function formFromSource(source: CharacterSource, fallbackName: string): CharacterForm {
  const m = source.manifest, text = (p: Place) => p.kind === 'file' ? source.texts.get(p.path) ?? '' : '';
  let tags: ProjectTags = { prompt: '', negative: '', outfits: [] };
  if (!source.tagsIssue) {
    if (source.places.tags.kind === 'inline' && source.tags !== undefined) tags = parseProjectTags(source.tags);
    else if (source.places.tags.kind === 'file') tags = parseProjectTags(text(source.places.tags));
  }
  return { name: typeof m.name === 'string' && m.name.trim() ? m.name : fallbackName,
    aliases: aliasText(Array.isArray(m.aliases) ? m.aliases.filter((a): a is string => typeof a === 'string') : []),
    brief: source.places.brief.kind === 'inline' ? String(m.brief ?? '') : text(source.places.brief),
    profile: text(source.places.profile), prompt: tags.prompt, negative: tags.negative, outfits: tags.outfits.map(o => ({ ...o })) };
}

/** Empty source for a new character in `dir`: everything goes to the conventional files, TAG inline. */
export function newSource(dir: string): CharacterSource {
  return { dir, manifest: {}, texts: new Map(), tagsIssue: '', tags: undefined,
    places: { brief: { kind: 'file', path: `${dir}/brief.md`, pointer: ['brief_file', 'brief.md'] }, profile: { kind: 'file', path: `${dir}/profile.md`, pointer: ['profile', 'profile.md'] }, tags: { kind: 'inline' } } };
}

export function formIssue(form: CharacterForm, places: CharacterPlaces) {
  if (!form.name.trim()) return '名称必填';
  if (chars(form.brief.trim()) > BRIEF_MAX) return `简介最多 ${BRIEF_MAX} 字`;
  if (places.tags.kind === 'file' && (form.negative.trim() || form.outfits.length)) return 'tags.txt 只能保存共同 TAG；负面与服装需改存到 char.json';
  const labels = new Set<string>();
  for (const o of form.outfits) {
    if (!o.label.trim()) return '服装名称必填';
    if (labels.has(o.label.trim())) return `服装名称重复：${o.label.trim()}`;
    labels.add(o.label.trim());
  }
  return '';
}

/** Existing outfit ids stay; a new outfit gets an id from its label, unique within the character. */
export function outfitIds(outfits: readonly OutfitForm[]) {
  const taken = new Set(outfits.map(o => o.id).filter(Boolean));
  return outfits.map(o => {
    if (o.id) return o;
    const base = folderName(o.label, 'outfit', 24).replace(/\s+/g, '-');
    const id = taken.has(base) ? nextFree(base, c => taken.has(c)) : base;
    taken.add(id); return { ...o, id };
  });
}

/** char.json `tags` value, or undefined to drop the key (an empty object is not a valid TAG). */
export function tagsValue(form: CharacterForm, original: unknown): unknown {
  const outfits = outfitIds(form.outfits);
  if (!form.prompt.trim() && !form.negative.trim() && !outfits.length) return undefined;
  if (typeof original === 'string' && !form.negative.trim() && !outfits.length) return form.prompt;
  const old = projectObject(original), oldOutfits = Array.isArray(old.outfits) ? old.outfits.map(projectObject) : [];
  return { ...old, prompt: form.prompt, negative: form.negative,
    outfits: outfits.map(o => ({ ...oldOutfits.find(x => x.id === o.id), id: o.id, label: o.label.trim(), prompt: o.prompt, negative: o.negative })) };
}

/** Merge the form into an existing char.json object: only form-owned keys change. */
export function mergeManifest(previous: Record<string, unknown>, form: CharacterForm, source: CharacterSource, written: ReadonlySet<string>) {
  const next: Record<string, unknown> = { ...previous, name: form.name.trim(), aliases: splitAliases(form.aliases) };
  const { brief, profile, tags } = source.places;
  if (brief.kind === 'inline') next.brief = form.brief.trim();
  for (const place of [brief, profile, tags]) if (place.kind === 'file' && place.pointer && written.has(place.path)) next[place.pointer[0]] = place.pointer[1];
  if (tags.kind === 'inline') {
    const value = tagsValue(form, source.tags);
    // Inline TAG wins over tags_file in the scanner; dropping the pointer keeps one visible source.
    if (value === undefined) delete next.tags; else { next.tags = value; delete next.tags_file; }
  }
  return next;
}

export class ExternalChange extends Error {
  readonly paths: string[];
  constructor(paths: string[]) { super(`已被外部修改：${paths.join('、')}`); this.name = 'ExternalChange'; this.paths = paths; }
}
export const manifestPathOf = (dir: string) => `${dir}/char.json`;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/**
 * Writes for one save. `create`: every file must be new (plain values, never replace). Otherwise each touched file is
 * a read-modify-write `update` that refuses when the disk differs from the opened version, unless `force`.
 * Files whose text would not change are left alone.
 */
export function characterWrites(form: CharacterForm, source: CharacterSource, { create = false, force = false } = {}): ProjectWrite[] {
  const { dir, places } = source, files: { path: string; value: string }[] = [];
  const add = (place: Place, value: string) => {
    if (place.kind !== 'file') return;
    const before = source.texts.get(place.path) ?? null;
    if (before === null ? value === '' : before === value) return;
    files.push({ path: place.path, value });
  };
  add(places.brief, form.brief.trim());
  add(places.profile, form.profile);
  if (places.tags.kind === 'file') add(places.tags, form.prompt);
  const written = new Set(files.map(f => f.path)), manifestPath = manifestPathOf(dir);
  const merged = mergeManifest(source.manifest, form, source, written);
  const manifestChanged = JSON.stringify(merged) !== JSON.stringify(source.manifest);
  if (create) return [{ path: manifestPath, value: json(merged) }, ...files];
  const guard = (path: string, previous: string | null) => {
    if (!force && previous !== (source.texts.get(path) ?? null)) throw new ExternalChange([path]);
  };
  const writes: ProjectWrite[] = files.map(f => ({ path: f.path, update: previous => { guard(f.path, previous); return f.value; } }));
  if (manifestChanged || writes.length) writes.unshift({ path: manifestPath, update: previous => {
    guard(manifestPath, previous);
    // Merge into what is on disk now, so keys added outside Koma survive an explicit overwrite too.
    let base: Record<string, unknown> = {};
    if (previous !== null) { try { base = projectObject(JSON.parse(previous)); } catch { throw new Error('char.json 不是有效 JSON，未覆盖'); } }
    return json(mergeManifest(base, form, source, written));
  } });
  return writes;
}

/** Text of each file the save could touch, so an external change between open and save is detected. */
export function sourcePaths(dir: string, places: CharacterPlaces) {
  return [manifestPathOf(dir), ...[places.brief, places.profile, places.tags].flatMap(p => p.kind === 'file' ? [p.path] : [])];
}

/** Build the opened state from disk texts. A broken char.json or TAG value locks what the form cannot round-trip. */
export function characterSource(dir: string, texts: ReadonlyMap<string, string | null>, exists: (path: string) => boolean, paths: { characters: string; lore: string }): CharacterSource {
  const raw = texts.get(manifestPathOf(dir)) ?? null;
  let manifest: Record<string, unknown> = {};
  if (raw !== null) {
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new Error('char.json 不是有效 JSON，请先修正再编辑'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('char.json 需为 JSON 对象，请先修正再编辑');
    manifest = value as Record<string, unknown>;
  }
  const places = characterPlaces(dir, manifest, exists, paths);
  let tagsIssue = '';
  if (places.tags.kind === 'inline' && manifest.tags !== undefined) {
    try { parseProjectTags(manifest.tags); } catch (e) { tagsIssue = e instanceof Error ? e.message : String(e); }
  }
  if (tagsIssue) places.tags = { kind: 'locked', reason: `char.json 的 TAG 格式有误：${tagsIssue}` };
  return { dir, manifest, texts, places, tags: manifest.tags, tagsIssue };
}
/** TAG kept in a plain tags file moves into char.json (needed for negative and outfits); the file stays on disk unread. */
export function moveTagsInline(source: CharacterSource): CharacterSource {
  return { ...source, places: { ...source.places, tags: { kind: 'inline' } }, tags: undefined };
}
