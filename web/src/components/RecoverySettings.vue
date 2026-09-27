<script setup lang="ts">
import { ref, watch } from 'vue';
import { useZelos } from '@/stores/zelos';
import { api, post } from '@/lib/api';
const zelos = useZelos(), password = ref(''), code = ref(''), configured = ref(false), busy = ref(false), error = ref('');
let generation = 0;
watch(() => zelos.user?.id, async id => { const current = ++generation; password.value = code.value = error.value = ''; configured.value = false; if (id) try { const status = await api<{configured:boolean}>('/auth/recovery-code'); if(current === generation) configured.value = status.configured; } catch(e) { if(current === generation) error.value = (e as Error).message; } }, { immediate:true });
async function generate() {
  if(busy.value) return; busy.value = true; error.value = ''; const current = generation;
  try { const value = await post<{code:string}>('/auth/recovery-code', { password:password.value }); if(current !== generation) return; code.value = value.code; configured.value = true; password.value = ''; }
  catch(e) { if(current === generation) error.value = (e as Error).message; }
  finally { busy.value = false; }
}
</script>
<template><div v-if="zelos.authenticated" class="settings-card recovery-settings"><h3>账号恢复码</h3><p class="settings-hint">忘记密码时，可在登录页用恢复码重设密码，无需邮件服务。每个恢复码只能使用一次，重新生成会使旧码失效。</p><form v-if="!code" class="password-form" @submit.prevent="generate"><p :class="configured ? 'brand' : 'muted'">{{ configured ? '已设置恢复码' : '尚未设置恢复码' }}</p><label class="field-label">验证当前密码<Input v-model="password" type="password" autocomplete="current-password" minlength="10" maxlength="128" required /></label><Button type="submit" variant="outline" :disabled="busy">{{ busy ? '生成中…' : configured ? '重新生成恢复码' : '生成恢复码' }}</Button></form><div v-else class="recovery-result"><p>请保存到密码管理器；离开此页面后无法再次查看。</p><code>{{ code }}</code><Button variant="outline" @click="code = ''">我已保存</Button></div><p v-if="error" class="form-error" role="alert">{{ error }}</p></div></template>
<style scoped>.recovery-settings{margin-top:22px}.recovery-result{display:grid;gap:14px;font-size:12px}.recovery-result code{word-break:break-all;user-select:all;padding:14px;border:1px solid var(--wb-line);border-radius:8px;font-family:monospace;font-size:14px}</style>
