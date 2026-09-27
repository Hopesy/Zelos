<script setup lang="ts">
import { ref } from "vue";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

const zelos = useZelos();
const open = ref(false);
function settings(tab: string) {
  open.value = false;
  zelos.openSettings(tab);
}
function showPanel(panel: NonNullable<typeof zelos.accountPanel>) {
  open.value = false;
  zelos.accountPanel = panel;
}
async function copyId() {
  try {
    await navigator.clipboard.writeText(zelos.user?.id || "");
    zelos.notify("用户 ID 已复制");
  } catch {
    zelos.notify("复制失败，请重试");
  }
}
</script>

<template>
  <div class="account-entry">
    <button
      v-if="!zelos.authenticated"
      class="account-trigger account-trigger-guest"
      aria-label="登录"
      title="登录 Zelos"
      @click="zelos.requestLogin()"
    >
      <span class="guest-avatar"><Icon name="User" :size="20" /></span>
      <span>登录</span>
    </button>
    <Popover v-else v-model:open="open">
      <PopoverTrigger as-child>
        <button class="account-trigger" aria-label="个人中心" title="个人中心">
          <img :src="asset('zelos-logo')" alt="" />
          <span>{{ zelos.settings.nickname }}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        :side-offset="8"
        :collision-padding="12"
        class="wb-popover account-menu"
      >
        <div class="account-menu-identity">
          <button
            class="account-name"
            title="个人主页"
            @click="settings('profile')"
          >
            {{ zelos.settings.nickname }}
          </button>
          <button
            class="account-copy"
            aria-label="复制用户 ID"
            title="复制用户 ID"
            @click="copyId"
          >
            <Icon name="Copy" :size="12" />
          </button>
        </div>
        <div class="account-menu-separator" />
        <div class="account-plan-row">
          <Icon name="Users" :size="16" /><span>个人工作空间</span>
          <Button size="sm" class="account-upgrade" @click="settings('models')"
            >模型服务</Button
          >
        </div>
        <div class="account-credit-row">
          <button class="account-credit-label" @click="settings('plan')">
            <Icon name="Sparkles" :size="16" />用量记录
          </button>
          <button
            class="account-credit-refresh"
            aria-label="查看用量记录"
            title="查看用量记录"
            @click="settings('plan')"
          >
            <Icon name="RefreshCw" :size="13" />
          </button>
          <button class="account-credit-value" @click="settings('plan')">
            查看<Icon name="ChevronRight" :size="12" />
          </button>
        </div>
        <button
          class="account-menu-item account-benefit"
          @click="showPanel('fuel')"
        >
          <Icon name="Gift" :size="16" />Zelos加油站<Icon
            name="ChevronRight"
            class="ml-auto"
            :size="12"
          />
        </button>
        <button
          class="account-menu-item account-benefit"
          @click="settings('teams')"
        >
          <Icon name="Users" :size="16" />邀请成员<span class="account-menu-hint"
            >团队协作</span
          ><Icon name="ChevronRight" :size="12" />
        </button>
        <button
          class="account-menu-item account-benefit"
          @click="showPanel('growth')"
        >
          <Icon name="CheckSquare" :size="16" />成长计划<span
            class="account-menu-hint"
            >暂未开放</span
          ><Icon name="ChevronRight" :size="12" />
        </button>
        <div class="account-menu-separator" />
        <button class="account-menu-item" @click="settings('general')">
          <Icon name="Settings" :size="16" />设置<span class="account-menu-hint"
            >Ctrl + ,</span
          >
        </button>
        <button class="account-menu-item" @click="settings('memory')">
          <Icon name="Lightbulb" :size="16" />记忆与进化
        </button>
        <button class="account-menu-item" @click="settings('appearance')">
          <Icon name="Palette" :size="16" />外观<span class="account-menu-hint"
            >外观上新</span
          ><Icon name="ChevronRight" :size="12" />
        </button>
        <button class="account-menu-item" @click="showPanel('help')">
          <Icon name="HelpCircle" :size="16" />帮助与反馈
        </button>
        <button class="account-menu-item" @click="showPanel('updates')">
          <Icon name="RefreshCw" :size="16" />检查更新
        </button>
        <div class="account-menu-separator" />
        <button
          class="account-menu-item"
          @click="
            open = false;
            zelos.requestLogout();
          "
        >
          <Icon name="LogOut" :size="16" />退出登录
        </button>
      </PopoverContent>
    </Popover>
  </div>
</template>
