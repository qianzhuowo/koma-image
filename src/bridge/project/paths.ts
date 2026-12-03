import { safePath } from '../fs-driver.ts';

export const REF_LIMITS = Object.freeze({ listed: 128, files: 2048, entries: 16384, depth: 8, path: 1024, metadataBytes: 256 * 1024 });
const text = /\.(?:txt|md|markdown|json|csv|tsv|ya?ml|log)$/i;
const image = /\.(?:png|jpe?g|webp|gif|avif|bmp|heic|heif)$/i;
const secret = /^(?:credentials|secrets)\.(?:json|ya?ml|txt)$|^id_(?:rsa|ed25519)(?:\.pub)?$/i;
export function refPath(path: string) {
  const parts = safePath(path);
  if (path.length > REF_LIMITS.path || parts.some(p => p.startsWith('.') || secret.test(p))) throw new Error('资料路径不可读取');
  return parts;
}
export function refKind(path: string): 'text' | 'image' {
  refPath(path);
  if (text.test(path)) return 'text';
  if (image.test(path)) return 'image';
  throw new Error('不支持此资料类型');
}
/** Character files the import and the character form write directly inside `<characters>/<char_id>/`:
 * char.json, the card portrait, and the brief／profile／TAG texts (.md／.txt) char.json points to. */
/** Koma's own history: `history/index.json`, and files in `history/ask/` or `history/images/` at most two
 * folders deep. Never scanned as project material and never read by ASK's project tools. */
export const HISTORY_DIR = 'history';
const HISTORY_SECTIONS = new Set(['ask', 'images']), HISTORY_FILE = /\.(?:json|png|webp|jpe?g|gif|avif|bmp|heic|heif|bin)$/i;
export function historyPath(parts: readonly string[]) {
  if (parts[0] !== HISTORY_DIR) return false;
  if (parts.length === 2) return parts[1] === 'index.json';
  return parts.length >= 3 && parts.length <= 5 && HISTORY_SECTIONS.has(parts[1]!) && HISTORY_FILE.test(parts.at(-1)!);
}
/** What a removal may name: a history file above, or one record folder `history/ask|images/<name>`. */
export function removableProjectPath(path: string) {
  const parts = refPath(path);
  if (historyPath(parts) && parts.length > 2) return parts;
  if (parts.length === 3 && parts[0] === HISTORY_DIR && HISTORY_SECTIONS.has(parts[1]!)) return parts;
  throw new Error('只能删除 history/ask/、history/images/ 下的历史文件或记录目录');
}
const CHARACTER_FILE = /^(?:char\.json|portrait\.png|[^/]+\.(?:md|txt))$/i;
/** Workspaces may write only under assets/, directly inside <characters>/<char_id>/expressions/, the character
 * files above, Markdown directly inside one <lore>/<book>/ directory, and history files. */
export function writableProjectPath(path: string, paths: { characters?: string; lore?: string } = {}) {
  const parts = refPath(path), root = refPath(paths.characters ?? 'characters'), lore = refPath(paths.lore ?? 'lore');
  const under = (base: string[]) => base.every((p, i) => parts[i] === p);
  if (parts[0] === 'assets' && parts.length > 1) return parts;
  if (historyPath(parts)) return parts;
  if (under(root) && parts.length === root.length + 3 && parts[root.length + 1] === 'expressions') return parts;
  if (under(root) && parts.length === root.length + 2 && CHARACTER_FILE.test(parts.at(-1)!)) return parts;
  if (under(lore) && parts.length === lore.length + 2 && /\.md$/i.test(parts.at(-1)!)) return parts;
  if (parts[0] === HISTORY_DIR) throw new Error('历史只能写入 history/index.json，或 history/ask/、history/images/ 下最多两层目录内的 JSON／图片／附件');
  throw new Error('只能写入企划 assets/、角色 expressions/、角色资料文件、世界书目录或 history/');
}
export const missing = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError';
export const permissionError = (e: unknown) => e instanceof DOMException && ['NotAllowedError', 'SecurityError', 'AbortError'].includes(e.name);
export async function projectFile(root: FileSystemDirectoryHandle, path: string) {
  const parts = refPath(path), name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(name)).getFile();
}
