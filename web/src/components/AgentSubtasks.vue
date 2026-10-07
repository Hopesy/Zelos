<script setup lang="ts">
import { ref,watch,onBeforeUnmount } from 'vue';
import { api,post } from '@/lib/api';
import AgentQuestion from './AgentQuestion.vue';
import type { ExecutionState } from '@/lib/agent-types';
const props=defineProps<{taskId:string;callId:string;running:boolean;readOnly?:boolean}>();
type Child={id:string;title:string;status:string;error?:string;output:string;parent_tool_call_id:string;permission_mode:string;tokens?:string;question?:ExecutionState['question']};
const items=ref<Child[]>([]),error=ref('');let timer:ReturnType<typeof setTimeout>|undefined,epoch=0;
const labels:Record<string,string>={queued:'等待执行',running:'执行中',waiting:'等待答复',completed:'已完成',blocked:'需要处理',failed:'执行失败',cancelled:'已停止',interrupted:'执行中断'};
async function refresh(){
  clearTimeout(timer);const version=epoch;
  try{const result=await api<Child[]>(`/tasks/${props.taskId}/subtasks`);if(version!==epoch)return;items.value=result.filter(child=>child.parent_tool_call_id===props.callId);error.value='';}
  catch(e){if(version===epoch)error.value=(e as Error).message;}
  finally{if(version===epoch&&(props.running||items.value.some(child=>['queued','running','waiting'].includes(child.status))))timer=setTimeout(refresh,900);}
}
async function cancel(child:Child){try{await post(`/tasks/${child.id}/cancel`,{});await refresh();}catch(e){error.value=(e as Error).message;}}
watch(()=>[props.taskId,props.callId,props.running],()=>{epoch++;items.value=[];void refresh();},{immediate:true});
onBeforeUnmount(()=>{epoch++;clearTimeout(timer);});
</script>
<template>
  <div v-if="items.length||error" class="agent-subtasks">
    <article v-for="child in items" :key="child.id" :data-child-id="child.id">
      <div class="subtask-heading">
        <Icon name="GitBranch" :size="14"/>
        <RouterLink :to="`/task/${child.id}`" :title="child.title">{{child.title}}</RouterLink>
        <small v-if="child.permission_mode==='plan'">只读</small>
        <span :class="{live:child.status==='running'}">{{labels[child.status]||child.status}}</span>
        <button v-if="!readOnly&&['queued','running','waiting'].includes(child.status)" :aria-label="`停止子任务：${child.title}`" @click="cancel(child)"><Icon name="Square" :size="12"/></button>
      </div>
      <AgentQuestion v-if="child.question&&['running','waiting'].includes(child.status)" :task-id="child.id" :question="child.question" :read-only="readOnly" @answered="refresh"/>
      <p v-else-if="child.error" class="subtask-error">{{child.error}}</p>
      <details v-else-if="child.output"><summary>查看{{child.status==='running'?'当前输出':'结果'}}<span v-if="Number(child.tokens)>0">{{Number(child.tokens).toLocaleString()}} tokens</span></summary><p>{{child.output}}</p><RouterLink :to="`/task/${child.id}`">打开完整记录</RouterLink></details>
    </article>
    <p v-if="error" class="subtask-error" role="alert">{{error}}<button @click="refresh">重试</button></p>
  </div>
</template>
<style scoped>
.agent-subtasks{margin:2px 0 8px 26px;border-left:1px solid var(--wb-line);padding-left:12px;font-size:12px;min-width:0}.agent-subtasks article+article{margin-top:10px}.subtask-heading{display:flex;align-items:center;gap:7px;min-height:28px;min-width:0}.subtask-heading>a{color:var(--wb-text);font-weight:550;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.subtask-heading small{font-size:10px;color:var(--wb-tertiary);padding:1px 5px;border:1px solid var(--wb-line);border-radius:4px}.subtask-heading>span{font-size:11px;color:var(--wb-tertiary);white-space:nowrap}.subtask-heading .live{color:var(--wb-brand)}.subtask-heading button{display:grid;place-items:center;padding:5px;background:transparent;border:0;color:var(--wb-tertiary);border-radius:5px}.subtask-heading button:hover{background:var(--wb-hover);color:var(--wb-text)}summary{cursor:pointer;color:var(--wb-tertiary);padding:4px 0}summary span{float:right;font-size:10px}details p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65;max-height:220px;overflow:auto;margin:5px 0}.subtask-error{color:var(--wb-danger,#bd5353);overflow-wrap:anywhere}.agent-subtasks :deep(.agent-question){margin:6px 0}.agent-subtasks a{color:inherit}
</style>
