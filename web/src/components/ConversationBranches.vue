<script setup lang="ts">
import { ref, watch } from "vue";
import { useRouter } from "vue-router";
import { api, post } from "@/lib/api";
import { useZelos, type Task } from "@/stores/zelos";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
type Node = {
  id: string;
  role: string;
  content: string;
  parentId: string | null;
};
const props = defineProps<{
  taskId: string;
  readOnly?: boolean;
  running: boolean;
}>();
const router = useRouter(),
  zelos = useZelos(),
  open = ref(false),
  nodes = ref<Node[]>([]),
  branches = ref<any[]>([]),
  selected = ref<Node | null>(null),
  prompt = ref(""),
  error = ref(""),
  busy = ref(false),
  loading = ref(false);
let key = crypto.randomUUID();
watch(open, async (value) => {
  if (!value) return;
  selected.value = null;
  error.value = "";
  loading.value = true;
  try {
    const data = await api<{ nodes: Node[]; branches: any[] }>(
      `/tasks/${props.taskId}/conversation`,
    );
    nodes.value = data.nodes;
    branches.value = data.branches;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
});
function choose(node: Node) {
  selected.value = node;
  prompt.value = node.role === "user" ? node.content : "";
  key = crypto.randomUUID();
}
async function fork() {
  if (!selected.value || !prompt.value.trim()) return;
  busy.value = true;
  error.value = "";
  try {
    const task = await post<Task>(`/tasks/${props.taskId}/conversation/fork`, {
      entryId: selected.value.id,
      prompt: prompt.value.trim(),
      idempotencyKey: key,
    });
    zelos.upsertTask(task);
    open.value = false;
    await router.push(`/task/${task.id}`);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <button class="icon-button" aria-label="会话历史与分支" @click="open = true">
    <Icon name="GitBranch" /></button
  ><Dialog v-model:open="open"
    ><DialogContent class="branch-dialog"
      ><DialogHeader
        ><DialogTitle>会话历史与分支</DialogTitle
        ><DialogDescription
          >选一条消息，编辑后重跑或从该回复继续。原对话会保留；云端分支复制当前文件，本机分支继续使用同一目录。分支不会回滚文件或外部操作。</DialogDescription
        ></DialogHeader
      >
      <div v-if="branches.length" class="related-branches">
        <span>关联分支</span
        ><RouterLink
          v-for="branch in branches"
          :key="branch.id"
          :to="`/task/${branch.id === taskId ? branch.source_id : branch.id}`"
          @click="open = false"
          ><Icon name="GitBranch" :size="12" />{{
            branch.id === taskId ? "查看来源对话" : branch.title
          }}</RouterLink
        >
      </div>
      <p v-if="loading" class="muted">正在读取会话历史…</p>
      <p v-else-if="!nodes.length" class="muted">
        完成一次模型回复后，可在这里创建分支。
      </p>
      <div class="branch-history">
        <button
          v-for="node in nodes"
          :key="node.id"
          :disabled="readOnly || running || busy"
          :class="{ selected: selected?.id === node.id }"
          @click="choose(node)"
        >
          <span class="branch-dot" /><b>{{
            node.role === "user" ? "你" : "Zelos"
          }}</b
          ><span>{{ node.content }}</span
          ><small>{{
            node.role === "user" ? "编辑后重跑" : "从此处继续"
          }}</small>
        </button>
      </div>
      <form v-if="selected" class="branch-editor" @submit.prevent="fork">
        <label for="branch-prompt">{{
          selected.role === "user" ? "修改这条消息" : "新分支的下一条要求"
        }}</label
        ><textarea
          id="branch-prompt"
          v-model="prompt"
          rows="5"
          maxlength="32000"
          :disabled="busy"
        />
        <div>
          <Button variant="outline" type="button" @click="selected = null"
            >取消选择</Button
          ><Button type="submit" :disabled="busy || !prompt.trim()">{{
            busy ? "正在创建…" : "创建分支并执行"
          }}</Button>
        </div>
      </form>
      <p v-if="running" class="muted">
        当前任务执行结束或停止后，即可创建分支。
      </p>
      <p v-if="error" class="form-error" role="alert">
        {{ error }}
      </p></DialogContent
    ></Dialog
  >
</template>
<style scoped>
:global(.branch-dialog) {
  max-width: 720px !important;
  max-height: 90vh;
  overflow: auto;
}
.branch-history {
  max-height: 35vh;
  overflow: auto;
  padding: 4px 0;
}
.branch-history button {
  position: relative;
  display: grid;
  grid-template-columns: 14px 40px minmax(0, 1fr);
  gap: 8px;
  width: 100%;
  text-align: left;
  padding: 12px 9px;
  border-radius: 8px;
  font-size: 12px;
  align-items: start;
}
.branch-history button:hover,
.branch-history button.selected {
  background: var(--wb-hover);
}
.branch-history button:disabled {
  opacity: 0.6;
}
.branch-history b {
  font-weight: 500;
}
.branch-history button > span:not(.branch-dot) {
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.65;
}
.branch-dot {
  width: 7px;
  height: 7px;
  border: 1.5px solid var(--wb-brand);
  border-radius: 50%;
  margin-top: 5px;
}
.branch-history small {
  grid-column: 3;
  color: var(--wb-tertiary);
  font-size: 10px;
}
.branch-editor {
  display: grid;
  gap: 9px;
}
.branch-editor label {
  font-size: 12px;
}
.branch-editor textarea {
  width: 100%;
  padding: 12px;
  border: 1px solid var(--wb-line);
  border-radius: 8px;
  background: var(--wb-surface);
  font-size: 12px;
  line-height: 1.6;
  resize: vertical;
}
.branch-editor > div {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.related-branches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
  color: var(--wb-tertiary);
}
.related-branches a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--wb-brand);
}
</style>
