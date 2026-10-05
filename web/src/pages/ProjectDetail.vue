<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useZelos, type PlanItem } from "@/stores/zelos";
import { remove, formatDate, statusLabel } from "@/lib/api";
import Composer from "@/components/Composer.vue";
import FileTable from "@/components/FileTable.vue";
import FileUploadButton from "@/components/FileUploadButton.vue";
import DocumentDialog from "@/components/DocumentDialog.vue";
const route = useRoute(),
  router = useRouter(),
  zelos = useZelos();
const tab = computed(() => String(route.query.tab || "activity")),
  board = computed(() => route.query.view === "board");
const project = computed(() =>
  zelos.projects.find((p) => p.id === route.params.id),
);
const readOnly = computed(() => project.value?.role === "viewer");
const taskSearch = ref(""),
  assetSearch = ref(""),
  planSearch = ref(""),
  rows = ref<PlanItem[]>([]),
  saveState = ref("");
const configOpen = ref(""),
  configText = ref(""),
  titleDraft = ref(""),
  descriptionDraft = ref(""),
  configBusy = ref(false),
  deleteOpen = ref(false),
  documentOpen = ref(false),
  configCollapsed = ref(false);
const tabs = [
  ["activity", "动态"],
  ["plan", "计划"],
  ["tasks", "任务"],
  ["assets", "资产"],
];
const projectTasks = computed(() =>
  zelos.tasks.filter(
    (t) =>
      t.project_id === project.value?.id && t.title.includes(taskSearch.value),
  ),
);
const projectFiles = computed(() =>
  zelos.files.filter(
    (f) =>
      f.project_id === project.value?.id && f.name.includes(assetSearch.value),
  ),
);
const visibleRows = computed(() =>
  rows.value.filter((r) => r.title.includes(planSearch.value)),
);
watch(
  () => project.value?.id,
  () => {
    rows.value = structuredClone(
      project.value ? JSON.parse(JSON.stringify(project.value.plan)) : [],
    );
  },
  { immediate: true },
);
function changeTab(value: string) {
  router.replace({ query: { ...route.query, tab: value } });
}
let queue = Promise.resolve();
function savePlan() {
  if (readOnly.value) return;
  if (!project.value) return;
  const id = project.value.id,
    plan = JSON.parse(JSON.stringify(rows.value));
  saveState.value = "保存中…";
  queue = queue
    .then(async () => {
      await zelos.updateProject(id, { plan });
      saveState.value = "已保存";
    })
    .catch((error) => {
      saveState.value = "保存失败，请重试";
      zelos.fail(error);
    });
}
function createRow(status: PlanItem["status"] = "待开始") {
  if (readOnly.value) return;
  rows.value.push({
    id: crypto.randomUUID(),
    title: "新建事项",
    status,
    owner: zelos.settings.nickname,
  });
  savePlan();
}
function deleteRow(id: string) {
  if (readOnly.value) return;
  rows.value = rows.value.filter((r) => r.id !== id);
  savePlan();
}
function openConfig(kind: string) {
  if (readOnly.value) {
    zelos.notify("当前项目为只读");
    return;
  }
  configOpen.value = kind;
  configText.value =
    kind === "项目指令" ? project.value?.instructions || "" : "";
  titleDraft.value = project.value?.title || "";
  descriptionDraft.value = project.value?.description || "";
}
async function saveConfig() {
  if (!project.value || configBusy.value) return;
  configBusy.value = true;
  try {
    if (configOpen.value === "发布留言") {
      if (!configText.value.trim()) return;
      await zelos.updateProject(project.value.id, {
        notes: [
          {
            id: crypto.randomUUID(),
            text: configText.value.trim(),
            created: new Date().toISOString(),
          },
          ...project.value.notes,
        ],
      });
    } else if (configOpen.value === "项目信息")
      await zelos.updateProject(project.value.id, {
        title: titleDraft.value,
        description: descriptionDraft.value,
      });
    else
      await zelos.updateProject(project.value.id, {
        instructions: configText.value,
      });
    configOpen.value = "";
    zelos.notify("已保存");
  } catch (error) {
    zelos.fail(error);
  } finally {
    configBusy.value = false;
  }
}
async function deleteProject() {
  if (!project.value) return;
  try {
    await remove(`/projects/${project.value.id}`);
    await zelos.refresh();
    await router.push("/projects");
  } catch (e) {
    zelos.fail(e);
  }
}
</script>
<template>
  <section v-if="project" class="project-detail">
    <header class="page-topbar">
      <Icon name="Folder" class="muted" /><RouterLink to="/projects"
        >项目</RouterLink
      ><span class="muted">/</span><b>{{ project.title }}</b>
      <div class="flex-1" />
      <Button
        :disabled="project.role === 'viewer'"
        variant="outline"
        @click="openConfig('项目信息')"
        >编辑项目</Button
      ><button
        class="icon-button"
        aria-label="删除项目"
        :disabled="!['owner', 'admin'].includes(project.role || 'owner')"
        @click="deleteOpen = true"
      >
        <Icon name="Trash2" />
      </button>
    </header>
    <div
      class="project-detail-layout"
      :class="{ 'config-collapsed': configCollapsed }"
    >
      <div class="project-work">
        <div class="line-tabs project-tabs">
          <button
            v-for="item in tabs"
            :key="item[0]"
            :class="{ active: tab === item[0] }"
            @click="changeTab(item[0]!)"
          >
            {{ item[1] }}</button
          ><button
            v-if="configCollapsed"
            class="ml-auto"
            @click="configCollapsed = false"
          >
            项目配置<Icon name="PanelLeft" :size="15" />
          </button>
        </div>
        <div v-if="tab === 'activity'" class="project-activity">
          <div class="activity-toolbar">
            <Button @click="openConfig('发布留言')"
              ><Icon name="Plus" />发布留言</Button
            >
            <div class="flex-1" />
            <Button variant="outline" @click="zelos.refresh()"
              ><Icon name="RefreshCw" />刷新</Button
            >
          </div>
          <p v-if="project.description" class="project-description">
            {{ project.description }}
          </p>
          <div class="activity-feed">
            <div
              v-for="note in project.notes"
              :key="note.id"
              class="activity-feed-row"
            >
              <span class="person-avatar">{{
                (note.author || "项目成员").slice(0, 1)
              }}</span>
              <div>
                <p>
                  <b>{{ note.author || "项目成员" }}</b> 发布了留言<small>{{
                    formatDate(note.created)
                  }}</small>
                </p>
                <p class="preserve-lines">{{ note.text }}</p>
              </div>
            </div>
            <div
              v-for="task in projectTasks.slice(0, 15)"
              :key="task.id"
              class="activity-feed-row"
            >
              <span class="person-avatar bot-avatar">Z</span>
              <div>
                <p>
                  <b>Zelos</b> · {{ statusLabel(task.status)
                  }}<small>{{ formatDate(task.created) }}</small>
                </p>
                <button @click="router.push('/task/' + task.id)">
                  <Icon name="MessageCircle" :size="16" />{{ task.title }}
                </button>
              </div>
            </div>
            <EmptyState
              v-if="!project.notes.length && !projectTasks.length"
              icon="MessageSquare"
              title="从第一个任务开始"
              description="添加项目指令和资料，或发布留言记录目标"
            />
          </div>
        </div>
        <div v-else-if="tab === 'plan'" class="plan-content">
          <div class="plan-toolbar">
            <button
              :class="{ active: !board }"
              @click="router.replace({ query: { tab: 'plan' } })"
            >
              <Icon name="List" />表格</button
            ><button
              :class="{ active: board }"
              @click="router.replace({ query: { tab: 'plan', view: 'board' } })"
            >
              <Icon name="Kanban" />看板
            </button>
            <div class="flex-1" />
            <small class="muted">{{ saveState }}</small
            ><SearchBox v-model="planSearch" placeholder="搜索计划" /><Button
              variant="outline"
              @click="createRow()"
              >添加</Button
            ><button v-if="saveState.includes('失败')" @click="savePlan">
              重试
            </button>
          </div>
          <div v-if="!board" class="plan-table">
            <div class="plan-table-row plan-table-head">
              <span>#</span><span>标题</span><span>状态</span><span>操作</span>
            </div>
            <div
              v-for="(row, i) in visibleRows"
              :key="row.id"
              class="plan-table-row"
            >
              <span>{{ i + 1 }}</span
              ><span
                ><input
                  v-model="row.title"
                  aria-label="计划名称"
                  :disabled="readOnly"
                  maxlength="300"
                  @change="savePlan" /></span
              ><span
                ><i
                  class="plan-status-dot"
                  :class="{ done: row.status === '已完成' }"
                /><AppSelect
                  v-model="row.status"
                  aria-label="计划状态"
                  :disabled="readOnly"
                  @update:model-value="savePlan"
                  :options="[
                    { value: '待开始', label: '待开始' },
                    { value: '进行中', label: '进行中' },
                    { value: '已完成', label: '已完成' },
                  ]"
                /></span
              ><span
                ><button
                  aria-label="删除计划项"
                  :disabled="readOnly"
                  @click="deleteRow(row.id)"
                >
                  <Icon name="Trash2" :size="14" /></button
              ></span>
            </div>
            <button class="table-add" :disabled="readOnly" @click="createRow()">
              <Icon name="Plus" />
            </button>
          </div>
          <div v-else class="kanban-board">
            <div
              v-for="status in ['待开始', '进行中', '已完成'] as const"
              :key="status"
              class="kanban-column"
            >
              <h4>
                <i :class="{ done: status === '已完成' }" />{{ status
                }}<small>{{
                  visibleRows.filter((r) => r.status === status).length
                }}</small
                ><button
                  class="ml-auto"
                  aria-label="添加计划项"
                  :disabled="readOnly"
                  @click="createRow(status)"
                >
                  <Icon name="Plus" :size="14" />
                </button>
              </h4>
              <div class="kanban-cards">
                <div
                  v-for="row in visibleRows.filter((r) => r.status === status)"
                  :key="row.id"
                  class="kanban-card"
                >
                  <input
                    v-model="row.title"
                    aria-label="计划名称"
                    :disabled="readOnly"
                    @change="savePlan"
                  />
                  <div>
                    <AppSelect
                      v-model="row.status"
                      aria-label="计划状态"
                      :disabled="readOnly"
                      @update:model-value="savePlan"
                      :options="[
                        { value: '待开始', label: '待开始' },
                        { value: '进行中', label: '进行中' },
                        { value: '已完成', label: '已完成' },
                      ]"
                    /><button
                      class="ml-auto"
                      aria-label="删除计划项"
                      :disabled="readOnly"
                      @click="deleteRow(row.id)"
                    >
                      <Icon name="Trash2" :size="14" />
                    </button>
                  </div>
                  <small>{{ row.owner }}</small>
                </div>
                <p
                  v-if="!visibleRows.some((r) => r.status === status)"
                  class="kanban-empty"
                >
                  暂无事项
                </p>
              </div>
            </div>
          </div>
        </div>
        <div v-else-if="tab === 'tasks'" class="project-task-content">
          <div class="project-task-toolbar">
            <span>{{ projectTasks.length }} 个任务</span>
            <div class="flex-1" />
            <SearchBox v-model="taskSearch" placeholder="搜索任务标题" />
          </div>
          <button
            v-for="task in projectTasks"
            :key="task.id"
            class="project-task-row"
            @click="router.push('/task/' + task.id)"
          >
            <Icon name="MessageCirclePlus" /><span>{{ task.title }}</span
            ><span class="task-status" :data-status="task.status">{{
              statusLabel(task.status)
            }}</span
            ><small>{{ formatDate(task.created) }}</small></button
          ><EmptyState
            v-if="!projectTasks.length"
            icon="MessagesSquare"
            title="暂无任务"
            description="在下方输入目标，开始这个项目的第一个任务"
          />
        </div>
        <div v-else class="project-assets-content">
          <div class="project-asset-toolbar">
            <Button
              variant="outline"
              :disabled="readOnly"
              @click="documentOpen = true"
              >新建文档</Button
            ><FileUploadButton :disabled="readOnly" :project-id="project.id" />
            <div class="flex-1" />
            <SearchBox v-model="assetSearch" placeholder="搜索项目文件…" />
          </div>
          <FileTable :files="projectFiles" />
        </div>
        <div class="project-composer">
          <Composer
            :disabled="project.role === 'viewer'"
            compact
            project
            :project-id="project.id"
            placeholder="今天帮你做些什么？可添加项目资料或补充任务要求"
          />
        </div>
      </div>
      <aside v-if="!configCollapsed" class="project-config">
        <h3>
          项目配置<button aria-label="收起配置" @click="configCollapsed = true">
            <Icon name="PanelLeft" />
          </button>
        </h3>
        <button class="config-card" @click="openConfig('项目指令')">
          <span
            ><b>指令</b><Icon name="Pencil" class="ml-auto" :size="14" /></span
          ><small class="instruction-excerpt">{{
            project.instructions || "告诉 Zelos 项目背景、目标和工作要求"
          }}</small></button
        ><button class="config-card" @click="router.push('/market/skills')">
          <span><b>技能</b><Icon name="Plus" class="ml-auto" :size="14" /></span
          ><small>{{
            zelos.installed.length
              ? zelos.installed.join("、")
              : "添加可复用的提示词技能"
          }}</small></button
        ><button
          class="config-card"
          @click="
            router.push({ path: '/schedules', query: { project: project.id } })
          "
        >
          <span
            ><b>定时任务</b
            ><Icon name="Plus" class="ml-auto" :size="14" /></span
          ><small>按时执行项目工作</small></button
        ><button class="config-card" @click="zelos.openSettings('models')">
          <span
            ><b>模型服务</b
            ><Icon name="Settings" class="ml-auto" :size="14" /></span
          ><small>{{ zelos.settings.model }}</small>
        </button>
      </aside>
    </div>
  </section>
  <EmptyState
    v-else
    icon="Folder"
    :title="zelos.loading ? '正在加载项目…' : '项目不存在或尚未登录'"
    ><Button
      @click="
        zelos.authenticated ? router.push('/projects') : zelos.requestLogin()
      "
      >{{ zelos.authenticated ? "返回项目" : "登录" }}</Button
    ></EmptyState
  >
  <Modal
    :open="!!configOpen"
    :title="configOpen"
    @update:open="!$event && (configOpen = '')"
    ><template v-if="configOpen === '项目信息'"
      ><label class="field-label">名称<Input v-model="titleDraft" /></label
      ><label class="field-label"
        >描述<Textarea v-model="descriptionDraft" /></label></template
    ><Textarea
      v-else
      v-model="configText"
      :placeholder="'填写' + configOpen"
      class="min-h-36"
    />
    <div class="modal-actions">
      <Button variant="outline" @click="configOpen = ''">取消</Button
      ><Button :disabled="configBusy" @click="saveConfig">保存</Button>
    </div></Modal
  >
  <Modal
    v-model:open="deleteOpen"
    title="删除项目"
    description="项目计划和留言将被删除。任务及文件会保留在你的账号中。"
    ><div class="modal-actions">
      <Button variant="outline" @click="deleteOpen = false">取消</Button
      ><Button @click="deleteProject">删除</Button>
    </div></Modal
  >
  <DocumentDialog v-model:open="documentOpen" :project-id="project?.id" />
</template>
