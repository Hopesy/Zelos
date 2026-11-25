<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useZelos } from '@/stores/zelos';
import { post } from '@/lib/api';
const zelos = useZelos();
const fields = ref({ current: '', next: '', confirm: '' });
const visible = ref({ current: false, next: false, confirm: false });
const busy = ref(false), error = ref(''), success = ref(false);
const labels = { current: '当前密码', next: '新密码', confirm: '确认新密码' };
let epoch = 0;
const matching = computed(() => !fields.value.confirm || fields.value.next === fields.value.confirm);
const ready = computed(() => !!fields.value.current && fields.value.next.length >= 10 && fields.value.confirm === fields.value.next);
function clear() { fields.value = { current: '', next: '', confirm: '' }; visible.value = { current: false, next: false, confirm: false }; }
watch(() => zelos.user?.id, () => { epoch++; clear(); busy.value = false; error.value = ''; success.value = false; });
onBeforeUnmount(() => { epoch++; clear(); });
async function changePassword() {
  if (!ready.value || busy.value) return;
  const current = epoch; busy.value = true; error.value = ''; success.value = false;
  try {
    await post('/auth/password', { oldPassword: fields.value.current, newPassword: fields.value.next });
    if (current !== epoch) return;
    clear(); success.value = true;
  } catch (e) { if (current === epoch) error.value = (e as Error).message; }
  finally { if (current === epoch) busy.value = false; }
}
</script>
<template>
  <div class="security-page">
  <header class="security-page-heading"><h3>安全中心</h3><p>管理当前账号的登录密码。</p></header>
  <template v-if="zelos.authenticated">
    <div class="security-account"><span class="security-icon"><Icon name="User" :size="20" /></span><div><b>{{ zelos.user?.name }}</b><p>{{ zelos.user?.email }}</p></div><span class="account-status"><Icon name="Check" :size="13" />已登录</span></div>
    <section class="security-card">
      <div class="security-heading"><span class="security-icon"><Icon name="Lock" :size="20" /></span><div><h4>修改密码</h4><p>使用至少 10 位字符，建议组合字母、数字和符号。</p></div></div>
      <form class="security-form security-password-form" @submit.prevent="changePassword">
        <label v-for="(label, key) in labels" :key="key" class="security-field" :for="'password-' + key"><span>{{ label }}</span><div class="password-input"><Input :id="'password-' + key" v-model="fields[key]" :type="visible[key] ? 'text' : 'password'" :autocomplete="key === 'current' ? 'current-password' : 'new-password'" :placeholder="key === 'current' ? '输入当前登录密码' : key === 'next' ? '设置新的登录密码' : '再次输入新密码'" :minlength="key === 'current' ? 1 : 10" maxlength="128" :disabled="busy" :aria-invalid="key === 'confirm' && !matching" :aria-describedby="key === 'confirm' && !matching ? 'password-mismatch' : undefined" required /><button type="button" :aria-label="(visible[key] ? '隐藏' : '显示') + label" :aria-pressed="visible[key]" @click="visible[key] = !visible[key]"><Icon :name="visible[key] ? 'EyeOff' : 'Eye'" :size="16" /></button></div></label>
        <p v-if="!matching" id="password-mismatch" class="form-error" role="alert">两次输入的新密码不一致</p>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <p v-if="success" class="security-success" role="status"><Icon name="CheckCheck" :size="16" />密码已更新，其他登录会话已退出。</p>
        <div class="security-actions"><span>更新后，其他设备需要重新登录。</span><Button type="submit" :disabled="busy || !ready">{{ busy ? '正在更新…' : '更新密码' }}</Button></div>
      </form>
    </section>
  </template>
  <div v-else class="security-guest"><Icon name="ShieldCheck" :size="32" /><p>登录后管理你的账号安全。</p><Button @click="zelos.requestLogin()">登录</Button></div>
  </div>
</template>
<style>
.security-page { container-type: inline-size; }
.security-page-heading { margin-bottom: 14px; }.security-page-heading h3 { margin: 0; font-size: 17px; font-weight: 600; }.security-page-heading p { margin: 4px 0 0; font-size: 12px; color: var(--wb-tertiary); }
.security-account, .security-card { padding: 14px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-canvas); margin-top: 12px; }
.security-account { display: flex; align-items: center; gap: 10px; }.security-icon { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 9px; border: 1px solid var(--wb-line); background: var(--wb-panel); color: var(--wb-secondary); flex-shrink: 0; }.security-account > div { min-width: 0; }.security-account b { font-size: 13px; font-weight: 550; }.security-account p { font-size: 11px; color: var(--wb-tertiary); margin-top: 3px; overflow-wrap: anywhere; }.account-status { margin-left: auto; display: flex; align-items: center; gap: 4px; white-space: nowrap; font-size: 11px; font-weight: 500; color: var(--z-success); background: var(--z-success-soft); border: 1px solid color-mix(in srgb, var(--z-success) 24%, transparent); border-radius: 6px; padding: 3px 8px; }
.security-heading { display: flex; align-items: center; gap: 10px; }.security-heading > div { min-width: 0; }.security-heading h4 { font-size: 13px; margin: 0; font-weight: 550; }.security-heading p { font-size: 11px; color: var(--wb-tertiary); margin-top: 4px; line-height: 1.6; }
.security-form { display: grid; gap: 12px; margin-top: 16px; }.security-password-form { grid-template-columns: repeat(2, minmax(0, 1fr)); }.security-password-form > label:first-child, .security-password-form > p, .security-password-form > .security-actions { grid-column: 1 / -1; }
.security-field { display: grid; gap: 6px; min-width: 0; font-size: 12px; color: var(--wb-secondary); }.password-input { position: relative; }.password-input input { width: 100%; padding-right: 38px; height: 36px; font-size: 12px; border-color: var(--z-border-strong); background: var(--wb-surface); }.password-input button { position: absolute; right: 4px; top: 3px; width: 30px; height: 30px; display: grid; place-items: center; border-radius: 6px; color: var(--wb-tertiary); }.password-input button:hover { background: var(--wb-hover); color: var(--wb-text); }
.security-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 12px; border-top: 1px solid var(--wb-line); margin-top: 2px; }.security-actions > span { font-size: 11px; line-height: 1.6; color: var(--wb-tertiary); }.security-actions button { flex-shrink: 0; height: 32px; font-size: 12px; }
.security-success { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--z-success); background: var(--z-success-soft); border: 1px solid color-mix(in srgb, var(--z-success) 24%, transparent); padding: 10px 12px; border-radius: 8px; }.security-guest { display: grid; justify-items: center; gap: 14px; padding: 32px 20px; border: 1px solid var(--wb-line); border-radius: 12px; background: var(--wb-canvas); color: var(--wb-secondary); }
@container(max-width: 380px) { .security-card, .security-account { padding: 12px; }.security-password-form { grid-template-columns: 1fr; }.security-actions { flex-wrap: wrap; }.security-actions > button { margin-left: auto; } }
</style>
