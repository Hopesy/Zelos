<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import EmailCodeInput from './EmailCodeInput.vue';
const zelos = useZelos();
const email = ref(""),
  password = ref(""),
  busy = ref(false),
  error = ref(""),
  register = ref(false);
const creating = computed(() => zelos.setupRequired || register.value);
const emailCode = ref(''), passwordVisible = ref(false);
const needsEmailCode = computed(() => creating.value && zelos.emailVerificationRequired);
watch(creating, () => { error.value = ''; emailCode.value = ''; password.value = ''; passwordVisible.value = false; });
watch(
  () => zelos.loginOpen,
  () => {
    error.value = "";
    password.value = "";
    register.value = false;
    emailCode.value = '';
    passwordVisible.value = false;
  },
);
const panelTitle = computed(
  () =>
    ({
      help: "帮助与反馈",
      updates: "版本信息",
    })[zelos.accountPanel || "help"],
);
async function submit() {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await zelos.signIn(
      {
        email: email.value.trim(),
        password: password.value,
        name: "Zelos 用户",
        ...(needsEmailCode.value ? {code:emailCode.value} : {}),
      },
      creating.value,
    );
    password.value = "";
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
function settings(section: string) {
  zelos.accountPanel = null;
  zelos.openSettings(section);
}
</script>
<template>
  <Dialog v-model:open="zelos.loginOpen">
    <DialogContent class="wb-modal account-login-dialog" overlay-class="account-login-overlay">
    <div class="account-login-atmosphere" aria-hidden="true">
      <span class="account-login-glow account-login-glow-sage" />
      <span class="account-login-glow account-login-glow-warm" />
      <svg class="account-login-orbits" viewBox="0 0 360 360" fill="none" focusable="false">
        <circle class="account-login-orbit-line" cx="180" cy="180" r="72" />
        <circle class="account-login-orbit-line" cx="180" cy="180" r="114" />
        <circle class="account-login-orbit-line" cx="180" cy="180" r="158" />
        <g class="account-login-orbit-inner">
          <circle class="account-login-orbit-dot" cx="252" cy="180" r="3" />
          <circle class="account-login-orbit-dot account-login-orbit-dot-faint" cx="108" cy="180" r="2" />
        </g>
        <g class="account-login-orbit-outer">
          <circle class="account-login-orbit-dot" cx="180" cy="66" r="4" />
          <circle class="account-login-orbit-dot account-login-orbit-dot-faint" cx="180" cy="338" r="2.5" />
        </g>
      </svg>
    </div>
    <form class="account-login-content" :aria-busy="busy" @submit.prevent="submit">
      <header class="account-login-intro">
        <div class="account-login-brand">
        <span class="account-login-logo-tile">
        <img
          :src="asset('zelos-logo')"
          alt=""
          class="account-dialog-logo"
        />
        </span>
        <span>Zelos</span>
        </div>
        <DialogTitle class="account-login-title">{{ creating ? '创建你的账号' : '欢迎回来' }}</DialogTitle>
        <DialogDescription class="account-login-description">
          {{
            creating
              ? "开启你的 Zelos 工作空间"
              : "登录 Zelos，继续你的任务与项目"
          }}
        </DialogDescription>
      </header>
      <div class="account-login-fields">
        <label class="field-label" for="zelos-login-email">账号邮箱</label>
        <Input
            id="zelos-login-email"
            v-model="email"
            type="email"
            autocomplete="username"
            autocapitalize="none"
            :spellcheck="false"
            :disabled="busy"
            placeholder="请输入账号邮箱"
            required
        />
        <EmailCodeInput v-if="needsEmailCode" v-model="emailCode" :email="email" purpose="register" :disabled="busy"/>
        <label class="field-label account-password-label" for="zelos-login-password">密码</label>
        <div class="account-password-input">
          <Input
            id="zelos-login-password"
            v-model="password"
            :type="passwordVisible ? 'text' : 'password'"
            :autocomplete="creating ? 'new-password' : 'current-password'"
            :placeholder="creating ? '至少 10 个字符' : '请输入密码'"
            :minlength="creating ? 10 : 1"
            maxlength="128"
            :disabled="busy"
            required
          />
          <button type="button" :aria-label="passwordVisible ? '隐藏密码' : '显示密码'" :aria-pressed="passwordVisible" :disabled="busy" @click="passwordVisible = !passwordVisible">
            <Icon :name="passwordVisible ? 'EyeOff' : 'Eye'" :size="17" />
          </button>
        </div>
        <p v-if="error" class="form-error account-login-error" role="alert"><Icon name="CircleAlert" :size="15" />{{ error }}</p>
      </div>
      <div class="account-login-actions">
        <Button type="submit" class="account-login-button" :disabled="busy"
          >{{
            busy
              ? (creating ? "正在创建…" : "正在登录…")
              : creating ? "创建账号并登录" : "登录"
          }}<Icon :name="busy ? 'LoaderCircle' : 'ArrowRight'" :class="{ 'account-login-spinner': busy }" :size="16"
        /></Button>
        <div
          v-if="!zelos.setupRequired && zelos.registrationAllowed"
          class="account-login-links"
        >
          <button
            type="button"
            class="text-link"
            :disabled="busy"
            @click="register = !register"
          >
            {{
              register
                ? "已有账号，去登录"
                : "创建新账号"
            }}
          </button>
        </div>
      </div>
      <p v-if="!creating && !zelos.registrationAllowed" class="account-login-note">使用已配置的内置账号登录</p>
    </form>
    </DialogContent>
  </Dialog>
  <Modal
    v-model:open="zelos.logoutOpen"
    title="退出登录"
    description="退出后，任务和文件仍会保留在你的账号中。"
    class="account-logout-dialog"
  >
    <div class="account-dialog-actions">
      <Button variant="outline" @click="zelos.logoutOpen = false">取消</Button
      ><Button @click="zelos.signOut()">退出登录</Button>
    </div>
  </Modal>
  <Modal
    :open="Boolean(zelos.accountPanel)"
    :title="panelTitle"
    class="account-detail-dialog"
    @update:open="!$event && (zelos.accountPanel = null)"
  >
    <template v-if="zelos.accountPanel === 'help'">
      <button class="account-help-link" @click="settings('models')">
        <Icon name="SlidersHorizontal" /><span
          ><b>配置模型服务</b><small>连接你的模型，开始第一个任务</small></span
        ><Icon name="ChevronRight" />
      </button>
      <button class="account-help-link" @click="settings('shortcuts')">
        <Icon name="Keyboard" /><span
          ><b>快捷键</b><small>查看常用操作</small></span
        ><Icon name="ChevronRight" />
      </button>
      <p class="account-service-note">
        先创建项目、上传资料，再发送任务。执行进度和生成文件会保存在任务对话中。
      </p>
    </template>
    <template v-else-if="zelos.accountPanel === 'updates'">
      <div class="account-update-result">
        <img :src="asset('zelos-logo')" alt="" />
        <h2>Zelos 0.1.0</h2>
        <p>云端任务工作空间</p>
        <span>Web 版本随服务部署更新</span>
      </div>
      <Button class="w-full" @click="zelos.accountPanel = null">完成</Button>
    </template>
  </Modal>
</template>
<style>
.wb-modal.account-login-dialog .account-login-content > * {
  animation-duration: 210ms;
}
.wb-modal.account-login-dialog .account-login-fields {
  animation-delay: 25ms;
}
.wb-modal.account-login-dialog .account-login-actions {
  animation-delay: 50ms;
}
.wb-modal.account-login-dialog .account-login-note {
  animation-delay: 75ms;
}
.wb-modal.account-login-dialog .account-login-logo-tile {
  background: var(--wb-surface);
  border-color: var(--z-border-strong);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.65);
}
.dark .wb-modal.account-login-dialog .account-login-logo-tile {
  background: var(--wb-panel);
  border-color: var(--z-border-strong);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
.wb-modal.account-login-dialog .account-login-fields input {
  background: var(--wb-surface);
  border-color: var(--z-border-strong);
  transition: background-color 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}
.wb-modal.account-login-dialog .account-login-fields input:focus-visible {
  background: var(--wb-canvas);
  border-color: var(--z-focus-line);
  box-shadow: 0 0 0 3px var(--z-focus-ring);
}
</style>
