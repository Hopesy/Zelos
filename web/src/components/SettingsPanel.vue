<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { api, post } from "@/lib/api";
import UsageSettings from "./UsageSettings.vue";
import TeamSettings from "./TeamSettings.vue";
import ServiceSettings from "./ServiceSettings.vue";
import McpSettings from "./McpSettings.vue";
import ModelSettings from "./ModelSettings.vue";
import AgentSettings from "./AgentSettings.vue";
import RecoverySettings from "./RecoverySettings.vue";
import MemorySettings from "./MemorySettings.vue";
import OfficeEngineSettings from "./OfficeEngineSettings.vue";
import SettingRow from "./SettingRow.vue";
import ThemePreview from "./ThemePreview.vue";
import ReferenceImage from "./ReferenceImage.vue";
const props = defineProps<{ standalone?: boolean }>(),
  zelos = useZelos(),
  router = useRouter();
const desktopMode = window.zelosDesktop;
const groups = [
  {
    title: "设置",
    items: [
      ["general", "Settings", "通用"],
      ["profile", "User", "个人主页"],
      ["plan", "ChartNoAxesCombined", "用量与记录"],
      ["appearance", "Palette", "外观"],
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
      ["services", "Plug", "扩展服务"],
      ["mcp", "Blocks", "MCP 工具"],
      ["teams", "Users", "团队协作"],
      ["assistant", "Bot", "助理设置"],
    ],
  },
  {
    title: "数据与安全",
    items: [
      ["data", "Database", "数据管理"],
      ["apps", "LayoutGrid", "应用管理"],
      ["security", "ShieldCheck", "安全中心"],
    ],
  },
  {
    title: "",
    items: [
      ["about", "HelpCircle", "关于"],
      ["help", "HelpCircle", "获取帮助"],
    ],
  },
];
const search = ref(""),
  oldPassword = ref(""),
  newPassword = ref(""),
  confirmPassword = ref(""),
  passwordBusy = ref(false),
  passwordError = ref("");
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
const channels = [
  ["微信", "wechat-"],
  ["企业微信", "wecom-"],
  ["飞书", "lark-"],
  ["钉钉", "dingtalk-"],
  ["QQ", "QQ-"],
  ["QQ 机器人", "logo-qq-"],
];
const themes = [
  ["light", "浅色"],
  ["dark", "深色"],
  ["forest", "有风"],
  ["qq", "经典 QQ"],
  ["music", "音乐"],
  ["autumn", "金秋"],
  ["water", "同行"],
  ["cloud", "涟漪"],
  ["color", "伙伴"],
];
const syncText = computed(
  () =>
    ({
      "": "修改后自动保存",
      saving: "保存中…",
      saved: "已保存到账号",
      error: "保存失败，点击重试",
    })[zelos.settingsSync],
);
function selectTab(id: string) {
  zelos.settingsTab = id;
  if (props.standalone) router.replace("/settings/" + id);
}
function close() {
  if (props.standalone) router.push("/");
  else zelos.settingsOpen = false;
}
function navigate(path: string) {
  zelos.settingsOpen = false;
  router.push(path);
}
function downloadJson(value: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportData() {
  if (!zelos.requireLogin()) return;
  try {
    downloadJson(await api("/account/export"), "zelos-account.json");
  } catch (e) {
    zelos.fail(e);
  }
}
function exportPrototype() {
  try {
    const data = localStorage.getItem("zelos-prototype-backup-v1");
    if (!data) {
      zelos.notify("此浏览器没有旧版原型数据");
      return;
    }
    downloadJson(JSON.parse(data), "zelos-prototype-backup.json");
  } catch (e) {
    zelos.fail(e);
  }
}
async function changePassword() {
  if (passwordBusy.value) return;
  passwordError.value = "";
  if (newPassword.value !== confirmPassword.value) {
    passwordError.value = "两次新密码不一致";
    return;
  }
  passwordBusy.value = true;
  try {
    await post("/auth/password", {
      oldPassword: oldPassword.value,
      newPassword: newPassword.value,
    });
    oldPassword.value = newPassword.value = confirmPassword.value = "";
    zelos.notify("密码已更新，其他登录会话已退出");
  } catch (e) {
    passwordError.value = (e as Error).message;
  } finally {
    passwordBusy.value = false;
  }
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
      ><button class="settings-close" aria-label="关闭设置" @click="close">
        <Icon name="X" :size="15" />
      </button>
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
      <section
        :key="zelos.settingsTab"
        class="settings-content"
        :data-settings-section="zelos.settingsTab"
      >
        <template v-if="zelos.settingsTab === 'general'"
          ><h3>常规</h3>
          <div class="settings-card">
            <SettingRow title="语言" description="当前界面使用简体中文"
              ><span>简体中文</span></SettingRow
            ><SettingRow title="字体大小"
              ><div class="font-slider">
                <input
                  v-model.number="zelos.settings.fontSize"
                  aria-label="字体大小"
                  type="range"
                  min="12"
                  max="20"
                  step="1"
                />
                <div>
                  <span>小</span><span>{{ zelos.settings.fontSize }} px</span
                  ><span>大</span>
                </div>
              </div></SettingRow
            ><SettingRow title="主题" description="切换界面外观"
              ><Button variant="outline" @click="selectTab('appearance')"
                >选择主题</Button
              ></SettingRow
            >
          </div>
          <h3>任务执行</h3>
          <div class="settings-card">
            <SettingRow
              title="运行位置"
              :description="desktopMode ? (desktopMode.local ? '内置服务随桌面应用退出；任务执行时请保持打开' : '云端任务可持续运行；本机工具需要桌面应用保持打开') : '关闭网页不会停止服务端任务；本机工具需要对应桌面设备在线'"
              ><span class="brand">{{ desktopMode?.local ? '内置服务' : '服务端执行' }}</span></SettingRow
            ><SettingRow title="设备与连接" description="管理执行设备、目录授权和桌面服务地址"><Button variant="outline" @click="navigate('/devices')">管理</Button></SettingRow
            ><SettingRow title="工作空间" description="整理目录、归档工作空间和查看关联任务"><Button variant="outline" @click="navigate('/workspaces')">管理</Button></SettingRow
            ><SettingRow
              title="开机自启"
              description="Web 版本由浏览器访问；服务器启动方式由部署配置管理"
              ><span class="muted">不适用</span></SettingRow
            ><SettingRow
              title="模型服务"
              :description="
                zelos.modelConfig.configured
                  ? zelos.settings.model
                  : '配置后即可发送任务'
              "
              ><Button variant="outline" @click="selectTab('models')"
                >配置</Button
              ></SettingRow
            >
          </div><OfficeEngineSettings /></template
        >
        <template v-else-if="zelos.settingsTab === 'appearance'"
          ><div class="theme-preview">
            <ThemePreview :dark="zelos.settings.theme === 'dark'" /><span
              >永久有效</span
            >
          </div>
          <h4 class="theme-heading">全部主题</h4>
          <div class="theme-grid">
            <button
              v-for="(theme, i) in themes"
              :key="theme[0]"
              :class="[
                'theme-tile',
                { selected: zelos.settings.theme === theme[0] },
              ]"
              @click="zelos.settings.theme = theme[0]!"
            >
              <div :class="'theme-swatch swatch-' + i">
                <ReferenceImage
                  source="themes"
                  :x="[240, 368, 495, 623, 750][i % 5]!"
                  :y="i < 5 ? 410 : 524"
                  :width="118"
                  :height="78"
                /><img v-if="theme[0] === 'qq'" :src="asset('QQ-')" alt="" />
              </div>
              <span>{{ theme[1] }}</span>
            </button>
          </div></template
        >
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
        <template v-else-if="zelos.settingsTab === 'personalization'"
          ><h4>自定义指令</h4>
          <p class="settings-hint">
            这些偏好会随每个新任务和后续对话发送给模型。
          </p>
          <div class="instructions-input">
            <Textarea
              v-model="zelos.settings.customInstructions"
              placeholder="你希望 Zelos 如何回复你？"
              maxlength="12000"
              :disabled="!zelos.authenticated"
            /><small
              >{{ zelos.settings.customInstructions.length }} / 12000</small
            >
          </div>
          <h4>关于你</h4>
          <div class="settings-card">
            <SettingRow title="昵称" description="Zelos 应该如何称呼你？"
              ><Input
                v-model="zelos.settings.nickname"
                maxlength="60"
                :disabled="!zelos.authenticated" /></SettingRow
            ><SettingRow title="职业" description="帮助 Zelos 理解你的工作背景"
              ><Input
                v-model="zelos.settings.role"
                maxlength="200"
                :disabled="!zelos.authenticated"
            /></SettingRow>
          </div>
          <Button v-if="!zelos.authenticated" @click="zelos.requestLogin()"
            >登录后设置</Button
          ></template
        >
        <MemorySettings v-else-if="zelos.settingsTab === 'memory'" />
        <AgentSettings v-else-if="zelos.settingsTab === 'agents'" />
        <TeamSettings v-else-if="zelos.settingsTab === 'teams'" />
        <ServiceSettings v-else-if="zelos.settingsTab === 'services'" />
        <McpSettings v-else-if="zelos.settingsTab === 'mcp'" />
        <ModelSettings v-else-if="zelos.settingsTab === 'models'" />
        <template v-else-if="zelos.settingsTab === 'assistant'"
          ><p class="settings-hint">
            网页助理可直接使用。以下消息渠道需要各平台的应用凭据和回调接口，第三方互联暂缓开发。
          </p>
          <div class="assistant-channel-grid">
            <div
              v-for="channel in channels"
              :key="channel[0]"
              class="channel-card"
            >
              <div>
                <img :src="asset(channel[1]!)" alt="" /><b>{{ channel[0] }}</b>
              </div>
              <Button variant="outline" disabled>暂未接入</Button>
            </div>
          </div>
          <Button @click="navigate('/assistant')"
            >打开网页助理</Button
          ></template
        >
        <template v-else-if="zelos.settingsTab === 'data'"
          ><h3>账号数据</h3>
          <div class="settings-card">
            <SettingRow
              title="导出记录"
              description="导出项目、计划、对话、定时任务和文件清单，不包含密钥及文件正文"
              ><Button variant="outline" @click="exportData"
                >导出 JSON</Button
              ></SettingRow
            ><SettingRow
              title="管理文件"
              :description="'当前账号共 ' + zelos.files.length + ' 个文件'"
              ><Button variant="outline" @click="navigate('/library')"
                >打开资料库</Button
              ></SettingRow
            ><SettingRow
              title="旧版原型数据"
              description="升级前的浏览器演示数据单独备份，不会被当成已执行任务"
              ><Button variant="outline" @click="exportPrototype"
                >导出备份</Button
              ></SettingRow
            >
            <SettingRow
              title="完整备份与恢复"
              description="部署管理员可在停止服务后创建加密备份，包含数据库、文件及模型配置。恢复到空环境并验证后再切换；账号 JSON 导出不能替代完整备份。"
              ><span class="muted">由部署管理员管理</span></SettingRow
            >
          </div></template
        >
        <template v-else-if="zelos.settingsTab === 'apps'"
          ><h3>已启用的提示词</h3>
          <div v-if="zelos.userSkills.length" class="settings-card">
            <SettingRow
              v-for="skill in zelos.userSkills"
              :key="skill.id"
              :title="skill.name"
              :description="skill.instructions"
              ><Button
                variant="outline"
                @click="zelos.toggleInstall(skill.name)"
                >停用</Button
              ></SettingRow
            >
          </div>
          <EmptyState
            v-else
            icon="WandSparkles"
            title="还没有添加技能"
            description="将常用指令保存为可复用的提示词技能"
          /><Button @click="navigate('/market/skills')"
            >管理技能</Button
          ></template
        >
        <template v-else-if="zelos.settingsTab === 'security'"
          ><h3>账号安全</h3>
          <div class="settings-card">
            <SettingRow
              title="模型密钥"
              description="加密保存于服务端，不返回到浏览器"
              ><span class="brand">已启用</span></SettingRow
            ><SettingRow
              title="文件访问"
              description="账号鉴权与任务工作空间限制始终生效"
              ><span class="brand">已启用</span></SettingRow
            >
          </div>
          <h3>修改密码</h3>
          <form
            v-if="zelos.authenticated"
            class="settings-card password-form"
            @submit.prevent="changePassword"
          >
            <label class="field-label"
              >当前密码<Input
                v-model="oldPassword"
                type="password"
                autocomplete="current-password"
                minlength="1"
                maxlength="128"
                required /></label
            ><label class="field-label"
              >新密码<Input
                v-model="newPassword"
                type="password"
                autocomplete="new-password"
                minlength="10"
                maxlength="128"
                required /></label
            ><label class="field-label"
              >确认新密码<Input
                v-model="confirmPassword"
                type="password"
                autocomplete="new-password"
                minlength="10"
                maxlength="128"
                required
            /></label>
            <p v-if="passwordError" class="form-error" role="alert">
              {{ passwordError }}
            </p>
            <Button type="submit" :disabled="passwordBusy">更新密码</Button>
          </form>
          <Button v-else @click="zelos.requestLogin()">登录</Button><RecoverySettings /></template
        >
        <template v-else-if="zelos.settingsTab === 'profile'"
          ><div v-if="!zelos.authenticated" class="profile-guest">
            <span class="guest-avatar"><Icon name="User" :size="24" /></span>
            <p>你尚未登录。</p>
            <Button @click="zelos.requestLogin()">登录</Button>
          </div>
          <template v-else
            ><div class="settings-card profile-card">
              <img :src="asset('zelos-logo')" alt="个人头像" />
              <div>
                <h2>{{ zelos.settings.nickname }}</h2>
                <span>{{ zelos.user?.email }}</span>
              </div>
              <Button
                variant="outline"
                class="ml-auto"
                @click="selectTab('personalization')"
                >管理个人信息</Button
              >
            </div>
            <div class="profile-stats">
              <span
                ><b>{{ zelos.tasks.length }}</b
                >任务</span
              ><span
                ><b>{{ zelos.projects.length }}</b
                >项目</span
              ><span
                ><b>{{ zelos.files.length }}</b
                >文件</span
              >
            </div>
            <div class="settings-card logout-card">
              <button @click="zelos.requestLogout()">退出登录</button>
            </div></template
          ></template
        >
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
        <template v-else
          ><h3>开始使用 Zelos</h3>
          <div class="settings-card">
            <SettingRow
              title="1. 配置模型"
              description="选择服务协议，填写 API 地址、模型 ID 和密钥"
              ><Button variant="outline" @click="selectTab('models')"
                >配置</Button
              ></SettingRow
            ><SettingRow
              title="2. 整理资料"
              description="创建项目，补充指令并上传参考文件"
              ><Button variant="outline" @click="navigate('/projects')"
                >创建项目</Button
              ></SettingRow
            ><SettingRow
              title="3. 发送任务"
              description="查看实时进度，下载生成的文件，继续追问"
              ><Button variant="outline" @click="navigate('/')"
                >开始任务</Button
              ></SettingRow
            >
          </div>
          <p class="settings-hint">
            当前支持 PDF、DOCX、XLSX、PPTX 和文本资料的内容提取、检索，以及原生
            Office 与文本成果生成。工具工作台可使用 OCR、隔离代码、网页浏览和文档转换；媒体功能需要配置对应服务。第三方互联与外部消息渠道暂缓。
          </p></template
        >
        <button
          v-if="
            zelos.authenticated &&
            ['general', 'appearance', 'personalization', 'memory', 'agents'].includes(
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
    </component></component
  >
</template>
