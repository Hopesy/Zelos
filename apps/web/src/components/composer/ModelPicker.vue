<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useZelos, type Task } from '@/stores/zelos';
import {api,post,patch} from '@/lib/api';
import ThinkingSlider from '../ThinkingSlider.vue';
import ModelMark from '../ModelMark.vue';
import { DEFAULT_THINKING_LEVEL, THINKING_OPTIONS } from '@/lib/model-options';
const props = defineProps<{ modelValue: string; thinkingLevel?: string | null; taskId?: string; disabled?: boolean; scheduled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [model: string]; 'update:thinkingLevel': [level: string]; busyChange: [busy: boolean] }>();
const zelos = useZelos(), open = ref(false), search = ref(''), list = ref<HTMLElement>();
const catalog=ref<any[]>([]),showAll=ref(false),refreshing=ref(false);
const baseProvider=computed(()=> (zelos.modelConfig as any).accountProvider||'zelos');
const selectedProvider=computed(()=>zelos.tasks.find(task=>task.id===props.taskId)?.model_provider||baseProvider.value);
const models = computed(() => {const base=zelos.modelConfig.configured?zelos.modelConfig.modelIds.map(id=>({id,provider:baseProvider.value,name:id,available:true,preferred:true})):[];return [...new Map([...base,...catalog.value.filter(model=>model.available)].map(model=>[model.provider+'\0'+model.id,model])).values()];});
const filtered = computed(() => models.value.filter(model => (showAll.value||model.preferred!==false)&&(model.id+' '+model.provider+' '+model.name).toLowerCase().includes(search.value.trim().toLowerCase())));
const isSelected=(model:any)=>model.id===props.modelValue&&model.provider===selectedProvider.value;
const options = computed(() => zelos.modelConfig.options);
const depth = computed(() => props.thinkingLevel || options.value.thinkingLevel || DEFAULT_THINKING_LEVEL);
const thinkingLevels=computed<string[]|undefined>(()=>catalog.value.find(model=>isSelected(model))?.thinkingLevels||(zelos.modelConfig as any).thinkingLevelsByModel?.[props.modelValue]);
const depthLabel = computed(() => (THINKING_OPTIONS.find(option => option.value === depth.value)
  || THINKING_OPTIONS.find(option => option.value === DEFAULT_THINKING_LEVEL))!.label);
const savingDepth = ref(false), depthError = ref('');
const depthRow = ref<HTMLElement>();
defineExpose({ show: () => { if (!props.disabled) open.value = true; } });
let generation = 0;
onBeforeUnmount(() => { generation++; });
async function loadCatalog(refresh=false){if(!props.taskId||refreshing.value)return;const current=generation;refreshing.value=true;try{const result=await (refresh?post<any>(`/tasks/${props.taskId}/model-catalog/refresh`,{}):api<any>(`/tasks/${props.taskId}/model-catalog`));if(current===generation){catalog.value=result.models||[];depthError.value=result.warning||'';}}catch(e){if(current===generation)depthError.value=(e as Error).message;}finally{if(current===generation)refreshing.value=false;}}
watch(open,value=>{if(value){search.value='';void loadCatalog();}});
watch(() => [zelos.user?.id, props.taskId], () => { generation++;catalog.value=[];refreshing.value=false;open.value=false;search.value='';savingDepth.value=false;depthError.value='';emit('busyChange',false); });
watch(() => props.disabled, value => { if (value) open.value=false; });
async function select(model:any) {
  if(savingDepth.value)return;
  const current=generation,levels:string[]|undefined=model.thinkingLevels||(zelos.modelConfig as any).thinkingLevelsByModel?.[model.id];
  const thinkingLevel=levels?.includes(depth.value)?depth.value:levels?.at(-1);
  try{
    if(props.taskId){
      savingDepth.value=true;emit('busyChange',true);
      const task=await post<Task>(`/tasks/${props.taskId}/model-selection`,{model:model.id,provider:model.provider,...(thinkingLevel?{thinkingLevel}:{})});
      if(current!==generation)return;zelos.upsertTask(task);emit('update:thinkingLevel',task.thinking_level||DEFAULT_THINKING_LEVEL);
    }else if(thinkingLevel)emit('update:thinkingLevel',thinkingLevel);
    emit('update:modelValue',model.id);if(model.provider===baseProvider.value)zelos.settings.model=model.id;open.value=false;
  }catch(e){if(current===generation)depthError.value=(e as Error).message;}
  finally{if(current===generation){savingDepth.value=false;emit('busyChange',false);}}
}
function configure() { open.value=false;zelos.openSettings('models'); }
async function saveDepth(thinkingLevel: string) {
  if (savingDepth.value || props.disabled || !models.value.length || thinkingLevel === depth.value) return;
  if (!props.taskId) { emit('update:thinkingLevel', thinkingLevel); return; }
  const current = generation;
  savingDepth.value=true;depthError.value='';
  emit('busyChange', true);
  try {
    const task = await patch<Task>(`/tasks/${props.taskId}/thinking`, {thinkingLevel});
    if (current === generation) { zelos.upsertTask(task); emit('update:thinkingLevel', task.thinking_level!); }
  } catch (e) { if (current === generation) depthError.value=(e as Error).message; }
  finally {
    if (current === generation) {
      savingDepth.value=false;
      emit('busyChange', false);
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
      <button type="button" class="model-trigger compact-model-trigger" aria-label="选择模型" :title="modelValue ? `${modelValue} · 思考强度 ${depthLabel}` : '配置模型'" :disabled="disabled || scheduled">
        <ModelMark :model="modelValue" /><span class="selected-model-id">{{ modelValue || '配置模型' }}</span><span v-if="modelValue" class="selected-model-thinking" :title="`思考强度：${depthLabel}`">{{ depthLabel }}</span><Icon name="ChevronDown" :size="11" class="model-chevron" />
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="end" :side-offset="6" class="compact-model-menu" aria-label="选择模型" @open-auto-focus="focusSelected" @keydown="navigate">
      <div v-if="models.length > 6" class="compact-model-search"><Icon name="Search" :size="14" /><input v-model="search" aria-label="搜索已启用模型" placeholder="搜索模型 ID" /><button v-if="search" type="button" aria-label="清除模型搜索" @click="search=''"><Icon name="X" :size="13" /></button></div>
      <div ref="list" class="compact-model-list" role="menu" aria-label="已启用的模型" tabindex="-1">
            <button v-for="model in filtered" :key="model.provider+'\0'+model.id" type="button" class="compact-model-row" role="menuitemradio" :aria-checked="isSelected(model)" :disabled="savingDepth" @click="select(model)">
              <span class="compact-model-name">{{ model.id }}<small v-if="model.provider!==baseProvider"> · {{model.provider}}</small></span><small v-if="model.id === zelos.modelConfig.model&&model.provider===baseProvider">默认</small><span class="compact-model-check"><Icon v-if="isSelected(model)" name="Check" :size="14" /></span>
            </button>
        <p v-if="!filtered.length" class="compact-model-empty">{{ search ? '没有匹配的模型' : '配置模型服务后，即可在这里切换模型' }}</p>
      </div>
      <button v-if="models.some(model=>model.preferred===false)" class="compact-model-row" @click="showAll=!showAll">{{showAll?'仅显示常用模型':'显示全部已连接模型'}}</button>
      <div class="compact-model-footer">
        <div v-if="models.length" ref="depthRow" class="model-depth-row" title="思考程度仅用于当前对话">
          <ThinkingSlider v-if="thinkingLevels" :model-value="depth" :levels="thinkingLevels" :disabled="savingDepth || disabled || refreshing" :saving="savingDepth" @update:model-value="saveDepth" />
          <span v-else>正在读取模型档位…</span>
        </div>
        <p v-if="depthError" class="model-depth-error" role="alert">{{ depthError }}</p>
        <div class="compact-model-actions" :class="{ 'has-refresh': taskId }">
          <button type="button" class="compact-model-config" @click="configure"><span>配置模型</span><Icon name="ArrowUpRight" :size="13" /></button>
          <button v-if="taskId" type="button" class="compact-model-refresh" :disabled="refreshing || savingDepth" :aria-busy="refreshing" :aria-label="refreshing ? '正在更新模型列表' : '更新模型列表'" :title="refreshing ? '正在更新模型列表…' : '更新模型列表'" @click="loadCatalog(true)"><Icon name="RefreshCw" :size="13" :class="{ 'is-refreshing': refreshing }" aria-hidden="true" /></button>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>
<style scoped>
.compact-model-trigger { height:28px; padding:0 9px; border-radius:7px; gap:6px; font-size:12.5px; color:var(--wb-secondary); transition:background-color .14s ease,color .14s ease; }.compact-model-trigger:hover:not(:disabled),.compact-model-trigger[data-state="open"] { background:var(--wb-hover); color:var(--wb-text); }.model-chevron { flex:none; margin-left:1px; color:var(--wb-tertiary); transition:transform .2s ease; }.compact-model-trigger[data-state="open"] .model-chevron { transform:rotate(180deg); }
.selected-model-thinking { display:inline-flex; align-items:center; flex:none; gap:5px; color:var(--wb-tertiary); font-size:11.5px; font-weight:450; }
.selected-model-thinking::before { content:'·'; color:var(--wb-tertiary); }
:global(.compact-model-menu[data-slot="popover-content"]) { width:284px; max-width:calc(100vw - 24px); padding:8px; gap:0; border-radius:12px; border:1px solid var(--z-border-strong); background:var(--wb-surface); color:var(--wb-text); box-shadow:var(--wb-shadow),var(--z-surface-highlight); }
.compact-model-search { display:flex; align-items:center; gap:7px; margin:0 0 6px; padding:0 8px; height:32px; border-radius:7px; background:var(--wb-panel); color:var(--wb-tertiary); }.compact-model-search input { flex:1; width:0; font-size:12px; background:transparent; border:0; outline:0; color:var(--wb-text); }.compact-model-search button { display:grid; place-items:center; }
.compact-model-list { max-height:min(288px,calc(var(--reka-popover-content-available-height,400px) - 176px)); overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; }
.compact-model-row { display:flex; align-items:center; width:100%; height:34px; gap:9px; padding:0 8px; border-radius:7px; text-align:left; font-size:13px; transition:background .12s ease; }.compact-model-row:hover,.compact-model-row:focus-visible { background:var(--wb-panel); }.compact-model-row[aria-checked="true"] { background:var(--wb-panel); font-weight:600; }.compact-model-name { flex:1; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }.compact-model-row small { font-size:10px; font-weight:400; color:var(--wb-tertiary); }.compact-model-check { display:flex; width:16px; flex:none; color:var(--wb-text); }
.compact-model-footer { margin-top:7px; padding-top:8px; border-top:1px solid var(--wb-line); }
.model-depth-row { padding:0 5px 10px; }
.model-depth-error { font-size:11px; color:var(--destructive); line-height:1.6; padding:0 4px 8px; overflow-wrap:anywhere; }
.compact-model-actions { display:flex; align-items:center; justify-content:center; gap:8px; padding:0 2px; }
.compact-model-actions.has-refresh { justify-content:space-between; }
.compact-model-actions .compact-model-config { margin:0; }
.compact-model-refresh { display:grid; place-items:center; flex:none; width:27px; height:27px; border-radius:6px; color:var(--wb-tertiary); transition:background .15s,color .15s; }
.compact-model-refresh:hover:not(:disabled) { background:var(--wb-panel); color:var(--wb-text); }
.compact-model-refresh:disabled { cursor:default; opacity:.55; }
.compact-model-refresh .is-refreshing { animation:model-refresh-spin 1s linear infinite; }
@keyframes model-refresh-spin { to { transform:rotate(360deg); } }
.compact-model-config { display:flex; align-items:center; justify-content:center; gap:5px; width:max-content; height:27px; margin:2px auto 0; padding:0 9px; border:0; border-radius:6px; background:transparent; font-size:11px; color:var(--wb-secondary); transition:background .15s,color .15s; }.compact-model-config:hover { background:var(--wb-panel); color:var(--wb-text); }.compact-model-config:active { background:var(--wb-selected); }.compact-model-config svg { color:var(--wb-tertiary); }
.compact-model-empty { padding:20px 12px; text-align:center; color:var(--wb-tertiary); font-size:12px; line-height:1.8; }
button:focus-visible,.compact-model-search:focus-within { outline:2px solid var(--wb-text); outline-offset:1px; }@media(prefers-reduced-motion:reduce) { .model-chevron,.compact-model-row,.compact-model-refresh { transition:none; } .compact-model-refresh .is-refreshing { animation:none; } }
</style>
