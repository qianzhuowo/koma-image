<script setup lang="ts">
import AppIcon from "../shared/AppIcon.vue";
import { useShell } from "../app/shell";
import { workspaceInfo, workspaces } from "../app/routes";
import type { WorkspaceId } from "../app/routes";
import { useNavigation } from "./service.ts";

/* Workspaces stay alive in App.vue's KeepAlive (EDIT beside it); switching only changes the route. */
const { router } = useShell(), navigation = useNavigation();
function go(target: WorkspaceId) { router.switchWorkspace(target); navigation.leave(); }
</script>

<template>
  <nav class="nav-workspaces" aria-label="工作区">
    <a v-for="target in workspaces" :key="target" class="nav-workspace" :href="`#/${target}`"
      :aria-current="router.route.value.workspace === target ? 'page' : undefined" @click.prevent="go(target)">
      <AppIcon class="nav-glyph" :name="`mk-${target}`" />
      <span class="nav-text"><b>{{ workspaceInfo[target].name }}</b><small>{{ workspaceInfo[target].description }}</small></span>
      <AppIcon v-if="router.route.value.workspace === target" class="nav-check" name="i-check" />
    </a>
  </nav>
</template>

<style scoped>
.nav-workspaces { display: flex; flex-direction: column; gap: 2px; padding: var(--sp-2); overflow: auto; }
.nav-workspace { display: flex; align-items: center; gap: var(--sp-3); min-height: 44px; padding: 0 var(--sp-2); color: var(--fg-2); text-decoration: none; border-radius: var(--r3); transition: background var(--t1) var(--e), color var(--t1) var(--e); }
.nav-workspace:hover { color: var(--fg); background: var(--hover); }
.nav-workspace[aria-current="page"] { color: var(--nav-active-ink); background: var(--nav-active-bg); box-shadow: var(--nav-active-shadow); }
.nav-workspace:focus-visible { outline: 1px solid var(--focus-line); outline-offset: -1px; }
/* Koma marks are not .ico glyphs, so they take the tier directly. */
.nav-glyph { flex: none; width: var(--ico-md); height: var(--ico-md); color: var(--fg-3); fill: currentColor; }
.nav-workspace:is(:hover, [aria-current="page"]) .nav-glyph { color: currentColor; }
.nav-text { display: flex; flex: 1; flex-direction: column; min-width: 0; line-height: 1.3; }
.nav-text b { font-weight: var(--fw-medium); }
.nav-text small { overflow: hidden; color: var(--fg-4); font-size: var(--fz-2xs); text-overflow: ellipsis; white-space: nowrap; }
.nav-check { flex: none; color: var(--a); --ico: var(--ico-sm); }
</style>
