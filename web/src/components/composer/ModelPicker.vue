<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useZelos } from '@/stores/zelos';
import { patch } from '@/lib/api';
import ThinkingSlider from '../ThinkingSlider.vue';
import ModelMark from '../ModelMark.vue';
const props = defineProps<{ modelValue: string; disabled?: boolean; scheduled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [model: string] }>();
const zelos = useZelos(), open = ref(false), search = ref(''), list = ref<HTMLElement>();
const models = computed(() => zelos.modelConfig.configured ? zelos.modelConfig.modelIds : []);
const filtered = computed(() => models.value.filter(model => model.toLowerCase().includes(search.value.trim().toLowerCase())));
const options = computed(() => zelos.modelConfig.options);
const depth = computed(() => options.value.thinkingLevel);
const savingDepth = ref(false), depthError = ref('');
const depthRow = ref<HTMLElement>();
let generation = 0;
onBeforeUnmount(() => { generation++; });
watch(open, value => { if (value) search.value=''; });
watch(() => zelos.user?.id, () => { generation++;open.value=false;search.value='';savingDepth.value=false;depthError.value=''; });
watch(() => props.disabled, value => { if (value) open.value=false; });
function select(model: string) { emit('update:modelValue', model);zelos.settings.model=model;open.value=false; }
function configure() { open.value=false;zelos.openSettings('models'); }
async function saveDepth(thinkingLevel: string) {
  if (savingDepth.value || props.disabled || !models.value.length || thinkingLevel === depth.value) return;
  const current = generation;
  savingDepth.value=true;depthError.value='';
  try {
    const config = await patch('/models/thinking', {thinkingLevel});
    if (current === generation) zelos.acceptModelConfig(config);
  } catch (e) { if (current === generation) depthError.value=(e as Error).message; }
  finally {
    if (current === generation) {
      savingDepth.value=false;
      await nextTick();
      if (current === generation && open.value && document.activeElement === document.body) {
        depthRow.value?.querySelector<HTMLElement>('input[type="range"]')?.focus({preventScroll:true});
      }
    }
  }
}
async function focusSelected(event: Event) {
  event.preventDefault();await nextTick();
  const row=list.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]') || list.value?.querySelector<HTMLButtonElement>('[role="menuitemradio"]');
  if (row) { row.focus({preventScroll:true});row.scrollIntoView({block:'center'}); }
  else list.value?.focus();
}
function navigate(event: KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault();event.stopPropagation();open.value=false;return; }
  if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
  if (event.target instanceof HTMLInputElement && event.target.type === 'range') return;
  if (!(event.target instanceof HTMLElement) || (event.target.tagName !== 'INPUT' && event.target.getAttribute('role') !== 'menuitemradio')) return;
  if ((event.target as HTMLElement).tagName === 'INPUT' && ['Home','End'].includes(event.key)) return;
  const rows = [...list.value?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') || []];
  if (!rows.length) return;
  event.preventDefault();
  const current=rows.indexOf(document.activeElement as HTMLButtonElement);
  const next=event.key==='Home' ? 0 : event.key==='End' ? rows.length-1 : event.key==='ArrowDown' ? (current+1)%rows.length : current < 0 ? rows.length-1 : (current-1+rows.length)%rows.length;
  rows[next]?.focus();
}
</script>
<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <button type="button" class="model-trigger compact-model-trigger" aria-label="选择模型" :title="modelValue || '配置模型'" :disabled="disabled || scheduled">
        <ModelMark :model="modelValue" /><span class="selected-model-id">{{ modelValue || '配置模型' }}</span><Icon name="ChevronDown" :size="11" class="model-chevron" />
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="end" :side-offset="6" class="compact-model-menu" aria-label="选择模型" @open-auto-focus="focusSelected" @keydown="navigate">
      <div v-if="models.length > 6" class="compact-model-search"><Icon name="Search" :size="14" /><input v-model="search" aria-label="搜索已启用模型" placeholder="搜索模型 ID" /><button v-if="search" type="button" aria-label="清除模型搜索" @click="search=''"><Icon name="X" :size="13" /></button></div>
      <div ref="list" class="compact-model-list" role="menu" aria-label="已启用的模型" tabindex="-1">
            <button v-for="model in filtered" :key="model" type="button" class="compact-model-row" role="menuitemradio" :aria-checked="model === modelValue" @click="select(model)">
              <span class="compact-model-name">{{ model }}</span><small v-if="model === zelos.modelConfig.model">默认</small><span class="compact-model-check"><Icon v-if="model === modelValue" name="Check" :size="14" /></span>
            </button>
        <p v-if="!filtered.length" class="compact-model-empty">{{ search ? '没有匹配的模型' : '配置模型服务后，即可在这里切换模型' }}</p>
      </div>
      <div class="compact-model-footer">
        <div v-if="models.length" ref="depthRow" class="model-depth-row">
          <ThinkingSlider :model-value="depth" :disabled="savingDepth || disabled" :saving="savingDepth" @update:model-value="saveDepth" />
        </div>
        <p v-if="depthError" class="model-depth-error" role="alert">{{ depthError }}</p>
        <button type="button" class="compact-model-config" @click="configure"><span>配置模型</span><Icon name="ArrowUpRight" :size="13" /></button>
      </div>
    </PopoverContent>
  </Popover>
</template>
<style scoped>
.compact-model-trigger { height:32px; padding:0 8px; border-radius:999px; gap:6px; font-size:12px; }.compact-model-trigger[data-state="open"] { background:var(--wb-panel); }.model-chevron { flex:none; color:var(--wb-tertiary); transition:transform .2s ease; }.compact-model-trigger[data-state="open"] .model-chevron { transform:rotate(180deg); }
:global(.compact-model-menu[data-slot="popover-content"]) { width:280px; max-width:calc(100vw - 24px); padding:8px; gap:0; border-radius:14px; border:1px solid var(--wb-line); background:var(--wb-surface); color:var(--wb-text); box-shadow:0 12px 40px #00000018,0 2px 8px #00000008; }
.compact-model-search { display:flex; align-items:center; gap:7px; margin:0 0 6px; padding:0 8px; height:32px; border-radius:7px; background:var(--wb-panel); color:var(--wb-tertiary); }.compact-model-search input { flex:1; width:0; font-size:12px; background:transparent; border:0; outline:0; color:var(--wb-text); }.compact-model-search button { display:grid; place-items:center; }
.compact-model-list { max-height:min(288px,calc(var(--reka-popover-content-available-height,400px) - 176px)); overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; }
.compact-model-row { display:flex; align-items:center; width:100%; height:34px; gap:9px; padding:0 8px; border-radius:7px; text-align:left; font-size:13px; transition:background .12s ease; }.compact-model-row:hover,.compact-model-row:focus-visible { background:var(--wb-panel); }.compact-model-row[aria-checked="true"] { background:var(--wb-panel); font-weight:600; }.compact-model-name { flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }.compact-model-row small { font-size:10px; font-weight:400; color:var(--wb-tertiary); }.compact-model-check { display:flex; width:16px; flex:none; color:var(--wb-brand); }
.compact-model-footer { margin-top:7px; padding-top:8px; border-top:1px solid var(--wb-line); }
.model-depth-row { padding:0 5px 10px; }
.model-depth-error { font-size:11px; color:var(--destructive); line-height:1.6; padding:0 4px 8px; overflow-wrap:anywhere; }
.compact-model-config { display:flex; align-items:center; justify-content:center; gap:5px; width:max-content; height:27px; margin:2px auto 0; padding:0 9px; border:0; border-radius:6px; background:transparent; font-size:11px; color:var(--wb-secondary); transition:background .15s,color .15s; }.compact-model-config:hover { background:var(--wb-panel); color:var(--wb-text); }.compact-model-config:active { background:var(--wb-selected); }.compact-model-config svg { color:var(--wb-tertiary); }
.compact-model-empty { padding:20px 12px; text-align:center; color:var(--wb-tertiary); font-size:12px; line-height:1.8; }
button:focus-visible,.compact-model-search:focus-within { outline:2px solid var(--wb-brand); outline-offset:1px; }@media(prefers-reduced-motion:reduce) { .model-chevron,.compact-model-row { transition:none; } }
</style>
