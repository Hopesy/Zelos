<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { api } from '@/lib/api';
type Auth = { supported: boolean; status: string; authorizationUrl?: string };
const props = defineProps<{ server: { id: string; name: string; version: number; timeoutMs: number; oauth?: Auth }; disabled?: boolean }>();
const emit = defineEmits<{ refresh: [] }>();
const auth = ref<Auth | undefined>(props.server.oauth), busy = ref(false), error = ref('');
let timer: ReturnType<typeof setTimeout> | undefined, stopped = false, request: AbortController | undefined, generation = 0;
function poll() {
  clearTimeout(timer);
  if (stopped || !['pending', 'finishing', 'verifying'].includes(auth.value?.status || '')) return;
  timer = setTimeout(async () => {
    const current = generation;
    try {
      const value = await api<Auth>(`/mcp/${props.server.id}/oauth`);
      if (stopped || current !== generation) return;
      auth.value = value;
      if (!['pending', 'finishing', 'verifying'].includes(value.status)) emit('refresh');
    } catch (e) { if (!stopped) error.value = (e as Error).message; }
    poll();
  }, 1500);
}
watch(() => props.server.oauth, value => { auth.value = value; poll(); }, { immediate: true });
onBeforeUnmount(() => { stopped = true; generation++; clearTimeout(timer); request?.abort(); });
async function login() {
  if (busy.value) return;
  generation++; clearTimeout(timer); busy.value = true; error.value = ''; request = new AbortController();
  try {
    const value = await api<Auth>(`/mcp/${props.server.id}/oauth/login`, { method: 'POST', body: JSON.stringify({ version: props.server.version }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(props.server.timeoutMs + 20000)]) });
    if (stopped) return;
    auth.value = value; poll(); emit('refresh');
    if (value.authorizationUrl) window.open(value.authorizationUrl, '_blank', 'noopener,noreferrer');
  } catch (e) { if (!stopped) error.value = (e as Error).message; }
  finally { busy.value = false; request = undefined; }
}
async function logout() {
  if (busy.value) return;
  generation++; clearTimeout(timer); busy.value = true; error.value = '';
  try { await api(`/mcp/${props.server.id}/oauth`, { method: 'DELETE' }); auth.value = { supported: true, status: 'signed_out' }; clearTimeout(timer); emit('refresh'); }
  catch (e) { if (!stopped) error.value = (e as Error).message; }
  finally { busy.value = false; }
}
</script>
<template>
  <div v-if="auth?.supported" class="mcp-login" :aria-label="`${server.name} 登录`">
    <div class="mcp-login-row">
      <Icon :name="auth.status === 'connected' ? 'KeyRound' : 'LogIn'" :size="14" />
      <span v-if="busy">正在处理登录…</span>
      <span v-else-if="auth.status === 'connected'">已登录</span>
      <span v-else-if="auth.status === 'pending'">请在浏览器中完成登录</span>
      <span v-else-if="['finishing', 'verifying'].includes(auth.status)">正在确认登录结果…</span>
      <span v-else-if="auth.status === 'required'">此服务需要登录</span>
      <span v-else-if="auth.status === 'expired'">登录已过期，请重试</span>
      <span v-else>服务需要账号时，可通过浏览器登录</span>
      <a v-if="auth.status === 'pending' && auth.authorizationUrl" :href="auth.authorizationUrl" target="_blank" rel="noopener noreferrer">打开登录页面<Icon name="ArrowUpRight" :size="12" /></a>
      <button v-if="['pending', 'finishing', 'verifying', 'connected'].includes(auth.status)" type="button" :disabled="busy || disabled" @click="logout">{{ auth.status === 'connected' ? '退出登录' : '取消登录' }}</button>
      <button v-else type="button" :disabled="busy || disabled" @click="login">登录</button>
    </div>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
  </div>
</template>
<style scoped>
.mcp-login{margin-top:10px;padding:8px 10px;border:1px solid var(--wb-line);border-radius:8px;background:var(--wb-panel)}.mcp-login-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;color:var(--wb-secondary);font-size:12px;line-height:1.7}.mcp-login-row>span{flex:1;min-width:160px}.mcp-login-row>a,.mcp-login-row>button{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;color:var(--wb-text);padding:3px 9px;border:1px solid var(--z-border-strong);border-radius:6px;background:var(--wb-surface);font-size:11.5px;text-decoration:none;transition:background-color 120ms ease}.mcp-login-row>a:hover,.mcp-login-row>button:hover:not(:disabled){background:var(--wb-hover)}.mcp-login-row>button:disabled{opacity:.5}.mcp-login-row>a:focus-visible,.mcp-login-row>button:focus-visible{outline:2px solid var(--z-focus-line);outline-offset:2px}
</style>
