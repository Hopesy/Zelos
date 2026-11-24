<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useZelos } from '@/stores/zelos';
import { replyStyles, replyStyleOptions } from '@/catalog/reply-styles';
import { copyText } from '@/lib/clipboard';
import AppSelect from './AppSelect.vue';

const emit = defineEmits<{ navigate: [tab: string, focusId?: string] }>();
const zelos = useZelos();
const name = computed(() => zelos.settings.nickname.trim() || zelos.user?.name || '用户');
const initial = computed(() => Array.from(name.value)[0]?.toLocaleUpperCase() || 'Z');
const role = computed(() => zelos.settings.role.trim());
const style = computed(() => replyStyles.find(item => item.id === zelos.settings.replyStyle) || replyStyles[0]!);
const syncText = computed(() => ({ '': '修改后自动保存', saving: '保存中…', saved: '已保存到账号', error: '保存失败，点击重试' })[zelos.settingsSync]);
const emailCopied = ref(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;
let copyEpoch = 0;
function resetCopy() { copyEpoch++; clearTimeout(copyTimer); emailCopied.value = false; }
watch(() => zelos.user?.id, resetCopy);
onBeforeUnmount(resetCopy);
async function copyEmail() {
  const email = zelos.user?.email;
  if (!email) return;
  const epoch = ++copyEpoch;
  try {
    await copyText(email);
    if (epoch !== copyEpoch) return;
    emailCopied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { emailCopied.value = false; }, 2000);
  } catch {
    if (epoch === copyEpoch) zelos.notify('复制失败，请重试');
  }
}
</script>

<template>
  <div class="profile-page">
    <header class="profile-heading">
      <h3>个人主页</h3>
      <p>你的资料与偏好，一目了然。</p>
    </header>

    <div class="profile-scroll">
      <template v-if="zelos.authenticated">
        <section class="profile-identity" aria-label="个人资料">
          <div class="profile-cover" aria-hidden="true">
            <span class="profile-wordmark">ZELOS<span>你的 AI 工作伙伴</span></span>
            <span class="profile-orbit orbit-one"></span><span class="profile-orbit orbit-two"></span><span class="profile-orbit orbit-three"></span>
          </div>
          <div class="profile-identity-body">
            <div class="profile-avatar-row">
              <span class="profile-avatar" aria-hidden="true">{{ initial }}</span>
              <button type="button" class="profile-edit" @click="emit('navigate', 'personalization', 'personalization-nickname')"><Icon name="Pencil" :size="14" />编辑资料</button>
            </div>
            <div class="profile-name-row"><h2>{{ name }}</h2><span class="profile-signed-in"><Icon name="Check" :size="12" />已登录</span></div>
            <p v-if="role" class="profile-role">{{ role }}</p>
            <button v-else type="button" class="profile-role-prompt" @click="emit('navigate', 'personalization', 'personalization-role')"><Icon name="Plus" :size="13" />添加职业，让 Zelos 更了解你</button>
            <div class="profile-email-row">
              <span class="profile-email-icon"><Icon name="Mail" :size="17" /></span>
              <div class="profile-email"><span>登录邮箱</span><p>{{ zelos.user?.email || '未设置邮箱' }}</p></div>
              <button v-if="zelos.user?.email" type="button" class="profile-copy" :aria-label="emailCopied ? '邮箱已复制' : '复制邮箱'" :title="emailCopied ? '已复制' : '复制邮箱'" @click="copyEmail"><Icon :name="emailCopied ? 'Check' : 'Copy'" :size="15" /></button>
              <span class="sr-only" role="status">{{ emailCopied ? '邮箱已复制' : '' }}</span>
            </div>
          </div>
        </section>

        <section class="profile-section" aria-labelledby="profile-preferences-title">
          <h4 id="profile-preferences-title">偏好与账号</h4>
          <div class="profile-menu">
            <div class="profile-menu-row">
              <span class="profile-menu-icon"><Icon :name="style.icon" :size="19" /></span>
              <div class="profile-menu-copy"><label for="profile-reply-style">回复风格</label><p id="profile-style-description">{{ style.description }}</p></div>
              <AppSelect id="profile-reply-style" v-model="zelos.settings.replyStyle" class="profile-style-select" :options="replyStyleOptions" aria-label="回复风格" aria-describedby="profile-style-description" />
            </div>
            <button type="button" class="profile-menu-row profile-menu-link" @click="emit('navigate', 'memory')">
              <span class="profile-menu-icon"><Icon name="Lightbulb" :size="19" /></span>
              <span class="profile-menu-copy"><strong>记忆</strong><span>管理记忆与对话中的个人偏好</span></span>
              <span class="profile-menu-status">{{ zelos.settings.memory ? '已开启' : '已关闭' }}</span><Icon name="ChevronRight" :size="15" class="profile-menu-arrow" />
            </button>
            <button type="button" class="profile-menu-row profile-menu-link" @click="emit('navigate', 'security')">
              <span class="profile-menu-icon"><Icon name="ShieldCheck" :size="19" /></span>
              <span class="profile-menu-copy"><strong>账号与安全</strong><span>管理密码与账号恢复</span></span><Icon name="ChevronRight" :size="15" class="profile-menu-arrow" />
            </button>
            <button type="button" class="profile-menu-row profile-menu-link" @click="emit('navigate', 'plan')">
              <span class="profile-menu-icon"><Icon name="ChartNoAxesCombined" :size="19" /></span>
              <span class="profile-menu-copy"><strong>用量与记录</strong><span>查看模型用量与调用明细</span></span><Icon name="ChevronRight" :size="15" class="profile-menu-arrow" />
            </button>
          </div>
        </section>
      </template>

      <section v-else class="profile-welcome">
        <span class="profile-welcome-avatar"><Icon name="User" :size="30" /></span>
        <h2>在这里，认识更懂你的 Zelos</h2>
        <p>登录后管理个人资料，设置喜欢的回复风格，让每一次对话更贴合你的习惯。</p>
        <Button @click="zelos.requestLogin()">登录账号<Icon name="ArrowRight" :size="15" /></Button>
        <div class="profile-welcome-features"><span><Icon name="User" :size="16" />个人资料</span><span><Icon name="SlidersHorizontal" :size="16" />回复偏好</span><span><Icon name="ShieldCheck" :size="16" />账号安全</span></div>
      </section>
    </div>

    <footer v-if="zelos.authenticated" class="profile-footer">
      <div class="profile-save-state" role="status"><button v-if="zelos.settingsSync === 'error'" type="button" class="form-error" @click="zelos.saveSettings()"><Icon name="RefreshCw" :size="12" />{{ syncText }}</button><span v-else>{{ syncText }}</span></div>
      <button type="button" @click="zelos.requestLogout()"><Icon name="LogOut" :size="15" />退出登录</button>
    </footer>
  </div>
</template>

<style scoped>
.profile-page { container-type: inline-size; display: flex; flex-direction: column; height: 100%; min-width: 0; min-height: 0; --profile-inset-left: 16px; --profile-inset-right: 20px; --profile-scrollbar: 10px; }
:global(.settings-content[data-settings-section="profile"]) { padding: 0; overflow: hidden; scrollbar-gutter: auto; }
.profile-heading { flex-shrink: 0; padding: 0 var(--profile-inset-right) 16px var(--profile-inset-left); }
.profile-scroll { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior-y: contain; scrollbar-gutter: stable; padding: 0 calc(var(--profile-inset-right) - var(--profile-scrollbar)) 16px var(--profile-inset-left); }
.profile-scroll::-webkit-scrollbar { width: var(--profile-scrollbar); }
.profile-heading h3 { margin: 0; font-size: 19px; font-weight: 650; letter-spacing: -.4px; }
.profile-heading p { margin: 7px 0 0; color: var(--wb-tertiary); font-size: 12px; }
.profile-identity { overflow: hidden; border: 1px solid var(--wb-line); border-radius: 14px; background: var(--wb-surface); }
.profile-cover { position: relative; height: 64px; overflow: hidden; border-bottom: 1px solid var(--wb-line); background: linear-gradient(115deg, var(--wb-panel), var(--wb-sidebar)); }
.profile-wordmark { position: absolute; top: 21px; left: 24px; font-size: 11px; font-weight: 700; letter-spacing: 2.2px; color: var(--wb-secondary); }
.profile-wordmark > span { margin-left: 12px; padding-left: 12px; border-left: 1px solid var(--wb-line); font-size: 10.5px; font-weight: 400; letter-spacing: .3px; color: var(--wb-tertiary); }
.profile-orbit { position: absolute; width: 220px; height: 220px; right: -14px; top: -100px; border: 1px solid color-mix(in srgb, var(--wb-text) 8%, transparent); border-radius: 50%; }
.orbit-two { right: 32px; top: -77px; }.orbit-three { right: 78px; top: -54px; }
.profile-identity-body { position: relative; padding: 0 24px 14px; }
.profile-avatar-row { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-top: -22px; }
.profile-avatar { display: grid; place-items: center; flex-shrink: 0; width: 56px; height: 56px; border: 3px solid var(--wb-surface); border-radius: 15px; background: var(--wb-primary); color: var(--wb-on-primary); font-size: 22px; font-weight: 600; line-height: 1; box-shadow: 0 4px 12px rgba(15, 17, 21, 0.12); }
.profile-edit { display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 30px; padding: 0 11px; border: 1px solid var(--z-border-strong); border-radius: 7px; color: var(--wb-text); background: var(--wb-surface); font-size: 12px; font-weight: 500; transition: background-color 130ms ease; }
.profile-name-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
.profile-name-row h2 { min-width: 0; margin: 0; font-size: 23px; font-weight: 650; line-height: 1.35; letter-spacing: -.5px; overflow-wrap: anywhere; }
.profile-signed-in { display: inline-flex; align-items: center; gap: 4px; border-radius: 20px; padding: 3px 7px; background: var(--wb-panel); color: var(--wb-secondary); font-size: 10px; white-space: nowrap; }
.profile-role { margin: 5px 0 0; color: var(--wb-secondary); font-size: 12px; line-height: 1.7; overflow-wrap: anywhere; }
.profile-role-prompt { display: inline-flex; align-items: center; gap: 4px; margin-top: 5px; padding: 2px 0; color: var(--wb-tertiary); font-size: 12px; text-align: left; }
.profile-role-prompt:hover { color: var(--wb-text); }
.profile-email-row { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--wb-line); }
.profile-email-icon { display: grid; place-items: center; color: var(--wb-tertiary); flex-shrink: 0; }
.profile-email { min-width: 0; flex: 1; display: flex; align-items: center; flex-wrap: wrap; column-gap: 12px; row-gap: 5px; }
.profile-email > span { color: var(--wb-tertiary); font-size: 11px; white-space: nowrap; }
.profile-email p { margin: 0; color: var(--wb-secondary); font-size: 12px; overflow-wrap: anywhere; min-width: 0; }
.profile-copy { width: 30px; height: 30px; flex-shrink: 0; display: grid; place-items: center; border-radius: 7px; color: var(--wb-tertiary); }
.profile-section { margin-top: 18px; }
.profile-section h4 { margin: 0 0 10px; font-size: 13px; font-weight: 600; color: var(--wb-secondary); }
.profile-menu { overflow: hidden; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-surface); }
.profile-menu-row { position: relative; display: flex; align-items: center; width: 100%; gap: 12px; padding: 12px 18px; text-align: left; }
.profile-menu-row + .profile-menu-row::before { content: ''; position: absolute; top: 0; left: 64px; right: 18px; height: 1px; background: var(--wb-line); }
.profile-menu-icon { display: grid; place-items: center; width: 34px; height: 34px; flex-shrink: 0; border-radius: 9px; color: var(--wb-secondary); background: var(--wb-panel); }
.profile-menu-copy { display: grid; gap: 4px; flex: 1; min-width: 0; }
.profile-menu-copy strong, .profile-menu-copy label { font-size: 13px; font-weight: 550; line-height: 1.4; color: var(--wb-text); }
.profile-menu-copy > span, .profile-menu-copy p { margin: 0; font-size: 11px; line-height: 1.5; color: var(--wb-tertiary); }
.profile-menu :deep(.profile-style-select) { width: 112px; flex-shrink: 0; }
.profile-menu-status { color: var(--wb-secondary); font-size: 11px; padding: 3px 8px; border-radius: 6px; background: var(--wb-panel); white-space: nowrap; }
.profile-menu-arrow { flex-shrink: 0; color: var(--wb-tertiary); }
.profile-menu-link { transition: background .15s; }
.profile-menu-link:hover { background: var(--wb-hover); }
.profile-menu-link:hover .profile-menu-arrow { color: var(--wb-text); }
.profile-copy:hover, .profile-edit:hover { background: var(--wb-hover); color: var(--wb-text); }
.profile-footer { display: flex; align-items: center; justify-content: space-between; flex-shrink: 0; gap: 12px; padding: 10px var(--profile-inset-right) 10px var(--profile-inset-left); border-top: 1px solid var(--wb-line); background: var(--wb-panel); }
.profile-save-state { min-width: 0; color: var(--wb-tertiary); font-size: 11px; }
.profile-save-state button { padding-left: 0; text-align: left; color: var(--z-danger); }
.profile-footer button { display: flex; align-items: center; gap: 7px; padding: 7px 9px; border-radius: 7px; font-size: 12px; color: var(--wb-tertiary); }
.profile-footer > button { flex-shrink: 0; }
.profile-footer button:hover { background: var(--wb-hover); color: var(--wb-text); }
.profile-page button:focus-visible { outline: 2px solid var(--wb-primary); outline-offset: 3px; }
.profile-welcome { display: grid; justify-items: center; text-align: center; padding: 48px 28px 28px; border: 1px solid var(--wb-line); border-radius: 16px; background: var(--wb-canvas); }
.profile-welcome-avatar { display: grid; place-items: center; width: 72px; height: 72px; margin-bottom: 24px; border-radius: 23px; background: var(--wb-panel); color: var(--wb-secondary); }
.profile-welcome h2 { margin: 0; font-size: 20px; font-weight: 600; }
.profile-welcome p { max-width: 320px; margin: 12px 0 24px; font-size: 13px; line-height: 1.9; color: var(--wb-tertiary); }
.profile-welcome-features { display: flex; justify-content: center; flex-wrap: wrap; gap: 20px; width: 100%; margin-top: 38px; padding-top: 22px; border-top: 1px solid var(--wb-line); }
.profile-welcome-features > span { display: flex; align-items: center; gap: 7px; font-size: 11px; color: var(--wb-tertiary); }
@container (max-width: 380px) {
  .profile-identity-body { padding-right: 16px; padding-left: 16px; }
  .profile-wordmark { left: 16px; }.profile-wordmark > span { display: none; }
  .profile-menu-row { gap: 9px; padding: 12px; }
  .profile-menu-row + .profile-menu-row::before { left: 53px; right: 12px; }
  .profile-menu-icon { width: 32px; height: 32px; }
  .profile-menu :deep(.profile-style-select) { width: 88px; }
  .profile-menu-status { padding: 3px 5px; }
  .profile-name-row h2 { font-size: 21px; }
  .profile-welcome { padding: 32px 16px 24px; }
}
@media (max-width: 600px) { .profile-page { --profile-inset-left: 10px; --profile-inset-right: 10px; } }
@media (prefers-reduced-motion: reduce) { .profile-menu-link { transition: none; } }
</style>
