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
/** Workspaces may write only under assets/ or directly inside <characters>/<char_id>/expressions/. */
export function writableProjectPath(path: string, characters = 'characters') {
  const parts = refPath(path), root = refPath(characters);
  if (parts[0] === 'assets' && parts.length > 1) return parts;
  if (parts.length === root.length + 3 && root.every((p, i) => parts[i] === p) && parts[root.length + 1] === 'expressions') return parts;
  throw new Error('只能写入企划 assets/ 或角色 expressions/ 目录');
}
export const missing = (e: unknown) => e instanceof DOMException && e.name === 'NotFoundError';
export const permissionError = (e: unknown) => e instanceof DOMException && ['NotAllowedError', 'SecurityError', 'AbortError'].includes(e.name);
export async function projectFile(root: FileSystemDirectoryHandle, path: string) {
  const parts = refPath(path), name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(name)).getFile();
}
