import { ref, shallowRef } from 'vue';
import { useBridge } from '../../app/bridge.ts';
import { message } from '../../app/ui.ts';
import { characterSource, characterWrites, ExternalChange, formFromSource, formIssue, manifestPathOf, moveTagsInline, newSource, sourcePaths } from './character-form.ts';
import type { CharacterForm, CharacterSource } from './character-form.ts';
import { characterId, nextFree } from './st-import.ts';

export type CharacterFormTarget = { mode: 'new' } | { mode: 'edit'; path: string };
export type FormConflict = { kind: 'exists'; target: string; alternative: string } | { kind: 'external'; paths: string[] };
const TEXT_LIMIT = 4 * 1024 * 1024;
const empty = (): CharacterForm => ({ name: '', aliases: '', brief: '', profile: '', prompt: '', negative: '', outfits: [] });

/** New／edit character form over the mounted project. Saves only through writeProjectFiles; an edit refuses when a
 * touched file changed on disk since it was opened, until the user chooses to overwrite or reload. */
export function useCharacterForm(target: CharacterFormTarget, saved: (dir: string) => void) {
  const bridge = useBridge();
  const form = ref<CharacterForm>(empty()), source = shallowRef<CharacterSource | null>(null);
  const loading = shallowRef(false), busy = shallowRef(false), error = shallowRef(''), conflict = shallowRef<FormConflict | null>(null);
  let initial = JSON.stringify(form.value), controller: AbortController | undefined;
  const indexed = (path: string) => bridge.refFiles.value.some(f => f.path === path);
  const paths = () => { const p = bridge.project.value; if (!p) throw new Error('未挂载企划目录'); return p.paths; };

  async function read(path: string, signal: AbortSignal) {
    if (!indexed(path)) return null;
    const snapshot = bridge.referenceSnapshot();
    if (!snapshot) throw new Error('企划资料不可读取，请刷新后重试');
    return (await snapshot.read(path, signal, TEXT_LIMIT)).file.text();
  }
  async function load() {
    controller?.abort(); const own = controller = new AbortController();
    error.value = ''; conflict.value = null;
    if (target.mode === 'new') { form.value = empty(); source.value = null; initial = JSON.stringify(form.value); return; }
    loading.value = true;
    try {
      const dir = target.path, p = paths(), texts = new Map<string, string | null>();
      texts.set(manifestPathOf(dir), await read(manifestPathOf(dir), own.signal));
      const places = characterSource(dir, texts, indexed, p).places;
      for (const path of sourcePaths(dir, places)) if (!texts.has(path)) texts.set(path, await read(path, own.signal));
      if (own.signal.aborted) return;
      const next = characterSource(dir, texts, indexed, p);
      source.value = next;
      form.value = formFromSource(next, dir.split('/').at(-1)!);
      initial = JSON.stringify(form.value);
    } catch (e) { if (!own.signal.aborted) { source.value = null; error.value = message(e); } }
    finally { if (controller === own) loading.value = false; }
  }
  const dirty = () => JSON.stringify(form.value) !== initial;
  function moveTags() { if (source.value) source.value = moveTagsInline(source.value); }

  async function write(run: () => Promise<string>) {
    if (busy.value) return;
    busy.value = true; error.value = ''; conflict.value = null;
    try { const dir = await run(); if (dir) { await bridge.refreshProject(); saved(dir); } }
    catch (e) {
      if (e instanceof ExternalChange || (e as Error)?.name === 'ExternalChange') conflict.value = { kind: 'external', paths: (e as ExternalChange).paths };
      else error.value = message(e);
    } finally { busy.value = false; }
  }
  function projectId() {
    if (bridge.projectWriteIssue.value) throw new Error(bridge.projectWriteIssue.value);
    const id = bridge.projectId(); if (!id) throw new Error('未挂载企划目录'); return id;
  }
  /** `as`: the suffixed directory the user accepted after a name clash. */
  function save(options: { force?: boolean; as?: string } = {}) {
    return write(async () => {
      const id = projectId(), p = paths(), value = form.value;
      if (target.mode === 'new') {
        const issue = formIssue(value, newSource('').places); if (issue) throw new Error(issue);
        const characters = bridge.project.value?.characters ?? [];
        const taken = (c: string) => characters.some(x => x.id === c) || bridge.refFiles.value.some(f => f.path.startsWith(`${p.characters}/${c}/`));
        const base = characterId(value.name);
        const chosen = options.as ?? base;
        if (taken(chosen)) {
          conflict.value = { kind: 'exists', target: `${p.characters}/${chosen}/`, alternative: nextFree(base, taken) };
          return '';
        }
        const dir = `${p.characters}/${chosen}`;
        await bridge.writeProjectFiles(id, characterWrites(value, newSource(dir), { create: true }));
        return dir;
      }
      const current = source.value;
      if (!current) throw new Error('资料尚未读取');
      const issue = formIssue(value, current.places); if (issue) throw new Error(issue);
      const writes = characterWrites(value, current, { force: options.force });
      if (!writes.length) { error.value = '没有改动'; return ''; }
      await bridge.writeProjectFiles(id, writes);
      return current.dir;
    });
  }
  return { form, source, loading, busy, error, conflict, load, save, dirty, moveTags, dispose: () => controller?.abort() };
}
