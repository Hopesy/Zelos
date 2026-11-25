<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { post, patch, remove, statusLabel, formatDate } from "@/lib/api";
import Composer from "@/components/Composer.vue";
import ScheduleTimingFields from "@/components/ScheduleTimingFields.vue";
import { canUseWorkspace, workspaceState } from "@/lib/workspaces";
const zelos = useZelos(),
  route = useRoute(),
  router = useRouter();
const tab = computed(() =>
    route.query.tab === "history" ? "history" : "tasks",
  ),
  query = ref(""),
  createOpen = ref(false),
  editId = ref(""),
  name = ref(""),
  prompt = ref(""),
  frequency = ref("每天"),
  time = ref("09:00"),
  date = ref(new Date(Date.now() + 86400000).toLocaleDateString("en-CA")),
  timezone = ref("Asia/Shanghai"),
  enabled = ref(true),
  workspaceId = ref(""),
  projectId = ref(String(route.query.project || ""));
const weekdays = ref<number[]>([1]),
  monthDay = ref(1),
  runId = ref(""),
  runBusy = ref(false);
const runKeys = new Map<string, string>();
const busy = ref(false),
  formError = ref(""),
  batch = ref(false),
  selected = ref<string[]>([]),
  deleteId = ref(""),
  composer = ref<InstanceType<typeof Composer> | null>(null);
const schedules = computed(() =>
  zelos.schedules.filter(
    (s) =>
      s.name.includes(query.value) &&
      (!route.query.highlight || s.id === route.query.highlight) &&
      (!route.query.project || s.project_id === route.query.project),
  ),
);
const history = computed(() =>
  zelos.tasks.filter(
    (t) =>
      (t.schedule_id || t.source === "schedule") &&
      t.title.includes(query.value) &&
      (!route.query.project || t.project_id === route.query.project),
  ),
);
const templates = [
  "整理项目资料",
  "生成工作计划",
  "每日待办提醒",
  "每周工作总结",
  "内容选题策划",
  "文档质量检查",
];
function open(id = "", template = "") {
  if (!zelos.requireLogin()) return;
  const s = zelos.schedules.find((x) => x.id === id);
  editId.value = id;
  name.value = s?.name || template;
  prompt.value = s?.prompt || (template ? "请帮我" + template : "");
  enabled.value = s?.enabled ?? true;
  frequency.value = s?.frequency || "每天";
  time.value = "09:00";
  weekdays.value = [1];
  monthDay.value = 1;
  timezone.value = s?.timezone || "Asia/Shanghai";
  projectId.value = s?.project_id || String(route.query.project || "");
  workspaceId.value = s?.workspace_id || zelos.workspaces.find(space => space.is_default)?.id || "";
  if (s?.cron) {
    const parts = s.cron.split(" ");
    time.value = `${parts[1]!.padStart(2, "0")}:${parts[0]!.padStart(2, "0")}`;
    if (s.frequency === "每周")
      weekdays.value = parts[4]!.split(",").map(Number);
    if (s.frequency === "每月") monthDay.value = Number(parts[2]);
  } else if (s?.next_run) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone.value,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(s.next_run));
    const part = (name: string) => parts.find((p) => p.type === name)?.value;
    date.value = `${part("year")}-${part("month")}-${part("day")}`;
    time.value = `${part("hour")}:${part("minute")}`;
  }
  formError.value = "";
  createOpen.value = true;
}
async function save() {
  if (busy.value) return;
  busy.value = true;
  formError.value = "";
  try {
    const data = {
      name: name.value,
      prompt: composer.value?.getPrompt() || prompt.value,
      frequency: frequency.value,
      weekdays: frequency.value === "每周" ? weekdays.value : undefined,
      monthDay: frequency.value === "每月" ? Number(monthDay.value) : undefined,
      time: time.value,
      date: date.value,
      timezone: timezone.value,
      enabled: enabled.value,
      projectId: projectId.value || undefined,
      workspaceId: workspaceId.value || undefined,
    };
    if (!data.name.trim() || !data.prompt.trim())
      throw new Error("请填写名称和任务内容");
    if (editId.value) await patch("/schedules/" + editId.value, data);
    else await post("/schedules", data);
    await zelos.refresh();
    createOpen.value = false;
    zelos.notify("定时任务已保存");
  } catch (e) {
    formError.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function toggle(id: string, value: boolean) {
  try {
    await post(`/schedules/${id}/toggle`, { enabled: value });
    await zelos.refresh();
  } catch (e) {
    zelos.fail(e);
  }
}
async function runNow() {
  if (!runId.value || runBusy.value) return;
  const id = runId.value;
  runBusy.value = true;
  const key = runKeys.get(id) || crypto.randomUUID();
  runKeys.set(id, key);
  try {
    const task = await post(`/schedules/${id}/run`, { idempotencyKey: key });
    runKeys.delete(id);
    runId.value = "";
    await zelos.refresh();
    await router.push("/task/" + task.id);
  } catch (e) {
    zelos.fail(e);
  } finally {
    runBusy.value = false;
  }
}
async function batchToggle(value: boolean) {
  for (const id of selected.value) await toggle(id, value);
  selected.value = [];
}
async function deleteSchedule() {
  try {
    await remove("/schedules/" + deleteId.value);
    deleteId.value = "";
    await zelos.refresh();
  } catch (e) {
    zelos.fail(e);
  }
}
function changeTab(value: string) {
  router.replace({ query: { ...route.query, tab: value } });
}
let timer: ReturnType<typeof setInterval>;
onMounted(() => {
  timer = setInterval(() => {
    if (zelos.authenticated && !createOpen.value)
      void zelos.refresh().catch((e) => zelos.fail(e));
  }, 10000);
});
onBeforeUnmount(() => clearInterval(timer));
watch(
  () => route.query.project,
  (value) => {
    projectId.value = String(value || "");
  },
);
</script>
<template>
  <section class="schedule-page">
    <header class="schedule-toolbar">
      <div class="pill-nav">
        <button
          :class="{ active: tab === 'tasks' }"
          @click="changeTab('tasks')"
        >
          <Icon name="CalendarClock" />定时任务</button
        ><button
          :class="{ active: tab === 'history' }"
          @click="changeTab('history')"
        >
          <Icon name="NotebookPen" />运行记录
        </button>
      </div>
      <div class="flex-1" />
      <Button
        v-if="route.query.highlight"
        variant="ghost"
        @click="
          router.replace({ query: { ...route.query, highlight: undefined } })
        "
        >显示全部定时任务</Button
      >
      <SearchBox v-model="query" placeholder="搜索定时任务/记录" /><Button
        variant="outline"
        size="icon"
        aria-label="刷新"
        @click="zelos.refresh()"
        ><Icon name="RefreshCw" /></Button
      ><template v-if="schedules.length || query || tab === 'history'"><Button variant="outline" @click="batch = !batch">{{
        batch ? "完成管理" : "批量管理"
      }}</Button
      ><Button @click="open()"><Icon name="Plus" />添加定时任务</Button></template>
    </header>
    <div v-if="tab === 'history'" class="schedule-history">
      <button
        v-for="task in history"
        :key="task.id"
        class="project-task-row"
        @click="router.push('/task/' + task.id)"
      >
        <Icon name="History" /><span>{{ task.title }}</span
        ><span class="task-status" :data-status="task.status">{{
          statusLabel(task.status)
        }}</span
        ><small>{{ formatDate(task.created) }}</small></button
      ><EmptyState
        v-if="!history.length"
        icon="History"
        title="暂无运行记录"
        description="定时任务触发后，可在这里查看执行过程和结果"
      />
    </div>
    <div v-else class="schedule-body">
      <div v-if="batch" class="batch-actions">
        <span>已选择 {{ selected.length }} 项</span
        ><Button
          variant="outline"
          :disabled="!selected.length"
          @click="batchToggle(true)"
          >启用</Button
        ><Button
          variant="outline"
          :disabled="!selected.length"
          @click="batchToggle(false)"
          >暂停</Button
        >
      </div>
      <template v-for="status in [true, false]" :key="String(status)"
        ><p
          v-if="schedules.some((s) => s.enabled === status)"
          class="schedule-group"
        >
          {{ status ? "进行中" : "已暂停 / 已结束"
          }}<Icon name="ChevronDown" :size="11" />
        </p>
        <div
          v-for="schedule in schedules.filter((s) => s.enabled === status)"
          :key="schedule.id"
          class="schedule-row"
        >
          <input
            v-if="batch"
            v-model="selected"
            type="checkbox"
            :value="schedule.id"
            :aria-label="'选择' + schedule.name"
          /><button class="schedule-name" @click="open(schedule.id)">
            {{ schedule.name
            }}<small class="schedule-next">{{ zelos.workspaces.find(w => w.id === schedule.workspace_id)?.name || (schedule.workspace_id ? '工作空间不可用' : zelos.workspaces.find(w => w.is_default)?.name || '默认工作空间') }}</small><small v-if="schedule.waiting_for_device" class="schedule-next">等待本机上线</small><small v-if="schedule.last_error" class="schedule-failure"
              >已暂停：{{ schedule.last_error }}</small
            ></button
          ><span class="muted">{{
            zelos.projects.find((p) => p.id === schedule.project_id)?.title ||
            "独立任务"
          }}</span
          ><span class="muted"
            >{{ schedule.frequency }} · {{ schedule.timezone
            }}<small class="schedule-next"
              >下次：{{ formatDate(schedule.next_run) }}</small
            ></span
          >
          <div class="flex-1" />
          <span class="muted">{{
            schedule.waiting_for_device ? "等待设备" : schedule.enabled ? "已启用" : "已暂停"
          }}</span>
          <div class="schedule-row-actions">
            <button
              aria-label="立即运行"
              title="立即运行一次"
              @click="runId = schedule.id"
            >
              <Icon name="Play" :size="14" />
            </button>
            <button
              :aria-label="schedule.enabled ? '暂停任务' : '启用任务'"
              @click="toggle(schedule.id, !schedule.enabled)"
            >
              <Icon
                :name="schedule.enabled ? 'Pause' : 'Play'"
                :size="14"
              /></button
            ><button aria-label="编辑任务" @click="open(schedule.id)">
              <Icon name="Pencil" :size="14" /></button
            ><button aria-label="删除定时任务" @click="deleteId = schedule.id">
              <Icon name="Trash2" :size="14" />
            </button>
          </div></div
      ></template>
      <template v-if="!schedules.length"
        ><EmptyState
          icon="CalendarClock"
          :title="query ? '没有匹配的定时任务' : '让 Zelos 按时为你工作'"
          description="设定任务和时间，把重复工作交给 Zelos"
          ><Button @click="open()"
            ><Icon name="Plus" />创建定时任务</Button
          ></EmptyState
        >
        <h3>从模板开始</h3>
        <div class="schedule-templates">
          <button v-for="item in templates" :key="item" @click="open('', item)">
            <Icon name="CalendarClock" /><span>{{ item }}</span
            ><Icon name="Plus" :size="14" class="ml-auto" />
          </button></div
      ></template>
    </div>
  </section>
  <Modal
    v-model:open="createOpen"
    :title="editId ? '编辑定时任务' : '添加定时任务'"
    class="schedule-modal"
    ><label class="field-label"
      >名称<Input v-model="name" placeholder="输入任务名称" /></label
    ><label class="field-label">提示词</label
    ><Composer
      :key="editId + prompt"
      ref="composer"
      embedded
      scheduled
      :initial="prompt"
      placeholder="添加提示词"
    />
    <label class="field-label">工作空间
      <AppSelect
        v-model="workspaceId"
        class="form-select"
        :options="[
          ...(!workspaceId ? [{ value: '', label: '默认工作空间' }] : []),
          ...zelos.workspaces
            .filter((w) => canUseWorkspace(w) || w.id === workspaceId)
            .map((workspace) => ({
              value: workspace.id,
              label: (
                String(workspace.name) +
                String(workspace.is_default ? ' · 默认' : '') +
                ' · ' +
                String(
                  !canUseWorkspace(workspace)
                    ? workspaceState(workspace)
                    : workspace.execution_target === 'desktop'
                      ? workspace.online
                        ? '本机在线'
                        : '等待本地环境'
                      : '云端',
                )
              ).trim(),
              disabled: !canUseWorkspace(workspace),
            })),
        ]"
      />
    </label>
    <p v-if="zelos.workspaces.find(w => w.id === workspaceId)?.execution_target === 'desktop'" class="schedule-hint">本地任务需要保持桌面版运行，文件夹就绪后执行；关闭期间错过的任务会合并补跑一次。需要授权的操作会在任务消息流中等待确认。</p>
    <ScheduleTimingFields
      v-model:frequency="frequency"
      v-model:time="time"
      v-model:date="date"
      v-model:timezone="timezone"
      v-model:weekdays="weekdays"
      v-model:month-day="monthDay"
    />
    <label class="field-label"
      >任务分组（可选）<AppSelect
        v-model="projectId"
        class="form-select"
        :options="[
          { value: '', label: '独立任务' },
          ...zelos.projects
            .filter((p) => p.role !== 'viewer')
            .map((project) => ({ value: project.id, label: String(project.title).trim() })),
        ]"
      /></label
    >
    <p v-if="!zelos.modelConfig.configured" class="form-error">
      尚未配置模型，触发时将无法执行。请先在设置中配置模型服务。
    </p>
    <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    <div class="modal-actions">
      <label class="flex items-center gap-2"
        ><Switch v-model="enabled" />启用</label
      >
      <div class="flex-1" />
      <Button variant="outline" @click="createOpen = false">取消</Button
      ><Button :disabled="busy" @click="save">{{
        busy ? "保存中…" : "保存"
      }}</Button>
    </div></Modal
  >
  <Modal
    :open="!!deleteId"
    title="删除定时任务"
    description="已产生的运行记录会保留，后续不再自动执行。"
    @update:open="!$event && (deleteId = '')"
    ><div class="modal-actions">
      <Button variant="outline" @click="deleteId = ''">取消</Button
      ><Button @click="deleteSchedule">删除</Button>
    </div></Modal
  >
  <Modal
    :open="!!runId"
    title="立即运行一次"
    description="使用这条定时任务的提示词创建任务，不改变原定时间和启停状态。本次运行会使用已配置的模型服务并计入用量。"
    @update:open="!$event && (runId = '')"
    ><div class="modal-actions">
      <Button variant="outline" @click="runId = ''">取消</Button
      ><Button :disabled="runBusy" @click="runNow">{{
        runBusy ? "正在提交…" : "确认运行"
      }}</Button>
    </div></Modal
  >
</template>
<style scoped>
.schedule-hint { color: var(--wb-secondary); font-size: 12px; line-height: 1.7; margin: 6px 0 12px; }
.batch-actions {
  padding: 9px 14px;
  margin-bottom: 14px;
  border-radius: 10px;
  border: 1px solid var(--wb-line);
  background: var(--wb-panel);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}
.schedule-group {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--wb-secondary);
}
.schedule-failure {
  display: block;
  max-width: 320px;
  margin-top: 5px;
  font-size: 11px;
  font-weight: 400;
  color: var(--z-danger);
  white-space: normal;
  text-align: left;
}
</style>
