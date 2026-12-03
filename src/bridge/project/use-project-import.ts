import { shallowRef } from 'vue';
import { useBridge } from '../../app/bridge.ts';
import { message } from '../../app/ui.ts';
import type { ProjectWrite } from '../service.ts';
import { parseCardFile, parseWorldBookFile } from './st-card.ts';
import { characterId, characterImport, folderName, loreDirOf, loreFiles, nextFree } from './st-import.ts';

export type ImportKind = 'character' | 'lore';
export interface ImportConflict { kind: ImportKind; label: string; target: string; alternative: string }
interface Pending { conflict: ImportConflict; write(replace: boolean): Promise<string> }

/** Import a SillyTavern／TauriTavern character card or world book into the mounted project.
 * Writes only through Bridge writeProjectFiles; an existing character or book directory is never overwritten silently. */
export function useProjectImport() {
  const bridge = useBridge();
  const busy = shallowRef(false), error = shallowRef(''), done = shallowRef(''), conflict = shallowRef<ImportConflict | null>(null);
  /** Path to select after a successful import. */
  const imported = shallowRef('');
  let pending: Pending | null = null;
  const indexed = (dir: string) => bridge.refFiles.value.some(f => f.path.startsWith(`${dir}/`));

  function target() {
    const project = bridge.project.value, projectId = bridge.projectId();
    if (bridge.projectWriteIssue.value) throw new Error(bridge.projectWriteIssue.value);
    if (!project || !projectId) throw new Error('未挂载企划目录');
    return { projectId, paths: project.paths, characters: project.characters };
  }
  async function write(projectId: string, files: ProjectWrite[]) {
    await bridge.writeProjectFiles(projectId, files);
    await bridge.refreshProject();
  }

  async function run(work: () => Promise<void>) {
    if (busy.value) return;
    busy.value = true; error.value = ''; done.value = ''; imported.value = ''; conflict.value = null; pending = null;
    try { await work(); } catch (e) { error.value = message(e); } finally { busy.value = false; }
  }

  function importCard(file: File) {
    return run(async () => {
      const { projectId, paths, characters } = target();
      const { card, portrait } = await parseCardFile(file);
      const taken = (id: string) => characters.some(c => c.id === id) || indexed(`${paths.characters}/${id}`) || !!card.book && indexed(loreDirOf(paths.lore, id));
      const plan = (id: string, replace: boolean) => {
        const p = characterImport(card, portrait, paths, id), manifest = `${p.dir}/char.json`;
        const files: ProjectWrite[] = [replace ? { path: manifest, update: previous => p.manifest(previous) } : { path: manifest, value: p.manifest(null) },
          ...p.files.map(f => ({ ...f, replace }))];
        return { p, files };
      };
      const finish = async (id: string, replace: boolean) => {
        const { p, files } = plan(id, replace);
        await write(projectId, files);
        imported.value = p.dir;
        return `已导入角色「${card.name}」到 ${p.dir}/${p.lore ? `，内嵌世界书 ${card.book!.entries.length} 条写入 ${p.lore}/` : ''}。人物卡不含画图 TAG，需另行补充：可在「编辑资料」中填写，或请 ASK 起草。`;
      };
      const id = characterId(card.name);
      if (!taken(id)) { done.value = await finish(id, false); return; }
      const alternative = nextFree(id, taken);
      ask({ kind: 'character', label: card.name, target: `${paths.characters}/${id}/`, alternative: `${paths.characters}/${alternative}/` },
        replace => finish(replace ? id : alternative, replace));
    });
  }

  function importLore(file: File) {
    return run(async () => {
      const { projectId, paths } = target();
      const stem = file.name.replace(/\.json$/i, '');
      const book = await parseWorldBookFile(file, stem || '世界书');
      if (!book.entries.length) throw new Error('世界书没有条目');
      const base = folderName(book.name, '世界书'), taken = (name: string) => indexed(`${paths.lore}/${name}`);
      const finish = async (name: string, replace: boolean) => {
        const dir = `${paths.lore}/${name}`;
        await write(projectId, loreFiles(book, dir, `世界书文件「${file.name}」`).map(f => ({ ...f, replace })));
        imported.value = `${dir}/index.md`;
        return `已导入世界书「${book.name}」${book.entries.length} 条到 ${dir}/。`;
      };
      if (!taken(base)) { done.value = await finish(base, false); return; }
      const alternative = nextFree(base, taken);
      ask({ kind: 'lore', label: book.name, target: `${paths.lore}/${base}/`, alternative: `${paths.lore}/${alternative}/` },
        replace => finish(replace ? base : alternative, replace));
    });
  }

  function ask(next: ImportConflict, write: (replace: boolean) => Promise<string>) {
    conflict.value = next; pending = { conflict: next, write };
  }
  /** 「覆盖」replaces same-named files only after this explicit choice; 「另存」uses the suffixed directory. */
  function resolve(choice: 'replace' | 'rename' | 'cancel') {
    const job = pending;
    conflict.value = null; pending = null;
    if (!job || choice === 'cancel') return Promise.resolve();
    return run(async () => { done.value = await job.write(choice === 'replace'); });
  }
  return { busy, error, done, conflict, imported, importCard, importLore, resolve };
}
