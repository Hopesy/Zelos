<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { api, post } from "@/lib/api";

type Receipt = {
  eventId: string; key: string; name: string; runId: string; status: "started" | "resolved";
  target: "cloud" | "desktop"; created: string; input?: { text: string; truncated?: boolean };
  resolution?: { outcome: "applied" | "partially_applied" | "not_applied"; note: string; at: string };
};
type Page = { items: Receipt[]; pending: number; total: number; nextOffset: number | null; readOnly: boolean };
const props = defineProps<{ taskId: string; running: boolean; refreshKey?: string | number; readOnly?: boolean; showHistory?:boolean }>();
const emit = defineEmits<{ reviewed: [] }>();
const page = ref<Page>(), error = ref(""), loading = ref(false), busy = ref(false);
const selected = ref<Receipt>(), open = ref(false), outcome = ref<"" | "applied" | "partially_applied" | "not_applied">(""), note = ref(""), saveError = ref("");
let generation = 0, taskGeneration = 0, requestKey = crypto.randomUUID();
const editable = computed(() => !props.running && !props.readOnly && !page.value?.readOnly);
async function load(more = false) {
  if (props.running) return;
  const id = props.taskId, current = ++generation;
  const offset = more ? page.value?.nextOffset : 0;
  if (offset === null || offset === undefined) return;
  loading.value = true; error.value = "";
  try {
    const result = await api<Page>(`/tasks/${id}/receipts?offset=${offset}`);
    if (current !== generation || id !== props.taskId) return;
    if (more && page.value) result.items = [...new Map([...page.value.items, ...result.items].map(item => [item.key, item])).values()];
    page.value = result;
  } catch (e) { if (current === generation) error.value = (e as Error).message; }
  finally { if (current === generation) loading.value = false; }
}
watch(() => props.taskId, () => { taskGeneration++; generation++; page.value = undefined; open.value = false; selected.value = undefined; busy.value = false; error.value = ""; });
watch(() => [props.taskId, props.running, props.refreshKey], () => { void load(); }, { immediate: true });
onBeforeUnmount(() => { generation++; taskGeneration++; });
watch([outcome, note], () => { if (!busy.value) requestKey = crypto.randomUUID(); });
function review(item: Receipt) {
  selected.value = item; outcome.value = ""; note.value = ""; saveError.value = ""; requestKey = crypto.randomUUID(); open.value = true;
}
async function save() {
  if (!selected.value || !editable.value || !outcome.value || !note.value.trim() || busy.value) return;
  const id = props.taskId, current = taskGeneration;
  busy.value = true; saveError.value = "";
  try {
    await post(`/tasks/${id}/receipts/resolve`, { receiptId: selected.value.eventId, outcome: outcome.value, note: note.value.trim(), idempotencyKey: requestKey });
    if (current !== taskGeneration) return;
    open.value = false;
    await load();
    if (current === taskGeneration) emit("reviewed");
  } catch (e) {
    if (current === taskGeneration) { saveError.value = (e as Error).message; void load(); }
  } finally { if (current === taskGeneration) busy.value = false; }
}
const label = (item: Receipt) => ({ write: "写入文件", write_file: "生成文件", edit: "编辑文件", bash: "运行 Bash", powershell: "运行 PowerShell", mcp_call: "调用 MCP 工具", create_document: "生成 Word", create_spreadsheet: "生成 Excel", create_presentation: "生成演示文稿", create_pdf: "生成 PDF", create_media: "提交媒体作业", run_code: "执行代码", workspace_exec: "工作空间命令", install_dependencies: "安装依赖", import_repository: "导入仓库", start_preview: "启动预览", stop_preview: "停止预览" }[item.name] || item.name);
</script>

<template>
  <section v-if="!running && ((showHistory ? page?.total : page?.pending) || error)" class="receipt-review" aria-label="操作结果核对">
    <header><span class="receipt-icon"><Icon name="CheckSquare" :size="17" /></span><div><b>{{ page?.pending ? "有操作需要核对" : "操作核对记录" }}</b><p>{{ page?.pending ? "结果尚未确认，先检查已有文件或服务记录。" : "已保存核对依据，继续任务时会提供给 Agent。" }}</p></div><span v-if="page?.pending" class="receipt-count">{{ page.pending }} 项待处理</span></header>
    <p v-if="error" class="form-error" role="alert">{{ error }} <button type="button" class="retry" @click="load()">重新加载</button></p>
    <details v-if="page?.items.length" :open="!!page.pending" class="receipt-list"><summary>{{ page.pending ? "查看待核对操作" : "查看核对记录" }}</summary>
      <article v-for="item in (showHistory ? page.items : page.items.filter(item=>item.status==='started'))" :key="item.eventId" class="receipt-item">
        <div class="receipt-title"><b>{{ label(item) }}</b><span>{{ item.target === 'desktop' ? '本机' : '云端' }}</span><small>{{ item.status === 'started' ? '结果待确认' : item.resolution?.outcome === 'applied' ? '人工确认已完成' : item.resolution?.outcome === 'partially_applied' ? '人工确认部分生效' : '人工确认未生效' }}</small></div>
        <details v-if="item.input?.text" class="receipt-input"><summary>调用参数</summary><pre>{{ item.input.text }}</pre><small v-if="item.input.truncated">参数显示已截断，可结合执行记录核对。</small></details>
        <p v-if="item.resolution" class="receipt-note">{{ item.resolution.note }}</p>
        <div v-if="item.status === 'started'" class="receipt-action"><span>{{ editable ? '确认实际结果后，再记录结论。' : '由任务发起人核对处理。' }}</span><Button v-if="editable" size="sm" variant="outline" @click="review(item)">核对结果<Icon name="ArrowRight" :size="13" /></Button></div>
      </article>
      <Button v-if="page.nextOffset !== null" variant="ghost" size="sm" :disabled="loading" @click="load(true)">{{ loading ? '正在加载…' : '查看更多记录' }}</Button>
    </details>
  </section>
  <Modal v-model:open="open" title="核对操作结果" description="请先检查实际文件、进程或服务记录。保存结论不会重新执行操作，也不会直接将任务标记为完成。">
    <form class="receipt-form" @submit.prevent="save">
      <p v-if="selected" class="receipt-form-tool">{{ label(selected) }} · {{ selected.target === 'desktop' ? '本机执行' : '云端执行' }}</p>
      <fieldset :disabled="busy || !editable"><legend>实际结果</legend><label><input v-model="outcome" type="radio" value="applied" name="receipt-outcome" />已核对，操作已完成</label><label><input v-model="outcome" type="radio" value="partially_applied" name="receipt-outcome" />已核对，部分操作已生效</label><label><input v-model="outcome" type="radio" value="not_applied" name="receipt-outcome" />已核对，操作未生效</label></fieldset>
      <label class="receipt-evidence">核对依据<textarea v-model="note" rows="4" maxlength="1200" required :disabled="busy || !editable" placeholder="例如：已打开目标文件并确认修改；或已在服务记录中确认没有提交成功。" /></label>
      <p class="receipt-hint">如果仍无法确定，先保留待核对状态。本机和外部服务的操作许可仍按原有设置执行。</p>
      <p v-if="saveError" class="form-error" role="alert">{{ saveError }}</p>
      <div class="modal-actions"><Button type="button" variant="outline" :disabled="busy" @click="open = false">暂不处理</Button><Button type="submit" :disabled="busy || !editable || !outcome || !note.trim()">{{ busy ? '正在保存…' : '保存核对记录' }}</Button></div>
    </form>
  </Modal>
</template>

<style scoped>
.receipt-review { margin: 20px 0; border: 1px solid var(--z-border-strong); border-radius: 14px; background: var(--wb-surface); padding: 17px 18px; }
.receipt-review header { display: flex; align-items: flex-start; gap: 11px; }
.receipt-icon { display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border-radius: 9px; border: 1px solid color-mix(in srgb, var(--z-caution) 28%, transparent); background: var(--z-caution-soft); color: var(--z-caution); }
.receipt-review header b { font-size: 13px; font-weight: 550; }
.receipt-review header p { margin-top: 4px; font-size: 12px; color: var(--wb-tertiary); line-height: 1.6; }
.receipt-count { margin-left: auto; white-space: nowrap; border: 1px solid color-mix(in srgb, var(--z-caution) 28%, transparent); border-radius: 5px; background: var(--z-caution-soft); color: var(--z-caution); font-size: 11px; font-weight: 500; font-variant-numeric: tabular-nums; padding: 2px 8px; }
.receipt-list { margin-top: 13px; }
.receipt-list > summary, .receipt-input summary { cursor: pointer; color: var(--wb-secondary); font-size: 12px; }
.receipt-item { border-top: 1px solid var(--wb-line); margin-top: 12px; padding-top: 13px; }
.receipt-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12px; }
.receipt-title b { font-weight: 500; overflow-wrap: anywhere; }
.receipt-title > span { color: var(--wb-tertiary); font-size: 10px; border: 1px solid var(--wb-line); border-radius: 4px; padding: 1px 5px; }
.receipt-title small { margin-left: auto; color: var(--wb-tertiary); font-size: 11px; }
.receipt-input { margin-top: 10px; }
.receipt-input pre { margin-top: 8px; padding: 11px; font: 11px/1.7 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 190px; overflow: auto; border: 1px solid var(--wb-line); border-radius: 8px; background: var(--wb-panel); }
.receipt-input small, .receipt-hint { color: var(--wb-tertiary); font-size: 11px; line-height: 1.7; }
.receipt-action { display: flex; gap: 12px; align-items: center; justify-content: space-between; margin-top: 10px; }
.receipt-action > span, .receipt-note { font-size: 12px; color: var(--wb-secondary); line-height: 1.7; }
.receipt-note { white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 8px; }
.receipt-form { display: grid; gap: 15px; }
.receipt-form-tool { font-size: 12px; color: var(--wb-secondary); }
.receipt-form fieldset { display: grid; gap: 10px; border: 0; padding: 0; }
.receipt-form legend, .receipt-evidence { font-size: 12px; font-weight: 500; }
.receipt-form legend { margin-bottom: 9px; }
.receipt-form fieldset label { display: flex; align-items: center; gap: 8px; font-size: 13px; }
.receipt-form input { accent-color: var(--wb-primary); }
.receipt-evidence { display: grid; gap: 8px; }
.receipt-evidence textarea { background: var(--wb-surface); color: var(--wb-text); border: 1px solid var(--z-border-strong); border-radius: 9px; resize: vertical; padding: 11px; font-size: 12px; line-height: 1.7; font-weight: 400; outline: none; transition: border-color 120ms ease, box-shadow 120ms ease; }
.receipt-form textarea:focus-visible { border-color: var(--z-focus-line); box-shadow: 0 0 0 3px var(--z-focus-ring); outline: none; }
.retry { text-decoration: underline; font-size: 12px; }
@media (max-width: 540px) { .receipt-review { padding: 14px; } .receipt-count { display: none; } .receipt-action { flex-wrap: wrap; } .receipt-title small { width: 100%; margin-left: 0; } }
</style>
