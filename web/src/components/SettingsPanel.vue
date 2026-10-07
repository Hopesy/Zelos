<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRouter } from "vue-router";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import UsageSettings from "./UsageSettings.vue";
import ServiceSettings from "./ServiceSettings.vue";
import McpSettings from "./McpSettings.vue";
import ModelSettings from "./ModelSettings.vue";
import AgentSettings from "./AgentSettings.vue";
import MemorySettings from "./MemorySettings.vue";
import GeneralSettings from "./GeneralSettings.vue";
import SecuritySettings from "./SecuritySettings.vue";
import PersonalizationSettings from "./PersonalizationSettings.vue";
import ProfileSettings from "./ProfileSettings.vue";
import SettingRow from "./SettingRow.vue";
const props = defineProps<{ standalone?: boolean }>(),
  zelos = useZelos(),
  router = useRouter();
const taskId = computed(() => {
  const route = router.currentRoute.value;
  return route.path.startsWith('/task/') && typeof route.params.id === 'string' ? route.params.id : undefined;
});
const groups = [
  {
    title: "设置",
    items: [
      ["general", "Settings", "通用"],
      ["profile", "User", "个人主页"],
      ["plan", "ChartNoAxesCombined", "用量与记录"],
      ["shortcuts", "Keyboard", "快捷键"],
    ],
  },
  {
    title: "功能",
    items: [
      ["personalization", "User", "个性化"],
      ["memory", "Lightbulb", "记忆与进化"],
      ["agents", "Bot", "智能体"],
      ["models", "Package", "模型"],
      ["services", "Shapes", "扩展服务"],
      ["mcp", "Network", "MCP 工具"],
    ],
  },
  {
    title: "账号",
    items: [
      ["security", "ShieldCheck", "安全中心"],
    ],
  },
  {
    title: "",
    items: [
      ["about", "HelpCircle", "关于"],
    ],
  },
];
const search = ref("");
const shortcuts = [
  ["新建任务", "Ctrl + N"],
  ["打开搜索", "Ctrl + K"],
  ["打开设置", "Ctrl + ,"],
  ["切换侧边栏", "Ctrl + B"],
  ["发送消息", "Enter"],
  ["换行", "Shift + Enter"],
];
const filteredShortcuts = computed(() =>
  shortcuts.filter((x) =>
    x.join(" ").toLowerCase().includes(search.value.toLowerCase()),
  ),
);
const syncText = computed(
  () =>
    ({
      "": "修改后自动保存",
      saving: "保存中…",
      saved: "已保存到账号",
      error: "保存失败，点击重试",
    })[zelos.settingsSync],
);
async function selectTab(id: string, focusId?: string) {
  zelos.settingsTab = id;
  if (props.standalone) await router.replace("/settings/" + id);
  if (focusId) {
    await nextTick();
    if (zelos.settingsTab === id) document.getElementById(focusId)?.focus();
  }
}
function close() {
  if (props.standalone) router.push("/");
  else zelos.settingsOpen = false;
}

</script>
<template>
  <component
    :is="standalone ? 'div' : Dialog"
    :open="zelos.settingsOpen"
    @update:open="zelos.settingsOpen = $event"
    ><component
      :is="standalone ? 'div' : DialogContent"
      :class="['settings-window', { 'settings-standalone': standalone }]"
      :show-close-button="false"
      ><component :is="standalone ? 'span' : DialogTitle" class="sr-only"
        >设置</component
      ><component :is="standalone ? 'span' : DialogDescription" class="sr-only"
        >Zelos 设置与个人偏好</component
      >
      <aside class="settings-nav">
        <div
          v-for="group in groups"
          :key="group.title"
          :class="['settings-nav-group', { 'last-group': !group.title }]"
        >
          <p v-if="group.title">{{ group.title }}</p>
          <button
            v-for="item in group.items"
            :key="item[0]"
            :class="{ active: zelos.settingsTab === item[0] }"
            @click="selectTab(item[0]!)"
          >
            <Icon :name="item[1]!" />{{ item[2] }}
          </button>
        </div>
      </aside>
      <div class="settings-main">
        <div class="settings-window-actions">
          <button
            type="button"
            class="settings-close"
            aria-label="关闭设置"
            :title="standalone ? '关闭设置' : '关闭设置（Esc）'"
            @click="close"
          >
            <Icon name="X" :size="18" aria-hidden="true" />
          </button>
        </div>
      <section
        :key="zelos.settingsTab"
        class="settings-content"
        :data-settings-section="zelos.settingsTab"
      >
        <GeneralSettings v-if="zelos.settingsTab === 'general'" />
        <template v-else-if="zelos.settingsTab === 'shortcuts'"
          ><div class="setting-toolbar">
            <SearchBox v-model="search" placeholder="搜索快捷键" /><Button
              variant="outline"
              @click="search = ''"
              >显示全部</Button
            >
          </div>
          <div class="settings-card shortcut-table">
            <div class="shortcut-row muted">
              <span>命令</span><span>快捷键</span>
            </div>
            <div
              v-for="item in filteredShortcuts"
              :key="item[0]"
              class="shortcut-row"
            >
              <span>{{ item[0] }}</span
              ><span
                ><kbd>{{ item[1] }}</kbd></span
              >
            </div>
          </div>
          <p class="settings-hint">浏览器可能保留部分系统快捷键。</p></template
        >
        <PersonalizationSettings v-else-if="zelos.settingsTab === 'personalization'" />
        <MemorySettings v-else-if="zelos.settingsTab === 'memory'" />
        <AgentSettings v-else-if="zelos.settingsTab === 'agents'" />
        <ServiceSettings v-else-if="zelos.settingsTab === 'services'" />
        <McpSettings v-else-if="zelos.settingsTab === 'mcp'" />
        <ModelSettings v-else-if="zelos.settingsTab === 'models'" :task-id="taskId" />
        <SecuritySettings v-else-if="zelos.settingsTab === 'security'" />
        <ProfileSettings v-else-if="zelos.settingsTab === 'profile'" @navigate="selectTab" />
        <UsageSettings v-else-if="zelos.settingsTab === 'plan'" />
        <template v-else-if="zelos.settingsTab === 'about'"
          ><div class="about-app">
            <img :src="asset('zelos-logo')" alt="Zelos" />
            <h1>Zelos</h1>
            <p>0.1.0</p>
            <p>你的 AI 工作伙伴</p>
          </div>
          <div class="settings-card">
            <SettingRow title="任务引擎" description="Pi SDK · MIT License"
              ><a
                href="https://github.com/earendil-works/pi"
                target="_blank"
                rel="noopener noreferrer"
                class="text-link"
                >查看开源项目</a
              ></SettingRow
            ><SettingRow title="服务状态"
              ><span :class="zelos.connectionError ? 'form-error' : 'brand'">{{
                zelos.connectionError ? "连接异常" : "服务已连接"
              }}</span></SettingRow
            >
          </div>
          <p class="copyright">Zelos · Your AI workspace</p></template
        >
        <button
          v-if="
            zelos.authenticated &&
            ['general', 'personalization', 'memory', 'agents'].includes(
              zelos.settingsTab,
            )
          "
          class="settings-sync"
          :class="{ 'form-error': zelos.settingsSync === 'error' }"
          @click="zelos.saveSettings()"
        >
          {{ syncText }}
        </button>
      </section>
      </div>
    </component></component
  >
</template>
