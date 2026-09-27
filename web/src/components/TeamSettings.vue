<script setup lang="ts">
import { ref, watch, computed } from "vue";
import { useRoute } from "vue-router";
import { useZelos } from "@/stores/zelos";
import { api, post, patch, remove, formatDate } from "@/lib/api";
const route = useRoute(),
  zelos = useZelos(),
  teams = ref<any[]>([]),
  selected = ref(""),
  detail = ref<any>(null),
  name = ref(""),
  email = ref(""),
  role = ref("member"),
  token = ref(String(route.query.invite || "")),
  link = ref(""),
  busy = ref(false),
  error = ref(""),
  confirm = ref(false),
  pending = ref<null | (() => Promise<unknown>)>(null),
  confirmText = ref("");
let version = 0;
watch(
  () => route.query.invite,
  (value) => {
    token.value = typeof value === "string" ? value : "";
  },
);
const labels: Record<string, string> = {
  owner: "所有者",
  admin: "管理员",
  member: "成员",
  viewer: "只读成员",
};
const canManage = computed(() =>
  ["owner", "admin"].includes(detail.value?.role),
);
async function load() {
  const current = version;
  const data = await api<any[]>("/teams");
  if (current !== version) return;
  teams.value = data;
  if (!data.some((t) => t.id === selected.value))
    selected.value = data[0]?.id || "";
  if (selected.value) {
    const value = await api("/teams/" + selected.value);
    if (current === version) detail.value = value;
  } else detail.value = null;
}
watch(
  () => zelos.user?.id,
  () => {
    version++;
    teams.value = [];
    detail.value = null;
    selected.value = "";
    link.value = "";
    if (zelos.authenticated) void run(load);
  },
  { immediate: true },
);
async function run(action: () => Promise<unknown>) {
  busy.value = true;
  error.value = "";
  try {
    await action();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
async function create() {
  await run(async () => {
    const team = await post("/teams", { name: name.value });
    selected.value = team.id;
    name.value = "";
    await load();
  });
}
async function invite() {
  await run(async () => {
    const data = await post(`/teams/${selected.value}/invites`, {
      email: email.value,
      role: role.value,
    });
    link.value =
      location.origin +
      location.pathname +
      "#/settings/teams?invite=" +
      encodeURIComponent(data.token);
    await load();
  });
}
async function accept() {
  await run(async () => {
    const result = await post("/teams/accept", { token: token.value });
    token.value = "";
    selected.value = result.id;
    await load();
    await zelos.refresh();
    zelos.notify("已加入团队");
  });
}
function ask(text: string, action: () => Promise<unknown>) {
  confirmText.value = text;
  pending.value = action;
  confirm.value = true;
}
async function execute() {
  await run(async () => {
    await pending.value?.();
    confirm.value = false;
    await load();
    await zelos.refresh();
  });
}
async function choose() {
  await run(load);
}
</script>
<template>
  <div>
    <h3>团队协作</h3>
    <p class="settings-hint">
      共享项目、资料与任务记录。模型和服务密钥仍由各成员独立配置。
    </p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <Button
      v-if="!zelos.authenticated"
      variant="outline"
      @click="zelos.requestLogin()"
      >登录或凭邀请创建账号</Button
    >
    <form class="extension-row" @submit.prevent="create">
      <Input
        v-model="name"
        placeholder="新团队名称"
        maxlength="80"
        required
      /><Button :disabled="busy || !zelos.authenticated">创建团队</Button>
    </form>
    <form class="extension-row" @submit.prevent="accept">
      <Input v-model="token" placeholder="粘贴邀请口令" required /><Button
        variant="outline"
        :disabled="busy || !zelos.authenticated"
        >接受邀请</Button
      >
    </form>
    <label v-if="teams.length" class="extension-form"
      ><select v-model="selected" aria-label="选择团队" @change="choose">
        <option v-for="team in teams" :key="team.id" :value="team.id">
          {{ team.name }} · {{ labels[team.role] }}
        </option>
      </select></label
    >
    <template v-if="detail"
      ><div class="extension-heading" style="margin-top: 24px">
        <h4>{{ detail.name }}</h4>
        <Button
          v-if="detail.role !== 'owner'"
          variant="outline"
          @click="
            ask('退出后将无法访问团队共享项目。', () =>
              remove(`/teams/${selected}/members/${zelos.user?.id}`),
            )
          "
          >退出团队</Button
        >
      </div>
      <div
        v-for="member in detail.members"
        :key="member.user_id"
        class="extension-row"
      >
        <div>
          <b>{{ member.name }}</b
          ><small>{{ member.email }}</small>
        </div>
        <select
          v-if="detail.role === 'owner' && member.role !== 'owner'"
          :value="member.role"
          aria-label="成员角色"
          @change="
            run(async () => {
              await patch(`/teams/${selected}/members/${member.user_id}`, {
                role: ($event.target as HTMLSelectElement).value,
              });
              await load();
            })
          "
        >
          <option value="admin">管理员</option>
          <option value="member">成员</option>
          <option value="viewer">只读成员</option></select
        ><span v-else>{{ labels[member.role] }}</span
        ><Button
          v-if="detail.role === 'owner' && member.role !== 'owner'"
          variant="ghost"
          @click="
            ask(
              '将团队所有权转移给 ' + member.name + '，你将成为管理员。',
              () =>
                post(`/teams/${selected}/transfer`, { userId: member.user_id }),
            )
          "
          >转移</Button
        ><Button
          v-if="
            canManage &&
            member.role !== 'owner' &&
            member.user_id !== zelos.user?.id
          "
          variant="ghost"
          @click="
            ask('移除 ' + member.name + '，其团队访问权限将立即撤销。', () =>
              remove(`/teams/${selected}/members/${member.user_id}`),
            )
          "
          >移除</Button
        >
      </div>
      <form
        v-if="canManage"
        class="extension-form"
        style="margin-top: 24px"
        @submit.prevent="invite"
      >
        <h4>邀请成员</h4>
        <Input
          v-model="email"
          type="email"
          placeholder="成员登录邮箱"
          required
        /><select v-model="role">
          <option value="member">成员：编辑项目、上传资料、创建任务</option>
          <option value="viewer">只读成员：查看共享资料与任务</option>
          <option v-if="detail.role === 'owner'" value="admin">
            管理员：管理项目和成员
          </option></select
        ><Button :disabled="busy">生成 7 天邀请链接</Button>
        <p v-if="link" class="settings-hint">
          将此链接发送给受邀人（仅指定邮箱可接受）：
        </p>
        <Input
          v-if="link"
          :model-value="link"
          readonly
          aria-label="邀请链接"
          @focus="($event.target as HTMLInputElement).select()"
        />
      </form>
      <div
        v-for="invite in detail.invites"
        :key="invite.id"
        class="extension-row"
      >
        <div>
          <b>{{ invite.email }}</b
          ><small>{{ formatDate(invite.expires) }} 到期</small>
        </div>
        <Button
          variant="ghost"
          @click="
            run(async () => {
              await remove(`/teams/${selected}/invites/${invite.id}`);
              await load();
            })
          "
          >撤销邀请</Button
        >
      </div>
      <p class="settings-hint">
        在项目详情右上角选择「共享」，即可将个人项目移入团队。
      </p>
      <Button
        v-if="detail.role === 'owner'"
        variant="outline"
        @click="
          ask('删除空团队；仍有共享项目时无法删除。', () =>
            remove('/teams/' + selected),
          )
        "
        >删除团队</Button
      ></template
    >
    <Modal v-model:open="confirm" title="确认团队操作"
      ><p>{{ confirmText }}</p>
      <div class="modal-actions">
        <Button variant="outline" @click="confirm = false">取消</Button
        ><Button :disabled="busy" @click="execute">确认</Button>
      </div></Modal
    >
  </div>
</template>
