<script setup lang="ts">
import { ref, watch } from 'vue';
import { useZelos } from '@/stores/zelos';
import { api, post } from '@/lib/api';
const expanded = ref(false);
const zelos = useZelos(), password = ref(''), code = ref(''), configured = ref(false), busy = ref(false), error = ref('');
let generation = 0;
watch(() => zelos.user?.id, async id => { const current = ++generation; password.value = code.value = error.value = ''; configured.value = false; expanded.value = false; busy.value = false; if (id) try { const status = await api<{configured:boolean}>('/auth/recovery-code'); if(current === generation) configured.value = status.configured; } catch(e) { if(current === generation) error.value = (e as Error).message; } }, { immediate:true });
async function generate() {
  if(busy.value) return; busy.value = true; error.value = ''; const current = generation;
  try { const value = await post<{code:string}>('/auth/recovery-code', { password:password.value }); if(current !== generation) return; code.value = value.code; configured.value = true; password.value = ''; }
  catch(e) { if(current === generation) error.value = (e as Error).message; }
  finally { if(current === generation) busy.value = false; }
}
</script>
<template>
  <section v-if="zelos.authenticated" class="security-card recovery-settings">
    <div class="security-heading"><span class="security-icon"><Icon name="KeyRound" :size="20" /></span><div><h4>账号恢复码</h4><p>忘记密码时，使用恢复码重新登录。</p></div><span class="recovery-state">{{ configured ? '已设置' : '未设置' }}</span></div>
    <template v-if="!code"><div v-if="!expanded" class="security-actions"><span>每个恢复码仅可使用一次。</span><Button variant="outline" @click="expanded = true">{{ configured ? '重新生成' : '设置恢复码' }}</Button></div><form v-else class="security-form" @submit.prevent="generate"><p v-if="configured" class="settings-hint">重新生成后，旧恢复码将失效。</p><label class="security-field">验证当前密码<Input v-model="password" type="password" autocomplete="current-password" placeholder="输入当前登录密码" minlength="1" maxlength="128" :disabled="busy" required /></label><div class="recovery-actions"><Button type="button" variant="ghost" :disabled="busy" @click="expanded = false; password = ''; error = ''">取消</Button><Button type="submit" :disabled="busy || !password">{{ busy ? '生成中…' : '生成恢复码' }}</Button></div></form></template>
    <div v-else class="recovery-result"><p>请保存到密码管理器，离开此页面后无法再次查看。</p><code>{{ code }}</code><Button variant="outline" @click="code = ''; expanded = false">我已保存</Button></div><p v-if="error" class="form-error" role="alert">{{ error }}</p>
  </section>
</template>
<style scoped>.recovery-state{margin-left:auto;padding:2px 8px;border:1px solid var(--wb-line);border-radius:6px;background:var(--wb-panel);font-size:11px;color:var(--wb-secondary);white-space:nowrap}.recovery-actions{display:flex;justify-content:flex-end;gap:8px}.recovery-result{display:grid;gap:14px;font-size:12px;margin-top:20px;color:var(--wb-secondary)}.recovery-result code{word-break:break-all;user-select:all;padding:14px 16px;border:1px solid var(--z-border-strong);background:var(--wb-panel);border-radius:10px;font-family:var(--font-mono);letter-spacing:0.04em;font-size:13.5px;color:var(--wb-text)}.recovery-result button{justify-self:end}</style>
