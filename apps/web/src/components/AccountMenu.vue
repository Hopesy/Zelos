<script setup lang="ts">
import { ref } from "vue";
import { useZelos } from "@/stores/zelos";
import { useRouter } from "vue-router";
import { asset } from "@/lib/assets";
import { copyText } from '@/lib/clipboard';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

const zelos = useZelos();
const router = useRouter();
const open = ref(false);
function settings(tab: string) {
  open.value = false;
  zelos.openSettings(tab);
}
function showPanel(panel: NonNullable<typeof zelos.accountPanel>) {
  open.value = false;
  zelos.accountPanel = panel;
}
function openWorkspaces() {
  open.value = false;
  void router.push('/workspaces');
}
async function copyId() {
  try {
    await copyText(zelos.user?.id || "");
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
            <b>{{ zelos.settings.nickname }}</b>
            <small v-if="zelos.user?.email">{{ zelos.user.email }}</small>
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
        <button class="account-menu-item" @click="settings('models')">
          <Icon name="Package" :size="16" />模型配置
        </button>
        <button class="account-menu-item" @click="openWorkspaces">
          <Icon name="Folder" :size="16" />空间管理
        </button>
        <button class="account-menu-item" @click="settings('plan')">
          <Icon name="ChartNoAxesCombined" :size="16" />用量与记录
        </button>
        <div class="account-menu-separator" />
        <button class="account-menu-item" @click="settings('general')">
          <Icon name="Settings" :size="16" />设置<span class="account-menu-hint"
            >Ctrl + ,</span
          >
        </button>
        <button class="account-menu-item" @click="settings('memory')">
          <Icon name="Lightbulb" :size="16" />记忆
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
