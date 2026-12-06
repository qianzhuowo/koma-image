<script setup lang="ts">
import { computed } from "vue";
import { useShell } from "../app/shell";
import { workspaceInfo } from "../app/routes";
import type { WorkspaceId } from "../app/routes";
import { useNavigation } from "../navigation/service.ts";
import BrandMark from "./BrandMark.vue";

/** The workspace brand. It opens settings; while the activity bar floats it is that bar's island and opens the navigation drawer. */
const props = defineProps<{ workspace: WorkspaceId; compact?: boolean }>();
const { router } = useShell();
const navigation = useNavigation();
const info = computed(() => workspaceInfo[props.workspace]);
const island = computed(() => navigation.floating.value);
function press() {
  if (island.value) navigation.toggle();
  else router.openOverlay("settings");
}
</script>
<template>
  <button
    class="brand brand-button" :class="{ compact }"
    type="button"
    :aria-label="island ? `Koma ${info.name}，打开导航` : `Koma ${info.name}，设置`"
    :title="island ? '导航' : '设置'"
    :aria-expanded="island ? navigation.drawer.value : undefined"
    :aria-controls="island ? 'navigationSidebar' : undefined"
    @click="press"
  >
    <BrandMark :compact="compact" :surface="workspace" :subtitle="info.subtitle" />
  </button>
</template>

<style scoped>
.brand-button.compact { width: 36px; height: 34px; min-height: 0; padding: 3px; background: var(--glass-bg); border: 1px solid var(--line-2); border-radius: 10px; box-shadow: var(--sh-1); backdrop-filter: blur(var(--glass-blur)); }
.compact :deep(.brand-mark) { width: 28px; height: 28px; border: 0; background: none; box-shadow: none; }
</style>
