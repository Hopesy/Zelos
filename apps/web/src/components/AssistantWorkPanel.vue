<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { api, post, formatDate } from '@/lib/api';
import { useZelos } from '@/stores/zelos';
import SettingsSelect from './SettingsSelect.vue';
import ScheduleTimingFields from './ScheduleTimingFields.vue';
import AssistantEventSources from './AssistantEventSources.vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
const props=defineProps<{revision?:number;paused:boolean}>();
const zelos=useZelos(),open=ref(false),busy=ref(false),tab=ref('goals'),query=ref('');
const work=ref<{responsibilities:any[];followups:any[];notes:any[];next:number|null;activeCount:number}>({responsibilities:[],followups:[],notes:[],next:null,activeCount:0});
const edit=ref<any>(null),timingFor=ref<any>(null),error=ref('');
const frequency=ref('每天'),time=ref('09:00'),date=ref(''),timezone=ref(Intl.DateTimeFormat().resolvedOptions().timeZone),weekdays=ref([1]),monthDay=ref(1),endsAt=ref('');
const stateOptions=[{value:'active',label:'进行中'},{value:'waiting',label:'等待进展'},{value:'needs_input',label:'需要补充'},{value:'paused',label:'已暂停'},{value:'cancelled',label:'已取消'}];
const labels:Record<string,string>={...Object.fromEntries(stateOptions.map(o=>[o.value,o.label])),completed:'已完成'};
const active=computed(()=>work.value.activeCount);
const visible=computed(()=>work.value.responsibilities);
let generation=0,loadedOffset=0,searchTimer:ReturnType<typeof setTimeout>|undefined;
const requestKeys=new Map<string,string>();
function requestKey(value:unknown){const digest=JSON.stringify(value);if(!requestKeys.has(digest))requestKeys.set(digest,crypto.randomUUID());return requestKeys.get(digest)!;}
async function refresh(){const gen=++generation;try{const pages=await Promise.all(Array.from({length:loadedOffset/100+1},(_,index)=>api('/assistant/work?'+new URLSearchParams({query:query.value,offset:String(index*100)}))));if(gen!==generation)return;const last=pages.at(-1)!;work.value={...last,...Object.fromEntries(['responsibilities','followups','notes'].map(key=>[key,[...new Map(pages.flatMap(page=>page[key]).map(row=>[row.id,row])).values()]]))};}catch(e){if(gen===generation)error.value=(e as Error).message;}}
async function more(){if(work.value.next===null||busy.value)return;busy.value=true;loadedOffset=work.value.next;try{await refresh();}finally{busy.value=false;}}
async function action(run:()=>Promise<unknown>){if(busy.value)return;busy.value=true;error.value='';try{await run();requestKeys.clear();edit.value=null;timingFor.value=null;await refresh();}catch(e){error.value=(e as Error).message;}finally{busy.value=false;}}
function choose(row:any){edit.value={id:row.id,version:row.version,title:row.title,goal:row.goal,criteria:row.criteria,priority:row.priority,state:row.state==='completed'?'active':row.state,evidence:[]};timingFor.value=null;}
function save(){return action(()=>post('/assistant/work',{key:requestKey(edit.value),value:edit.value}));}
function schedule(){const value={responsibilityId:timingFor.value.id,responsibilityVersion:timingFor.value.version,reason:timingFor.value.title,timing:{frequency:frequency.value,time:time.value,date:date.value||undefined,timezone:timezone.value,weekdays:weekdays.value,monthDay:monthDay.value},endsAt:endsAt.value?new Date(endsAt.value).toISOString():undefined};return action(()=>post('/assistant/followups',{key:requestKey(value),value}));}
watch(()=>props.revision,()=>void refresh(),{immediate:true});
watch(()=>zelos.accountEpoch,()=>{generation++;open.value=false;query.value='';loadedOffset=0;requestKeys.clear();work.value={responsibilities:[],followups:[],notes:[],next:null,activeCount:0};void refresh();});
watch(query,()=>{generation++;clearTimeout(searchTimer);loadedOffset=0;searchTimer=setTimeout(()=>void refresh(),200);});
watch(open,value=>{if(value)void refresh();else{edit.value=null;timingFor.value=null;error.value='';}});
onBeforeUnmount(()=>{generation++;clearTimeout(searchTimer);});
</script>
<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child><button class="work-trigger" aria-label="查看持续事项"><Icon name="SquareCheckBig" :size="16"/><span>进行中的事</span><small v-if="active">{{active}}</small></button></PopoverTrigger>
    <PopoverContent align="end" class="assistant-work-popover">
      <header><strong>{{timingFor?'安排跟进':edit?'编辑事项':'进行中的事'}}</strong><button v-if="edit||timingFor" aria-label="返回事项列表" @click="edit=null;timingFor=null"><Icon name="ArrowLeft" :size="16"/></button><button v-else aria-label="新建持续事项" :disabled="paused" @click="edit={title:'',goal:'',criteria:'',priority:0,state:'active',evidence:[]}"><Icon name="Plus" :size="16"/></button></header>
      <form v-if="edit" class="work-form" @submit.prevent="save">
        <label>事项<Input v-model="edit.title" required maxlength="160" placeholder="需要持续推进的事情"/></label>
        <label>目标<textarea v-model="edit.goal" required rows="3" placeholder="要达成什么结果"/></label>
        <label>完成标准<textarea v-model="edit.criteria" required rows="2" placeholder="如何确认这件事已经完成"/></label>
        <SettingsSelect :model-value="String(edit.priority)" label="优先级" :options="[{value:'0',label:'普通'},{value:'1',label:'优先'},{value:'2',label:'高优先'},{value:'3',label:'最高优先'}]" @update:model-value="edit.priority=Number($event)"/>
        <SettingsSelect v-model="edit.state" label="事项状态" :options="stateOptions"/>
        <Button size="sm" type="submit" :disabled="busy">{{busy?'正在保存…':'保存'}}</Button>
      </form>
      <form v-else-if="timingFor" class="work-form" @submit.prevent="schedule">
        <p>{{timingFor.title}}</p>
        <ScheduleTimingFields v-model:frequency="frequency" v-model:time="time" v-model:date="date" v-model:timezone="timezone" v-model:weekdays="weekdays" v-model:month-day="monthDay"/>
        <label>结束时间（可选）<Input v-model="endsAt" type="datetime-local"/></label>
        <Button size="sm" type="submit" :disabled="busy">安排跟进</Button>
      </form>
      <template v-else>
        <nav><button v-for="item in [{id:'goals',label:'事项'},{id:'followups',label:'跟进'},{id:'notes',label:'工作记录'},{id:'sources',label:'事件源'}]" :key="item.id" :class="{selected:tab===item.id}" @click="tab=item.id">{{item.label}}</button></nav>
        <div class="work-scroll">
          <Input v-if="tab!=='sources'" v-model="query" placeholder="查找事项或工作记录" aria-label="查找持续事项"/>
          <template v-if="tab==='goals'">
            <article v-for="row in visible" :key="row.id">
              <div class="work-row"><strong>{{row.title}}</strong><small :class="row.state">{{labels[row.state]}}</small></div>
              <p>{{row.goal}}</p><small class="criteria">完成标准：{{row.criteria}}</small>
              <div class="row-actions"><button :disabled="busy" @click="choose(row)"><Icon :name="row.state==='completed'?'RotateCcw':'SquarePen'" :size="13"/>{{row.state==='completed'?'重新开启':'编辑'}}</button><button v-if="!['paused','completed','cancelled'].includes(row.state)" :disabled="busy||paused" @click="timingFor=row"><Icon name="CalendarClock" :size="13"/>安排跟进</button></div>
              <RouterLink v-for="proof in row.evidence" :key="proof.taskId" :to="'/task/'+proof.taskId" @click="open=false">{{proof.summary}} <Icon name="ArrowUpRight" :size="12"/></RouterLink>
            </article>
            <p v-if="!work.responsibilities.length" class="empty">把需要持续推进的事情交给助手，目标和进展会留在这里。</p>
          </template>
          <template v-else-if="tab==='followups'">
            <article v-for="row in work.followups" :key="row.id"><div class="work-row"><strong>{{row.reason}}</strong><button title="取消跟进" :aria-label="'取消跟进：'+row.reason" :disabled="busy" @click="action(()=>post('/assistant/followups/cancel',{id:row.id}))"><Icon name="X" :size="14"/></button></div><p>{{row.timing.frequency}} · {{row.timing.time}} · {{row.timezone}}</p><small>下次 {{formatDate(row.next_run)}}</small></article>
            <p v-if="!work.followups.length" class="empty">尚未安排周期跟进。</p>
          </template>
          <AssistantEventSources v-else-if="tab==='sources'" :responsibilities="work.responsibilities" :paused="paused"/>
          <template v-else>
            <article v-for="row in work.notes" :key="row.id"><div class="work-row"><small>{{({fact:'事实',decision:'决定',constraint:'约束',progress:'进度'} as Record<string,string>)[row.kind]}}</small><button :disabled="busy" :aria-label="'遗忘记录：'+row.note_key" title="遗忘这条记录" @click="action(()=>post('/assistant/notes/forget',{id:row.id,version:row.version}))"><Icon name="Trash2" :size="14"/></button></div><p>{{row.content}}</p><RouterLink v-if="row.source_task_id" :to="'/task/'+row.source_task_id" @click="open=false">查看来源 <Icon name="ArrowUpRight" :size="12"/></RouterLink></article>
            <p v-if="!work.notes.length" class="empty">工作中的事实、决定和进度会保存在这里。</p>
          </template>
          <button v-if="tab!=='sources'&&work.next!==null" class="load-more" :disabled="busy" @click="more">{{busy?'正在加载…':'加载更多'}}</button>
        </div>
      </template>
      <p v-if="error" class="work-error" role="alert">{{error}}</p>
    </PopoverContent>
  </Popover>
</template>
<style scoped>
.work-trigger{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:7px;font-size:12px;color:var(--wb-secondary);white-space:nowrap}.work-trigger:hover{background:var(--wb-hover)}.work-trigger small{font-size:10px;padding:1px 5px;background:var(--wb-selected);border-radius:5px}
header,.work-row{display:flex;align-items:center;justify-content:space-between;gap:12px}header{padding:14px 16px;border-bottom:1px solid var(--wb-line)}header strong{font-size:13px;font-weight:550}header button{padding:4px;border-radius:5px}nav{display:flex;gap:4px;padding:8px 12px;border-bottom:1px solid var(--wb-line)}nav button{padding:5px 10px;border-radius:6px;font-size:12px;color:var(--wb-secondary)}nav .selected{background:var(--wb-selected);color:var(--wb-text)}
.work-scroll{max-height:min(480px,60dvh);overflow:auto;overscroll-behavior:contain;padding:10px 16px 14px}.work-form{display:grid;gap:12px;padding:16px;max-height:65dvh;overflow:auto}.work-form label{display:grid;gap:6px;font-size:12px}.work-form textarea{resize:vertical;border:1px solid var(--z-border-strong);border-radius:8px;padding:8px 10px;background:var(--wb-surface);color:var(--wb-text);font-size:12px;line-height:1.6;outline:none;transition:border-color 120ms ease,box-shadow 120ms ease}.work-form textarea:focus-visible{border-color:var(--z-focus-line);box-shadow:0 0 0 3px var(--z-focus-ring)}.work-form>button{justify-self:end}article{padding:14px 0;border-bottom:1px solid var(--wb-line)}article:last-child{border:0}article strong{font-size:12.5px;font-weight:550}article p{font-size:12px;line-height:1.65;margin:7px 0;white-space:pre-wrap;overflow-wrap:anywhere}article small,.criteria{font-size:10.5px;line-height:1.6;color:var(--wb-tertiary)}.work-row small{padding:1px 6px;border-radius:5px;border:1px solid var(--wb-line);background:var(--wb-panel);white-space:nowrap;color:var(--wb-secondary)}.work-row .active{color:var(--wb-text);font-weight:500}.work-row .needs_input{color:var(--z-caution);background:var(--z-caution-soft);border-color:color-mix(in srgb,var(--z-caution) 28%,transparent)}.row-actions{display:flex;gap:14px;margin-top:10px}.row-actions button,article a{display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--wb-secondary);transition:color 120ms ease}.row-actions button:hover:not(:disabled),article a:hover{color:var(--wb-text)}article a{margin-top:8px}.empty{font-size:12px;line-height:1.8;text-align:center;color:var(--wb-tertiary);padding:30px 12px}.work-error{padding:10px 16px;color:var(--z-danger);font-size:12px}button:disabled{opacity:.5}button:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}
</style>
<style scoped>@media(max-width:640px){.work-trigger span{display:none}}</style>
<style>.assistant-work-popover[data-slot="popover-content"]{width:min(396px,calc(100vw - 32px));padding:0;gap:0;overflow:hidden;border:1px solid var(--z-border-strong);border-radius:13px;background:var(--wb-surface);box-shadow:var(--wb-shadow),var(--z-surface-highlight)}</style>
