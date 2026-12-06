<script setup lang="ts">
import AppIcon from "../../shared/AppIcon.vue";
import PopoverMenu from "../../shared/ui/PopoverMenu.vue";

/** The two refill choices of one history record; only fills parameters, generating stays a separate click. */
defineProps<{ id: string; disabled?: boolean; title?: string }>();
const emit = defineEmits<{ choose: [board: "current" | "new"] }>();
</script>
<template>
  <PopoverMenu :id="id" label="回填参数" side="right" compact>
    <template #trigger="{ open, toggle }">
      <button class="refill-trigger" type="button" aria-label="回填参数" :title="title || '回填参数'" aria-haspopup="menu" :aria-expanded="open" :disabled="disabled" @click.stop="toggle"><AppIcon name="i-reuse" /></button>
    </template>
    <template #default="{ close }">
      <button class="menu-item" type="button" role="menuitem" @click="close(); emit('choose', 'current')"><AppIcon name="i-reuse" /><span class="menu-label">回填到当前画板</span></button>
      <button class="menu-item" type="button" role="menuitem" @click="close(); emit('choose', 'new')"><AppIcon name="i-plus" /><span class="menu-label">回填到新画板</span></button>
    </template>
  </PopoverMenu>
</template>
<style scoped>
.refill-trigger { display: grid; place-items: center; width: 24px; height: 24px; color: var(--fg-2); background: var(--glass-pop-bg); border-radius: var(--r2); --ico: var(--ico-xs); }
.refill-trigger:hover:not(:disabled) { color: var(--fg); }
.refill-trigger:disabled { color: var(--fg-4); cursor: not-allowed; }
.refill-trigger:focus-visible { outline: 1px solid var(--focus-line); outline-offset: -1px; }
</style>
