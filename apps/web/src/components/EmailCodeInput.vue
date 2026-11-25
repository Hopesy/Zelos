<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ApiError, post } from '@/lib/api';
const props = defineProps<{email:string; purpose:'register'|'recover'|'verify'; disabled?:boolean}>();
const code = defineModel<string>({default:''});
const busy = ref(false), error = ref(''), sent = ref(false), remaining = ref(0);
const validEmail = computed(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(props.email.trim()));
let generation = 0, timer:ReturnType<typeof setInterval>|undefined;
function cooldown(seconds:number) {
  clearInterval(timer); const until = Date.now()+seconds*1000;
  remaining.value = seconds;
  timer = setInterval(() => { remaining.value = Math.max(0,Math.ceil((until-Date.now())/1000)); if (!remaining.value) clearInterval(timer); }, 500);
}
watch(() => [props.email,props.purpose], () => {generation++;clearInterval(timer);remaining.value=0;busy.value=false;error.value='';sent.value=false;code.value='';});
onBeforeUnmount(() => {generation++;clearInterval(timer);});
async function send() {
  if (busy.value || remaining.value || props.disabled || !validEmail.value) return;
  const current = generation; busy.value = true; error.value = '';
  try {
    const result = await post<{retryAfter:number}>(props.purpose === 'verify' ? '/auth/email/verification-code' : '/auth/email-code',
      props.purpose === 'verify' ? {} : {email:props.email.trim(),purpose:props.purpose});
    if (current !== generation) return;
    sent.value = true; cooldown(result.retryAfter || 60);
  } catch (e) {
    if (current !== generation) return;
    error.value = (e as Error).message;
    if (e instanceof ApiError && e.status === 429) cooldown(60);
  } finally {if (current === generation) busy.value = false;}
}
</script>
<template>
  <div class="email-code-field">
    <label class="email-code-label"><span>邮箱验证码</span><div class="email-code-control"><Input v-model="code" aria-label="邮箱验证码" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6 位验证码" :disabled="disabled" required/><button type="button" :disabled="disabled||busy||remaining>0||!validEmail" @click="send">{{busy?'发送中…':remaining?`${remaining}s 后重发`:sent?'重新发送':'获取验证码'}}</button></div></label>
    <p v-if="error" class="form-error" role="alert">{{error}}</p>
    <p v-else-if="sent" class="email-code-hint" role="status">{{purpose==='recover'?'如果邮箱已验证，验证码将发送至该邮箱。':'请查收邮箱中的验证码，10 分钟内有效。'}}</p>
  </div>
</template>
<style scoped>
.email-code-field,.email-code-label{display:grid;gap:6px;min-width:0}.email-code-label{font-size:12px;color:var(--wb-secondary)}.email-code-control{display:flex;align-items:center;border:1px solid var(--z-border-strong);border-radius:8px;background:var(--wb-surface);overflow:hidden;transition:border-color 120ms ease,box-shadow 120ms ease}.email-code-control:focus-within{border-color:var(--z-focus-line);box-shadow:0 0 0 3px var(--z-focus-ring);outline:none}.email-code-control input{min-width:0;width:0;flex:1;border:0;border-radius:0;box-shadow:none;outline:none;background:transparent;font-family:var(--font-mono);font-variant-numeric:tabular-nums;letter-spacing:0.06em}.email-code-control button{flex-shrink:0;padding:8px 12px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--wb-text);background:var(--wb-panel);border-left:1px solid var(--wb-line);transition:background-color 120ms ease}.email-code-control button:hover:not(:disabled){background:var(--wb-hover)}.email-code-control button:disabled{color:var(--wb-tertiary);cursor:default}.email-code-hint{font-size:11px;line-height:1.6;color:var(--wb-tertiary);margin:0}
</style>
