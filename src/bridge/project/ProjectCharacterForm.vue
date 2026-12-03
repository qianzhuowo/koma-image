<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowRef, useId } from 'vue';
import { useBridge } from '../../app/bridge.ts';
import AppIcon from '../../shared/AppIcon.vue';
import { BRIEF_MAX } from './character-form.ts';
import { useCharacterForm } from './use-character-form.ts';
import type { CharacterFormTarget } from './use-character-form.ts';

const props = defineProps<{ target: CharacterFormTarget }>();
const emit = defineEmits<{ saved: [dir: string]; cancel: [] }>();
const bridge = useBridge(), id = useId(), nameInput = shallowRef<HTMLInputElement>(), keepEditing = shallowRef<HTMLButtonElement>();
const leaving = shallowRef<((leave: boolean) => void) | null>(null);
const job = useCharacterForm(props.target, dir => emit('saved', dir));
const { form } = job;
const issue = computed(() => bridge.projectWriteIssue.value);
const places = computed(() => job.source.value?.places ?? null);
const tagsFile = computed(() => places.value?.tags.kind === 'file' ? places.value.tags.path : '');
const locked = (key: 'brief' | 'profile' | 'tags') => { const p = places.value?.[key]; return p?.kind === 'locked' ? p.reason : ''; };
const briefCount = computed(() => [...form.value.brief.trim()].length);
const disabled = computed(() => !!issue.value || job.loading.value || job.busy.value || (props.target.mode === 'edit' && !job.source.value));
void job.load();
onBeforeUnmount(job.dispose);

function addOutfit() { form.value.outfits.push({ id: '', label: '', prompt: '', negative: '' }); }
function move(index: number, by: number) {
  const list = form.value.outfits, to = index + by;
  if (to < 0 || to >= list.length) return;
  [list[index], list[to]] = [list[to]!, list[index]!];
}
async function rename() { job.conflict.value = null; await nextTick(); nameInput.value?.focus(); nameInput.value?.select(); }
/** Resolves true when there is nothing unsaved or the user chose to discard; the panel awaits this before leaving. */
async function askLeave() {
  if (!job.dirty()) return true;
  leaving.value?.(false);
  const answer = new Promise<boolean>(resolve => { leaving.value = resolve; });
  await nextTick(); keepEditing.value?.focus();
  return answer;
}
function answerLeave(leave: boolean) { const resolve = leaving.value; leaving.value = null; resolve?.(leave); }
async function cancel() { if (await askLeave()) emit('cancel'); }
onBeforeUnmount(() => answerLeave(true));
defineExpose({ askLeave });
</script>

<template>
  <section class="character-form" :aria-label="target.mode === 'new' ? '新建角色' : '编辑角色资料'">
    <header class="form-head">
      <button class="ibtn" type="button" aria-label="返回角色" @click="cancel"><AppIcon name="i-back"/></button>
      <h3>{{ target.mode === 'new' ? '新建角色' : '编辑资料' }}</h3>
    </header>
    <form class="form-scroll" @submit.prevent="job.save()">
      <p v-if="issue" class="form-note warn" role="status">{{ issue }}</p>
      <p v-if="job.loading.value" class="form-note" role="status">正在读取资料…</p>
      <fieldset :disabled="disabled">
        <label class="field"><span>名称</span><input ref="nameInput" v-model="form.name" type="text" required autocomplete="off" /></label>
        <label class="field"><span>别名</span><input v-model="form.aliases" type="text" placeholder="多个用「、」分隔" autocomplete="off" /></label>
        <label class="field">
          <span>简介 <small :class="{ over: briefCount > BRIEF_MAX }">{{ briefCount }}／{{ BRIEF_MAX }}</small></span>
          <textarea v-model="form.brief" rows="2" :disabled="!!locked('brief')"></textarea>
          <small v-if="locked('brief')" class="form-note">{{ locked('brief') }}</small>
        </label>
        <div class="field-group" role="group" :aria-labelledby="`${id}-tags`">
          <h4 :id="`${id}-tags`">TAG</h4>
          <p v-if="locked('tags')" class="form-note warn">{{ locked('tags') }}</p>
          <template v-else>
            <p v-if="tagsFile" class="form-note">TAG 存放在 {{ tagsFile }}（纯文本），只保存共同 TAG。<button class="btn btn-link btn-sm" type="button" @click="job.moveTags()">改存到 char.json</button></p>
            <label class="field"><span>共同 TAG</span><textarea v-model="form.prompt" rows="3" spellcheck="false"></textarea></label>
            <template v-if="!tagsFile">
              <label class="field"><span>共同负面 TAG</span><textarea v-model="form.negative" rows="2" spellcheck="false"></textarea></label>
              <ol v-if="form.outfits.length" class="outfits" aria-label="服装列表">
                <li v-for="(o, i) in form.outfits" :key="i" class="outfit">
                  <div class="outfit-head">
                    <label class="field outfit-name"><span>服装名称</span><input v-model="o.label" type="text" autocomplete="off" /></label>
                    <div class="outfit-tools">
                      <button class="ibtn" type="button" :aria-label="`上移服装 ${i + 1}`" title="上移" :disabled="i === 0" @click="move(i, -1)"><AppIcon name="i-chevron" class="up"/></button>
                      <button class="ibtn" type="button" :aria-label="`下移服装 ${i + 1}`" title="下移" :disabled="i === form.outfits.length - 1" @click="move(i, 1)"><AppIcon name="i-chevron" class="down"/></button>
                      <button class="ibtn" type="button" :aria-label="`删除服装 ${i + 1}`" title="删除" @click="form.outfits.splice(i, 1)"><AppIcon name="i-close"/></button>
                    </div>
                  </div>
                  <label class="field"><span>服装 TAG</span><textarea v-model="o.prompt" rows="2" spellcheck="false"></textarea></label>
                  <label class="field"><span>服装负面 TAG</span><textarea v-model="o.negative" rows="1" spellcheck="false"></textarea></label>
                </li>
              </ol>
              <button class="btn btn-quiet btn-sm add-outfit" type="button" @click="addOutfit"><AppIcon name="i-plus"/>添加服装</button>
            </template>
          </template>
        </div>
        <label class="field">
          <span>完整档案</span>
          <textarea v-model="form.profile" class="profile" rows="10" :disabled="!!locked('profile')"></textarea>
          <small v-if="locked('profile')" class="form-note">{{ locked('profile') }}</small>
        </label>
      </fieldset>
    </form>
    <footer class="form-foot">
      <div v-if="leaving" class="form-confirm" role="alertdialog" aria-label="有未保存的改动">
        <p>有未保存的改动。</p>
        <div class="form-actions">
          <button class="btn btn-sm btn-danger" type="button" @click="answerLeave(true)">放弃改动</button>
          <button ref="keepEditing" class="btn btn-sm" type="button" @click="answerLeave(false)">继续编辑</button>
        </div>
      </div>
      <div v-if="job.conflict.value?.kind === 'exists'" class="form-confirm" role="alertdialog" aria-label="角色目录已存在">
        <p>{{ job.conflict.value.target }} 已存在。</p>
        <div class="form-actions">
          <button class="btn btn-sm" type="button" @click="rename">改名</button>
          <button class="btn btn-sm" type="button" @click="job.save({ as: (job.conflict.value as { alternative: string }).alternative })">另存为 {{ job.conflict.value.alternative }}</button>
        </div>
      </div>
      <div v-else-if="job.conflict.value?.kind === 'external'" class="form-confirm" role="alertdialog" aria-label="资料已被外部修改">
        <p>已被外部修改：{{ job.conflict.value.paths.join('、') }}</p>
        <div class="form-actions">
          <button class="btn btn-sm btn-danger" type="button" @click="job.save({ force: true })">覆盖</button>
          <button class="btn btn-sm" type="button" @click="job.load()">重新载入</button>
        </div>
      </div>
      <p v-if="job.error.value" class="form-note warn" role="alert">{{ job.error.value }}</p>
      <div class="form-actions">
        <button class="btn btn-quiet" type="button" @click="cancel">取消</button>
        <button class="btn btn-primary" type="button" :disabled="disabled" @click="job.save()">{{ job.busy.value ? '正在保存…' : '保存' }}</button>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.character-form { display: flex; flex-direction: column; height: 100%; min-width: 0; min-height: 0; background: var(--chrome); }
.form-head { display: flex; flex: none; align-items: center; gap: var(--sp-2); padding: 12px 24px 8px; }
.form-head h3 { margin: 0; font-size: var(--fz-md); }
.form-head .ibtn { width: 32px; height: 32px; color: var(--fg-3); border-radius: var(--r2); }
.form-scroll { flex: 1; min-height: 0; padding: 4px 24px 16px; overflow: auto; overscroll-behavior: contain; }
fieldset { display: grid; gap: var(--sp-4); min-width: 0; margin: 0; padding: 0; border: 0; }
.field { display: grid; gap: 6px; min-width: 0; }
.field > span { display: flex; align-items: baseline; justify-content: space-between; gap: var(--sp-2); color: var(--fg-2); font-size: var(--fz-xs); }
.field small { color: var(--fg-3); font: var(--fz-2xs) var(--mono); }
.field small.over { color: var(--warn); }
.field input, .field textarea { width: 100%; }
.field textarea { font-size: var(--fz-sm); }
.profile { min-height: 200px; }
.field-group { display: grid; gap: var(--sp-3); min-width: 0; }
.field-group h4 { margin: 0; color: var(--fg); font-size: var(--fz-sm); font-weight: var(--fw-medium); }
.outfits { display: grid; gap: var(--sp-3); margin: 0; padding: 0; list-style: none; }
.outfit { display: grid; gap: var(--sp-2); padding: 12px; border: 1px solid var(--line); border-radius: var(--r3); }
.outfit-head { display: flex; align-items: flex-end; gap: var(--sp-2); }
.outfit-name { flex: 1; }
.outfit-tools { display: flex; flex: none; gap: 2px; }
.outfit-tools .ibtn { width: 32px; height: 36px; color: var(--fg-3); border-radius: var(--r2); }
.outfit-tools .up { transform: rotate(-90deg); }
.outfit-tools .down { transform: rotate(90deg); }
.add-outfit { justify-self: start; }
.form-note { margin: 0; color: var(--fg-3); font-size: var(--fz-xs); overflow-wrap: anywhere; }
.form-note.warn { color: var(--warn); }
.form-foot { display: grid; flex: none; gap: var(--sp-3); padding: 12px 24px 16px; border-top: 1px solid var(--line); }
.form-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--sp-2); }
.form-confirm { display: grid; gap: var(--sp-2); padding: 10px 12px; border: 1px solid var(--warn); border-radius: var(--r2); }
.form-confirm p { margin: 0; font-size: var(--fz-xs); overflow-wrap: anywhere; }
.form-confirm .form-actions { justify-content: flex-start; }
@container project-window (max-width: 760px) {
  .form-head, .form-scroll, .form-foot { padding-inline: 16px; }
}
</style>
