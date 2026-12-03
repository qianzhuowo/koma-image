import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import type { Ref } from 'vue';
import { useBridge } from '../app/bridge.ts';
import { message } from '../app/ui.ts';
import type { ProjectCharacter } from '../bridge/project/model.ts';
import type { MoodSpec } from './dna.ts';
import { projectSaver } from './project-saver.ts';
import { initialMoods, moodsPath, readMoods, serializeMoods } from './moods.ts';

/**
 * The selected character's own mood list. Mounted and writable: read from / saved to expressions/moods.json
 * (a missing file starts from the built-in preset and is written at once). Otherwise, or while the file is
 * broken, the list lives only in this page, per character.
 */
export function useMoodList(character: Readonly<Ref<ProjectCharacter | null>>) {
  const bridge = useBridge();
  const memory = new Map<string, MoodSpec[]>();
  const list = shallowRef<MoodSpec[]>([]), loading = shallowRef(false), error = shallowRef(''), issues = shallowRef<string[]>([]);
  /** A file we could not parse is never overwritten. */
  const broken = shallowRef(false), saved = shallowRef(false);
  const path = computed(() => character.value ? moodsPath(character.value.path) : '');
  const key = () => `${bridge.projectId() ?? ''}:${character.value?.id ?? ''}`;
  const blocked = computed(() => broken.value ? 'moods.json 无法读取，修好前不写入' : bridge.projectWriteIssue.value || (bridge.projectId() ? '' : '未挂载企划目录'));
  let saver = makeSaver(), read: AbortController | undefined;

  function makeSaver() {
    const id = character.value?.id ?? '';
    return projectSaver(bridge, path.value, e => { error.value = `表情列表未保存：${message(e)}`; }, () => { if (character.value?.id === id) saved.value = true; });
  }
  async function load() {
    read?.abort(); const own = read = new AbortController();
    void saver.flush(); saver = makeSaver();
    error.value = ''; issues.value = []; broken.value = false; saved.value = false;
    const c = character.value;
    if (!c) { list.value = []; return; }
    const source = bridge.referenceSnapshot(), fallback = memory.get(key()) ?? initialMoods();
    if (source && bridge.refFiles.value.some(f => f.path === path.value)) {
      loading.value = true;
      try {
        const parsed = readMoods(await (await source.read(path.value, own.signal, 1024 * 1024)).file.text(), c.id);
        if (own !== read) return;
        list.value = parsed.moods; issues.value = parsed.issues; saved.value = true;
      } catch (e) {
        if (own !== read) return;
        broken.value = true; list.value = fallback; error.value = `${path.value} 无法读取：${message(e)}`;
      } finally { if (own === read) loading.value = false; }
      return;
    }
    list.value = fallback;
    persist();
  }
  function persist() {
    const c = character.value;
    if (!c) return;
    memory.set(key(), list.value);
    if (!blocked.value) void saver.now(serializeMoods(c.id, list.value));
  }
  function set(next: readonly MoodSpec[]) { list.value = [...next]; persist(); }
  watch([() => character.value?.id, () => bridge.projectEpoch.value], () => { void load(); }, { immediate: true });
  onBeforeUnmount(() => { read?.abort(); void saver.flush(); });
  return { list, set, loading, error, issues, blocked, saved, path };
}
