<script setup lang="ts">
import { ref } from 'vue';
import AppSelect from '../../../src/components/AppSelect.vue';
import Modal from '../../../src/components/Modal.vue';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '../../../src/components/ui/dropdown-menu';
const number = ref(0), optional = ref(''), required = ref(''), long = ref('0'), submissions = ref(0), opened = ref(false), action = ref('');
const numeric = [{value:0,label:'不重试'},{value:1,label:'重试 1 次',disabled:true},{value:2,label:'重试 2 次'}];
const choices = [{value:'',label:'默认工作空间'},{value:'cloud',label:'云端空间'},{value:'desktop',label:'本机目录'}];
const items = Array.from({length:45},(_,i)=>({value:String(i),label:i===4?'用于验收长名称完整换行的工作空间 · verylongfilenamewithoutspaces'.repeat(3):`工作空间 ${i+1}`,disabled:i===2}));
</script>
<template>
  <main style="padding:24px;max-width:720px;display:grid;gap:20px">
    <h1>下拉组件验收</h1>
    <label>数字选择<AppSelect id="numeric" v-model="number" :options="numeric" /></label>
    <label>默认选项<AppSelect id="optional" v-model="optional" :options="choices" /></label>
    <AppSelect id="disabled" model-value="cloud" :options="choices" disabled aria-label="禁用选择" />
    <form @submit.prevent="submissions++" style="display:grid;gap:12px"><label>必填范围<AppSelect id="required" v-model="required" name="scope" required :options="[{value:'',label:'请选择范围'},{value:'project',label:'当前项目'}]" /></label><button id="submit" type="submit">提交</button></form>
    <button id="dialog" @click="opened=true">打开弹窗</button>
    <DropdownMenu><DropdownMenuTrigger id="actions" style="width:32px">•••</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem @select="action='open'">打开</DropdownMenuItem><DropdownMenuItem @select="action='save'">另存为一份新的可编辑文件</DropdownMenuItem><DropdownMenuItem disabled>不可用操作</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
    <output id="state" style="min-width:0;overflow-wrap:anywhere">{{ JSON.stringify({number,optional,required,long,submissions,action}) }}</output>
  </main>
  <div style="position:fixed;bottom:12px;right:12px;max-width:calc(100vw - 24px)"><AppSelect id="long" v-model="long" :options="items" aria-label="长列表" /></div>
  <Modal v-model:open="opened" title="弹窗中的下拉列表"><label>连接位置<AppSelect id="nested" v-model="optional" :options="choices" /></label></Modal>
</template>
