<script setup lang="ts">
import { ref } from "vue";
import { useZelos, type Project } from "@/stores/zelos";
import { api } from "@/lib/api";
const props = defineProps<{ project: Project }>(),
  zelos = useZelos(),
  open = ref(false),
  teams = ref<any[]>([]),
  teamId = ref(""),
  busy = ref(false),
  error = ref("");
async function show() {
  if (!["owner", "admin"].includes(props.project.role || "owner")) return;
  try {
    teams.value = (await api<any[]>("/teams")).filter((t) =>
      ["owner", "admin"].includes(t.role),
    );
    teamId.value = props.project.team_id || "";
    open.value = true;
  } catch (e) {
    zelos.fail(e);
  }
}
async function save() {
  busy.value = true;
  error.value = "";
  try {
    await zelos.updateProject(props.project.id, {
      teamId: teamId.value || null,
    });
    await zelos.refresh();
    open.value = false;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Button
    v-if="['owner', 'admin'].includes(project.role || 'owner')"
    variant="outline"
    @click="show"
    ><Icon name="Users" />{{ project.team_id ? "团队共享" : "共享" }}</Button
  ><span v-else class="muted">{{
    project.role === "viewer" ? "团队 · 只读" : "团队项目"
  }}</span
  ><Modal v-model:open="open" title="项目共享范围"
    ><div class="extension-form">
      <p>
        共享后，当前和后续的项目资料、任务记录均对团队成员可见。成员可以创建自己的任务；仅发起人可以继续或停止原任务。
      </p>
      <select v-model="teamId" aria-label="项目共享范围">
        <option value="">个人项目</option>
        <option v-for="team in teams" :key="team.id" :value="team.id">
          {{ team.name }}
        </option>
      </select>
      <p v-if="project.team_id && !teamId" class="settings-hint">
        移回个人后，该项目将归你所有，团队其他成员立即失去访问权限。
      </p>
      <p v-if="error" class="form-error">{{ error }}</p>
      <div class="modal-actions">
        <Button variant="outline" @click="open = false">取消</Button
        ><Button :disabled="busy" @click="save">保存共享范围</Button>
      </div>
    </div></Modal
  >
</template>
