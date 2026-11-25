<script setup lang="ts">
import {computed,ref,watch,onBeforeUnmount} from 'vue';
import {api,post} from '@/lib/api';
import {useZelos} from '@/stores/zelos';
import {agentTools} from '@/lib/agent-tools';
import {conversationTurns} from '@/lib/message-frames';
import ConversationMessage from '../ConversationMessage.vue';
import AgentQuestion from '../AgentQuestion.vue';
const props=defineProps<{parentId:string;taskId:string;active:boolean;readOnly?:boolean}>();
const zelos=useZelos(),detail=ref<any>(),error=ref(''),stopping=ref(false);
let generation=0,controller:AbortController|undefined,timer:ReturnType<typeof setTimeout>|undefined;
const running=computed(()=>['running','queued','waiting'].includes(detail.value?.status));
const tools=computed(()=>agentTools(detail.value?.events||[]));
const turns=computed(()=>conversationTurns(detail.value?.messages||[],detail.value?.events||[],tools.value));
async function refresh(){
  clearTimeout(timer);controller?.abort();const current=++generation;controller=new AbortController();
  if(!props.active)return;
  try{const next=await api<any>(`/tasks/${props.taskId}`,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
    if(current!==generation)return;if(next.parent_task_id!==props.parentId)throw Error('子任务归属已变化，请重新打开');detail.value=next;error.value='';
  }catch(e){if(current===generation&&!controller?.signal.aborted)error.value=(e as Error).message;}
  finally{if(current===generation&&props.active&&(running.value||error.value))timer=setTimeout(refresh,error.value?5000:1500);}
}
async function stop(){if(stopping.value||props.readOnly)return;const id=props.taskId;stopping.value=true;
  try{await post(`/tasks/${id}/cancel`);if(id===props.taskId)await refresh();}catch(e){if(id===props.taskId)error.value=(e as Error).message;}finally{stopping.value=false;}}
watch(()=>[props.taskId,props.parentId,zelos.accountEpoch],()=>{detail.value=undefined;error.value='';},{flush:'sync'});
watch(()=>[props.taskId,props.active,zelos.accountEpoch],()=>void refresh(),{immediate:true});
onBeforeUnmount(()=>{generation++;controller?.abort();clearTimeout(timer);});
</script>
<template>
  <section class="subtask-transcript" aria-label="子任务完整对话">
    <header><RouterLink :to="`/task/${taskId}`">{{detail?.title||'子任务'}}</RouterLink><button v-if="running&&!readOnly" :disabled="stopping" @click="stop">停止</button></header>
    <p v-if="error" role="alert">{{error}} <button @click="refresh">重试</button></p>
    <AgentQuestion v-if="detail?.agent_state?.question" :task-id="taskId" :question="detail.agent_state.question" :read-only="readOnly" @answered="refresh" />
    <ConversationMessage v-for="turn in turns" :key="turn.id" :message="turn.message" :frame="turn.frame" :parts="turn.parts" :tools="tools" :running="running" :run-id="turn.runId" disabled disabled-reason="在子任务页面中继续操作" />
    <p v-if="!detail&&!error">正在读取子任务对话…</p>
  </section>
</template>
<style scoped>
.subtask-transcript{height:100%;overflow:auto;padding:16px;min-width:0}.subtask-transcript header{position:sticky;top:-16px;z-index:2;display:flex;align-items:center;gap:12px;justify-content:space-between;margin-top:-12px;padding:12px 0;border-bottom:1px solid var(--wb-line);background:color-mix(in srgb,var(--wb-canvas) 90%,transparent);backdrop-filter:blur(8px);font-size:13px;font-weight:500}.subtask-transcript header a{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.subtask-transcript header a:hover{text-decoration:underline;text-underline-offset:3px}.subtask-transcript header button{flex:none;padding:3px 9px;border:1px solid var(--z-border-strong);border-radius:6px;background:var(--wb-surface);color:var(--wb-secondary);font-size:11.5px;transition:background-color 120ms ease,color 120ms ease}.subtask-transcript header button:hover:not(:disabled){background:var(--wb-hover);color:var(--wb-text)}.subtask-transcript button{font-size:12px}.subtask-transcript>p{margin-top:12px;font-size:12px;color:var(--wb-secondary)}
</style>
