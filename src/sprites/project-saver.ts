import { watch } from 'vue';
import type { Bridge } from '../bridge/service.ts';
import { createSaver } from './autosave.ts';

const idle = (busy: Bridge['busy']) => new Promise<void>(resolve => { const stop = watch(busy, v => { if (!v) { stop(); resolve(); } }); });
/**
 * Every sprites write goes through here. Bridge rejects a write while another write or a directory switch runs,
 * so wait for it; the last check and the call stay in one synchronous step so two writers never both see "idle".
 */
export async function writeWhenIdle(bridge: Bridge, projectId: string, files: Parameters<Bridge['writeProjectFiles']>[1]) {
  while (bridge.busy.value) await idle(bridge.busy);
  return bridge.writeProjectFiles(projectId, files);
}
/** Autosave of one Koma-owned file under expressions/, frozen to the project and path it was created for. */
export function projectSaver(bridge: Bridge, path: string, failed: (error: unknown) => void, saved?: () => void) {
  const projectId = bridge.projectId();
  return createSaver(async text => {
    if (!projectId || !path) return;
    await writeWhenIdle(bridge, projectId, [{ path, value: text, replace: true }]);
    saved?.();
  }, { failed });
}
