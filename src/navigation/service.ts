import { computed, inject, onScopeDispose, shallowRef, watch } from "vue";
import type { InjectionKey } from "vue";
import type { AppRouter } from "../app/router.ts";
import type { AskPresentation } from "../ask/presentation.ts";
import type { ApplicationServices } from "../services/application.ts";
import { names } from "../storage/names.ts";
import { navigationInset, pressView, readSidebar, sidebarWidth } from "./state.ts";
import type { SidebarView } from "./state.ts";

/**
 * The activity bar and its side bar. Wide traditional layouts keep a left column and push the workspace by
 * `--nav-inset`; below 1080px and in canvas collaboration the bar floats (the brand island) and the side bar is a
 * drawer that takes turns with the canvas's single panel. Its state is a local preference, outside backups.
 */
export function createNavigation(deps: { router: AppRouter; preferences: ApplicationServices["preferences"]; presentation: AskPresentation; hideAsk(): void }) {
  const { preferences, presentation } = deps;
  const saved = readSidebar(preferences.get(names.sidebar, null));
  const view = shallowRef<SidebarView>(saved.view), open = shallowRef(saved.open), width = shallowRef(saved.width);
  /** The drawer of the floating bar; not saved, every page starts on the workspace. */
  const drawer = shallowRef(false);
  /** Narrow windows and canvas collaboration of the current workspace (IMAGE, EDIT or CHAT). */
  const floating = computed(() => presentation.canvas.compact.value || !!presentation.dockedCanvas.value);
  const shown = computed(() => floating.value ? drawer.value : open.value);
  const inset = computed(() => navigationInset(floating.value, { open: open.value, width: width.value }));
  const root = document.documentElement;
  watch(inset, px => root.style.setProperty("--nav-inset", `${px}px`), { immediate: true });
  onScopeDispose(() => root.style.removeProperty("--nav-inset"));

  function save() {
    void preferences.set(names.sidebar, { view: view.value, open: open.value, width: width.value }).catch(sync);
  }
  function sync() { const next = readSidebar(preferences.get(names.sidebar, null)); view.value = next.view; open.value = next.open; width.value = next.width; }
  onScopeDispose(preferences.subscribe(key => { if (!key || key === names.sidebar) sync(); }));

  /* One panel at a time on a compact canvas: the drawer and the canvas pane (ASK or the form) replace each other. */
  const compactCanvas = () => presentation.dockedCanvas.value?.compact.value ? presentation.dockedCanvas.value : null;
  watch(drawer, value => {
    if (!value) return;
    const canvas = compactCanvas();
    if (canvas) canvas.panel.value = null;
    if (presentation.fullscreen.value) deps.hideAsk();
  }, { flush: "sync" });
  watch(() => compactCanvas()?.panel.value, panel => { if (panel) drawer.value = false; });
  watch(presentation.fullscreen, value => { if (value) drawer.value = false; });
  watch(floating, () => { drawer.value = false; });
  watch(() => deps.router.route.value.overlay, overlay => { if (overlay) drawer.value = false; });

  function press(next: SidebarView) {
    if (floating.value) {
      if (drawer.value && view.value === next) drawer.value = false;
      else { view.value = next; drawer.value = true; }
      return;
    }
    const state = pressView({ view: view.value, open: open.value }, next);
    view.value = state.view; open.value = state.open; save();
  }
  function toggle() {
    if (floating.value) { drawer.value = !drawer.value; return; }
    open.value = !open.value; save();
  }
  function close() {
    if (floating.value) drawer.value = false;
    else if (open.value) { open.value = false; save(); }
  }
  /** Ctrl+B (⌘B) shows or hides the side bar; not while settings or another modal dialog is open. */
  function keydown(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "b") return;
    if (deps.router.route.value.overlay || document.querySelector("dialog:modal")) return;
    event.preventDefault();
    toggle();
  }
  window.addEventListener("keydown", keydown);
  onScopeDispose(() => window.removeEventListener("keydown", keydown));

  return { view, open, width, drawer, floating, shown, inset, press, toggle, close,
    /** Workspace navigation from the side bar: the drawer gives the page back, the column stays. */
    leave() { if (floating.value) drawer.value = false; },
    /** Live while dragging; `commit` saves the final width. */
    resize(px: number, commit = false) { width.value = sidebarWidth(px); if (commit) save(); },
  };
}
export type Navigation = ReturnType<typeof createNavigation>;
export const navigationKey: InjectionKey<Navigation> = Symbol("navigation");
export function useNavigation(): Navigation {
  const value = inject(navigationKey);
  if (!value) throw new Error("Navigation unavailable");
  return value;
}
