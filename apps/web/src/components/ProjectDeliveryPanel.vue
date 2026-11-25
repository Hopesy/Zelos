<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useRouter} from 'vue-router';
import {api,post,formatDate,statusLabel} from '@/lib/api';
type FileRevision={id:string;path:string;sha256:string;bytes:number;version:number};
type Entry={sourceId:string;sha256:string;bytes:number;disposition:string;reason?:string;taskId?:string;executionStatus:string;deliveryStatus:string;reusedFromTaskId?:string;error?:string;references:{path?:string;fileId?:string}[];verification?:{status:string;errors:string[]};delivery?:{scope?:{pageCount:number;kind:string};files:FileRevision[]}};
type Project={taskId:string;status:string;entries:Entry[];sources:unknown;run?:{previousTaskId:string};summary?:{version:number;deliveryStatus:string;reviewStatus?:string};output?:{status:string;manifestPath:string;error?:string;output?:{version:number;files:number}};relations?:{relations:{id:string;description:string;evidence:{fileId:string;page?:number}[]}[]}};
type Question={id:string;sender_id:string;content:string;question_status:string;answer?:string;created:string;injected_at?:string;answered_at?:string;answer_processed_at?:string;wake_reason?:string};
const props=defineProps<{taskId:string;running:boolean;enabled?:boolean;revision?:string;summaryOnly?:boolean}>();
const emit=defineEmits<{updated:[]}>();
const router=useRouter(),project=ref<Project|null>(null),questions=ref<Question[]>([]),cursor=ref<string|null>(null),total=ref(0),selected=ref<string[]>([]);
const error=ref(''),busy=ref(false),loadingMore=ref(false),requestKey=ref(crypto.randomUUID());
const historyExpanded=ref(false);
const exporting=ref(false);
let timer:ReturnType<typeof setTimeout>|undefined,controller:AbortController|undefined,generation=0;
const terminal=computed(()=>!!project.value&&['completed','failed','blocked','cancelled','interrupted'].includes(project.value.status));
const actionable=computed(()=>project.value?.entries.filter(entry=>['process','pending'].includes(entry.disposition))||[]);
const missing=computed(()=>actionable.value.filter(entry=>entry.deliveryStatus!=='verified'));
const canRerun=computed(()=>selected.value.length>0&&missing.value.every(entry=>selected.value.includes(entry.sourceId)));
const questionStatus:Record<string,string>={awaiting_answer:'待主任务答复',answered:'已答复，待处理',processed:'已处理',invalidated:'已失效'};
async function refresh(){
  clearTimeout(timer);controller?.abort();const version=++generation;
  if(!props.enabled)return;
  controller=new AbortController();
  try{
    const [value,history]=await Promise.all([api<Project>(`/tasks/${props.taskId}/project-delivery`,{signal:controller.signal}),historyExpanded.value||props.summaryOnly?Promise.resolve({messages:questions.value,nextCursor:cursor.value,total:total.value}):api<{messages:Question[];nextCursor:string|null;total:number}>(`/tasks/${props.taskId}/agent-messages?questionsOnly=true&limit=20`,{signal:controller.signal})]);
    if(version!==generation)return;
    const initial=!project.value;
    const statusChanged=project.value&&project.value.status!==value.status;
    project.value=value;questions.value=history.messages;cursor.value=history.nextCursor;total.value=history.total;error.value='';
    if(statusChanged)emit('updated');
    if(initial)selected.value=missing.value.map(entry=>entry.sourceId);
  }catch(failure){if(version===generation&&!controller?.signal.aborted)error.value=(failure as Error).message;}
  finally{if(version===generation&&(props.running||project.value?.output?.status==='publishing'||error.value))timer=setTimeout(refresh,error.value?5000:3000);}
}
async function exportOutput(){
  if(exporting.value)return;const id=props.taskId;exporting.value=true;error.value='';
  try{await post(`/tasks/${id}/project-output`,{});if(id===props.taskId)await refresh();}
  catch(failure){if(id===props.taskId){await refresh();if(!['publishing','ready'].includes(project.value?.output?.status||''))error.value=(failure as Error).message;}}
  finally{exporting.value=false;}
}
async function more(){
  if(!cursor.value||loadingMore.value)return;
  const taskId=props.taskId,version=generation;loadingMore.value=true;
  try{
    const history=await api<{messages:Question[];nextCursor:string|null}>(`/tasks/${taskId}/agent-messages?questionsOnly=true&limit=20&before=${encodeURIComponent(cursor.value)}`);
    if(taskId!==props.taskId||version!==generation)return;
    questions.value.push(...history.messages.filter(item=>!questions.value.some(old=>old.id===item.id)));cursor.value=history.nextCursor;historyExpanded.value=true;
  }catch(failure){if(taskId===props.taskId)error.value=(failure as Error).message;}finally{loadingMore.value=false;}
}
async function rerun(){
  if(!canRerun.value||busy.value)return;busy.value=true;error.value='';
  try{const next=await post<{id:string}>(`/tasks/${props.taskId}/project-runs`,{sourceIds:selected.value,idempotencyKey:requestKey.value});await router.push(`/task/${next.id}`);}
  catch(failure){error.value=(failure as Error).message;}finally{busy.value=false;}
}
watch(selected,()=>{requestKey.value=crypto.randomUUID();});
watch(()=>props.taskId,()=>{project.value=null;questions.value=[];cursor.value=null;selected.value=[];error.value='';historyExpanded.value=false;});
watch(()=>[props.taskId,props.running,props.enabled,props.revision],()=>void refresh(),{immediate:true});
onBeforeUnmount(()=>{generation++;controller?.abort();clearTimeout(timer);});
</script>
<template>
  <section v-if="project?.sources" class="project-delivery" aria-label="项目交付">
    <div v-if="terminal" class="publication" role="status" aria-label="宿主交付状态">
      <strong>{{ project.summary?.deliveryStatus === 'complete' ? '项目文件核验完成' : '项目交付存在待处理项' }}</strong>
      <span v-if="project.summary"> · 汇总 v{{ project.summary.version }}</span>
      <p>{{ project.output?.status === 'ready' ? '标准交付已发布' : project.output?.status === 'publishing' ? '正在发布标准交付…' : project.output?.status === 'failed' ? '标准交付发布失败' : '标准目录待生成' }}</p>
      <code>{{ project.output?.manifestPath || `deliverables/${taskId}/manifest.json` }}</code>
      <p v-if="project.output?.error" class="error">{{ project.output.error }}</p>
      <div class="project-actions"><a :href="`/api/tasks/${taskId}/project-output/archive.zip`" download>下载标准 ZIP</a><a :href="`/api/tasks/${taskId}/project-output/manifest.json`" download="manifest.json">下载标准清单</a><button v-if="project.output?.status !== 'ready' || project.status === 'blocked' && project.summary?.deliveryStatus === 'complete'" type="button" :disabled="exporting || project.output?.status === 'publishing'" @click="exportOutput">{{ exporting ? '正在同步…' : project.output?.status === 'ready' ? '同步完成状态' : '生成标准目录' }}</button></div>
      <p class="muted">{{ actionable.length - missing.length }} / {{ actionable.length }} 份通过文件校验</p>
      <span v-if="project.summary?.reviewStatus === 'pending'" class="review-pending" aria-label="人工复核状态">待人工复核</span>
    </div>
    <template v-if="!summaryOnly">
    <header><strong>原图与交付</strong><span>{{ project.entries.length }} 份原件<span v-if="project.summary"> · 汇总 v{{ project.summary.version }}</span></span></header>
    <p v-if="project.run" class="muted">本次补跑来源：<RouterLink :to="`/task/${project.run.previousTaskId}`">上一运行</RouterLink></p>
    <p class="muted">{{ actionable.length - missing.length }} / {{ actionable.length }} 份通过文件校验 · 人工核对待完成</p>
    <details v-for="entry in project.entries" :key="entry.sourceId" class="source-row">
      <summary><label v-if="terminal && ['process','pending'].includes(entry.disposition)" @click.stop><input v-model="selected" type="checkbox" :value="entry.sourceId" :disabled="busy" :aria-label="`补跑 ${entry.references[0]?.path || entry.sha256.slice(0,12)}`" /></label><span class="source-name">{{ entry.references[0]?.path || `附件 ${entry.references[0]?.fileId?.slice(0,8)}` }}</span><span>{{ entry.disposition === 'reference' ? '参考' : entry.disposition === 'excluded' ? '已排除' : entry.deliveryStatus === 'verified' ? entry.reusedFromTaskId ? '已沿用' : '核验通过' : entry.verification?.status === 'failed' ? '核验未通过' : entry.verification?.status === 'verifying' ? '核验中' : entry.executionStatus === 'completed' ? '待核验' : entry.executionStatus === 'not_started' ? '待处理' : statusLabel(entry.executionStatus) }}</span></summary>
      <p class="identity">SHA256 {{ entry.sha256 }} · {{ entry.bytes.toLocaleString() }} 字节</p>
      <p v-if="entry.delivery?.scope">完整原件 · {{ entry.delivery.scope.pageCount }} 页/视图</p>
      <p v-if="entry.reason">{{ entry.reason }}</p>
      <ul v-if="entry.verification?.errors.length" class="error"><li v-for="(issue,index) in entry.verification.errors" :key="index">{{ issue }}</li></ul>
      <p v-else-if="entry.error" class="error">{{ entry.error }}</p>
      <p v-if="entry.taskId"><RouterLink :to="`/task/${entry.taskId}`">查看执行任务</RouterLink><span v-if="entry.reusedFromTaskId"> · <RouterLink :to="`/task/${entry.reusedFromTaskId}`">沿用来源</RouterLink></span></p>
      <details v-if="entry.delivery"><summary>{{ entry.delivery.files.length }} 个校验文件</summary><ul><li v-for="file in entry.delivery.files" :key="file.id"><a :href="`/api/files/${file.id}/download`" download>{{ file.path }}</a><small>v{{ file.version }} · {{ file.bytes.toLocaleString() }} 字节 · {{ file.sha256.slice(0,12) }}</small></li></ul></details>
    </details>
    <div v-if="terminal" class="project-actions rerun-actions"><button type="button" :disabled="busy || !canRerun" @click="rerun">{{ busy ? '正在建立…' : `补跑选中原图（${selected.length}）` }}</button></div>
    <p v-if="terminal && missing.length" class="muted">补跑需包含所有未校验原图；其余成果沿用已校验版本。</p>
    <details v-if="project.relations?.relations.length"><summary>跨图关系 · {{ project.relations.relations.length }} 条 · 待人工核对</summary><article v-for="relation in project.relations.relations" :key="relation.id"><p>{{ relation.description }}</p><a v-for="(evidence,index) in relation.evidence" :key="index" :href="`/api/files/${evidence.fileId}/download`" download>证据 {{ index + 1 }}<span v-if="evidence.page">（第 {{ evidence.page }} 页）</span> </a></article></details>
    <p v-if="historyExpanded" class="muted">正在查看已加载的问题历史。<button type="button" @click="historyExpanded=false;refresh()">刷新问题状态</button></p>
    <details v-if="total" class="project-questions"><summary>业务问题 · {{ total }} 条</summary><article v-for="question in questions" :key="question.id"><p>{{ question.content }}</p><small>{{ questionStatus[question.question_status] }} · {{ formatDate(question.created) }}</small><p v-if="question.answer">答复：{{ question.answer }}</p><small>{{ question.injected_at ? `已注入 ${formatDate(question.injected_at)}` : '待注入会话' }}<span v-if="question.wake_reason"> · {{ question.wake_reason }}</span></small><p><RouterLink :to="`/task/${question.sender_id}`">查看提问任务</RouterLink></p></article><button v-if="cursor" type="button" :disabled="loadingMore" @click="more">加载更早问题</button></details>
    </template>
  </section>
  <p v-if="error" class="error" role="status">{{ error }} <button type="button" @click="refresh">刷新</button></p>
</template>
<style scoped>
.publication{padding:13px 15px;margin-bottom:14px;border:1px solid var(--z-border-strong);border-radius:11px;background:var(--wb-surface);line-height:1.7}.publication code{display:inline-block;margin-top:4px;padding:2px 7px;border-radius:5px;border:1px solid var(--wb-line);background:var(--wb-panel);font-family:var(--font-mono);font-size:11px;color:var(--wb-secondary);overflow-wrap:anywhere}.publication p{margin:5px 0}
.review-pending{display:inline-flex;padding:2px 8px;border-radius:5px;border:1px solid color-mix(in srgb,var(--z-caution) 28%,transparent);background:var(--z-caution-soft);color:var(--z-caution);font-size:11px;font-weight:500}
.project-delivery{padding-bottom:18px;margin-bottom:18px;border-bottom:1px solid var(--wb-line)}header{display:flex;justify-content:space-between;gap:8px;margin-bottom:4px}header>span,.muted,small,.identity{color:var(--wb-tertiary);font-size:11px;font-variant-numeric:tabular-nums}.source-row{border-top:1px solid var(--wb-line);padding:10px 0}.source-row>summary{display:flex;align-items:center;gap:8px;cursor:pointer}.source-row>summary>span:last-child{padding:1px 7px;border-radius:5px;border:1px solid var(--wb-line);background:var(--wb-panel);font-size:10.5px;color:var(--wb-secondary)}.source-name{flex:1;font-weight:500;overflow-wrap:anywhere}.source-row p,.project-questions p{overflow-wrap:anywhere;line-height:1.65}.identity{font-family:var(--font-mono);word-break:break-all}a{color:var(--wb-text);font-weight:500;text-decoration:none}a:hover{text-decoration:underline}ul{padding-left:18px}li{margin:8px 0;overflow-wrap:anywhere}small{display:block}.project-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:12px}.project-actions a{display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:7px;border:1px solid var(--z-border-strong);background:var(--wb-panel);font-size:11.5px;text-decoration:none}.project-actions a:first-child{background:var(--wb-primary);border-color:var(--wb-primary);color:var(--wb-canvas)}.project-actions a:hover{text-decoration:none;opacity:.92}button{height:28px;border:1px solid var(--z-border-strong);background:var(--wb-surface);padding:0 10px;border-radius:7px;font-size:11.5px;font-weight:500;transition:background-color 120ms ease}button:hover:not(:disabled){background:var(--wb-hover)}button:disabled{opacity:.45;cursor:default}.error{color:var(--z-danger)}.project-questions{margin-top:14px}.project-questions article{padding:8px 0;border-bottom:1px solid var(--wb-line)}
</style>
