import test from "node:test";
import assert from "node:assert/strict";
import { ACTIVITY_WIDTH, SIDEBAR_WIDTH, dayGroups, matchTitle, navigationInset, pageOf, pressView, readSidebar, sidebarViews, sidebarWidth } from "../src/navigation/state.ts";
import { createPreferences } from "../src/services/preferences.ts";
import { backupPreferences } from "../src/storage/backup-schema.ts";
import { names } from "../src/storage/names.ts";

test("activity bar views: pressing the shown view folds the side bar, another view opens in it", () => {
  assert.deepEqual([...sidebarViews], ["workspaces", "explorer", "conversations", "images"]);
  assert.deepEqual(pressView({ view: "workspaces", open: false }, "workspaces"), { view: "workspaces", open: true });
  assert.deepEqual(pressView({ view: "workspaces", open: true }, "workspaces"), { view: "workspaces", open: false });
  assert.deepEqual(pressView({ view: "workspaces", open: true }, "images"), { view: "images", open: true });
  assert.deepEqual(pressView({ view: "images", open: false }, "explorer"), { view: "explorer", open: true });
});

test("saved side bar state is read defensively and its width stays in range", () => {
  assert.deepEqual(readSidebar(null), { view: "workspaces", open: false, width: SIDEBAR_WIDTH.initial });
  assert.deepEqual(readSidebar({ view: "nope", open: "yes", width: "wide" }), { view: "workspaces", open: false, width: SIDEBAR_WIDTH.initial });
  assert.deepEqual(readSidebar({ view: "conversations", open: true, width: 333.6 }), { view: "conversations", open: true, width: 334 });
  assert.equal(sidebarWidth(10), SIDEBAR_WIDTH.min);
  assert.equal(sidebarWidth(9999), SIDEBAR_WIDTH.max);
  assert.equal(sidebarWidth(Number.NaN), SIDEBAR_WIDTH.initial);
  assert.equal(navigationInset(false, { open: false, width: 300 }), ACTIVITY_WIDTH);
  assert.equal(navigationInset(false, { open: true, width: 300 }), ACTIVITY_WIDTH + 300);
  assert.equal(navigationInset(true, { open: true, width: 300 }), 0, "a floating bar takes no column");
});

test("list paging clamps the page, title search needs every word, days group in order", () => {
  const rows = Array.from({ length: 45 }, (_, i) => i);
  assert.deepEqual(pageOf(rows, 0, 20), { rows: rows.slice(0, 20), page: 0, pages: 3 });
  assert.deepEqual(pageOf(rows, 2, 20).rows, rows.slice(40));
  assert.equal(pageOf(rows, 9, 20).page, 2);
  assert.equal(pageOf(rows, -1, 20).page, 0);
  assert.deepEqual(pageOf([], 3, 20), { rows: [], page: 0, pages: 1 });
  const titles = [{ title: "蓝色 外套 设定" }, { title: "Blue Coat" }, { title: "红色" }];
  assert.deepEqual(matchTitle(titles, "外套 蓝色"), [titles[0]]);
  assert.deepEqual(matchTitle(titles, "blue"), [titles[1]]);
  assert.equal(matchTitle(titles, "  ").length, 3);
  assert.deepEqual(dayGroups([{ day: "20261203" }, { day: "20261203" }, { day: "20261130" }]).map(g => [g.label, g.rows.length]),
    [["2026-12-03", 2], ["2026-11-30", 1]]);
});

test("the side bar is a local preference that backups leave out", async () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const preferences = createPreferences(storage, { register: () => () => {}, write: async fn => fn() });
  const heard = [];
  preferences.subscribe(key => heard.push(key));
  await preferences.set(names.sidebar, { view: "images", open: true, width: 300 });
  assert.deepEqual(readSidebar(preferences.get(names.sidebar, null)), { view: "images", open: true, width: 300 });
  assert.deepEqual(heard, [names.sidebar]);
  assert.equal(Object.values(backupPreferences).includes(names.sidebar), false);
});
