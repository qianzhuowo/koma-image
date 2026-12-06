/** Activity bar and side bar: the views, their saved local state and the list paging they share. */
export const sidebarViews = ["workspaces", "explorer", "conversations", "images"] as const;
export type SidebarView = (typeof sidebarViews)[number];
export const sidebarViewInfo: Record<SidebarView, { readonly name: string; readonly icon: string }> = {
  workspaces: { name: "工作区", icon: "i-layers" },
  explorer: { name: "资源管理器", icon: "i-folder" },
  conversations: { name: "历史对话", icon: "i-history" },
  images: { name: "生图历史", icon: "i-image" },
};
/** The activity bar column; the side bar adds its own width beside it. */
export const ACTIVITY_WIDTH = 48;
export const SIDEBAR_WIDTH = Object.freeze({ min: 220, max: 480, initial: 280 });
export interface SidebarState { readonly view: SidebarView; readonly open: boolean; readonly width: number }

export const sidebarWidth = (value: unknown) => typeof value === "number" && Number.isFinite(value)
  ? Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, value))) : SIDEBAR_WIDTH.initial;
/** Saved state from this device's preferences; anything unreadable falls back to a closed side bar. */
export function readSidebar(value: unknown): SidebarState {
  const saved = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return { view: sidebarViews.includes(saved.view as SidebarView) ? saved.view as SidebarView : "workspaces",
    open: saved.open === true, width: sidebarWidth(saved.width) };
}
/** Pressing a view's icon: the shown view closes the side bar, any other view opens in it. */
export function pressView(state: Pick<SidebarState, "view" | "open">, view: SidebarView) {
  return state.open && state.view === view ? { view, open: false } : { view, open: true };
}
/** Pixels the workspace gives up on the left: nothing while the bar floats. */
export const navigationInset = (floating: boolean, state: Pick<SidebarState, "open" | "width">) =>
  floating ? 0 : ACTIVITY_WIDTH + (state.open ? state.width : 0);

export const CONVERSATION_PAGE = 30;
export const IMAGE_PAGE = 60;
/** One page of an ordered list: `page` is clamped, `pages` is at least 1. */
export function pageOf<T>(rows: readonly T[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(rows.length / size)), at = Math.min(Math.max(0, Math.floor(page)), pages - 1);
  return { rows: rows.slice(at * size, at * size + size), page: at, pages };
}
/** Title search: case-insensitive, every space-separated word must appear. */
export function matchTitle<T extends { readonly title: string }>(rows: readonly T[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? rows.filter(r => { const title = r.title.toLowerCase(); return words.every(w => title.includes(w)); }) : rows;
}
/** Rows grouped by their `YYYYMMDD` day, keeping the given order. */
export function dayGroups<T extends { readonly day: string }>(rows: readonly T[]) {
  const groups: { day: string; label: string; rows: T[] }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last?.day === row.day) last.rows.push(row);
    else groups.push({ day: row.day, label: `${row.day.slice(0, 4)}-${row.day.slice(4, 6)}-${row.day.slice(6, 8)}`, rows: [row] });
  }
  return groups;
}
