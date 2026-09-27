<script setup lang="ts">
import { ref, watch, onUnmounted } from "vue";
import { api, formatDate } from "@/lib/api";
import { useZelos } from "@/stores/zelos";
const zelos = useZelos(),
  usage = ref<any>(null),
  audit = ref<any[]>([]),
  error = ref(""),
  busy = ref(false);
let generation = 0;
onUnmounted(() => generation++);
async function load() {
  const version = ++generation;
  usage.value = null;
  audit.value = [];
  error.value = "";
  if (!zelos.authenticated) return;
  busy.value = true;
  try {
    const [data, logs] = await Promise.all([
      api("/usage"),
      api<any[]>("/audit"),
    ]);
    if (version === generation) {
      usage.value = data;
      audit.value = logs;
    }
  } catch (e) {
    if (version === generation) error.value = (e as Error).message;
  } finally {
    if (version === generation) busy.value = false;
  }
}
watch(() => zelos.user?.id, load, { immediate: true });
const number = (value: unknown) => Number(value || 0).toLocaleString("zh-CN");
function actionLabel(action: string) {
  const teams: Record<string, string> = {
    "team.create": "创建团队",
    "team.invite": "生成团队邀请",
    "team.join": "加入团队",
    "team.role": "调整成员角色",
    "team.transfer": "转移团队所有权",
    "team.remove-member": "移除成员或退出团队",
    "team.delete": "删除团队",
  };
  if (teams[action]) return teams[action];
  const [method, path = ""] = action.split(" ");
  const special: Record<string, string> = {
    "/api/auth/password": "修改登录密码",
    "/api/auth/logout": "退出登录",
    "/api/models/test": "测试模型连接",
    "/api/tasks/:id/messages": "继续任务对话",
    "/api/tasks/:id/cancel": "停止任务",
    "/api/jobs/:id/cancel": "停止工具作业",
    "/api/jobs/:id/resume": "恢复查询视频进度",
    "/api/web/search": "联网搜索",
    "/api/web/read": "阅读网页",
    "/api/teams/accept": "接受团队邀请",
  };
  if (special[path]) return special[path];
  const nouns: Record<string, string> = {
    jobs: "工具作业",
    tasks: "任务",
    projects: "项目",
    files: "文件",
    documents: "文档",
    schedules: "定时任务",
    models: "模型配置",
    services: "扩展服务",
    memories: "记忆",
    skills: "技能",
    settings: "个人设置",
    teams: "团队设置",
  };
  const noun = nouns[path.split("/")[2] || ""] || "记录";
  return (
    ({ POST: "提交", PATCH: "更新", DELETE: "删除" }[method || ""] || "查看") +
    noun
  );
}
</script>
<template>
  <div>
    <div class="extension-heading">
      <div>
        <h3>用量与记录</h3>
        <p class="settings-hint">
          {{ usage?.month || "本月" }} · 按 UTC 自然月统计
        </p>
      </div>
      <Button variant="outline" :disabled="busy" @click="load"
        ><Icon name="RefreshCw" />刷新</Button
      >
    </div>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <div v-if="usage" class="usage-grid">
      <article>
        <small>任务轮次</small><strong>{{ number(usage.tasks) }}</strong
        ><span>{{
          usage.taskLimit ? "月额度 " + number(usage.taskLimit) : "未设置月额度"
        }}</span>
      </article>
      <article>
        <small>模型 Token</small
        ><strong>{{
          number(
            Number(usage.input_tokens) +
              Number(usage.output_tokens) +
              Number(usage.cache_tokens),
          )
        }}</strong
        ><span
          >输入 {{ number(usage.input_tokens) }} · 输出
          {{ number(usage.output_tokens) }}</span
        >
      </article>
      <article>
        <small>文件存储</small
        ><strong
          >{{ (Number(usage.files.bytes) / 1024 / 1024).toFixed(1) }}
          <em>MB</em></strong
        ><span>{{ usage.files.count }} 个自有文件</span>
      </article>
      <article>
        <small>工具作业</small
        ><strong
          >{{ usage.jobs.completed }} <em>/ {{ usage.jobs.total }}</em></strong
        ><span>已完成 / 本月提交</span>
      </article>
    </div>
    <p class="settings-hint">
      任务每次新建或追问计为一轮，失败与停止也会计入；重复提交不重复计数，删除记录不返还额度。Token
      使用模型返回的用量，不包含独立媒体服务费用。
    </p>
    <div class="settings-card plan-summary">
      <b>自有模型服务</b>
      <p class="muted">
        模型和媒体费用由你配置的供应商收取，费用明细请在对应供应商查看。
      </p>
      <Button variant="outline" @click="zelos.openSettings('models')"
        >管理模型服务</Button
      >
    </div>
    <h4 style="margin-top: 24px">操作记录</h4>
    <div class="audit-list">
      <div v-for="entry in audit" :key="entry.id" class="extension-row">
        <div>
          <b>{{ actionLabel(entry.action) }}</b
          ><small>{{ formatDate(entry.created) }}</small>
        </div>
        <small>{{ entry.resource_id?.slice(0, 8) || "—" }}</small>
      </div>
      <p v-if="!audit.length" class="settings-hint">暂无操作记录</p>
    </div>
  </div>
</template>
<style scoped>
.usage-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-bottom: 18px;
}
.usage-grid article {
  padding: 20px;
  border: 1px solid var(--wb-line);
  border-radius: 10px;
}
.usage-grid small,
.usage-grid span {
  display: block;
  font-size: 12px;
  color: var(--wb-tertiary);
}
.usage-grid strong {
  display: block;
  font-size: 27px;
  margin: 9px 0;
}
.usage-grid em {
  font-size: 13px;
  font-style: normal;
  font-weight: 400;
}
.audit-list {
  max-height: 300px;
  overflow: auto;
}
.audit-list b {
  font-size: 12px;
  font-weight: 500;
  overflow-wrap: anywhere;
}
</style>
