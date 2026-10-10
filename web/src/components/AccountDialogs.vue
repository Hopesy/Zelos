<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useZelos } from "@/stores/zelos";
import { asset } from "@/lib/assets";
import { post } from "@/lib/api";
import EmailCodeInput from './EmailCodeInput.vue';
const zelos = useZelos();
const email = ref(""),
  password = ref(""),
  busy = ref(false),
  error = ref(""),
  register = ref(false);
const creating = computed(() => zelos.setupRequired || register.value);
const recovering = ref(false),
  recoveryCode = ref("");
const emailCode = ref(''), useRecoveryCode = ref(false);
const emailRecovery = computed(() => recovering.value && zelos.emailRecoveryAvailable && !useRecoveryCode.value);
const needsEmailCode = computed(() => emailRecovery.value || (creating.value && !recovering.value && zelos.emailVerificationRequired));
watch([creating,recovering,useRecoveryCode], () => {error.value='';emailCode.value='';recoveryCode.value='';password.value='';});
watch(
  () => zelos.loginOpen,
  () => {
    error.value = "";
    password.value = "";
    register.value = false;
    recovering.value = false;
    recoveryCode.value = "";
    emailCode.value = '';
    useRecoveryCode.value = false;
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
    if (recovering.value) {
      await post(emailRecovery.value ? '/auth/email-recover' : '/auth/recover', {
        email: email.value.trim(),
        code: emailRecovery.value ? emailCode.value : recoveryCode.value,
        password: password.value,
      });
      recovering.value = false;
      recoveryCode.value = password.value = "";
      zelos.notify("密码已重设，请使用新密码登录。");
      return;
    }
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
  <Modal
    v-model:open="zelos.loginOpen"
    :title="
      recovering
        ? '恢复 Zelos 账号'
        : creating
          ? '创建 Zelos 账号'
          : '登录 Zelos'
    "
    class="account-login-dialog"
  >
    <form class="account-login-content" @submit.prevent="submit">
      <div class="account-login-intro">
        <img
          :src="asset('zelos-logo')"
          alt="Zelos"
          class="account-dialog-logo"
        />
        <h2>你的 AI 工作伙伴</h2>
        <p>
          {{
            recovering
              ? (emailRecovery ? '验证邮箱，设置新的登录密码' : '使用已保存的恢复码重设密码')
              : creating
                ? "创建账号，开启你的工作空间"
                : "登录后继续你的任务与项目"
          }}
        </p>
      </div>
      <div class="account-login-fields">
        <label class="field-label"
          >邮箱<Input
            v-model="email"
            type="email"
            autocomplete="username"
            placeholder="you@example.com"
            required
        /></label>
        <EmailCodeInput v-if="needsEmailCode" :key="emailRecovery?'recover':'register'" v-model="emailCode" :email="email" :purpose="emailRecovery?'recover':'register'" :disabled="busy"/>
        <label v-if="recovering && !emailRecovery" class="field-label"
          >恢复码<Input
            v-model="recoveryCode"
            autocomplete="off"
            placeholder="之前保存的一次性恢复码"
            required
            maxlength="100"
        /></label>
        <label class="field-label"
          >{{ recovering ? "新密码" : "密码"
          }}<Input
            v-model="password"
            type="password"
            :autocomplete="
              creating || recovering ? 'new-password' : 'current-password'
            "
            :placeholder="creating || recovering ? '至少 10 个字符' : '请输入密码'"
            :minlength="creating || recovering ? 10 : 1"
            maxlength="128"
            required
        /></label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      </div>
      <div class="account-login-actions">
        <Button type="submit" class="account-login-button" :disabled="busy"
          >{{
            busy
              ? "请稍候…"
              : recovering
                ? "重设密码"
                : creating
                  ? "创建账号并登录"
                  : "登录"
          }}<Icon name="ArrowRight" :size="16"
        /></Button>
        <div
          v-if="
            !creating ||
            (!zelos.setupRequired && (zelos.registrationAllowed))
          "
          class="account-login-links"
        >
          <button
            v-if="
              !recovering &&
              !zelos.setupRequired &&
              (zelos.registrationAllowed)
            "
            type="button"
            class="text-link"
            @click="register = !register"
          >
            {{
              register
                ? "已有账号，去登录"
                : "创建新账号"
            }}
          </button>
          <button
            v-if="!creating"
            type="button"
            class="text-link"
            @click="
              recovering = !recovering;
              password = '';
              recoveryCode = '';
              error = '';
            "
          >
            {{ recovering ? "返回登录" : "忘记密码" }}
          </button>
          <button v-if="recovering && zelos.emailRecoveryAvailable" type="button" class="text-link" @click="useRecoveryCode=!useRecoveryCode">{{useRecoveryCode?'使用邮箱验证':'使用恢复码'}}</button>
        </div>
      </div>
      <div class="account-login-notes">
        <p v-if="recovering && !emailRecovery" class="account-service-note">
          使用恢复码后，所有旧登录会话会退出。恢复码需提前在设置 →
          安全中心生成并保存。
        </p>
        <p v-else-if="emailRecovery" class="account-service-note">旧账号如未验证邮箱，可使用恢复码，或登录后在安全中心验证。</p>
        <p class="account-service-note">
          任务、项目和文件保存在 Zelos 服务端。
        </p>
      </div>
    </form>
  </Modal>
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
